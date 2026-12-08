"""Core data types shared by every part of MedRoute AI.

All of them are immutable. A function that "changes" one returns a new value instead.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

MOST_URGENT = 1
LEAST_URGENT = 5
CRITICAL_ACUITY = 2  # acuity 1 and 2 are treated as critical


class Category(StrEnum):
    """The kind of emergency, chosen by the ambulance crew."""

    CARDIAC = "cardiac"
    STROKE = "stroke"
    TRAUMA = "trauma"
    RESPIRATORY = "respiratory"
    OBSTETRIC = "obstetric"
    PAEDIATRIC = "paediatric"
    BURN = "burn"
    GENERAL = "general"


class Consciousness(StrEnum):
    """Level of consciousness on the ACVPU scale used by NEWS2."""

    ALERT = "alert"
    CONFUSED = "confused"
    VOICE = "voice"
    PAIN = "pain"
    UNRESPONSIVE = "unresponsive"


@dataclass(frozen=True)
class Vitals:
    heart_rate: int  # beats per minute
    resp_rate: int  # breaths per minute
    systolic_bp: int  # mmHg
    spo2: int  # oxygen saturation, percent
    temperature_c: float
    diastolic_bp: int = 80
    consciousness: Consciousness = Consciousness.ALERT
    on_oxygen: bool = False
    pain: int = 0  # 0 (none) to 10 (worst)
    blood_glucose_mg_dl: int | None = None


@dataclass(frozen=True)
class Patient:
    age: int
    sex: str  # "F" or "M"
    category: Category
    vitals: Vitals
    name: str = "Patient"


@dataclass(frozen=True)
class Factor:
    """One input and how much it pushed a model's prediction up or down."""

    name: str
    label: str
    impact: float


@dataclass(frozen=True)
class Assessment:
    """How urgent the patient is: 1 (most urgent) to 5 (least urgent)."""

    acuity: int
    news2: int
    source: str  # "model" or "rules"
    red_flags: tuple[str, ...] = ()
    probabilities: tuple[float, ...] | None = None
    factors: tuple[Factor, ...] = ()

    @property
    def is_critical(self) -> bool:
        return self.acuity <= CRITICAL_ACUITY


@dataclass(frozen=True)
class Hospital:
    """Facts about a hospital that do not change during a simulation."""

    id: str
    name: str
    lat: float
    lon: float
    node: int  # nearest junction on the road graph
    kind: str  # "tertiary", "general" or "community"
    er_bays: int
    icu_beds: int
    capabilities: frozenset[str]
    daily_walkins: float
    icu_target_occupancy: float
    icu_beds_available: int | None = None

    @property
    def active_icu_beds(self) -> int:
        return self.icu_beds if self.icu_beds_available is None else self.icu_beds_available

    def icu_admissions_per_minute(self, mean_stay_minutes: float) -> float:
        """Rate of ICU admissions that keeps the unit near its usual occupancy."""
        return self.icu_target_occupancy * self.active_icu_beds / mean_stay_minutes


@dataclass(frozen=True)
class HospitalStatus:
    """A snapshot of how busy a hospital was at one minute."""

    hospital_id: str
    minute: int
    er_occupied: int
    er_waiting: int
    icu_occupied: int
    accepting: bool = True


def er_load(status: HospitalStatus, hospital: Hospital) -> float:
    """Emergency-department load: 1.0 means every bay is in use and nobody is waiting."""
    return (status.er_occupied + status.er_waiting) / hospital.er_bays


def icu_free(status: HospitalStatus, hospital: Hospital) -> int:
    return max(0, hospital.active_icu_beds - status.icu_occupied)
