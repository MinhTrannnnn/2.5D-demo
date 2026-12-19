"""Stage five matched terrain triplets with verified benchmark replays."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import struct

STUDIO = Path(__file__).resolve().parents[1]
METHODS = {"rp_bit", "sem_rrtstar"}
GROUPS = (
    ("smooth_obstacles", "047", "Địa hình phẳng có vật cản"),
    ("rolling", "180", "Đồi thoải"),
    ("mountain", "323", "Địa hình núi"),
    ("rugged", "115", "Địa hình gồ ghề"),
    ("plateau", "278", "Cao nguyên"),
)
DIFFICULTIES = {"easy": "Dễ", "medium": "Vừa", "hard": "Khó"}
SEED = 1101


def read_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def read_json(path):
    return json.loads(path.read_bytes())


def risk_overlay(field):
    # SEMFLDB1 stores row-major support bytes followed by float64 risk cells.
    header = struct.Struct("<8s2i5d")
    magic, nx, ny, x, y, step, _, _ = header.unpack_from(field)
    count = nx * ny
    if magic != b"SEMFLDB1" or min(nx, ny) <= 0 or len(field) != header.size + 9 * count:
        raise ValueError("Unexpected binary SEM field layout")
    support = field[header.size:header.size + count]
    risks = struct.iter_unpack("<d", field[header.size + count:])
    values = [risk[0] if valid else None for valid, risk in zip(support, risks)]
    return {"x": x, "y": y, "step": step,
            "values": [values[i:i + nx] for i in range(0, count, nx)]}


def recorded_trace(row, result):
    return {
        "status": row["status"], "termination": row["termination"], "validated": True,
        **{key: float(row[key]) for key in ("apl", "pri", "sti", "time_ms", "ttfs_ms", "prep_ms")},
        "finalPath": result["path_xy"],
        "snapshots": [{"ms": item["available_at_search_s"] * 1000,
                       "cost": item["native_cost"], "path": item["path_xy"]}
                      for item in result["snapshots"]],
    }


def stage(source_root):
    bench = source_root / "benchmark_25d_design"
    run = bench / "runs/main_repo_pair_300_v8"
    dataset = source_root / "2.5D-/2.5D/dataset_5010_v1"
    trials = {}
    for row in read_rows(run / "report/trials_20261126.csv"):
        if int(row["planner_seed"]) == SEED:
            case_id = f'{row["group_id"]}_{row["difficulty"]}'
            trials.setdefault(case_id, {})[row["method_id"]] = row
    inventory = {row["trial_id"]: row for row in read_rows(run / "inventory.csv")}
    target = STUDIO / "data"
    target.mkdir(exist_ok=True)
    manifest = []
    for family, group, name in GROUPS:
        reference_query = None
        for difficulty, label in DIFFICULTIES.items():
            case_id = f"terrain_{family}_{group}_{difficulty}"
            matches = trials.get(case_id, {})
            if set(matches) != METHODS:
                raise ValueError(f"Missing paired source trials for {case_id}")
            fields, results, geometries, maps, queries = {}, {}, [], [], []
            for method, row in matches.items():
                result_path = bench / row["result_path"]
                result = read_json(result_path)
                if row["geometry_ok"] != "True" or result["common_geometry_audit"]["status"] != "PASS":
                    raise ValueError(f"Unverified replay {case_id}/{method}")
                field = result_path.with_name("sem_field.bin").read_bytes()
                if hashlib.sha256(field).hexdigest() != result["native_model"]["field_sha256"]:
                    raise ValueError(f"Unexpected field checksum for {case_id}/{method}")
                fields[method] = field
                geometries.append(result_path.with_name("geometry.txt").read_bytes())
                entry = inventory[row["trial_id"]]
                map_path = dataset / entry["map_path"].split("dataset_5010_v1/", 1)[1]
                map_bytes = map_path.read_bytes()
                if hashlib.sha256(map_bytes).hexdigest() != entry["map_sha256"]:
                    raise ValueError(f"Unexpected map checksum for {case_id}/{method}")
                maps.append(map_bytes)
                start, goal = json.loads(entry["start"]), json.loads(entry["goal"])
                queries.append((start, goal, float(entry["footprint_radius_m"])))
                path = result["path_xy"]
                if row["status"] != "SUCCESS" or not path or [path[0], path[-1]] != [start, goal]:
                    raise ValueError(f"Invalid recorded path for {case_id}/{method}")
                results[method] = recorded_trace(row, result)

            if maps[0] != maps[1] or geometries[0] != geometries[1] or queries[0] != queries[1]:
                raise ValueError(f"Inconsistent paired inputs for {case_id}")
            if reference_query is None:
                reference_query = queries[0]
            elif queries[0] != reference_query:
                raise ValueError(f"Different queries across difficulty levels for {family}")
            start, goal, radius = queries[0]
            info = {"id": case_id, "name": name, "description": f"Mức {label.lower()}",
                    "family": family, "difficulty": difficulty, "seed": SEED, "footprintRadius": radius}
            data = json.loads(maps[0])
            terrain = {"cellSize": data["navigation"]["cell_size"],
                       "elevation": data["terrain_analysis"]["support_elevation"],
                       "blocked": data["grid"], "start": start, "goal": goal,
                       "overlay": risk_overlay(fields["rp_bit"])}
            folder = target / case_id
            folder.mkdir(exist_ok=True)
            for method, field in fields.items():
                (folder / f"{method}.bin").write_bytes(field)
            (folder / "geometry.txt").write_bytes(geometries[0])
            (folder / "map.json").write_bytes(maps[0])
            replay = {**info, "terrain": terrain, "results": results}
            (folder / "replay.json").write_text(json.dumps(replay, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            manifest.append(info)
    temporary = target / "catalog.tmp"
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(target / "catalog.json")
    print(f"Staged {len(manifest)} verified maps in {target}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", required=True, type=Path, help="Đường dẫn tới workspace 2.5D gốc")
    stage(parser.parse_args().source_root.expanduser().resolve())
