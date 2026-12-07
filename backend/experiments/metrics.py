"""Turns patient outcomes into the numbers reported in the paper."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import asdict, dataclass

import numpy as np
from scipy import stats

from app.core.params import MINUTES_PER_DAY
from experiments.simulate import Simulation, measured, unfinished

CRITICAL_TARGET_MINUTES = 30.0

METRIC_LABELS = {
    "mean_time_to_care": "Mean time to care (min)",
    "p95_time_to_care": "95th percentile time to care (min)",
    "critical_within_target": "Time-critical patients in care within 30 min (%)",
    "transferred": "Patients needing a transfer (%)",
    "arrived_full": "Arrivals at a full emergency department (%)",
    "mean_transport": "Mean ambulance transport time (min)",
    "reroutes_per_100": "Reroutes per 100 patients",
    "load_imbalance": "Load imbalance across hospitals",
}
LOWER_IS_BETTER = {name: name != "critical_within_target" for name in METRIC_LABELS}


@dataclass(frozen=True)
class RunMetrics:
    cases: int
    mean_time_to_care: float
    p95_time_to_care: float
    critical_within_target: float
    transferred: float
    arrived_full: float
    mean_transport: float
    reroutes_per_100: float
    load_imbalance: float
    unfinished: int

    def as_dict(self) -> dict[str, float]:
        return asdict(self)


def _percent(flags: Sequence[bool]) -> float:
    return 100.0 * sum(flags) / len(flags) if flags else float("nan")


def load_imbalance(simulation: Simulation, warmup_days: int = 1) -> float:
    """How unevenly patients are spread: the spread (standard deviation) of each
    hospital's average load over the measured period. Zero means perfectly even."""
    start, end = warmup_days * MINUTES_PER_DAY, simulation.measure_until
    averages = [
        float(simulation.world.load_history(index)[start:end].mean())
        for index in range(len(simulation.city.hospitals))
    ]
    return float(np.std(averages))


def summarise(simulation: Simulation, warmup_days: int = 1) -> RunMetrics:
    counted = measured(simulation.outcomes, warmup_days)
    if not counted:
        raise ValueError("no measured outcomes: is the simulation shorter than the warm-up?")
    times = np.array([o.time_to_care for o in counted], dtype=float)
    critical = [o for o in counted if o.time_critical]
    return RunMetrics(
        cases=len(counted),
        mean_time_to_care=float(times.mean()),
        p95_time_to_care=float(np.percentile(times, 95)),
        critical_within_target=_percent(
            [o.time_to_care <= CRITICAL_TARGET_MINUTES for o in critical]  # type: ignore[operator]
        ),
        transferred=_percent([o.transfers > 0 for o in counted]),
        arrived_full=_percent([o.arrived_full for o in counted]),
        mean_transport=float(np.mean([o.transport_min for o in counted])),
        reroutes_per_100=100.0 * sum(o.reroutes for o in counted) / len(counted),
        load_imbalance=load_imbalance(simulation, warmup_days),
        unfinished=unfinished(simulation.outcomes, warmup_days),
    )


def mean_and_interval(values: Sequence[float]) -> dict[str, float]:
    """The mean of the values and the half-width of its 95% confidence interval."""
    clean = [v for v in values if not math.isnan(v)]
    if not clean:
        return {"mean": float("nan"), "ci95": float("nan"), "n": 0}
    mean = float(np.mean(clean))
    if len(clean) < 2:
        return {"mean": mean, "ci95": float("nan"), "n": len(clean)}
    half_width = float(stats.sem(clean) * stats.t.ppf(0.975, len(clean) - 1))
    return {"mean": mean, "ci95": half_width, "n": len(clean)}


def json_safe(value: object) -> object:
    """A copy with every NaN replaced by None, so the result is valid JSON.

    Python happily writes NaN into a JSON file; browsers then refuse to read it.
    """
    if isinstance(value, float) and math.isnan(value):
        return None
    if isinstance(value, dict):
        return {key: json_safe(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [json_safe(item) for item in value]
    return value


def aggregate(runs: Sequence[RunMetrics]) -> dict[str, dict[str, float]]:
    """Average every metric across seeds."""
    return {name: mean_and_interval([getattr(run, name) for run in runs]) for name in METRIC_LABELS}


def paired_difference(
    runs: Sequence[RunMetrics], baseline: Sequence[RunMetrics]
) -> dict[str, dict[str, float]]:
    """Seed-by-seed difference from a baseline policy (negative means lower than baseline).

    Every policy sees the same emergencies for a given seed, so comparing seed by seed
    removes most of the luck and gives a much tighter interval than comparing averages.
    """
    if len(runs) != len(baseline):
        raise ValueError("paired comparison needs the same seeds for both policies")
    return {
        name: mean_and_interval(
            [getattr(a, name) - getattr(b, name) for a, b in zip(runs, baseline, strict=True)]
        )
        for name in METRIC_LABELS
    }
