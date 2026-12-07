from __future__ import annotations

import math

import pytest

from app.core.params import WorldParams
from app.domain.models import Category
from app.domain.requirements import ICU_BED, Needs, RequirementTable
from app.domain.scoring import (
    NO_ALTERNATIVE_MINUTES,
    NOT_ACCEPTING,
    expected_wait,
    icu_unavailable_chance,
    poisson_at_least,
    recommend,
)
from tests.conftest import make_hospital, make_view

NOTHING = Needs(required=frozenset(), possible=())


def flat_between(minutes: float = 10.0):
    return lambda a, b: minutes


# ------------------------------------------------------------------ waiting


def test_no_wait_while_a_bay_is_free() -> None:
    assert expected_wait(load=0.95, bays=20, acuity=5, mean_treatment_min=120) == 0.0


def test_wait_grows_with_load() -> None:
    waits = [expected_wait(load, 20, 4, 120) for load in (1.0, 1.5, 2.0, 3.0)]
    assert waits == sorted(waits)
    assert waits[0] > 0


def test_urgent_patients_wait_less_than_minor_ones() -> None:
    waits = [expected_wait(2.0, 20, acuity, 120) for acuity in (1, 2, 3, 4, 5)]
    assert waits == sorted(waits)
    assert waits[0] == pytest.approx(120 / 20)  # only until the next bay frees up


def test_wait_is_worked_out_as_documented() -> None:
    # 20 bays, load 2.0 -> 20 people waiting. A least-urgent patient is behind all of them,
    # and a bay frees up every 120 / 20 = 6 minutes: (20 + 1) x 6 = 126 minutes.
    assert expected_wait(2.0, 20, 5, 120) == pytest.approx(126.0)


# ----------------------------------------------------------------- ICU risk


def test_poisson_tail_known_values() -> None:
    assert poisson_at_least(0, 3.0) == 1.0
    assert poisson_at_least(2, 0.0) == 0.0
    assert poisson_at_least(1, 1.0) == pytest.approx(1 - math.exp(-1))
    assert poisson_at_least(2, 1.0) == pytest.approx(1 - 2 * math.exp(-1))


def test_no_spare_bed_means_certainly_unavailable() -> None:
    assert (
        icu_unavailable_chance(free_beds=2, inbound=2, minutes=10, admissions_per_minute=0.01)
        == 1.0
    )
    assert (
        icu_unavailable_chance(free_beds=0, inbound=0, minutes=10, admissions_per_minute=0.01)
        == 1.0
    )


def test_bed_risk_rises_with_travel_time_and_falls_with_spare_beds() -> None:
    near = icu_unavailable_chance(1, 0, 5, 0.01)
    far = icu_unavailable_chance(1, 0, 40, 0.01)
    roomy = icu_unavailable_chance(5, 0, 40, 0.01)
    assert 0 < near < far < 1
    assert roomy < near


# ------------------------------------------------------------- the decision


def test_proposal_example_critical_patient(params: WorldParams, table: RequirementTable) -> None:
    """Hospital A is nearer but has no ICU bed and is 95% full. Hospital B is further,
    has 5 free ICU beds and is 48% full. A patient who needs intensive care goes to B."""
    a = make_hospital("A", icu_beds=10)
    b = make_hospital("B", icu_beds=10)
    views = [
        make_view(a, 6, load=0.95, icu_occupied=10),
        make_view(b, 10, load=0.48, icu_occupied=5),
    ]
    needs = table.needs_for(Category.RESPIRATORY, 1)

    result = recommend(needs, 1, views, flat_between(), params, now=0)

    assert result.chosen.hospital_id == "B"
    assert result.nearest_id == "A"
    assert not result.fallback
    ruled_out = result.candidate("A")
    assert ruled_out is not None and not ruled_out.feasible
    assert ruled_out.excluded_because == (ICU_BED,)


def test_proposal_example_moderate_patient(params: WorldParams) -> None:
    """With nothing ruling A out, B still wins because A's queue costs more than B's drive."""
    views = [
        make_view(make_hospital("A"), 6, load=3.0),
        make_view(make_hospital("B"), 10, load=0.48),
    ]

    result = recommend(NOTHING, 4, views, flat_between(), params, now=0)

    a, b = result.candidate("A"), result.candidate("B")
    assert a is not None and b is not None
    assert result.chosen.hospital_id == "B"
    assert a.feasible and a.wait_min > 60
    assert b.wait_min == 0
    assert b.total_min == pytest.approx(10)
    assert a.total_min == pytest.approx(a.travel_min + a.wait_min + a.risk_min)


def test_nearest_wins_when_everything_else_is_equal(params: WorldParams) -> None:
    views = [make_view(make_hospital("A"), 12), make_view(make_hospital("B"), 7)]
    result = recommend(NOTHING, 3, views, flat_between(), params, now=0)
    assert result.chosen.hospital_id == "B"
    assert [c.hospital_id for c in result.candidates] == ["B", "A"]


def test_missing_required_capability_rules_a_hospital_out(params: WorldParams) -> None:
    needs = Needs(required=frozenset({"cath_lab"}), possible=())
    views = [make_view(make_hospital("A"), 3), make_view(make_hospital("B", {"cath_lab"}), 15)]
    result = recommend(needs, 2, views, flat_between(), params, now=0)
    assert result.chosen.hospital_id == "B"
    assert result.candidates[-1].excluded_because == ("cath_lab",)


def test_hospital_not_accepting_is_ruled_out(params: WorldParams) -> None:
    views = [make_view(make_hospital("A"), 3, accepting=False), make_view(make_hospital("B"), 15)]
    result = recommend(NOTHING, 3, views, flat_between(), params, now=0)
    assert result.chosen.hospital_id == "B"
    assert result.nearest_id == "B"
    closed = result.candidate("A")
    assert closed is not None and NOT_ACCEPTING in closed.excluded_because


def test_fallback_to_nearest_when_nothing_qualifies(params: WorldParams) -> None:
    needs = Needs(required=frozenset({"burn_unit"}), possible=())
    views = [make_view(make_hospital("A"), 9), make_view(make_hospital("B"), 4)]
    result = recommend(needs, 1, views, flat_between(), params, now=0)
    assert result.fallback
    assert result.chosen.hospital_id == "B"
    assert not result.chosen.feasible
    assert result.candidates[0].hospital_id == "B"


def test_possible_need_adds_expected_transfer_minutes(params: WorldParams) -> None:
    needs = Needs(required=frozenset(), possible=(("neurosurgery", 0.25),))
    lacking = make_view(make_hospital("A"), 5)
    equipped = make_view(make_hospital("B", {"neurosurgery"}), 30)
    result = recommend(needs, 3, [lacking, equipped], flat_between(20.0), params, now=0)

    a = result.candidate("A")
    assert a is not None
    transfer = params.transfer.delay_minutes + 20.0
    assert a.risk_min == pytest.approx(0.25 * transfer)
    assert a.risks[0].capability == "neurosurgery"
    assert result.candidate("B").risk_min == 0  # type: ignore[union-attr]
    assert result.chosen.hospital_id == "A"  # 5 + 12.5 expected minutes still beats 30


def test_transfer_with_no_alternative_uses_a_long_fixed_penalty(params: WorldParams) -> None:
    needs = Needs(required=frozenset(), possible=(("picu", 0.5),))
    views = [make_view(make_hospital("A"), 5), make_view(make_hospital("B"), 8)]
    result = recommend(needs, 3, views, flat_between(), params, now=0)
    expected = 0.5 * (params.transfer.delay_minutes + NO_ALTERNATIVE_MINUTES)
    assert result.chosen.risk_min == pytest.approx(expected)


def test_inbound_ambulances_count_against_free_icu_beds(
    params: WorldParams, table: RequirementTable
) -> None:
    needs = table.needs_for(Category.RESPIRATORY, 1)
    one_bed = make_hospital("A", icu_beds=10)
    views = [
        make_view(one_bed, 5, icu_occupied=9, inbound_icu=1),  # its only free bed is promised
        make_view(make_hospital("B", icu_beds=10), 20, icu_occupied=2),
    ]
    result = recommend(needs, 1, views, flat_between(), params, now=0)
    assert result.chosen.hospital_id == "B"


def test_older_status_reports_mean_more_bed_risk(
    params: WorldParams, table: RequirementTable
) -> None:
    needs = table.needs_for(Category.RESPIRATORY, 1)
    hospital = make_hospital("A", icu_beds=10)
    other = make_view(make_hospital("B", icu_beds=10), 25, icu_occupied=0)
    fresh = recommend(
        needs,
        1,
        [make_view(hospital, 10, icu_occupied=9, minute=100), other],
        flat_between(),
        params,
        now=100,
    )
    stale = recommend(
        needs,
        1,
        [make_view(hospital, 10, icu_occupied=9, minute=40), other],
        flat_between(),
        params,
        now=100,
    )
    assert stale.candidate("A").risk_min > fresh.candidate("A").risk_min  # type: ignore[union-attr]


def test_recommend_needs_at_least_one_hospital(params: WorldParams) -> None:
    with pytest.raises(ValueError, match="no hospitals"):
        recommend(NOTHING, 3, [], flat_between(), params, now=0)


# ------------------------------------------- what the nearest hospital would have cost


def test_no_saving_when_the_nearest_hospital_is_chosen(params: WorldParams) -> None:
    views = [make_view(make_hospital("A"), 12), make_view(make_hospital("B"), 7)]
    result = recommend(NOTHING, 3, views, flat_between(), params, now=0)
    assert result.nearest_id == result.chosen.hospital_id == "B"
    assert result.nearest_care_min == pytest.approx(result.chosen.total_min)
    assert result.minutes_saved == 0.0


def test_saving_against_a_nearer_but_busier_hospital(params: WorldParams) -> None:
    """The nearest hospital can treat the patient, only slower: the saving is the gap in totals."""
    views = [
        make_view(make_hospital("A"), 6, load=3.0),
        make_view(make_hospital("B"), 10, load=0.48),
    ]
    result = recommend(NOTHING, 4, views, flat_between(), params, now=0)
    nearest = result.candidate("A")
    assert nearest is not None and result.chosen.hospital_id == "B"
    assert result.nearest_care_min == pytest.approx(nearest.total_min)
    assert result.minutes_saved == pytest.approx(nearest.total_min - result.chosen.total_min)
    assert result.minutes_saved > 60


def test_nearest_hospital_that_cannot_treat_costs_a_transfer(params: WorldParams) -> None:
    """Drive to the nearest (3), discover it cannot help (the transfer delay), then drive on
    to the hospital that can (8 between them), where there is no queue."""
    needs = Needs(required=frozenset({"cath_lab"}), possible=())
    views = [make_view(make_hospital("A"), 3), make_view(make_hospital("B", {"cath_lab"}), 15)]
    result = recommend(needs, 2, views, flat_between(8.0), params, now=0)
    assert result.chosen.hospital_id == "B" and result.nearest_id == "A"
    assert result.nearest_care_min == pytest.approx(3 + params.transfer.delay_minutes + 8)
    assert result.minutes_saved == pytest.approx(3 + params.transfer.delay_minutes + 8 - 15)


def test_transfer_from_the_nearest_goes_to_the_quickest_suitable_hospital(
    params: WorldParams,
) -> None:
    needs = Needs(required=frozenset({"cath_lab"}), possible=())
    views = [
        make_view(make_hospital("A"), 3),
        make_view(make_hospital("B", {"cath_lab"}), 15),
        make_view(make_hospital("C", {"cath_lab"}), 20),
    ]
    minutes = {("A", "B"): 25.0, ("A", "C"): 9.0}
    result = recommend(needs, 2, views, lambda a, b: minutes.get((a, b), 30.0), params, now=0)
    assert result.nearest_care_min == pytest.approx(3 + params.transfer.delay_minutes + 9)


def test_saving_is_never_negative_and_is_zero_in_a_fallback(params: WorldParams) -> None:
    """When nowhere meets the requirements the ambulance goes to the nearest anyway."""
    needs = Needs(required=frozenset({"cath_lab"}), possible=())
    views = [make_view(make_hospital("A"), 3), make_view(make_hospital("B"), 15)]
    result = recommend(needs, 2, views, flat_between(), params, now=0)
    assert result.fallback and result.chosen.hospital_id == "A"
    assert result.minutes_saved == 0.0
