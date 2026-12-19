"""Matched-difficulty generator from 2.5D benchmark (MIT, see LICENSE).

Adapted from generate_25d_dataset.py at d1098e86. Only the terrain, difficulty,
and matched-query generation functions are included.
"""
from __future__ import annotations

import itertools
from dataclasses import dataclass
from typing import Sequence

import numpy as np
from scipy import ndimage

from .terrain_generation import (
    Cell,
    TerrainConfig,
    analyze_terrain,
    connected_components,
    generate_elevation,
    sample_start_goal_pairs,
)

FAMILIES = (
    "smooth_obstacles",
    "rolling",
    "mountain",
    "rugged",
    "plateau",
)


@dataclass(frozen=True)
class DifficultySpec:
    min_navigable: float
    max_navigable: float
    target_navigable: float
    min_largest_component: float
    min_severity: float
    max_severity: float
    max_components: int
    min_largest_component_share: float
    max_boundary_density: float


DIFFICULTIES = {
    "easy": DifficultySpec(0.72, 0.94, 0.84, 0.65, 0.18, 1.05, 40, 0.90, 0.080),
    "medium": DifficultySpec(0.54, 0.76, 0.65, 0.45, 0.48, 2.40, 60, 0.84, 0.085),
    "hard": DifficultySpec(0.40, 0.65, 0.52, 0.34, 0.90, 4.80, 75, 0.80, 0.090),
}

FAMILY_DIFFICULTIES = {
    # Flat mesa tops remain valid robot poses even when their enclosing cliffs
    # are impassable. Plateau difficulty therefore uses a family-calibrated
    # occupancy band instead of injecting texture to mimic other families.
    "plateau": {
        "easy": DifficultySpec(0.80, 0.90, 0.84, 0.70, 0.18, 1.25, 25, 0.90, 0.060),
        "medium": DifficultySpec(0.73, 0.82, 0.78, 0.62, 1.20, 3.20, 30, 0.90, 0.060),
        "hard": DifficultySpec(0.69, 0.76, 0.73, 0.55, 2.80, 6.00, 35, 0.88, 0.060),
    }
}


def _difficulty_spec(family: str, difficulty: str) -> DifficultySpec:
    return FAMILY_DIFFICULTIES.get(family, {}).get(
        difficulty,
        DIFFICULTIES[difficulty],
    )


@dataclass(frozen=True)
class DetailSpec:
    correlation_sigma_cells: float
    strength_scale: float
    maximum_strength_m: float
    activation_quantile: float


DETAIL_SPECS = {
    "smooth_obstacles": DetailSpec(2.8, 0.24, 0.045, 0.58),
    "rolling": DetailSpec(2.3, 0.38, 0.070, 0.52),
    "mountain": DetailSpec(1.7, 0.58, 0.105, 0.44),
    "rugged": DetailSpec(1.2, 0.78, 0.145, 0.34),
    "plateau": DetailSpec(2.8, 0.28, 0.055, 0.58),
}


@dataclass
class TerrainCandidate:
    elevation: np.ndarray
    layers: dict[str, np.ndarray]
    grid: np.ndarray
    components: list[set[Cell]]
    navigable_fraction: float
    largest_component_fraction: float
    severity: float
    detail_strength: float
    boundary_density: float
    largest_component_share: float
    score: float


def _rounded(values: np.ndarray, decimals: int = 4) -> list[list[float]]:
    return np.round(values, decimals).tolist()


def _detail_field(seed: int, size: int, family: str) -> np.ndarray:
    """Create family-aware, spatially localized surface detail."""

    spec = DETAIL_SPECS[family]
    rng = np.random.default_rng(seed ^ 0x5F3759DF)
    micro = ndimage.gaussian_filter(
        rng.standard_normal((size, size)),
        sigma=spec.correlation_sigma_cells,
        mode="reflect",
    )
    micro /= max(float(micro.std()), 1e-12)
    envelope = ndimage.gaussian_filter(
        rng.random((size, size)), sigma=size / 12.0, mode="reflect"
    )
    cutoff = float(np.quantile(envelope, spec.activation_quantile))
    envelope = np.clip(envelope - cutoff, 0.0, None)
    envelope /= max(float(envelope.max()), 1e-12)
    envelope = ndimage.gaussian_filter(envelope, sigma=1.2, mode="reflect")
    return micro * envelope


def _apply_severity(
    base_elevation: np.ndarray,
    detail: np.ndarray,
    severity: float,
    family: str,
) -> tuple[np.ndarray, float]:
    """Change difficulty while retaining the same underlying terrain."""

    detail_spec = DETAIL_SPECS[family]
    raw_detail_strength = (
        0.010 * severity
        + 0.060 * max(0.0, severity - 0.75) ** 1.24
    )
    detail_strength = min(
        raw_detail_strength * detail_spec.strength_scale,
        detail_spec.maximum_strength_m,
    )
    elevation = base_elevation * severity + detail * detail_strength
    if severity < 0.62:
        elevation = ndimage.gaussian_filter(
            elevation,
            sigma=(0.62 - severity) * 1.15,
            mode="reflect",
        )
    elevation -= elevation.min()
    return elevation, detail_strength


def _approximate_largest_component(grid: np.ndarray) -> float:
    free = grid == 0
    labels, count = ndimage.label(free, structure=np.ones((3, 3), dtype=np.uint8))
    if count == 0:
        return 0.0
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    return float(sizes.max() / grid.size)


def _boundary_density(grid: np.ndarray) -> float:
    """Fraction of cardinal cell boundaries that change collision state."""

    horizontal = np.count_nonzero(grid[:, 1:] != grid[:, :-1])
    vertical = np.count_nonzero(grid[1:, :] != grid[:-1, :])
    comparisons = grid.shape[0] * (grid.shape[1] - 1) + (
        grid.shape[0] - 1
    ) * grid.shape[1]
    return float((horizontal + vertical) / comparisons)


def _rank_candidates(
    *,
    base_elevation: np.ndarray,
    detail: np.ndarray,
    family: str,
    difficulty: str,
    config: TerrainConfig,
    severity_samples: int,
) -> tuple[list[TerrainCandidate], str]:
    """Return quality-controlled candidates nearest a difficulty target."""

    spec = _difficulty_spec(family, difficulty)
    lightweight = []
    severities = np.geomspace(
        spec.min_severity,
        spec.max_severity,
        severity_samples,
    )
    diagnostic = "no candidate evaluated"
    for severity_value in severities:
        severity = float(severity_value)
        elevation, detail_strength = _apply_severity(
            base_elevation,
            detail,
            severity,
            family,
        )
        # The collision grid is derived from exactly the precision published
        # in JSON, so a reader can reproduce every blocked cell bit-for-bit.
        elevation = np.round(elevation, 6)
        layers = analyze_terrain(elevation, config)
        grid = layers["collision_grid"].astype(np.uint8)
        navigable = float(np.mean(grid == 0))
        largest_approx = _approximate_largest_component(grid)
        boundary_density = _boundary_density(grid)
        band_error = max(0.0, spec.min_navigable - navigable) + max(
            0.0, navigable - spec.max_navigable
        )
        component_error = max(
            0.0,
            spec.min_largest_component - largest_approx,
        )
        score = (
            abs(navigable - spec.target_navigable)
            + 4.0 * band_error
            + 3.0 * component_error
        )
        lightweight.append(
            (
                score,
                elevation,
                layers,
                grid,
                navigable,
                largest_approx,
                severity,
                detail_strength,
                boundary_density,
            )
        )

    feasible: list[TerrainCandidate] = []
    for (
        score,
        elevation,
        layers,
        grid,
        navigable,
        largest_approx,
        severity,
        detail_strength,
        boundary_density,
    ) in sorted(lightweight, key=lambda item: item[0]):
        diagnostic = (
            f"difficulty={difficulty}, navigable={navigable:.3f}, "
            f"largest~={largest_approx:.3f}, boundary={boundary_density:.3f}, "
            f"severity={severity:.3f}"
        )
        if not spec.min_navigable <= navigable <= spec.max_navigable:
            continue
        if largest_approx < spec.min_largest_component * 0.95:
            continue
        if boundary_density > spec.max_boundary_density:
            continue
        components = connected_components(
            grid,
            layers["support_elevation"],
            config,
        )
        if not components:
            continue
        largest_fraction = len(components[0]) / grid.size
        largest_component_share = largest_fraction / max(navigable, 1e-12)
        if largest_fraction < spec.min_largest_component:
            continue
        if len(components) > spec.max_components:
            continue
        if largest_component_share < spec.min_largest_component_share:
            continue
        feasible.append(
            TerrainCandidate(
                elevation=elevation,
                layers=layers,
                grid=grid,
                components=components,
                navigable_fraction=navigable,
                largest_component_fraction=largest_fraction,
                severity=severity,
                detail_strength=detail_strength,
                boundary_density=boundary_density,
                largest_component_share=largest_component_share,
                score=score,
            )
        )
        if len(feasible) == 6:
            break
    return feasible, diagnostic


def _rank_matched_combinations(
    candidate_lists: dict[str, list[TerrainCandidate]],
    difficulties: Sequence[str],
) -> list[dict[str, TerrainCandidate]]:
    """Rank triplets with increasing severity and decreasing free space."""

    combinations = []
    for values in itertools.product(*(candidate_lists[item] for item in difficulties)):
        severities = [candidate.severity for candidate in values]
        navigable = [candidate.navigable_fraction for candidate in values]
        if any(
            severities[index] >= severities[index + 1]
            for index in range(len(values) - 1)
        ):
            continue
        if any(
            navigable[index] <= navigable[index + 1] + 0.01
            for index in range(len(values) - 1)
        ):
            continue
        combinations.append(
            (
                sum(candidate.score for candidate in values),
                dict(zip(difficulties, values)),
            )
        )
    combinations.sort(key=lambda item: item[0])
    return [combination for _, combination in combinations]


def _tasks_are_connected(
    tasks: Sequence[dict],
    candidates: dict[str, TerrainCandidate],
) -> bool:
    for candidate in candidates.values():
        for task in tasks:
            start = tuple(task["start"])
            goal = tuple(task["goal"])
            if not any(
                start in component and goal in component
                for component in candidate.components
            ):
                return False
    return True


def _serialize_payload(
    *,
    instance_id: str,
    matched_group_id: str,
    instance_index: int,
    family: str,
    difficulty: str,
    base_seed: int,
    realized_seed: int,
    generation_attempt: int,
    task_seed: int,
    candidate: TerrainCandidate,
    common_tasks: Sequence[dict],
    reference_difficulty: str,
    config: TerrainConfig,
) -> dict:
    spec = _difficulty_spec(family, difficulty)
    elevation = candidate.elevation
    layers = candidate.layers
    grid = candidate.grid
    tasks = []
    for task in common_tasks:
        task_index = int(task["task_index"])
        tasks.append(
            {
                **task,
                "task_id": f"{instance_id}_sg{task_index:02d}",
                "matched_task_id": f"{matched_group_id}_sg{task_index:02d}",
                "reference_distance_difficulty": reference_difficulty,
            }
        )
    canonical = next(task for task in tasks if task["canonical_visualization"])
    start = canonical["start"]
    goal = canonical["goal"]
    start_x, start_y = start
    goal_x, goal_y = goal
    point_slope = layers["slope_degrees"]
    support_elevation = layers["support_elevation"]
    footprint_slope = layers["footprint_slope_degrees"]
    roughness = layers["roughness"]
    step_height = layers["step_height"]
    centre_blocked = layers["centre_blocked"]
    traversability_cost = layers["traversability_cost"]
    generation = config.as_serializable_dict()
    generation.update(
        {
            "terrain_family": family,
            "difficulty": difficulty,
            "difficulty_target_navigable_fraction": spec.target_navigable,
            "relief_severity": round(candidate.severity, 6),
            "detail_strength_m": round(candidate.detail_strength, 6),
            "detail_correlation_sigma_cells": DETAIL_SPECS[
                family
            ].correlation_sigma_cells,
            "detail_localized": True,
            "slope_estimator": "least-squares plane over circular footprint",
            "navigation_elevation": "footprint support-plane intercept",
            "matched_generation": True,
        }
    )
    return {
        "schema_version": "3.1-preview",
        "instance_id": instance_id,
        "matched_group_id": matched_group_id,
        "instance_index": instance_index,
        "representation": "continuous 2.5D elevation terrain",
        "terrain_family": family,
        "terrain_profile": family,
        "difficulty": difficulty,
        "seed": base_seed,
        "base_seed": base_seed,
        "realized_seed": realized_seed,
        "task_seed": task_seed,
        "size": config.size,
        "grid": grid.tolist(),
        "elevation": _rounded(elevation, 6),
        "terrain_analysis": {
            "point_slope_degrees": _rounded(point_slope, 3),
            "support_elevation": _rounded(support_elevation, 6),
            "footprint_slope_degrees": _rounded(footprint_slope, 3),
            "roughness": _rounded(roughness),
            "step_height": _rounded(step_height),
            "traversability_cost": _rounded(traversability_cost, 3),
            "blocked_by_slope": layers["blocked_by_slope"]
            .astype(np.uint8)
            .tolist(),
            "blocked_by_roughness": layers["blocked_by_roughness"]
            .astype(np.uint8)
            .tolist(),
            "blocked_by_step": layers["blocked_by_step"].astype(np.uint8).tolist(),
            "blocked_by_combined_cost": layers["blocked_by_combined_cost"]
            .astype(np.uint8)
            .tolist(),
            "centre_blocked": centre_blocked.astype(np.uint8).tolist(),
        },
        "tasks": tasks,
        "canonical_task_id": canonical["task_id"],
        "start": start,
        "goal": goal,
        "start_z": round(float(elevation[start_y, start_x]), 4),
        "goal_z": round(float(elevation[goal_y, goal_x]), 4),
        "coordinate_frame": {
            "name": "map",
            "units": "m",
            "origin_xyz": [0.0, 0.0, 0.0],
            "x_axis": "column * cell_size",
            "y_axis": "row * cell_size",
            "z_axis": "elevation[row][column]",
        },
        "navigation": {
            "neighbors": 8,
            "diagonal_corner_cutting": False,
            "cell_size": config.cell_size,
            "footprint_radius": config.footprint_radius,
            "endpoint_margin": config.endpoint_margin,
            "max_slope": config.max_slope,
            "max_slope_degrees": config.max_slope_degrees,
            "max_step_height": config.max_step_height,
            "max_roughness": config.max_roughness,
            "slope_weight": config.slope_weight,
            "path_slope_weight": config.slope_weight,
            "traversability_weights": {
                "slope": config.traversability_slope_weight,
                "roughness": config.traversability_roughness_weight,
                "step": config.traversability_step_weight,
            },
        },
        "generation": generation,
        "difficulty_definition": {
            "min_navigable_fraction": spec.min_navigable,
            "max_navigable_fraction": spec.max_navigable,
            "target_navigable_fraction": spec.target_navigable,
            "min_largest_component_fraction": spec.min_largest_component,
            "max_connected_components": spec.max_components,
            "min_largest_component_share": spec.min_largest_component_share,
            "max_collision_boundary_density": spec.max_boundary_density,
        },
        "metrics": {
            "min_elevation": round(float(elevation.min()), 4),
            "max_elevation": round(float(elevation.max()), 4),
            "mean_elevation": round(float(elevation.mean()), 4),
            "mean_point_slope_degrees": round(float(point_slope.mean()), 4),
            "max_point_slope_degrees": round(float(point_slope.max()), 4),
            "mean_footprint_slope_degrees": round(
                float(footprint_slope.mean()), 4
            ),
            "max_footprint_slope_degrees": round(float(footprint_slope.max()), 4),
            "mean_roughness": round(float(roughness.mean()), 4),
            "max_roughness": round(float(roughness.max()), 4),
            "max_step_height": round(float(step_height.max()), 4),
            "centre_blocked_fraction": round(float(centre_blocked.mean()), 6),
            "blocked_by_slope_fraction": round(
                float(layers["blocked_by_slope"].mean()), 6
            ),
            "blocked_by_roughness_fraction": round(
                float(layers["blocked_by_roughness"].mean()), 6
            ),
            "blocked_by_step_fraction": round(
                float(layers["blocked_by_step"].mean()), 6
            ),
            "collision_boundary_density": round(candidate.boundary_density, 6),
            "navigable_fraction": round(candidate.navigable_fraction, 6),
            "connected_components": len(candidate.components),
            "largest_component_fraction": round(
                candidate.largest_component_fraction, 6
            ),
            "largest_component_share": round(
                candidate.largest_component_share, 6
            ),
            "task_count": len(tasks),
            "canonical_reference_weighted_distance": canonical[
                "reference_weighted_distance"
            ],
            "generation_attempt": generation_attempt,
        },
    }


def _build_matched_group(
    *,
    matched_group_id: str,
    instance_index: int,
    family: str,
    base_seed: int,
    difficulties: Sequence[str],
    config: TerrainConfig,
    max_attempts: int,
    severity_samples: int,
    task_count: int,
) -> tuple[dict[str, dict], dict]:
    last_diagnostic = "no attempt completed"
    for attempt in range(max_attempts):
        realized_seed = base_seed + attempt * 104729
        base_elevation = generate_elevation(config, realized_seed, family)
        detail = _detail_field(realized_seed, config.size, family)
        candidate_lists: dict[str, list[TerrainCandidate]] = {}
        diagnostics = []
        for difficulty in difficulties:
            candidates, diagnostic = _rank_candidates(
                base_elevation=base_elevation,
                detail=detail,
                family=family,
                difficulty=difficulty,
                config=config,
                severity_samples=severity_samples,
            )
            candidate_lists[difficulty] = candidates
            diagnostics.append(diagnostic)
        if any(not candidates for candidates in candidate_lists.values()):
            last_diagnostic = "; ".join(diagnostics)
            continue

        combinations = _rank_matched_combinations(candidate_lists, difficulties)
        if not combinations:
            last_diagnostic = "difficulty candidates exist but are not monotonic"
            continue
        reference_difficulty = difficulties[-1]
        task_seed = realized_seed ^ 0x6A09E667
        for candidates in combinations[:12]:
            reference_candidate = candidates[reference_difficulty]
            try:
                common_tasks, _ = sample_start_goal_pairs(
                    reference_candidate.grid,
                    reference_candidate.layers["support_elevation"],
                    config,
                    count=task_count,
                    seed=task_seed,
                )
            except ValueError as error:
                last_diagnostic = str(error)
                continue
            if not _tasks_are_connected(common_tasks, candidates):
                last_diagnostic = "sampled tasks are not connected in every difficulty"
                continue

            payloads = {}
            for difficulty, candidate in candidates.items():
                instance_id = f"{matched_group_id}_{difficulty}"
                payloads[difficulty] = _serialize_payload(
                    instance_id=instance_id,
                    matched_group_id=matched_group_id,
                    instance_index=instance_index,
                    family=family,
                    difficulty=difficulty,
                    base_seed=base_seed,
                    realized_seed=realized_seed,
                    generation_attempt=attempt + 1,
                    task_seed=task_seed,
                    candidate=candidate,
                    common_tasks=common_tasks,
                    reference_difficulty=reference_difficulty,
                    config=config,
                )
            shared_tasks = []
            for task in common_tasks:
                task_index = int(task["task_index"])
                shared_tasks.append(
                    {
                        **task,
                        "matched_task_id": (
                            f"{matched_group_id}_sg{task_index:02d}"
                        ),
                        "reference_distance_difficulty": reference_difficulty,
                    }
                )
            task_payload = {
                "schema_version": "1.0-preview",
                "matched_group_id": matched_group_id,
                "family": family,
                "instance_index": instance_index,
                "base_seed": base_seed,
                "realized_seed": realized_seed,
                "task_seed": task_seed,
                "reference_difficulty": reference_difficulty,
                "tasks": shared_tasks,
            }
            return payloads, task_payload
    raise RuntimeError(
        f"could not create matched group {matched_group_id} after "
        f"{max_attempts} attempts: {last_diagnostic}"
    )
