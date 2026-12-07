from __future__ import annotations

import pytest

from app.domain.models import Category, Consciousness, Patient, Vitals
from app.domain.triage import (
    acuity_from_news2,
    applicable_parts,
    apply_red_flags,
    early_warning_score,
    news2_parts,
    news2_score,
    red_flags,
    rule_assessment,
)

NORMAL = {"heart_rate": 75, "resp_rate": 16, "systolic_bp": 120, "spo2": 98, "temperature_c": 37.0}


def vitals(**changes: object) -> Vitals:
    return Vitals(**{**NORMAL, **changes})


def patient(category: Category = Category.GENERAL, **changes: object) -> Patient:
    return Patient(age=40, sex="F", category=category, vitals=vitals(**changes))


def test_normal_vitals_score_zero() -> None:
    assert news2_score(vitals()) == 0
    assert set(news2_parts(vitals()).values()) == {0}


@pytest.mark.parametrize(
    ("field", "value", "points"),
    [
        # Breathing rate bands: <=8, 9-11, 12-20, 21-24, >=25
        ("resp_rate", 8, 3),
        ("resp_rate", 9, 1),
        ("resp_rate", 11, 1),
        ("resp_rate", 12, 0),
        ("resp_rate", 20, 0),
        ("resp_rate", 21, 2),
        ("resp_rate", 24, 2),
        ("resp_rate", 25, 3),
        # Oxygen saturation bands: <=91, 92-93, 94-95, >=96
        ("spo2", 91, 3),
        ("spo2", 92, 2),
        ("spo2", 93, 2),
        ("spo2", 94, 1),
        ("spo2", 95, 1),
        ("spo2", 96, 0),
        # Systolic blood pressure bands: <=90, 91-100, 101-110, 111-219, >=220
        ("systolic_bp", 90, 3),
        ("systolic_bp", 91, 2),
        ("systolic_bp", 100, 2),
        ("systolic_bp", 101, 1),
        ("systolic_bp", 110, 1),
        ("systolic_bp", 111, 0),
        ("systolic_bp", 219, 0),
        ("systolic_bp", 220, 3),
        # Heart rate bands: <=40, 41-50, 51-90, 91-110, 111-130, >=131
        ("heart_rate", 40, 3),
        ("heart_rate", 41, 1),
        ("heart_rate", 50, 1),
        ("heart_rate", 51, 0),
        ("heart_rate", 90, 0),
        ("heart_rate", 91, 1),
        ("heart_rate", 110, 1),
        ("heart_rate", 111, 2),
        ("heart_rate", 130, 2),
        ("heart_rate", 131, 3),
        # Temperature bands: <=35.0, 35.1-36.0, 36.1-38.0, 38.1-39.0, >=39.1
        ("temperature_c", 35.0, 3),
        ("temperature_c", 35.1, 1),
        ("temperature_c", 36.0, 1),
        ("temperature_c", 36.1, 0),
        ("temperature_c", 38.0, 0),
        ("temperature_c", 38.1, 1),
        ("temperature_c", 39.0, 1),
        ("temperature_c", 39.1, 2),
    ],
)
def test_news2_band_boundaries(field: str, value: float, points: int) -> None:
    key = "temperature" if field == "temperature_c" else field
    assert news2_parts(vitals(**{field: value}))[key] == points


def test_oxygen_and_consciousness_points() -> None:
    assert news2_parts(vitals(on_oxygen=True))["oxygen"] == 2
    assert news2_parts(vitals(consciousness=Consciousness.CONFUSED))["consciousness"] == 3
    assert news2_parts(vitals(consciousness=Consciousness.ALERT))["consciousness"] == 0


@pytest.mark.parametrize(
    ("parts", "acuity"),
    [
        ({"a": 0, "b": 0}, 5),
        ({"a": 1, "b": 0}, 4),
        ({"a": 1, "b": 1}, 4),
        ({"a": 2, "b": 1}, 3),
        ({"a": 2, "b": 2}, 3),
        ({"a": 3, "b": 0}, 2),  # a single observation scoring 3 is urgent on its own
        ({"a": 2, "b": 2, "c": 1}, 2),
        ({"a": 2, "b": 2, "c": 2}, 2),
        ({"a": 3, "b": 2, "c": 2}, 1),
        ({"a": 3, "b": 3, "c": 3}, 1),
    ],
)
def test_acuity_bands(parts: dict[str, int], acuity: int) -> None:
    assert acuity_from_news2(parts) == acuity


def test_healthy_patient_is_least_urgent() -> None:
    result = rule_assessment(patient())
    assert (result.acuity, result.news2, result.source) == (5, 0, "rules")
    assert result.red_flags == ()


def test_very_sick_patient_is_most_urgent() -> None:
    result = rule_assessment(patient(heart_rate=135, resp_rate=28, spo2=88, systolic_bp=85))
    assert result.acuity == 1
    assert result.is_critical


def test_suspected_heart_attack_is_critical_even_with_calm_vitals() -> None:
    result = rule_assessment(patient(Category.CARDIAC))
    assert result.acuity == 2
    assert result.red_flags == ("Suspected heart attack is time-critical",)


def test_suspected_stroke_is_critical_even_with_calm_vitals() -> None:
    assert rule_assessment(patient(Category.STROKE)).acuity == 2


def test_unresponsive_patient_is_most_urgent() -> None:
    result = rule_assessment(patient(consciousness=Consciousness.UNRESPONSIVE))
    assert result.acuity == 1
    assert "Unresponsive" in result.red_flags


def test_severe_pain_raises_urgency_to_three() -> None:
    assert rule_assessment(patient(pain=9)).acuity == 3
    assert rule_assessment(patient(pain=7)).acuity == 5


def test_red_flags_never_lower_urgency() -> None:
    acuity, applied = apply_red_flags(1, (("Severe pain", 3),))
    assert acuity == 1
    assert applied == ()


def test_red_flags_report_only_those_that_changed_the_result() -> None:
    acuity, applied = apply_red_flags(4, (("A", 2), ("B", 5)))
    assert acuity == 2
    assert applied == ("A",)


def child(age: int = 4, **changes: object) -> Patient:
    return Patient(age=age, sex="F", category=Category.PAEDIATRIC, vitals=vitals(**changes))


def test_adult_ranges_are_not_applied_to_children() -> None:
    """A heart rate of 140 and 32 breaths a minute are alarming in an adult and
    ordinary in a four-year-old. NEWS2 is only validated from age 16."""
    fast = {"heart_rate": 140, "resp_rate": 32}
    assert early_warning_score(patient(**fast)) == 6
    assert early_warning_score(child(**fast)) == 0
    assert set(applicable_parts(child())) == {"spo2", "oxygen", "consciousness", "temperature"}
    assert rule_assessment(child(**fast)).acuity == 3  # a child is seen at least as "urgent"


def test_age_independent_observations_still_count_for_children() -> None:
    assert early_warning_score(child(spo2=90, temperature_c=39.4)) == 5
    assert rule_assessment(child(spo2=90, temperature_c=39.4)).acuity == 2


def test_sixteen_is_scored_as_an_adult() -> None:
    assert early_warning_score(Patient(16, "M", Category.GENERAL, vitals(heart_rate=140))) == 3
    assert early_warning_score(Patient(15, "M", Category.GENERAL, vitals(heart_rate=140))) == 0


def test_emergency_early_warning_score_is_a_red_flag() -> None:
    crashing = patient(heart_rate=135, resp_rate=28, systolic_bp=85)
    reasons = dict(red_flags(crashing))
    assert reasons == {"Early-warning score of 9 (7 or more is an emergency)": 1}
    assert not any("Early-warning" in reason for reason, _ in red_flags(patient(heart_rate=120)))
