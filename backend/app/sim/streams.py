"""Everything random about a simulated stretch of time, drawn up front.

Walk-in patients, ICU admissions and ambulance calls are all generated before the
simulation starts, from a seed. This has two benefits:

1. The same seed always replays exactly the same days.
2. Different hospital-selection policies can be compared on the *identical* stream of
   emergencies, so any difference in outcome is caused by the policy, not by luck.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field

import numpy as np

from app.core.params import HOURS_PER_DAY, MINUTES_PER_DAY, WorldParams
from app.domain.models import Category, Hospital
from app.domain.requirements import RequirementTable
from app.routing.graph import RoadGraph

MIN_TREATMENT_MINUTES = 5
WALKIN_STREAM, ICU_STREAM, EMERGENCY_STREAM, SURGE_STREAM, WARM_START_STREAM = range(5)


@dataclass(frozen=True)
class Emergency:
    """One ambulance call. `actual_needs` is what the patient truly turns out to need;
    the decision logic never sees it."""

    id: int
    minute: int
    node: int
    category: Category
    acuity: int
    treatment_min: int
    icu_stay_min: int
    actual_needs: frozenset[str]


@dataclass(frozen=True)
class Closure:
    """A hospital that stops accepting ambulances for a while."""

    hospital_id: str
    start_minute: int
    end_minute: int


@dataclass(frozen=True)
class MassCasualty:
    """A major incident: many casualties from one place in a short time."""

    start_minute: int
    duration_minutes: int
    casualties: int
    lat: float
    lon: float
    radius_m: float
    walkin_multiplier: float = 1.8  # extra walking wounded at the nearest hospitals
    walkin_hours: float = 3.0
    hospitals_affected: int = 3


@dataclass(frozen=True)
class Scenario:
    name: str
    label: str
    demand_factor: float = 1.0
    closures: tuple[Closure, ...] = ()
    mass_casualty: MassCasualty | None = None


@dataclass(frozen=True, eq=False)
class Streams:
    minutes: int
    walkin_counts: np.ndarray  # [hospital, minute]
    walkin_acuity: tuple[np.ndarray, ...]  # per hospital, in arrival order
    walkin_treatment: tuple[np.ndarray, ...]
    icu_counts: np.ndarray  # [hospital, minute] the ICU's own admissions
    icu_stays: tuple[np.ndarray, ...]
    emergencies: tuple[Emergency, ...]
    closures: tuple[Closure, ...] = ()
    seed: int = 0
    warm_start_seed: Sequence[int] = field(default_factory=tuple)


def _rng(seed: int, stream: int) -> np.random.Generator:
    return np.random.default_rng(np.random.SeedSequence([seed, stream]))


def demand_by_minute(minutes: int, params: WorldParams) -> np.ndarray:
    """Relative demand for each simulation minute. Day 0 is a Monday. Averages near 1."""
    profile = np.array(params.arrivals.hourly_profile)
    profile = profile / profile.mean()
    weekday = np.array(params.arrivals.weekday_factor)
    weekday = weekday / weekday.mean()
    minute = np.arange(minutes)
    hour = (minute // 60) % HOURS_PER_DAY
    day = (minute // MINUTES_PER_DAY) % 7
    return profile[hour] * weekday[day]


def treatment_minutes(
    rng: np.random.Generator, acuity: np.ndarray, params: WorldParams
) -> np.ndarray:
    """Draw a treatment time for each patient: log-normal around the mean for their acuity."""
    mean = np.array(params.treatment.mean_minutes_by_acuity)[acuity - 1]
    sigma2 = np.log(1.0 + params.treatment.variation**2)
    drawn = rng.lognormal(np.log(mean) - sigma2 / 2.0, np.sqrt(sigma2))
    return np.maximum(MIN_TREATMENT_MINUTES, np.rint(drawn)).astype(np.int32)


def _draw_acuity(rng: np.random.Generator, count: int, mix: Sequence[float]) -> np.ndarray:
    return rng.choice(np.arange(1, 6), size=count, p=np.array(mix))


def _walkins(
    hospitals: Sequence[Hospital],
    graph: RoadGraph,
    demand: np.ndarray,
    params: WorldParams,
    scenario: Scenario,
    seed: int,
) -> tuple[np.ndarray, tuple[np.ndarray, ...], tuple[np.ndarray, ...]]:
    rng = _rng(seed, WALKIN_STREAM)
    base = np.array([h.daily_walkins / MINUTES_PER_DAY for h in hospitals])
    rate = base[:, None] * demand[None, :] * scenario.demand_factor

    event = scenario.mass_casualty
    if event is not None:
        event_node = graph.nearest_node(event.lat, event.lon)
        nearest = sorted(
            range(len(hospitals)), key=lambda i: graph.distance_m(hospitals[i].node, event_node)
        )[: event.hospitals_affected]
        end = min(len(demand), event.start_minute + int(event.walkin_hours * 60))
        rate[nearest, event.start_minute : end] *= event.walkin_multiplier

    counts = rng.poisson(rate).astype(np.int16)
    acuity, treatment = [], []
    for row in counts:
        levels = _draw_acuity(rng, int(row.sum()), params.arrivals.walkin_acuity_mix)
        acuity.append(levels.astype(np.int8))
        treatment.append(treatment_minutes(rng, levels, params))
    return counts, tuple(acuity), tuple(treatment)


def _icu_admissions(
    hospitals: Sequence[Hospital], minutes: int, params: WorldParams, seed: int
) -> tuple[np.ndarray, tuple[np.ndarray, ...]]:
    rng = _rng(seed, ICU_STREAM)
    stay = params.icu.mean_stay_minutes
    # Only the hospital's own admissions are generated here; the rest of its ICU
    # patients arrive during the simulation, by ambulance.
    share = params.icu.own_admissions_share
    rate = np.array([h.icu_admissions_per_minute(stay) * share for h in hospitals])
    counts = rng.poisson(np.repeat(rate[:, None], minutes, axis=1)).astype(np.int16)
    stays = tuple(
        np.maximum(60, rng.exponential(stay, size=int(row.sum()))).astype(np.int32)
        for row in counts
    )
    return counts, stays


def _make_emergency(
    rng: np.random.Generator,
    identifier: int,
    minute: int,
    node: int,
    category: Category,
    acuity: int,
    params: WorldParams,
    table: RequirementTable,
) -> Emergency:
    needs = table.needs_for(category, acuity)
    extra = {capability for capability, chance in needs.possible if rng.random() < chance}
    return Emergency(
        id=identifier,
        minute=minute,
        node=node,
        category=category,
        acuity=acuity,
        treatment_min=int(treatment_minutes(rng, np.array([acuity]), params)[0]),
        icu_stay_min=int(max(60, rng.exponential(params.icu.mean_stay_minutes))),
        actual_needs=frozenset(needs.required | extra),
    )


def _emergencies(
    hospitals: Sequence[Hospital],
    graph: RoadGraph,
    demand: np.ndarray,
    params: WorldParams,
    table: RequirementTable,
    scenario: Scenario,
    seed: int,
) -> tuple[Emergency, ...]:
    rng = _rng(seed, EMERGENCY_STREAM)
    share = params.arrivals.ambulance_share
    walkins_per_minute = sum(h.daily_walkins for h in hospitals) / MINUTES_PER_DAY
    rate = share / (1.0 - share) * walkins_per_minute * demand * scenario.demand_factor
    counts = rng.poisson(rate)

    categories = [Category(name) for name in params.arrivals.category_mix]
    category_p = np.array(list(params.arrivals.category_mix.values()))
    calls: list[tuple[int, int, Category, int]] = []
    for minute in np.nonzero(counts)[0]:
        for _ in range(int(counts[minute])):
            calls.append(
                (
                    int(minute),
                    int(rng.integers(graph.node_count)),
                    categories[int(rng.choice(len(categories), p=category_p))],
                    int(_draw_acuity(rng, 1, params.arrivals.ambulance_acuity_mix)[0]),
                )
            )

    event = scenario.mass_casualty
    if event is not None:
        surge_rng = _rng(seed, SURGE_STREAM)
        nearby = np.nonzero(_nodes_within(graph, event.lat, event.lon, event.radius_m))[0]
        for _ in range(event.casualties):
            calls.append(
                (
                    event.start_minute + int(surge_rng.integers(event.duration_minutes)),
                    int(surge_rng.choice(nearby)),
                    Category.BURN if surge_rng.random() < 0.15 else Category.TRAUMA,
                    int(surge_rng.choice([1, 2, 3, 4], p=[0.15, 0.35, 0.35, 0.15])),
                )
            )

    calls = [c for c in calls if c[0] < len(demand)]
    calls.sort(key=lambda c: c[0])
    return tuple(
        _make_emergency(rng, identifier, minute, node, category, acuity, params, table)
        for identifier, (minute, node, category, acuity) in enumerate(calls)
    )


def _nodes_within(graph: RoadGraph, lat: float, lon: float, radius_m: float) -> np.ndarray:
    centre = graph.to_metres(lat, lon)[0]
    nodes = graph.to_metres(graph.lat, graph.lon)
    inside = np.hypot(nodes[:, 0] - centre[0], nodes[:, 1] - centre[1]) <= radius_m
    if not inside.any():
        inside[graph.nearest_node(lat, lon)] = True
    return inside


def generate_streams(
    hospitals: Sequence[Hospital],
    graph: RoadGraph,
    params: WorldParams,
    table: RequirementTable,
    seed: int,
    minutes: int,
    scenario: Scenario | None = None,
) -> Streams:
    """Draw every random event for `minutes` of simulated time."""
    if minutes <= 0:
        raise ValueError("minutes must be positive")
    scenario = scenario or Scenario(name="normal", label="Normal day")
    demand = demand_by_minute(minutes, params)
    walkin_counts, walkin_acuity, walkin_treatment = _walkins(
        hospitals, graph, demand, params, scenario, seed
    )
    icu_counts, icu_stays = _icu_admissions(hospitals, minutes, params, seed)
    return Streams(
        minutes=minutes,
        walkin_counts=walkin_counts,
        walkin_acuity=walkin_acuity,
        walkin_treatment=walkin_treatment,
        icu_counts=icu_counts,
        icu_stays=icu_stays,
        emergencies=_emergencies(hospitals, graph, demand, params, table, scenario, seed),
        closures=scenario.closures,
        seed=seed,
        warm_start_seed=(seed, WARM_START_STREAM),
    )
