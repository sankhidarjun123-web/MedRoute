"""Records kept by the live demo world. All immutable; updates create new records."""

from __future__ import annotations

from dataclasses import dataclass

from app.domain.explain import Explanation
from app.domain.models import Assessment, Patient
from app.domain.requirements import Needs
from app.domain.rerouting import RerouteDecision
from app.domain.scoring import Recommendation
from app.routing.trip import Trip
from app.sim.streams import Emergency

EN_ROUTE = "en_route"
RESPONDING = "responding"
ARRIVED = "arrived"
IN_CARE = "in_care"

TRAFFIC_JAM = "traffic_jam"
ER_SURGE = "er_surge"
CLOSURE = "closure"
ICU_FULL = "icu_full"
OUTAGE = "outage"


@dataclass(frozen=True)
class Decision:
    """One entry in a case's decision log."""

    minute: int
    kind: str  # dispatch | pickup | reroute | replan | override | ready | declined | arrival | care
    hospital_id: str
    text: str


@dataclass(frozen=True)
class LiveEvent:
    id: int
    minute: int
    kind: str  # case | reroute | incident | arrival | care | system | demo
    tone: str  # info | good | warn
    title: str
    detail: str = ""
    case_id: str | None = None
    hospital_id: str | None = None


@dataclass(frozen=True)
class LiveIncident:
    id: str
    kind: str
    label: str
    started_minute: int
    ends_minute: int | None = None
    lat: float | None = None
    lon: float | None = None
    radius_m: float | None = None
    hospital_id: str | None = None
    capability: str | None = None  # for an outage: the service that is down


@dataclass(frozen=True)
class AmbulanceSupply:
    item_name: str
    quantity: int
    available: bool


@dataclass(frozen=True)
class AmbulanceUnit:
    """A database-backed ambulance, its base, crew skills, and usable equipment."""

    id: str
    registration_no: str
    hospital_id: str
    ambulance_type: str
    status: str
    spo2_monitor_count: int
    oxygen_cylinders: int
    supplies: tuple[AmbulanceSupply, ...] = ()
    crew_roles: tuple[str, ...] = ()


@dataclass(frozen=True)
class LiveCase:
    """An emergency created in the dashboard, from the call to the start of care."""

    id: str
    number: int
    patient: Patient
    assessment: Assessment
    rule_acuity: int  # what the rule-based estimate alone would have said
    needs: Needs
    origin: tuple[float, float]
    created_minute: int
    status: str
    trip: Trip
    ambulance_id: str
    ambulance_registration_no: str
    ambulance_type: str
    ambulance_base_id: str
    ambulance_match: tuple[str, ...]
    recommendation: Recommendation | None
    explanation: Explanation | None
    decisions: tuple[Decision, ...]
    review: RerouteDecision | None = None  # the latest "should we switch?" check
    reroutes: int = 0
    overridden: bool = False
    arrived_minute: int | None = None
    care_minute: int | None = None
    narrative: str | None = None  # the explanation reworded by the language model
    # The comparison made at the moment of dispatch: the road not taken.
    nearest_id: str = ""
    nearest_care_min: float = 0.0
    planned_care_min: float = 0.0
    nearest_route: tuple[tuple[float, float], ...] = ()
    narrative_version: int = 0  # bumped whenever the explanation changes
    nearest_drive_min: float = 0.0  # the drive to the nearest hospital, at dispatch
    nearest_transfer: bool = False  # the nearest hospital would have had to transfer
    ready_at: str = ""  # the hospital that has confirmed it is ready for this patient
    declined: frozenset[str] = frozenset()  # hospitals that said they cannot take them

    @property
    def needs_icu_bed(self) -> bool:
        from app.domain.requirements import ICU_BED

        return ICU_BED in self.needs.required


@dataclass(frozen=True)
class BackgroundAmbulance:
    """Another ambulance in the city, dispatched automatically to keep the world realistic."""

    emergency: Emergency
    trip: Trip
