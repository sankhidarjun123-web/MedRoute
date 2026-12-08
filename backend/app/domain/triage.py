"""Rule-based urgency estimate: the NEWS2 early-warning score plus red-flag rules.

NEWS2 is the National Early Warning Score 2 (Royal College of Physicians, 2017). It turns
seven routine observations into a score from 0 to 20. It was designed to spot patients
who are getting worse, not to triage, so on top of it we add a few red-flag rules for
conditions where minutes matter even when the vital signs still look calm.

NEWS2 is validated for people aged 16 and over. A child's normal heart rate, breathing
rate and blood pressure are very different from an adult's, so for children only the
observations whose normal range does not depend on age are scored.

This is the baseline the trained model is compared against, the fallback when the
model is unavailable, and the safety net that sits on top of the model.
"""

from __future__ import annotations

from app.domain.models import (
    LEAST_URGENT,
    MOST_URGENT,
    Assessment,
    Category,
    Consciousness,
    Patient,
    Vitals,
)

NEWS2_LABELS = {
    "resp_rate": "Breathing rate",
    "spo2": "Oxygen saturation",
    "oxygen": "On oxygen",
    "systolic_bp": "Blood pressure",
    "heart_rate": "Heart rate",
    "consciousness": "Consciousness",
    "temperature": "Temperature",
}

SEVERE_PAIN = 8
ADULT_AGE = 16
AGE_DEPENDENT = ("resp_rate", "systolic_bp", "heart_rate")
NEWS2_EMERGENCY = 7  # the NEWS2 threshold for an emergency response


def news2_parts(vitals: Vitals) -> dict[str, int]:
    """Points (0 to 3) for each of the seven NEWS2 observations."""
    rr, spo2, sbp, hr, temp = (
        vitals.resp_rate,
        vitals.spo2,
        vitals.systolic_bp,
        vitals.heart_rate,
        vitals.temperature_c,
    )
    return {
        "resp_rate": 3 if rr <= 8 else 1 if rr <= 11 else 0 if rr <= 20 else 2 if rr <= 24 else 3,
        "spo2": 3 if spo2 <= 91 else 2 if spo2 <= 93 else 1 if spo2 <= 95 else 0,
        "oxygen": 2 if vitals.on_oxygen else 0,
        "systolic_bp": (
            3 if sbp <= 90 else 2 if sbp <= 100 else 1 if sbp <= 110 else 0 if sbp <= 219 else 3
        ),
        "heart_rate": (
            3
            if hr <= 40
            else 1
            if hr <= 50
            else 0
            if hr <= 90
            else 1
            if hr <= 110
            else 2
            if hr <= 130
            else 3
        ),
        "consciousness": 0 if vitals.consciousness is Consciousness.ALERT else 3,
        "temperature": (
            3
            if temp <= 35.0
            else 1
            if temp <= 36.0
            else 0
            if temp <= 38.0
            else 1
            if temp <= 39.0
            else 2
        ),
    }


def news2_score(vitals: Vitals) -> int:
    return sum(news2_parts(vitals).values())


def applicable_parts(patient: Patient) -> dict[str, int]:
    """The NEWS2 points that are valid for this patient's age."""
    parts = news2_parts(patient.vitals)
    if patient.age >= ADULT_AGE:
        return parts
    return {name: points for name, points in parts.items() if name not in AGE_DEPENDENT}


def early_warning_score(patient: Patient) -> int:
    """NEWS2 for an adult; for a child, the part of it that does not depend on age."""
    return sum(applicable_parts(patient).values())


def acuity_from_news2(parts: dict[str, int]) -> int:
    """Map a NEWS2 result onto the 1 (most urgent) to 5 (least urgent) acuity scale.

    The bands follow the NEWS2 response thresholds: 7 or more is an emergency,
    5 to 6 (or any single observation scoring 3) needs an urgent response.
    """
    total = sum(parts.values())
    if total >= 7:
        return 1
    if total >= 5 or max(parts.values()) == 3:
        return 2
    if total >= 3:
        return 3
    if total >= 1:
        return 4
    return 5


def red_flags(patient: Patient) -> tuple[tuple[str, int], ...]:
    """Reasons to treat a patient as more urgent than their vital signs suggest.

    Each entry is (reason, the least urgent level allowed).
    """
    flags: list[tuple[str, int]] = []
    vitals = patient.vitals
    if vitals.consciousness is Consciousness.UNRESPONSIVE:
        flags.append(("Unresponsive", 1))
    score = early_warning_score(patient)
    if score >= NEWS2_EMERGENCY:
        flags.append((f"Early-warning score of {score} (7 or more is an emergency)", 1))
    if patient.category is Category.CARDIAC:
        flags.append(("Suspected heart attack is time-critical", 2))
    if patient.category is Category.STROKE:
        flags.append(("Suspected stroke is time-critical", 2))
    if patient.category in (Category.OBSTETRIC, Category.BURN, Category.PAEDIATRIC):
        flags.append(("Needs specialist assessment", 3))
    if vitals.pain >= SEVERE_PAIN:
        flags.append(("Severe pain", 3))
    if vitals.blood_glucose_mg_dl is not None:
        if vitals.blood_glucose_mg_dl < 54:
            flags.append(("Measured glucose below 54 mg/dL", 2))
        elif vitals.blood_glucose_mg_dl < 70:
            flags.append(("Measured glucose below 70 mg/dL", 3))
    return tuple(flags)


def apply_red_flags(acuity: int, flags: tuple[tuple[str, int], ...]) -> tuple[int, tuple[str, ...]]:
    """Red flags can only make a patient more urgent, never less.

    Returns the final acuity and the reasons that actually changed it.
    """
    final = acuity
    for _, ceiling in flags:
        final = min(final, ceiling)
    applied = tuple(reason for reason, ceiling in flags if ceiling < acuity)
    return max(MOST_URGENT, min(LEAST_URGENT, final)), applied


def rule_assessment(patient: Patient) -> Assessment:
    parts = applicable_parts(patient)
    acuity, applied = apply_red_flags(acuity_from_news2(parts), red_flags(patient))
    return Assessment(
        acuity=acuity,
        news2=sum(parts.values()),
        source="rules",
        red_flags=applied,
    )
