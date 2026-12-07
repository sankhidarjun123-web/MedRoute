"""Example patients for the dashboard's quick-fill buttons, and the acuity scale's wording."""

from __future__ import annotations

from app.api.schemas import PatientIn, PresetOut, VitalsIn
from app.domain.models import Category, Consciousness

ACUITY_LABELS = {1: "Immediate", 2: "Emergency", 3: "Urgent", 4: "Less urgent", 5: "Non-urgent"}

DISCLAIMER = (
    "Decision-support prototype. Hospital names, capacity and patients are simulated. "
    "Not a medical device; the crew makes the decision."
)


def _preset(
    key: str, label: str, description: str, age: int, sex: str, category: Category, **vitals: object
) -> PresetOut:
    return PresetOut(
        key=key,
        label=label,
        description=description,
        patient=PatientIn(age=age, sex=sex, category=category, vitals=VitalsIn(**vitals)),  # type: ignore[arg-type]
    )


PRESETS = (
    _preset(
        "heart_attack",
        "Heart attack",
        "58-year-old man, crushing chest pain, low oxygen",
        58,
        "M",
        Category.CARDIAC,
        heart_rate=118,
        resp_rate=24,
        systolic_bp=92,
        diastolic_bp=58,
        spo2=91,
        temperature_c=36.8,
        pain=9,
    ),
    _preset(
        "stroke",
        "Stroke",
        "71-year-old woman, sudden confusion and slurred speech",
        71,
        "F",
        Category.STROKE,
        heart_rate=92,
        resp_rate=18,
        systolic_bp=178,
        diastolic_bp=98,
        spo2=96,
        temperature_c=36.9,
        consciousness=Consciousness.CONFUSED,
        pain=2,
    ),
    _preset(
        "road_accident",
        "Road accident",
        "29-year-old man, major injuries, low blood pressure",
        29,
        "M",
        Category.TRAUMA,
        heart_rate=128,
        resp_rate=26,
        systolic_bp=88,
        diastolic_bp=54,
        spo2=93,
        temperature_c=36.2,
        consciousness=Consciousness.VOICE,
        pain=8,
    ),
    _preset(
        "breathing",
        "Can't breathe",
        "66-year-old woman, severe breathlessness, on oxygen",
        66,
        "F",
        Category.RESPIRATORY,
        heart_rate=112,
        resp_rate=30,
        systolic_bp=104,
        diastolic_bp=66,
        spo2=84,
        temperature_c=37.9,
        on_oxygen=True,
        pain=3,
    ),
    _preset(
        "labour",
        "Labour",
        "31-year-old woman, contractions close together",
        31,
        "F",
        Category.OBSTETRIC,
        heart_rate=104,
        resp_rate=20,
        systolic_bp=132,
        diastolic_bp=86,
        spo2=98,
        temperature_c=37.1,
        pain=8,
    ),
    _preset(
        "child_fever",
        "Child with fever",
        "4-year-old girl, high fever, breathing fast",
        4,
        "F",
        Category.PAEDIATRIC,
        heart_rate=140,
        resp_rate=32,
        systolic_bp=95,
        diastolic_bp=60,
        spo2=97,
        temperature_c=39.4,
        pain=4,
    ),
    _preset(
        "burn",
        "Burn",
        "37-year-old man, kitchen fire, burns to arm and chest",
        37,
        "M",
        Category.BURN,
        heart_rate=110,
        resp_rate=22,
        systolic_bp=118,
        diastolic_bp=76,
        spo2=96,
        temperature_c=36.6,
        pain=9,
    ),
    _preset(
        "minor_injury",
        "Minor injury",
        "24-year-old man, twisted ankle, stable",
        24,
        "M",
        Category.TRAUMA,
        heart_rate=82,
        resp_rate=16,
        systolic_bp=124,
        diastolic_bp=78,
        spo2=99,
        temperature_c=36.8,
        pain=5,
    ),
)
