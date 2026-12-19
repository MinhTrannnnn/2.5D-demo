"""Build one Studio terrain and its native planner inputs."""
import json
import os
from pathlib import Path
import sys

from .terrain25d.matched import _build_matched_group
from .terrain25d.terrain_generation import TerrainConfig

STUDIO = Path(__file__).resolve().parents[1]
BENCH = Path(os.environ.get("STUDIO_BENCH", STUDIO.parent / "benchmark_25d_design")).resolve()
sys.path.insert(0, str(BENCH))
sys.path.insert(0, str(BENCH / "repo_pair_v8/reference/tools"))

from bench25d.data import export_geometry
from bench25d.worker import cloud
from repo_pair_v8.common_oracle import CommonOracle
from rp_bit_a5_field import encode
from safe_length_field import build_field

NAMES = {
    "smooth_obstacles": "Địa hình phẳng có vật cản",
    "rolling": "Đồi thoải",
    "mountain": "Địa hình núi",
    "rugged": "Địa hình gồ ghề",
    "plateau": "Cao nguyên",
}
LEVELS = {"easy": "Dễ", "medium": "Vừa", "hard": "Khó"}


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")


class NoMatchedTerrain(ValueError):
    pass


def build_map(family, seed, difficulty, folder):
    group = f"gen_{family}_{seed}"
    config = TerrainConfig()
    try:
        payloads, tasks = _build_matched_group(
            matched_group_id=group, instance_index=1, family=family, base_seed=seed,
            difficulties=(difficulty,), config=config, max_attempts=5,
            severity_samples=18, task_count=3,
        )
    except RuntimeError as error:
        raise NoMatchedTerrain(str(error)) from error
    data = payloads[difficulty]
    oracle = CommonOracle(data)
    tasks = sorted(tasks["tasks"], key=lambda task: not task["canonical_visualization"])
    for task in tasks:
        start, goal = ([axis * config.cell_size for axis in task[key]] for key in ("start", "goal"))
        if oracle.valid_path(None, [start]) and oracle.valid_path(None, [goal]):
            break
    else:
        raise NoMatchedTerrain("No query satisfies Studio geometry")

    map_id = data["instance_id"]
    folder.mkdir(parents=True)
    source = folder / "map.json"
    # Keep the published dataset task in sync with the query shown by Studio.
    data["canonical_task_id"] = f'{map_id}_sg{task["task_index"]:02d}'
    for item in data["tasks"]:
        item["canonical_visualization"] = item["task_id"] == data["canonical_task_id"]
    data["start"], data["goal"] = task["start"], task["goal"]
    data["start_z"], data["goal_z"] = (data["elevation"][y][x] for x, y in (task["start"], task["goal"]))
    data["metrics"]["canonical_reference_weighted_distance"] = task["reference_weighted_distance"]
    write_json(source, data)
    export_geometry(source, folder / "geometry.txt")

    extent = (data["size"] - 1) * config.cell_size
    field = build_field(cloud(data, .05), (0., 0., extent, extent))
    # The v8 RP-BIT* and SEM-RRT* raster builders use the same SEM cells.
    (folder / "sem_field.bin").write_bytes(encode(field.bounds, field.resolution, field.support, field.risk))
    risk = [[float(value) if valid else None for value, valid in zip(row, mask)]
            for row, mask in zip(field.risk, field.support)]
    terrain = {
        "cellSize": config.cell_size, "elevation": data["terrain_analysis"]["support_elevation"],
        "blocked": data["grid"], "start": start, "goal": goal,
        "overlay": {"x": field.bounds[0], "y": field.bounds[1], "step": field.resolution, "values": risk},
    }
    write_json(folder / "terrain.json", terrain)
    write_json(folder / "catalog.json", {
        "id": map_id, "group": group, "name": NAMES[family], "description": f"Mức {LEVELS[difficulty].lower()}",
        "family": family, "difficulty": difficulty, "seed": 1101, "terrainSeed": seed,
        "footprintRadius": config.footprint_radius,
    })


if __name__ == "__main__":
    family, seed, difficulty, folder = sys.argv[1:]
    try:
        build_map(family, int(seed), difficulty, Path(folder))
    except NoMatchedTerrain as error:
        print(error, file=sys.stderr)
        sys.exit(3)
