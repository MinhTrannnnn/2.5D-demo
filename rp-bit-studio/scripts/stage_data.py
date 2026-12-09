"""Stage the checked-in lab's three map pairs for RP-BIT Studio."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import shutil

STUDIO = Path(__file__).resolve().parents[1]


def read_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def read_json(path):
    return json.loads(path.read_bytes())


def stage(source_root):
    bench = source_root / "benchmark_25d_design"
    run = bench / "runs/main_repo_pair_300_v8"
    dataset = source_root / "2.5D-/2.5D/dataset_5010_v1"
    cases = read_json(source_root / "rp-bit-lab/src/defense/replays.json")
    rows = read_rows(run / "report/trials_20261126.csv")
    inventory = {row["trial_id"]: row for row in read_rows(run / "inventory.csv")}
    target = STUDIO / "data"
    target.mkdir(exist_ok=True)
    manifest = []
    for case in cases:
        case_id = case["id"]
        matches = {row["method_id"]: row for row in rows
                   if f'{row["group_id"]}_{row["difficulty"]}' == case_id
                   and int(row["planner_seed"]) == case["seed"]}
        if set(matches) != {"rp_bit", "sem_rrtstar"}:
            raise ValueError(f"Missing paired source trials for {case_id}")
        folder = target / case_id
        folder.mkdir(exist_ok=True)
        geometries = []
        maps = []
        for method, row in matches.items():
            result_path = bench / row["result_path"]
            result = read_json(result_path)
            if row["geometry_ok"] != "True" or result["common_geometry_audit"]["status"] != "PASS":
                raise ValueError(f"Unverified replay {case_id}/{method}")
            src = result_path.with_name("sem_field.bin")
            if hashlib.sha256(src.read_bytes()).hexdigest() != result["native_model"]["field_sha256"]:
                raise ValueError(f"Unexpected field checksum for {case_id}/{method}")
            shutil.copyfile(src, folder / f"{method}.bin")
            geometries.append(result_path.with_name("geometry.txt"))
            entry = inventory[row["trial_id"]]
            maps.append(dataset / entry["map_path"].split("dataset_5010_v1/", 1)[1])
            if [json.loads(entry["start"]), json.loads(entry["goal"])] != [case["terrain"]["start"], case["terrain"]["goal"]]:
                raise ValueError(f"Replay endpoint mismatch for {case_id}/{method}")
        if maps[0] != maps[1] or geometries[0].read_bytes() != geometries[1].read_bytes():
            raise ValueError(f"Inconsistent paired inputs for {case_id}")
        shutil.copyfile(geometries[0], folder / "geometry.txt")
        shutil.copyfile(maps[0], folder / "map.json")
        (folder / "replay.json").write_text(json.dumps(case, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        manifest.append({key: case[key] for key in ("id", "name", "description", "seed", "footprintRadius")})
    temporary = target / "catalog.tmp"
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(target / "catalog.json")
    print(f"Staged {len(manifest)} verified map pairs in {target}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", required=True, type=Path, help="Đường dẫn tới workspace 2.5D gốc")
    stage(parser.parse_args().source_root.expanduser().resolve())
