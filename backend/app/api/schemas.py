"""The shapes of everything the API accepts and returns.

Inputs are range-checked here, at the boundary, so nothing implausible reaches the
decision logic. The frontend's TypeScript types are generated from these models.
"""

from __future__ import annotations

from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.domain.models import Category, Consciousness

T = TypeVar("T")
LatLon = tuple[float, float]


class Envelope(BaseModel, Generic[T]):
    """Every response has this shape."""

    success: bool = True
    data: T | None = None
    error: str | None = None


# ------------------------------------------------------------------ inputs


class _Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class VitalsIn(_Input):
    heart_rate: int = Field(ge=20, le=250, description="beats per minute")
    resp_rate: int = Field(ge=4, le=70, description="breaths per minute")
    systolic_bp: int = Field(ge=40, le=280, description="mmHg")
    diastolic_bp: int = Field(default=80, ge=20, le=180, description="mmHg")
    spo2: int = Field(ge=50, le=100, description="oxygen saturation, percent")
    temperature_c: float = Field(ge=30.0, le=43.0)
    consciousness: Consciousness = Consciousness.ALERT
    on_oxygen: bool = False
    pain: int = Field(default=0, ge=0, le=10)
    blood_glucose_mg_dl: int | None = Field(default=None, ge=20, le=600, description="mg/dL; leave unset when not measured")


class PatientIn(_Input):
    name: str = Field(default="Patient", min_length=1, max_length=120)
    age: int = Field(ge=0, le=120)
    sex: Literal["F", "M"]
    category: Category
    vitals: VitalsIn

    @field_validator("name")
    @classmethod
    def nonblank_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Patient name cannot be blank.")
        return value


class CaseCreate(_Input):
    patient: PatientIn
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class OverrideIn(_Input):
    hospital_id: str = Field(min_length=1, max_length=16)


class HandoverIn(_Input):
    """A hospital's answer about one ambulance that is heading to it."""

    hospital_id: str = Field(min_length=1, max_length=16)
    answer: Literal["ready", "cannot_take"]


class ClockIn(_Input):
    running: bool | None = None
    speed: float | None = Field(default=None, gt=0, le=20)


class DelayIn(_Input):
    minutes: int = Field(ge=0, le=60)


class IncidentIn(_Input):
    kind: Literal["traffic_jam", "er_surge", "closure", "icu_full", "outage"]
    hospital_id: str | None = Field(default=None, max_length=16)
    capability: str | None = Field(default=None, max_length=32)
    case_id: str | None = Field(default=None, max_length=16)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)


class ChatTurn(_Input):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=2000)


class AssistantIn(_Input):
    message: str = Field(min_length=1, max_length=1000)
    case_id: str | None = Field(default=None, max_length=16)
    history: list[ChatTurn] = Field(default_factory=list, max_length=20)


# ----------------------------------------------------------------- outputs


class FactorOut(BaseModel):
    label: str
    impact: float


class AssessmentOut(BaseModel):
    acuity: int
    acuity_label: str
    news2: int
    source: Literal["model", "rules"]
    rule_acuity: int
    red_flags: list[str]
    probabilities: list[float] | None
    factors: list[FactorOut]


class NeedOut(BaseModel):
    key: str
    label: str
    chance: float  # 1.0 for a hard requirement


class RiskOut(BaseModel):
    key: str
    label: str
    need_chance: float
    unavailable_chance: float
    transfer_min: float
    expected_min: float


class CandidateOut(BaseModel):
    hospital_id: str
    name: str
    rank: int
    feasible: bool
    excluded_because: list[str]
    travel_min: float
    wait_min: float
    risk_min: float
    total_min: float
    current_load: float
    load_at_arrival: float
    icu_free: int
    risks: list[RiskOut]
    is_destination: bool
    is_nearest: bool
    is_best: bool


class ExplanationOut(BaseModel):
    headline: str
    reasons: list[str]
    cautions: list[str]
    narrative: str | None  # the same facts reworded by the language model, when available


class ReviewOut(BaseModel):
    """The latest check on whether a moving ambulance should change destination."""

    reason: str
    better_id: str | None
    better_name: str | None
    gain_min: float
    threshold_min: float


class DecisionOut(BaseModel):
    minute: int
    clock: str
    kind: str
    hospital_id: str
    hospital_name: str
    text: str


class BaselineOut(BaseModel):
    """What would have happened by simply driving to the nearest hospital."""

    nearest_id: str
    nearest_name: str
    nearest_is_choice: bool  # the nearest hospital was also the recommended one
    nearest_care_min: float  # expected minutes to the right care via the nearest hospital
    planned_care_min: float  # expected minutes via the recommended hospital, at dispatch
    saved_min: float
    why_not: list[str]  # why the nearest hospital was not chosen, in plain words
    nearest_drive_min: float  # the drive to the nearest hospital
    nearest_transfer: bool  # the nearest hospital would have had to move the patient on
    transfer_delay_min: float  # minutes lost arranging such a transfer
    route: list[LatLon]  # the route to the nearest hospital, for drawing "the road not taken"


class CaseOut(BaseModel):
    id: str
    status: Literal["responding", "en_route", "arrived", "in_care"]
    created_minute: int
    created_clock: str
    patient: PatientIn
    ambulance_id: str
    ambulance_registration_no: str
    ambulance_type: str
    ambulance_base_id: str
    ambulance_base_name: str
    ambulance_match: list[str]
    category_label: str
    assessment: AssessmentOut
    needs: list[NeedOut]
    origin: LatLon
    position: LatLon
    destination_id: str
    destination_name: str
    eta_min: float
    route: list[LatLon]
    candidates: list[CandidateOut]
    explanation: ExplanationOut
    baseline: BaselineOut
    review: ReviewOut | None
    decisions: list[DecisionOut]
    reroutes: int
    overridden: bool
    fallback: bool
    hospital_ready: bool  # the destination has confirmed it is preparing
    declined_by: list[str]  # names of hospitals that said they cannot take this patient
    arrived_clock: str | None
    minutes_to_arrival: int | None
    minutes_to_care: int | None


class CapabilityOut(BaseModel):
    key: str
    label: str
    available: bool = True  # False while the service is out of action


class HospitalOut(BaseModel):
    id: str
    name: str
    kind: str
    lat: float
    lon: float
    er_bays: int
    icu_beds: int
    icu_beds_available: int
    capabilities: list[CapabilityOut]
    load: float  # true load right now
    reported_load: float  # what the last status report said
    forecast_load: float  # forecast for 30 minutes from now
    occupied: int
    waiting: int
    icu_free: int
    accepting: bool
    inbound: int  # ambulances heading there
    trend: list[float]  # load over the past hour, oldest first


class AmbulanceOut(BaseModel):
    id: str
    kind: Literal["case", "background"]
    lat: float
    lon: float
    destination_id: str
    eta_min: float
    acuity: int


class IncidentOut(BaseModel):
    id: str
    kind: str
    label: str
    started_clock: str
    minutes_left: int | None
    lat: float | None
    lon: float | None
    radius_m: float | None
    hospital_id: str | None
    capability: str | None = None


class EventOut(BaseModel):
    id: int
    minute: int
    clock: str
    kind: str
    tone: Literal["info", "good", "warn"]
    title: str
    detail: str
    case_id: str | None
    hospital_id: str | None


class ClockOut(BaseModel):
    minute: float
    label: str  # for example "Tue 17:42"
    running: bool
    speed: float


class StateOut(BaseModel):
    # Replies and stream updates can arrive out of order. `revision` rises with every
    # state the server sends, so the dashboard can drop one that is older than what it
    # already shows. `generation` rises on a reset, when everything legitimately starts again.
    generation: int
    revision: int
    clock: ClockOut
    info_delay_min: int
    hospitals: list[HospitalOut]
    cases: list[CaseOut]
    ambulances: list[AmbulanceOut]
    incidents: list[IncidentOut]
    events: list[EventOut]
    demo_active: bool


class FrameOut(BaseModel):
    """The small, frequent update: just the clock and where every ambulance is."""

    clock: ClockOut
    ambulances: list[AmbulanceOut]


class CategoryOut(BaseModel):
    key: str
    label: str


class PresetOut(BaseModel):
    key: str
    label: str
    description: str
    patient: PatientIn


class RoadsOut(BaseModel):
    """The whole road network as lines, in three tiers, so the dashboard can draw its
    own map. Nothing is fetched from the internet, so the map always works."""

    major: list[list[LatLon]]
    medium: list[list[LatLon]]
    minor: list[list[LatLon]]


class MetaOut(BaseModel):
    city: str
    centre: LatLon
    bounds: tuple[float, float, float, float]  # south, west, north, east
    radius_m: float
    categories: list[CategoryOut]
    presets: list[PresetOut]
    acuity_labels: dict[int, str]
    severity_source: str
    forecaster: str
    assistant: Literal["gemini", "built-in"]
    speeds: list[float]
    disclaimer: str


class PreviewOut(BaseModel):
    assessment: AssessmentOut
    needs: list[NeedOut]
    category_label: str


class LogEntryOut(BaseModel):
    id: int
    recorded_at: str
    case_id: str
    clock: str
    kind: str
    hospital_name: str
    category: str
    acuity: int
    text: str


class LogOut(BaseModel):
    total: int
    entries: list[LogEntryOut]


class AssistantOut(BaseModel):
    reply: str
    source: Literal["gemini", "built-in"]
    suggestions: list[str]


class HealthOut(BaseModel):
    status: Literal["ok"]
    clock: str
    hospitals: int
    severity_source: str
    forecaster: str
