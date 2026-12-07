"""Things an operator can do to the live world from the control panel.

Each one changes the world, then immediately re-plans routes and re-checks every
ambulance's destination, so the effect shows at once instead of a minute later.
"""

from __future__ import annotations

from app.live.state import (
    CLOSURE,
    EN_ROUTE,
    ER_SURGE,
    ICU_FULL,
    OUTAGE,
    TRAFFIC_JAM,
    LiveEvent,
    LiveIncident,
)
from app.live.world import LiveWorld
from app.routing.traffic import Incident

EMERGENCY = "emergency"  # every patient needs it, so it is closed, never "out of action"
JAM_RADIUS_M = 450.0
JAM_SLOWDOWN = 8.0
JAM_MINUTES = 40
JAM_POSITION_ALONG_ROUTE = 0.45  # how far along the remaining route to place a jam
MIN_REMAINING_FOR_JAM = 3.0
SURGE_SHARE_OF_BAYS = 1.2
SURGE_TREATMENT_MINUTES = 120
FILLED_ICU_STAY_MINUTES = 600


def _hospital_index(live: LiveWorld, hospital_id: str) -> int:
    if hospital_id not in live.hospitals:
        raise KeyError(f"unknown hospital: {hospital_id}")
    return live.city.hospital_index(hospital_id)


def _react(live: LiveWorld) -> None:
    live.refresh_routes()
    live.review_all()


def traffic_jam(
    live: LiveWorld, lat: float, lon: float, label: str = "Traffic jam"
) -> LiveIncident:
    """Slow every road near a point for a while."""
    incident = LiveIncident(
        id=live.next_incident_id(),
        kind=TRAFFIC_JAM,
        label=label,
        started_minute=live.minute,
        ends_minute=live.minute + JAM_MINUTES,
        lat=lat,
        lon=lon,
        radius_m=JAM_RADIUS_M,
    )
    live.incidents[incident.id] = incident
    live._jams[incident.id] = Incident(incident.id, lat, lon, JAM_RADIUS_M, JAM_SLOWDOWN, label)
    live.emit(
        "incident",
        "warn",
        label,
        f"Roads within {round(JAM_RADIUS_M)} m are {round(JAM_SLOWDOWN)}x slower.",
    )
    _react(live)
    return incident


def traffic_jam_ahead(live: LiveWorld, case_id: str) -> LiveIncident:
    """Put a traffic jam on the road ahead of one ambulance."""
    case = live.case(case_id)
    if case.status != EN_ROUTE:
        raise ValueError("this ambulance has already arrived")
    trip = case.trip
    if trip.remaining_min < MIN_REMAINING_FOR_JAM:
        raise ValueError("the ambulance is too close to its destination for a jam to matter")
    still_to_go = trip.to_go[0] * (1.0 - JAM_POSITION_ALONG_ROUTE)
    node = next(
        (n for n, left in zip(trip.nodes, trip.to_go, strict=True) if left <= still_to_go),
        trip.nodes[-1],
    )
    graph = live.city.graph
    return traffic_jam(
        live, float(graph.lat[node]), float(graph.lon[node]), f"Traffic jam ahead of {case.id}"
    )


def er_surge(live: LiveWorld, hospital_id: str) -> LiveEvent:
    """A sudden rush of walk-in patients at one emergency department."""
    index = _hospital_index(live, hospital_id)
    hospital = live.hospitals[hospital_id]
    count = round(hospital.er_bays * SURGE_SHARE_OF_BAYS)
    acuities = [3 if i % 2 == 0 else 4 for i in range(count)]
    incident_id = live.next_incident_id()
    live.world.add_walkins(index, acuities, SURGE_TREATMENT_MINUTES, incident_id)
    live.incidents[incident_id] = LiveIncident(
        id=incident_id,
        kind=ER_SURGE,
        label=f"Rush at {hospital.name}",
        started_minute=live.minute,
        ends_minute=live.minute + SURGE_TREATMENT_MINUTES + 180,
        hospital_id=hospital_id,
    )
    event = live.emit(
        "incident",
        "warn",
        f"Rush at {hospital.name}",
        f"{count} patients arrived at once.",
        hospital_id=hospital_id,
    )
    _react(live)
    return event


def fill_icu(live: LiveWorld, hospital_id: str) -> LiveEvent:
    """Every remaining ICU bed at one hospital is taken."""
    index = _hospital_index(live, hospital_id)
    hospital = live.hospitals[hospital_id]
    incident_id = live.next_incident_id()
    filled = live.world.fill_icu(index, FILLED_ICU_STAY_MINUTES, incident_id)
    if filled:
        live.incidents[incident_id] = LiveIncident(
            id=incident_id,
            kind=ICU_FULL,
            label=f"ICU full at {hospital.name}",
            started_minute=live.minute,
            ends_minute=live.minute + FILLED_ICU_STAY_MINUTES,
            hospital_id=hospital_id,
        )
    event = live.emit(
        "incident",
        "warn",
        f"ICU full at {hospital.name}",
        f"{filled} remaining beds were taken.",
        hospital_id=hospital_id,
    )
    _react(live)
    return event


def set_closed(
    live: LiveWorld, hospital_id: str, closed: bool, reason: str = ""
) -> LiveIncident | None:
    """Stop (or resume) a hospital accepting ambulances."""
    index = _hospital_index(live, hospital_id)
    hospital = live.hospitals[hospital_id]
    existing = next(
        (i for i in live.incidents.values() if i.kind == CLOSURE and i.hospital_id == hospital_id),
        None,
    )
    live.world.set_accepting(index, not closed)
    incident = None
    if closed and existing is None:
        incident = LiveIncident(
            id=live.next_incident_id(),
            kind=CLOSURE,
            label=f"{hospital.name} not accepting ambulances",
            started_minute=live.minute,
            lat=hospital.lat,
            lon=hospital.lon,
            hospital_id=hospital_id,
        )
        live.incidents[incident.id] = incident
        live.emit("incident", "warn", incident.label, reason, hospital_id=hospital_id)
    elif not closed and existing is not None:
        del live.incidents[existing.id]
        live.emit(
            "incident",
            "good",
            f"{hospital.name} accepting ambulances again",
            hospital_id=hospital_id,
        )
    _react(live)
    return incident or (existing if closed else None)


def _outage(live: LiveWorld, hospital_id: str, capability: str) -> LiveIncident | None:
    return next(
        (
            i
            for i in live.incidents.values()
            if i.kind == OUTAGE and i.hospital_id == hospital_id and i.capability == capability
        ),
        None,
    )


def set_capability(
    live: LiveWorld, hospital_id: str, capability: str, available: bool
) -> LiveIncident | None:
    """Take one service at a hospital out of action, or bring it back.

    Only patients who need that service are affected; everyone else can still go there.
    """
    _hospital_index(live, hospital_id)
    hospital = live.hospitals[hospital_id]
    if capability == EMERGENCY:
        raise ValueError("to stop the emergency department itself, close the hospital instead")
    if capability not in hospital.capabilities:
        raise ValueError("that hospital does not have this service")
    label = live.table.capability_label(capability)
    existing = _outage(live, hospital_id, capability)
    incident = None
    if not available and existing is None:
        incident = LiveIncident(
            id=live.next_incident_id(),
            kind=OUTAGE,
            label=f"{label} out of action at {hospital.name}",
            started_minute=live.minute,
            lat=hospital.lat,
            lon=hospital.lon,
            hospital_id=hospital_id,
            capability=capability,
        )
        live.incidents[incident.id] = incident
        live.emit(
            "incident",
            "warn",
            incident.label,
            "Patients who need it are sent elsewhere; others are not affected.",
            hospital_id=hospital_id,
        )
    elif available and existing is not None:
        del live.incidents[existing.id]
        live.emit(
            "incident",
            "good",
            f"{label} working again at {hospital.name}",
            hospital_id=hospital_id,
        )
    _react(live)
    return incident or (existing if not available else None)


def clear_incident(live: LiveWorld, incident_id: str) -> None:
    incident = live.incidents.get(incident_id)
    if incident is None:
        raise KeyError(f"unknown incident: {incident_id}")
    if incident.kind == CLOSURE and incident.hospital_id:
        set_closed(live, incident.hospital_id, False)
        return
    if incident.kind == OUTAGE and incident.hospital_id and incident.capability:
        set_capability(live, incident.hospital_id, incident.capability, True)
        return
    if incident.kind in (ER_SURGE, ICU_FULL) and incident.hospital_id:
        live.world.clear_incident_effects(
            live.city.hospital_index(incident.hospital_id), incident_id
        )
    del live.incidents[incident_id]
    live._jams.pop(incident_id, None)
    live.emit("incident", "good", f"{incident.label} cleared")
    _react(live)


__all__ = [
    "ER_SURGE",
    "ICU_FULL",
    "clear_incident",
    "er_surge",
    "fill_icu",
    "set_capability",
    "set_closed",
    "traffic_jam",
    "traffic_jam_ahead",
]
