"""When should an ambulance that is already moving change its destination?

Not every time another hospital looks slightly better. Without a threshold the
recommendation flips back and forth between two near-equal hospitals. The rule:

1. If the current hospital can no longer take the patient, switch. That includes a
   hospital that has stopped accepting ambulances, even when no other hospital has
   everything the patient needs: an open door beats a closed one.
2. Otherwise, in the last few minutes before arrival, never switch.
3. Otherwise switch only if the gain beats the larger of a fixed number of minutes
   and a fraction of the remaining drive.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.core.params import DecisionParams
from app.domain.scoring import NOT_ACCEPTING, Candidate

SWITCH_INFEASIBLE = "current_cannot_treat"
SWITCH_BETTER = "better_option"
HOLD_SAME = "already_best"
HOLD_NO_BETTER = "no_suitable_alternative"
HOLD_TOO_CLOSE = "too_close_to_arrival"
HOLD_SMALL_GAIN = "gain_too_small"


@dataclass(frozen=True)
class RerouteDecision:
    switch: bool
    reason: str
    gain_min: float = 0.0
    threshold_min: float = 0.0


def switch_threshold(remaining_travel_min: float, params: DecisionParams) -> float:
    return max(
        params.reroute_min_gain_minutes,
        params.reroute_gain_fraction * remaining_travel_min,
    )


def decide_reroute(current: Candidate, best: Candidate, params: DecisionParams) -> RerouteDecision:
    """`current` is the present destination re-scored from where the ambulance is now."""
    if best.hospital_id == current.hospital_id:
        return RerouteDecision(False, HOLD_SAME)
    if not current.feasible and best.feasible:
        return RerouteDecision(True, SWITCH_INFEASIBLE)
    current_closed = NOT_ACCEPTING in current.excluded_because
    best_closed = NOT_ACCEPTING in best.excluded_because
    if current_closed and not best_closed:
        return RerouteDecision(True, SWITCH_INFEASIBLE)
    if not best.feasible:
        # Neither has everything the patient needs; changing course would gain nothing.
        return RerouteDecision(False, HOLD_NO_BETTER)

    gain = current.total_min - best.total_min
    threshold = switch_threshold(current.travel_min, params)
    if current.travel_min <= params.no_switch_zone_minutes:
        return RerouteDecision(False, HOLD_TOO_CLOSE, gain, threshold)
    if gain > threshold:
        return RerouteDecision(True, SWITCH_BETTER, gain, threshold)
    return RerouteDecision(False, HOLD_SMALL_GAIN, gain, threshold)
