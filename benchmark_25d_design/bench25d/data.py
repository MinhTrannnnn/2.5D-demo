from __future__ import annotations
import csv
import hashlib
import json
import math
from pathlib import Path

METHODS = ('rp_bit', 'sem_rrtstar', 'putn_pf_rrtstar', 'sgp_rrtstar', 'informed_rrtstar')
FAMILIES = ('smooth_obstacles', 'rolling', 'mountain', 'rugged', 'plateau')
DIFFICULTIES = ('easy', 'medium', 'hard')


def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, allow_nan=False,
                                    separators=(',', ':')).encode()).hexdigest()


def load_map(path):
    path = Path(path).resolve()
    d = json.loads(path.read_text())
    n = d['size']
    if type(n) is not int or n < 2:
        raise ValueError('invalid raster size')
    nav = d['navigation']
    for key in ('cell_size', 'max_slope_degrees', 'max_step_height', 'max_roughness', 'footprint_radius'):
        if not math.isfinite(nav[key]) or nav[key] <= 0:
            raise ValueError('invalid navigation: ' + key)
    analysis = d['terrain_analysis']
    for key, layer in [('grid', d['grid']), ('elevation', d['elevation'])] + list(analysis.items()):
        if len(layer) != n or any(len(row) != n for row in layer):
            raise ValueError('invalid raster shape: ' + key)
        if any(not isinstance(x, (int, float)) or not math.isfinite(x) for row in layer for x in row):
            raise ValueError('nonfinite raster: ' + key)
    if any(x not in (0, 1) for row in d['grid'] for x in row):
        raise ValueError('invalid collision grid')
    for key in ('support_elevation', 'traversability_cost', 'roughness', 'step_height'):
        if key not in analysis:
            raise ValueError('required navigation layer absent: ' + key)
    task = next(t for t in d['tasks'] if t['task_id'] == d['canonical_task_id'])
    for endpoint in ('start', 'goal'):
        xy = task[endpoint]
        if len(xy) != 2 or any(type(v) is not int or not 0 <= v < n for v in xy):
            raise ValueError('invalid endpoint')
        if d['grid'][xy[1]][xy[0]]:
            raise ValueError('blocked dataset endpoint')
    if d['terrain_family'] not in FAMILIES or d['difficulty'] not in DIFFICULTIES:
        raise ValueError('invalid family/difficulty')
    return d, task


def export_geometry(path, output):
    """Lossless float64 decimal exchange; no footprint dilation or resampling."""
    d, task = load_map(path)
    nav = d['navigation']
    layers = [d['grid'], d['terrain_analysis']['support_elevation'],
              d['terrain_analysis']['traversability_cost'],
              d['terrain_analysis']['roughness'], d['terrain_analysis']['step_height']]
    with Path(output).open('x') as stream:
        stream.write('B25D1\n')
        stream.write(f"{d['size']} {nav['cell_size']:.17g} {nav['max_slope_degrees']:.17g}\n")
        for layer in layers:
            for row in layer:
                stream.write(' '.join(format(x, '.17g') for x in row) + '\n')
    return d, task


def split_groups(dataset, split):
    dataset = Path(dataset).resolve()
    directory = dataset / 'metadata/splits'
    protocol = json.loads((directory / 'split_protocol.json').read_text())
    seen = set()
    chosen = None
    for name in ('train', 'validation', 'test'):
        path = directory / (name + '.csv')
        if sha(path) != protocol['files'][path.name]['sha256']:
            raise ValueError('split integrity failure: ' + name)
        with path.open(newline='', encoding='utf-8-sig') as stream:
            rows = list(csv.DictReader(stream))
        for row in rows:
            if row['matched_group_id'] in seen or row['split'] != name:
                raise ValueError('duplicate group or split leakage')
            seen.add(row['matched_group_id'])
        if name == split:
            chosen = rows
    if chosen is None:
        raise ValueError('invalid split')
    return chosen


def inventory(dataset, split, groups_per_family, seeds, budget, protocol_hash, max_maps=None):
    if not math.isfinite(budget) or budget <= 0 or len(set(seeds)) != len(seeds):
        raise ValueError('invalid budget/seeds')
    dataset = Path(dataset).resolve()
    rows = split_groups(dataset, split)
    selected = []
    for family in FAMILIES:
        group = sorted((r for r in rows if r['family'] == family),
                       key=lambda r: digest(['paired25d-selection-v1', 20261121, r['matched_group_id']]))
        if groups_per_family > len(group) or groups_per_family <= 0:
            raise ValueError('invalid group count')
        selected.extend(group[:groups_per_family])
    result = []
    map_count = 0
    for group in selected:
        paired_task=None
        for difficulty in DIFFICULTIES:
            if max_maps is not None and map_count >= max_maps:
                return result
            path = (dataset / group[difficulty + '_map_file']).resolve()
            if not path.is_relative_to(dataset):
                raise ValueError('map path outside dataset')
            d, task = load_map(path)
            signature=(task['matched_task_id'],task['start'],task['goal'])
            if paired_task is not None and signature!=paired_task:
                raise ValueError('canonical task differs across paired difficulties')
            paired_task=signature
            if d['matched_group_id'] != group['matched_group_id'] or d['difficulty'] != difficulty:
                raise ValueError('map identity mismatch')
            mh = sha(path)
            for seed in seeds:
                offset = len(result) // len(METHODS) % len(METHODS)
                for method in METHODS[offset:] + METHODS[:offset]:
                    key = dict(protocol_sha256=protocol_hash, map_sha256=mh,
                               task_id=task['task_id'], method_id=method, planner_seed=seed)
                    result.append(dict(key, trial_id=digest(key), map_path=str(path),
                        family=d['terrain_family'], difficulty=difficulty,
                        group_id=d['matched_group_id'], matched_task_id=task['matched_task_id'],
                        start=[v * d['navigation']['cell_size'] for v in task['start']],
                        goal=[v * d['navigation']['cell_size'] for v in task['goal']],
                        search_budget_s=budget))
            map_count += 1
    return result
