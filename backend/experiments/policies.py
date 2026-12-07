"""The hospital-selection policies the experiments compare.

nearest           the closest hospital (what a navigation app would say)
nearest_capable   the closest hospital that has everything the patient needs
medroute_current  lowest expected time to care, trusting the last reported load
medroute_seasonal the same, with the simple seasonal forecast
medroute_xgb      the same, with the trained forecast
oracle            knows the real future load and the patient's real needs:
                  an upper bound that no real system can reach
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass

from app.core.params import WorldParams
from app.domain.requirements import ICU_BED, Needs
from app.domain.scoring import HospitalView, Recommendation, nearest_accepting, recommend
from app.sim.streams import Emergency
from app.sim.world import World

NEAREST = "nearest"
NEAREST_CAPABLE = "nearest_capable"
MEDROUTE = "medroute"
ORACLE = "oracle"


@dataclass(frozen=True)
class Policy:
    name: str
    label: str
    kind: str
    forecaster: str = "persistence"
    reroute: bool = False


POLICIES = (
    Policy("nearest", "Nearest hospital", NEAREST),
    Policy("nearest_capable", "Nearest capable hospital", NEAREST_CAPABLE),
    Policy("medroute_current", "MedRoute, last-known load", MEDROUTE, "persistence", reroute=True),
    Policy("medroute_seasonal", "MedRoute, seasonal forecast", MEDROUTE, "seasonal", reroute=True),
    Policy("medroute_xgb", "MedRoute, ML forecast", MEDROUTE, "xgb", reroute=True),
    Policy("oracle", "Oracle (perfect foresight)", ORACLE),
)


def policy_named(name: str) -> Policy:
    for policy in POLICIES:
        if policy.name == name:
            return policy
    raise KeyError(f"unknown policy: {name}")


def nearest_capable_id(recommendation: Recommendation) -> str:
    """The closest hospital that passes the requirements filter."""
    feasible = [c for c in recommendation.candidates if c.feasible]
    if not feasible:
        return recommendation.chosen.hospital_id
    return min(feasible, key=lambda c: (c.travel_min, c.hospital_id)).hospital_id


def oracle_choice(
    emergency: Emergency,
    views: Sequence[HospitalView],
    between: Callable[[str, str], float],
    world: World,
    params: WorldParams,
    now: int,
) -> str:
    """Pick the hospital with the truly shortest time to care.

    Uses information no real system has: the patient's actual needs, each hospital's
    true current state, and the real future queue (replayed from the event streams).
    """
    index_of = {h.id: i for i, h in enumerate(world.hospitals)}
    static_needs = emergency.actual_needs - {ICU_BED}
    needs_bed = ICU_BED in emergency.actual_needs

    def can_treat(view: HospitalView) -> bool:
        true_now = world.status(index_of[view.hospital.id])
        bed_ok = not needs_bed or (
            view.hospital.icu_beds - true_now.icu_occupied - view.inbound_icu > 0
        )
        return true_now.accepting and static_needs <= view.hospital.capabilities and bed_ok

    def true_wait(view: HospitalView, arrival: float) -> float:
        if needs_bed:
            return 0.0  # straight to the ICU
        return world.foresee_wait(
            index_of[view.hospital.id], round(arrival), emergency.acuity, emergency.treatment_min
        )

    able = [v for v in views if can_treat(v)]

    def true_minutes(view: HospitalView) -> float:
        if can_treat(view):
            return view.travel_min + true_wait(view, now + view.travel_min)
        onward = [
            (between(view.hospital.id, other.hospital.id), other)
            for other in able
            if other.hospital.id != view.hospital.id
        ]
        if not onward:
            return float("inf")
        hop, target = min(onward, key=lambda pair: pair[0])
        arrival = view.travel_min + params.transfer.delay_minutes + hop
        return arrival + true_wait(target, now + arrival)

    accepting = [v for v in views if v.status.accepting] or list(views)
    best = min(accepting, key=lambda v: (true_minutes(v), v.travel_min, v.hospital.id))
    return best.hospital.id


def choose_hospital(
    policy: Policy,
    emergency: Emergency,
    needs: Needs,
    views: Sequence[HospitalView],
    between: Callable[[str, str], float],
    world: World,
    params: WorldParams,
    now: int,
) -> tuple[str, Recommendation]:
    """The hospital this policy sends the patient to, plus the full scoring."""
    recommendation = recommend(needs, emergency.acuity, views, between, params, now)
    if policy.kind == NEAREST:
        return nearest_accepting(views).hospital.id, recommendation
    if policy.kind == NEAREST_CAPABLE:
        return nearest_capable_id(recommendation), recommendation
    if policy.kind == ORACLE:
        return oracle_choice(emergency, views, between, world, params, now), recommendation
    return recommendation.chosen.hospital_id, recommendation
