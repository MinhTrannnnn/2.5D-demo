"""Serve Studio maps and run the paired RP-BIT* A5 / SEM-RRT* native worker."""
from functools import lru_cache
import json
import logging
import math
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field

STUDIO = Path(__file__).resolve().parents[1]
BENCH = Path(os.environ.get("STUDIO_BENCH", STUDIO.parent / "benchmark_25d_design")).resolve()
DATA = Path(os.environ.get("STUDIO_DATA", STUDIO / "data")).resolve()
WORKER = Path(os.environ.get("STUDIO_WORKER", BENCH / "repo_pair_v8/build/planner_worker")).resolve()
sys.path.insert(0, str(BENCH))
sys.path.insert(0, str(BENCH / "repo_pair_v8/reference/tools"))

from bench25d.data import load_map
from bench25d.oracle import evaluate_path
from bench25d.worker import cloud
from native_paper_v3_sem_evaluator import SharedSEMField
from repo_pair_v8.common_oracle import CommonOracle

METHODS = ("rp_bit", "sem_rrtstar")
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
    for item in catalog():
        if item["id"] == map_id:
            return item
    raise HTTPException(404, "Bản đồ không có trong danh mục.")


@lru_cache(maxsize=3)
def replay(map_id):
    entry(map_id)
    return read_json(DATA / map_id / "replay.json")


@lru_cache(maxsize=3)
def geometry(map_id):
    source = DATA / map_id / "map.json"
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


@app.get("/api/health")
def health():
    maps = len(catalog())
    return {"ready": maps > 0 and WORKER.is_file() and os.access(WORKER, os.X_OK), "maps": maps}


@app.get("/api/maps")
def maps():
    return catalog()


@app.get("/api/maps/{map_id}")
def terrain(map_id: str):
    case = replay(map_id)
    return {**entry(map_id), "terrain": case["terrain"]}


@app.get("/api/replays/{map_id}")
def recorded_replay(map_id: str):
    return replay(map_id)


def run_method(query, method, source, data, oracle):
    map_dir = DATA / query.map_id
    with TemporaryDirectory(prefix="rpbit-studio-") as temporary:
        folder = Path(temporary)
        job = {
            "geometry_path": str(map_dir / "geometry.txt"),
            "sem_field_path": str(map_dir / f"{method}.bin"),
            "footprint_radius_m": oracle.radius,
            "start": query.start, "goal": query.goal,
            "method_id": method, "search_budget_s": query.budget_s,
            "planner_seed": query.seed, "rp_version": "A5",
        }
        job_path, result_path = folder / "request.json", folder / "result.json"
        job_path.write_text(json.dumps(job, allow_nan=False), encoding="utf-8")
        subprocess.run([str(WORKER), str(job_path), str(result_path)], cwd=folder, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=query.budget_s + 8)
        raw = read_json(result_path)

    snapshots = raw["snapshots"]
    termination = raw["diagnostics"]["termination"]
    result = {
        "status": raw["status"], "termination": termination, "validated": False,
        "apl": None, "pri": None, "time_ms": 1000 * raw["search_wall_s"],
        "ttfs_ms": None, "prep_ms": 1000 * raw["cpp_preprocessing_s"],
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
        apl=measures["length_m"], pri=risk["pri"], validated=True, finalPath=path,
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
    if math.dist(query.start, query.goal) < 0.05:
        raise HTTPException(422, "Điểm xuất phát và điểm đích cần cách nhau ít nhất 0,05 m.")
    if not SLOT.acquire(blocking=False):
        raise HTTPException(429, "Máy chủ đang tính một truy vấn khác. Hãy thử lại sau.")
    try:
        source, data, oracle = geometry(query.map_id)
        for label, point in (("xuất phát", query.start), ("đích", query.goal)):
            if not oracle.valid_path(source, [point]):
                raise HTTPException(422, f"Điểm {label} nằm sát biên, trong vật cản hoặc ở vùng dốc vượt ngưỡng.")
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
