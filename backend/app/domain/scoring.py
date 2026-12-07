"""The decision: which hospital gets this patient to the right care soonest.

Every hospital gets a score in minutes:

    time to care = travel + wait on arrival + transfer risk

    travel         minutes by the fastest route in current traffic
    wait           expected minutes from arrival to a treatment bay, at the load
                   forecast for the moment the ambulance arrives
    transfer risk  for each thing the patient might need that the hospital might not
                   be able to give: chance it is needed x chance it is unavailable
                   x minutes a transfer to another hospital would cost

The hospital with the lowest total is recommended. Hospitals that lack something the
patient certainly needs are ruled out: they are still scored, so that the reason can be
shown, but they are never chosen while a suitable hospital exists.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from app.core.params import WorldParams
from app.domain.models import Hospital, HospitalStatus, er_load, icu_free
from app.domain.requirements import ICU_BED, Needs

# Share of the waiting queue that is seen before a new patient of each acuity level.
# Urgent patients go to the front, so almost nobody is ahead of them.
QUEUE_SHARE_AHEAD = (0.0, 0.05, 0.35, 0.80, 1.0)

# Used when no other hospital could take a transfer: a long, but finite, penalty.
NO_ALTERNATIVE_MINUTES = 120.0

NOT_ACCEPTING = "not_accepting"


@dataclass(frozen=True)
class HospitalView:
    """What the system knows about one hospital at the moment of the decision."""

    hospital: Hospital
    status: HospitalStatus  # last reported status; may be several minutes old
    travel_min: float  # from the ambulance to this hospital, now
    load_at_arrival: float  # forecast emergency-department load on arrival
    inbound_icu: int = 0  # ambulances already heading there that need an ICU bed


@dataclass(frozen=True)
class Risk:
    capability: str
    need_chance: float
    unavailable_chance: float
    transfer_min: float

    @property
    def expected_min(self) -> float:
        return self.need_chance * self.unavailable_chance * self.transfer_min


@dataclass(frozen=True)
class Candidate:
    hospital_id: str
    feasible: bool
    excluded_because: tuple[str, ...]  # capability keys, or NOT_ACCEPTING
    travel_min: float
    wait_min: float
    risk_min: float
    total_min: float
    current_load: float
    load_at_arrival: float
    icu_free: int
    risks: tuple[Risk, ...] = ()


@dataclass(frozen=True)
class Recommendation:
    chosen: Candidate
    candidates: tuple[Candidate, ...]  # best first; ruled-out hospitals last
    nearest_id: str  # the closest hospital that is accepting ambulances
    fallback: bool  # True when no hospital met every requirement
    # Expected minutes to the right care had the ambulance simply gone to the nearest
    # hospital. If that hospital cannot treat the patient, this includes the transfer.
    nearest_care_min: float = 0.0

    @property
    def minutes_saved(self) -> float:
        """How much sooner the recommended hospital gets the patient to care."""
        return max(0.0, self.nearest_care_min - self.chosen.total_min)

    def candidate(self, hospital_id: str) -> Candidate | None:
        return next((c for c in self.candidates if c.hospital_id == hospital_id), None)


def expected_wait(load: float, bays: int, acuity: int, mean_treatment_min: float) -> float:
    """Expected minutes from arrival until a treatment bay is free for this patient."""
    if load < 1.0:
        return 0.0
    waiting = (load - 1.0) * bays
    ahead = waiting * QUEUE_SHARE_AHEAD[acuity - 1]
    minutes_per_free_bay = mean_treatment_min / bays
    return (ahead + 1.0) * minutes_per_free_bay


def poisson_at_least(count: int, mean: float) -> float:
    """Chance that a Poisson count with this mean is at least `count`."""
    if count <= 0:
        return 1.0
    if mean <= 0:
        return 0.0
    term = math.exp(-mean)
    below = term
    for k in range(1, count):
        term *= mean / k
        below += term
    return max(0.0, 1.0 - below)


def icu_unavailable_chance(
    free_beds: int, inbound: int, minutes: float, admissions_per_minute: float
) -> float:
    """Chance that no ICU bed is left by the time the ambulance arrives.

    Beds already promised to other inbound ambulances are counted as taken. The rest
    can be taken by the hospital's own admissions, which arrive at random.
    """
    spare = free_beds - inbound
    return poisson_at_least(spare, admissions_per_minute * max(0.0, minutes))


def _has(view: HospitalView, capability: str) -> bool:
    """Whether the hospital could provide this, as far as we know right now."""
    if not view.status.accepting:
        return False
    if capability == ICU_BED:
        return icu_free(view.status, view.hospital) - view.inbound_icu > 0
    return capability in view.hospital.capabilities


def _transfer_minutes(
    origin: HospitalView,
    capability: str,
    views: Sequence[HospitalView],
    between: Callable[[str, str], float],
    delay: float,
) -> float:
    """Minutes lost if the patient has to be moved from `origin` to get `capability`."""
    alternatives = [
        between(origin.hospital.id, other.hospital.id)
        for other in views
        if other.hospital.id != origin.hospital.id and _has(other, capability)
    ]
    return delay + (min(alternatives) if alternatives else NO_ALTERNATIVE_MINUTES)


def _score(
    view: HospitalView,
    needs: Needs,
    acuity: int,
    now: int,
    views: Sequence[HospitalView],
    between: Callable[[str, str], float],
    params: WorldParams,
) -> Candidate:
    hospital, status = view.hospital, view.status
    free = icu_free(status, hospital)

    excluded: list[str] = []
    if not status.accepting:
        excluded.append(NOT_ACCEPTING)
    excluded.extend(sorted(c for c in needs.required - {ICU_BED} if c not in hospital.capabilities))
    if ICU_BED in needs.required and free - view.inbound_icu <= 0:
        excluded.append(ICU_BED)

    status_age = max(0, now - status.minute)
    bed_gone = icu_unavailable_chance(
        free,
        view.inbound_icu,
        view.travel_min + status_age,
        hospital.icu_admissions_per_minute(params.icu.mean_stay_minutes),
    )

    wanted = [(c, 1.0) for c in sorted(needs.required)] + list(needs.possible)
    risks: list[Risk] = []
    for capability, need_chance in wanted:
        if capability == ICU_BED:
            unavailable = bed_gone
        else:
            unavailable = 0.0 if capability in hospital.capabilities else 1.0
        if unavailable <= 0.0:
            continue
        cost = _transfer_minutes(view, capability, views, between, params.transfer.delay_minutes)
        risks.append(Risk(capability, need_chance, unavailable, cost))

    mean_treatment = params.treatment.mean_minutes(params.arrivals.walkin_acuity_mix)
    wait = expected_wait(view.load_at_arrival, hospital.er_bays, acuity, mean_treatment)
    risk_min = sum(r.expected_min for r in risks)
    return Candidate(
        hospital_id=hospital.id,
        feasible=not excluded,
        excluded_because=tuple(excluded),
        travel_min=view.travel_min,
        wait_min=wait,
        risk_min=risk_min,
        total_min=view.travel_min + wait + risk_min,
        current_load=er_load(status, hospital),
        load_at_arrival=view.load_at_arrival,
        icu_free=free,
        risks=tuple(risks),
    )


def nearest_accepting(views: Sequence[HospitalView]) -> HospitalView:
    """The closest hospital taking ambulances, or simply the closest if none are."""
    accepting = [v for v in views if v.status.accepting]
    return min(accepting or views, key=lambda v: (v.travel_min, v.hospital.id))


def recommend(
    needs: Needs,
    acuity: int,
    views: Sequence[HospitalView],
    between: Callable[[str, str], float],
    params: WorldParams,
    now: int,
) -> Recommendation:
    """Score every hospital and pick the one with the shortest expected time to care.

    `between(a, b)` returns the travel minutes from hospital a to hospital b.
    """
    if not views:
        raise ValueError("cannot recommend a hospital: no hospitals were given")

    scored = [_score(v, needs, acuity, now, views, between, params) for v in views]
    feasible = sorted((c for c in scored if c.feasible), key=lambda c: (c.total_min, c.travel_min))
    ruled_out = sorted((c for c in scored if not c.feasible), key=lambda c: c.travel_min)
    nearest_id = nearest_accepting(views).hospital.id

    if feasible:
        chosen, fallback = feasible[0], False
    else:
        # Nothing meets the requirements: go to the closest hospital still accepting.
        chosen = next(c for c in scored if c.hospital_id == nearest_id)
        fallback = True
        ruled_out = [chosen] + [c for c in ruled_out if c.hospital_id != nearest_id]

    return Recommendation(
        chosen=chosen,
        candidates=tuple(feasible + ruled_out),
        nearest_id=nearest_id,
        fallback=fallback,
        nearest_care_min=_nearest_care_minutes(scored, feasible, nearest_id, between, params),
    )


def _nearest_care_minutes(
    scored: Sequence[Candidate],
    feasible: Sequence[Candidate],
    nearest_id: str,
    between: Callable[[str, str], float],
    params: WorldParams,
) -> float:
    """Expected time to the right care via the nearest hospital.

    If the nearest hospital can treat the patient this is just its score. If it cannot,
    the patient is driven there, found to need a transfer, and moved on to the suitable
    hospital that is quickest to reach from it.
    """
    nearest = next(c for c in scored if c.hospital_id == nearest_id)
    if nearest.feasible or not feasible:
        return nearest.total_min
    onward = min(between(nearest_id, c.hospital_id) + c.wait_min for c in feasible)
    return nearest.travel_min + params.transfer.delay_minutes + onward
