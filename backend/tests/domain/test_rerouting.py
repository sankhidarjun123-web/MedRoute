from __future__ import annotations

from app.core.params import DecisionParams
from app.domain.rerouting import (
    HOLD_SAME,
    HOLD_SMALL_GAIN,
    HOLD_TOO_CLOSE,
    SWITCH_BETTER,
    SWITCH_INFEASIBLE,
    decide_reroute,
    switch_threshold,
)
from app.domain.scoring import Candidate

RULES = DecisionParams(
    info_delay_minutes=10,
    reroute_min_gain_minutes=3,
    reroute_gain_fraction=0.15,
    no_switch_zone_minutes=3,
    reevaluate_every_minutes=2,
)


def candidate(hospital_id: str, travel: float, total: float, feasible: bool = True) -> Candidate:
    return Candidate(
        hospital_id=hospital_id,
        feasible=feasible,
        excluded_because=() if feasible else ("cath_lab",),
        travel_min=travel,
        wait_min=total - travel,
        risk_min=0.0,
        total_min=total,
        current_load=0.5,
        load_at_arrival=0.5,
        icu_free=3,
    )


def test_threshold_is_the_larger_of_the_two_rules() -> None:
    assert switch_threshold(10, RULES) == 3  # 15% of 10 is only 1.5
    assert switch_threshold(40, RULES) == 6  # 15% of 40


def test_no_switch_when_already_heading_to_the_best() -> None:
    same = candidate("A", 10, 20)
    assert decide_reroute(same, same, RULES).reason == HOLD_SAME


def test_switch_when_the_destination_can_no_longer_treat_the_patient() -> None:
    decision = decide_reroute(candidate("A", 1, 5, feasible=False), candidate("B", 12, 25), RULES)
    assert decision.switch
    assert decision.reason == SWITCH_INFEASIBLE


def test_switch_for_a_clear_gain() -> None:
    decision = decide_reroute(candidate("A", 10, 60), candidate("B", 14, 30), RULES)
    assert decision.switch
    assert decision.reason == SWITCH_BETTER
    assert decision.gain_min == 30


def test_hold_when_the_gain_is_marginal() -> None:
    decision = decide_reroute(candidate("A", 10, 32), candidate("B", 14, 30), RULES)
    assert not decision.switch
    assert decision.reason == HOLD_SMALL_GAIN


def test_gain_exactly_at_the_threshold_does_not_switch() -> None:
    decision = decide_reroute(candidate("A", 10, 33), candidate("B", 14, 30), RULES)
    assert not decision.switch


def test_hold_when_nearly_there_even_for_a_big_gain() -> None:
    decision = decide_reroute(candidate("A", 2, 80), candidate("B", 14, 30), RULES)
    assert not decision.switch
    assert decision.reason == HOLD_TOO_CLOSE


def test_still_switch_when_nearly_there_if_the_destination_cannot_treat() -> None:
    decision = decide_reroute(candidate("A", 2, 80, feasible=False), candidate("B", 14, 30), RULES)
    assert decision.switch


def test_no_switch_between_two_unsuitable_hospitals() -> None:
    decision = decide_reroute(
        candidate("A", 5, 10, feasible=False), candidate("B", 3, 8, feasible=False), RULES
    )
    assert not decision.switch


def test_longer_remaining_drive_needs_a_bigger_gain() -> None:
    gain_of_five = (candidate("A", 40, 55), candidate("B", 44, 50))
    assert not decide_reroute(*gain_of_five, RULES).switch  # threshold is 6 minutes here
    assert decide_reroute(candidate("A", 10, 55), candidate("B", 14, 50), RULES).switch
