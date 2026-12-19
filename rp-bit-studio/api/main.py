"""Serve Studio maps and run the RP-BIT*, SEM-RRT*, and PUTN native planners."""
from functools import lru_cache
import json
import logging
import math
import os
from pathlib import Path
import shutil
import subprocess
from uuid import uuid4
import sys
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from time import perf_counter, time_ns
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field

STUDIO = Path(__file__).resolve().parents[1]
BENCH = Path(os.environ.get("STUDIO_BENCH", STUDIO.parent / "benchmark_25d_design")).resolve()
DATA = Path(os.environ.get("STUDIO_DATA", STUDIO / "data")).resolve()
GENERATED = Path(os.environ.get("STUDIO_GENERATED", DATA / "generated")).resolve()
WORKER = Path(os.environ.get("STUDIO_WORKER", BENCH / "repo_pair_v8/build/planner_worker")).resolve()
sys.path.insert(0, str(BENCH))
sys.path.insert(0, str(BENCH / "repo_pair_v8/reference/tools"))

from bench25d.data import load_map
from bench25d.oracle import evaluate_path
from bench25d.worker import cloud
from native_paper_v3_sem_evaluator import SharedSEMField
from repo_pair_v8.common_oracle import CommonOracle

METHODS = ("rp_bit", "sem_rrtstar", "putn_pf_rrtstar")
SLOT = BoundedSemaphore(1)
LOGGER = logging.getLogger(__name__)
app = FastAPI(title="RP-BIT Studio", version="1.0.0")


def read_json(path):
    return json.loads(path.read_bytes())


@lru_cache(maxsize=1)
def catalog():
    try:
        return read_json(DATA / "catalog.json")
    except (OSError, ValueError) as error:
        raise HTTPException(503, "Chưa chuẩn bị dữ liệu bản đồ cho Studio.") from error


def entry(map_id):
    for item in available_maps():
        if item["id"] == map_id:
            return item
    raise HTTPException(404, "Bản đồ không có trong danh mục.")


def available_maps():
    saved = {item["id"]: item for path in sorted(GENERATED.glob("gen_*/catalog.json"))
             for item in read_json(path)}
    for path in sorted(GENERATED.glob("gen_*/gen_*/catalog.json")):
        item = read_json(path)
        saved[item["id"]] = item
    copies = [read_json(path) for path in GENERATED.glob("saved_*/catalog.json")]
    return catalog() + list(saved.values()) + sorted(copies, key=lambda item: item["created"], reverse=True)


def personal(item):
    return item.get("saved") or "terrainSeed" in item


def map_directory(item):
    map_id = item["id"]
    if item.get("saved"):
        return GENERATED / map_id
    return GENERATED / item["group"] / map_id if "terrainSeed" in item else DATA / map_id


@lru_cache(maxsize=3)
def replay(map_id):
    if personal(entry(map_id)):
        raise HTTPException(404, "Bản đồ tự sinh chưa có bản phát lại.")
    return read_json(DATA / map_id / "replay.json")


@lru_cache(maxsize=3)
def geometry(map_id):
    source = map_directory(entry(map_id)) / "map.json"
    original, _ = load_map(source)
    return source, original, CommonOracle(original)


@lru_cache(maxsize=3)
def metric_field(map_id):
    _, data, oracle = geometry(map_id)
    return SharedSEMField(cloud(data, .05), (0., 0., oracle.bound, oracle.bound))


class PlanRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False, extra="forbid")
    map_id: str = Field(min_length=1, max_length=80)
    start: tuple[float, float]
    goal: tuple[float, float]
    seed: int = Field(default=1101, ge=1, le=2_147_483_647)
    budget_s: Literal[1, 3, 5] = 3
    compare: bool = False


class GenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    family: Literal["smooth_obstacles", "rolling", "mountain", "rugged", "plateau"]
    difficulty: Literal["easy", "medium", "hard"]
    seed: int = Field(ge=1, le=2_147_483_647, strict=True)


@app.get("/api/health")
def health():
    maps = len(available_maps())
    return {"ready": maps > 0 and WORKER.is_file() and os.access(WORKER, os.X_OK), "maps": maps}


@app.get("/api/maps")
def maps():
    return available_maps()


@app.post("/api/maps/generate")
def generate_maps(query: GenerateRequest):
    group = f"gen_{query.family}_{query.seed}"
    map_id = f"{group}_{query.difficulty}"
    destination = GENERATED / group / map_id
    manifest = destination / "catalog.json"
    if manifest.is_file():
        return read_json(manifest)
    legacy_manifest = destination.parent / "catalog.json"
    if legacy_manifest.is_file():
        for item in read_json(legacy_manifest):
            if item["id"] == map_id:
                return item
    if not SLOT.acquire(blocking=False):
        raise HTTPException(429, "Máy chủ đang xử lý một lượt khác. Hãy thử lại sau.")
    try:
        destination.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(prefix=".generating-", dir=GENERATED) as temporary:
            output = Path(temporary) / map_id
            subprocess.run([sys.executable, "-m", "api.generate_map", query.family, str(query.seed),
                            query.difficulty, str(output)],
                           cwd=STUDIO, check=True, capture_output=True, text=True, timeout=45)
            try:
                output.rename(destination)
            except OSError:
                if not manifest.is_file():
                    raise
        return read_json(manifest)
    except subprocess.TimeoutExpired as error:
        raise HTTPException(504, "Sinh bản đồ vượt quá thời gian xử lý. Hãy thử seed khác.") from error
    except subprocess.CalledProcessError as error:
        if error.returncode == 3:
            raise HTTPException(422, "Seed này chưa tạo được bản đồ hợp lệ ở độ khó đã chọn. Hãy thử seed khác.") from error
        LOGGER.error("Terrain generator failed: %s", error.stderr)
        raise HTTPException(500, "Không thể sinh bản đồ.") from error
    except OSError as error:
        LOGGER.exception("Could not save the generated terrain")
        raise HTTPException(500, "Không thể lưu bản đồ tự sinh.") from error
    finally:
        SLOT.release()


class SaveRequest(PlanRequest):
    name: str = Field(min_length=1, max_length=70)


def validate_points(query, source, oracle):
    if math.dist(query.start, query.goal) < 0.05:
        raise HTTPException(422, "Điểm xuất phát và điểm đích cần cách nhau ít nhất 0,05 m.")
    for label, point in (("xuất phát", query.start), ("đích", query.goal)):
        if not oracle.valid_path(source, [point]):
            raise HTTPException(422, f"Điểm {label} nằm sát biên, trong vật cản hoặc ở vùng dốc vượt ngưỡng.")


@app.post("/api/maps/save")
def save_map(query: SaveRequest):
    name = query.name.strip()
    if not name:
        raise HTTPException(422, "Hãy nhập tên bản đồ.")
    if not SLOT.acquire(blocking=False):
        raise HTTPException(429, "Studio đang bận. Vui lòng thử lại.")
    try:
        original = entry(query.map_id)
        if any(m.get("saved") and m["name"].casefold() == name.casefold() for m in available_maps()):
            raise HTTPException(409, "Tên này đã được sử dụng. Hãy chọn tên khác.")
        source, _, oracle = geometry(query.map_id)
        validate_points(query, source, oracle)
        surface = terrain(query.map_id)["terrain"]
        surface.pop("surfaceElevation", None)
        surface.update(start=query.start, goal=query.goal)
        key = "saved_" + uuid4().hex
        info = {**original, "id": key, "name": name, "saved": True, "liveOnly": True,
                "seed": query.seed, "budget": query.budget_s, "compare": query.compare,
                "created": time_ns()}
        GENERATED.mkdir(parents=True, exist_ok=True)
        # Keep the native inputs with the copy so deleting its source does not break it.
        with TemporaryDirectory(dir=GENERATED) as temporary:
            dest = Path(temporary) / key
            dest.mkdir()
            fields = ["sem_field.bin"] if (source.parent / "sem_field.bin").exists() else ["rp_bit.bin", "sem_rrtstar.bin"]
            for filename in ["map.json", "geometry.txt", *fields]:
                shutil.copyfile(source.parent / filename, dest / filename)
            for filename, obj in [("terrain.json", surface), ("catalog.json", info)]:
                (dest / filename).write_text(json.dumps(obj, ensure_ascii=False, allow_nan=False), encoding="utf-8")
            dest.rename(GENERATED / key)
        return info
    finally:
        SLOT.release()


@app.delete("/api/maps/{map_id}")
def delete_map(map_id: str):
    if not SLOT.acquire(blocking=False):
        raise HTTPException(429, "Studio đang bận. Vui lòng thử lại.")
    try:
        item = entry(map_id)
        folder = map_directory(item)
        if not personal(item) or folder.is_symlink() or not folder.resolve().is_relative_to(GENERATED) or folder.name != map_id:
            raise HTTPException(403, "Không thể xóa bản đồ mẫu.")
        legacy = folder.parent / "catalog.json"
        # Older generators stored the three difficulty levels in one manifest.
        if legacy.exists() and not item.get("saved"):
            rows = [row for row in read_json(legacy) if row["id"] != map_id]
            tmp = legacy.with_suffix(".tmp")
            tmp.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
            tmp.replace(legacy)
        with TemporaryDirectory(dir=GENERATED) as trash:
            folder.rename(Path(trash) / "deleted")
        geometry.cache_clear()
        metric_field.cache_clear()
        return {"deleted": map_id}
    finally:
        SLOT.release()


@app.get("/api/maps/{map_id}")
def terrain(map_id: str):
    item = entry(map_id)
    surface = read_json(map_directory(item) / "terrain.json") if personal(item) else replay(map_id)["terrain"]
    return {**item, "terrain": display_surface(map_id, surface)}


def display_surface(map_id, surface):
    _, data, _ = geometry(map_id)
    return {**surface, "surfaceElevation": data["elevation"]}


@app.get("/api/replays/{map_id}")
def recorded_replay(map_id: str):
    case = replay(map_id)
    results = case["results"]
    if any(trace.get("sti") is None and trace["finalPath"] for trace in results.values()):
        case = replay_with_sti(map_id)
    return {**case, "terrain": display_surface(map_id, case["terrain"])}


@lru_cache(maxsize=3)
def replay_with_sti(map_id):
    case = replay(map_id)
    source, data, _ = geometry(map_id)
    return {**case, "results": {
        method: {**trace, "sti": evaluate_path(source, trace["finalPath"], data=data).get("sti_raw_per_m")}
        if trace.get("sti") is None and trace["finalPath"] else trace
        for method, trace in case["results"].items()
    }}


def run_method(query, method, source, data, oracle):
    map_dir = source.parent
    with TemporaryDirectory(prefix="rpbit-studio-") as temporary:
        folder = Path(temporary)
        preparing = perf_counter()
        job = {
            "geometry_path": str(map_dir / "geometry.txt"),
            "footprint_radius_m": oracle.radius,
            "start": query.start, "goal": query.goal,
            "method_id": method, "search_budget_s": query.budget_s,
            "planner_seed": query.seed, "rp_version": "A5",
        }
        if method == "putn_pf_rrtstar":
            cloud_path = folder / "observations.bin"
            cloud(data, .05).tofile(cloud_path)
            job["cloud_path"] = str(cloud_path)
        else:
            shared_field = map_dir / "sem_field.bin"
            job["sem_field_path"] = str(shared_field if shared_field.is_file() else map_dir / f"{method}.bin")
        job_path, result_path = folder / "request.json", folder / "result.json"
        job_path.write_text(json.dumps(job, allow_nan=False), encoding="utf-8")
        prep_s = perf_counter() - preparing
        subprocess.run([str(WORKER), str(job_path), str(result_path)], cwd=folder, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=query.budget_s + 8)
        raw = read_json(result_path)

    snapshots = raw["snapshots"]
    termination = raw["diagnostics"]["termination"]
    result = {
        "status": raw["status"], "termination": termination, "validated": False,
        "apl": None, "pri": None, "sti": None, "time_ms": 1000 * raw["search_wall_s"],
        "ttfs_ms": None, "prep_ms": 1000 * (prep_s + raw["cpp_preprocessing_s"]),
        "snapshots": [], "finalPath": [],
    }
    if raw["heuristic_violations"]:
        raise ValueError("A native risk potential bound violation prevented publication")
    if not snapshots:
        return result

    path = snapshots[-1]["path_xy"]
    if (not path or math.dist(path[0], query.start) > 1e-7 or math.dist(path[-1], query.goal) > 1e-7
            or not oracle.valid_path(source, path)):
        result["status"] = "INVALID_PATH"
        return result

    measures = evaluate_path(source, path, data=data)
    risk = metric_field(query.map_id).score_path(path)
    result.update(
        apl=measures["length_m"], pri=risk["pri"], sti=measures["sti_raw_per_m"], validated=True, finalPath=path,
        ttfs_ms=1000 * snapshots[0]["available_at_search_s"],
        snapshots=[{"ms": 1000 * item["available_at_search_s"], "cost": item["native_cost"], "path": item["path_xy"]}
                   for item in snapshots],
    )
    return result


@app.post("/api/plans")
def plan(query: PlanRequest):
    item = entry(query.map_id)
    if not WORKER.is_file() or not os.access(WORKER, os.X_OK):
        raise HTTPException(503, "Worker C++ chưa sẵn sàng trên máy chủ.")
    if not SLOT.acquire(blocking=False):
        raise HTTPException(429, "Máy chủ đang tính một truy vấn khác. Hãy thử lại sau.")
    try:
        source, data, oracle = geometry(query.map_id)
        validate_points(query, source, oracle)
        selected = METHODS if query.compare else METHODS[:1]
        results = {method: run_method(query, method, source, data, oracle) for method in selected}
        return {"map": item["id"], "seed": query.seed, "start": query.start, "goal": query.goal,
                "budget_s": query.budget_s, "source": "native_v8", "results": results}
    except subprocess.TimeoutExpired as error:
        LOGGER.warning("The native worker exceeded its process deadline")
        raise HTTPException(504, "Worker vượt quá giới hạn xử lý.") from error
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        LOGGER.exception("Studio native worker failed")
        raise HTTPException(500, "Lượt tính hoặc kiểm chứng đường thất bại. Hãy thử lại.") from error
    finally:
        SLOT.release()
