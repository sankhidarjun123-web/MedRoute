"""Routes that read or change the live world: state, cases and simulation controls.

Every handler here is "async def" on purpose. FastAPI runs plain "def" handlers on worker
threads, where they would change the world at the same moment as the simulation clock,
which runs on the event loop. As coroutines that never pause part-way, they take turns
with the clock instead, and no locking is needed.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sse_starlette.sse import EventSourceResponse

from app.api.schemas import (
    CaseCreate,
    CaseOut,
    ClockIn,
    DelayIn,
    Envelope,
    FrameOut,
    HandoverIn,
    IncidentIn,
    OverrideIn,
    PatientIn,
    PreviewOut,
    StateOut,
)
from app.api.serialize import assessment_out, case_out, needs_out
from app.api.services import Services, client_of, get_services
from app.auth import Principal, principal_from_token, require_role, owns_case, set_case_owner
from app.domain.models import Patient, Vitals
from app.domain.triage import rule_assessment
from app.live import interventions
from app.live.runner import SPEEDS
from app.live.state import RESPONDING
from app.live.world import CaseNotFound

router = APIRouter(prefix="/api", tags=["live"])
Svc = Annotated[Services, Depends(get_services)]

MAP_MARGIN_DEGREES = 0.01
HEARTBEAT_SECONDS = 15


def to_patient(body: PatientIn) -> Patient:
    return Patient(
        age=body.age,
        sex=body.sex,
        category=body.category,
        vitals=Vitals(**body.vitals.model_dump()),
        name=body.name.strip(),
    )


def check_on_map(services: Services, lat: float, lon: float) -> None:
    south, west, north, east = services.city.graph.bounds
    m = MAP_MARGIN_DEGREES
    if not (south - m <= lat <= north + m and west - m <= lon <= east + m):
        raise HTTPException(
            status_code=422, detail=f"That location is outside {services.city.name}."
        )


async def limited(request: Request, services: Svc) -> Services:
    services.changes.check(client_of(request))
    return services


Changing = Annotated[Services, Depends(limited)]
PatientOrAmbulanceOrDispatcher = Annotated[Principal, Depends(require_role("patient", "ambulance", "dispatcher"))]
PatientOrDispatcher = Annotated[Principal, Depends(require_role("patient", "dispatcher"))]
Dispatcher = Annotated[Principal, Depends(require_role("dispatcher"))]
HospitalStaff = Annotated[Principal, Depends(require_role("hospital", "doctor", "dispatcher"))]


def _state(services: Services) -> StateOut:
    return services.state()


def _case_visible(services: Services, principal: Principal, case_id: str, destination_id: str | None = None) -> bool:
    if principal.role == "dispatcher":
        return True
    if principal.role == "patient":
        return owns_case(services.log._engine, principal, case_id)
    if principal.role in ("hospital", "doctor"):
        case = services.live.cases.get(case_id)
        return case is not None and case.status != RESPONDING and destination_id == principal.resource_id
    if principal.role == "ambulance":
        case = services.live.cases.get(case_id)
        return case is not None and case.ambulance_id == principal.resource_id
    return False


def _scoped_state(services: Services, principal: Principal) -> StateOut:
    state = services.state()
    cases = [case for case in state.cases if _case_visible(services, principal, case.id, case.destination_id)]
    ambulance_ids = {case.id for case in cases}
    ambulances = [item for item in state.ambulances if principal.role == "patient" or principal.role == "dispatcher" or item.id in ambulance_ids or item.destination_id == principal.resource_id]
    events = [event for event in state.events if event.case_id is None or _case_visible(services, principal, event.case_id, event.hospital_id)]
    return state.model_copy(update={"cases": cases, "ambulances": ambulances, "events": events})


# ---------------------------------------------------------------- reading


@router.get("/state")
async def get_state(services: Svc, principal: Annotated[Principal, Depends(require_role("patient", "hospital", "doctor", "ambulance", "dispatcher"))]) -> Envelope[StateOut]:
    return Envelope(data=_scoped_state(services, principal))


@router.get("/stream")
async def stream(request: Request, services: Svc, access_token: str) -> EventSourceResponse:
    """Server-sent events: a full "state" first, then "frame" and "state" updates."""
    principal = principal_from_token(request, access_token)

    async def events() -> AsyncIterator[dict[str, str]]:
        queue = services.runner.subscribe()
        try:
            yield {"event": "state", "data": _scoped_state(services, principal).model_dump_json()}
            while not await request.is_disconnected():
                try:
                    event, data = await asyncio.wait_for(queue.get(), timeout=HEARTBEAT_SECONDS)
                except TimeoutError:
                    continue
                if event == "state":
                    parsed = StateOut.model_validate_json(data)
                    cases = [case for case in parsed.cases if _case_visible(services, principal, case.id, case.destination_id)]
                    events = [event for event in parsed.events if event.case_id is None or _case_visible(services, principal, event.case_id, event.hospital_id)]
                    parsed = parsed.model_copy(update={"cases": cases, "events": events})
                    data = parsed.model_dump_json()
                elif event == "frame":
                    frame = FrameOut.model_validate_json(data)
                    ids = {case.id for case in services.live.cases.values() if _case_visible(services, principal, case.id, services.live.hospitals[services.live.city.hospitals[case.trip.hospital_index].id].id)}
                    frame = frame.model_copy(update={"ambulances": [item for item in frame.ambulances if principal.role == "patient" or principal.role == "dispatcher" or item.id in ids or item.destination_id == principal.resource_id]})
                    data = frame.model_dump_json()
                yield {"event": event, "data": data}
        finally:
            services.runner.unsubscribe(queue)

    return EventSourceResponse(events(), ping=HEARTBEAT_SECONDS)


@router.post("/preview")
async def preview(body: PatientIn, services: Svc) -> Envelope[PreviewOut]:
    """Assess a patient as the form is filled in, without creating a case."""
    patient = to_patient(body)
    live = services.live
    assessment = live.severity.assess(patient)
    return Envelope(
        data=PreviewOut(
            assessment=assessment_out(assessment, rule_assessment(patient).acuity),
            needs=needs_out(live.table.needs_for(patient.category, assessment.acuity), live.table),
            category_label=live.table.category_label(patient.category),
        )
    )


# ------------------------------------------------------------------ cases


@router.post("/cases", status_code=201)
async def create_case(body: CaseCreate, services: Changing, principal: PatientOrDispatcher) -> Envelope[CaseOut]:
    check_on_map(services, body.lat, body.lon)
    try:
        case = services.live.create_case(to_patient(body.patient), body.lat, body.lon)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from None
    if principal.role == "patient":
        set_case_owner(services.log._engine, principal.id, case.id)
    services.changed()
    return Envelope(data=case_out(case, services.live))


@router.get("/cases/{case_id}")
async def get_case(case_id: str, services: Svc, principal: Annotated[Principal, Depends(require_role("patient", "hospital", "doctor", "ambulance", "dispatcher"))]) -> Envelope[CaseOut]:
    try:
        case = services.live.case(case_id)
        destination = services.live.city.hospitals[case.trip.hospital_index].id
        if not _case_visible(services, principal, case_id, destination):
            raise HTTPException(status_code=404, detail="No case called that for this account.")
        return Envelope(data=case_out(case, services.live))
    except CaseNotFound:
        raise HTTPException(status_code=404, detail=f"No case called {case_id}.") from None


@router.post("/cases/{case_id}/override")
async def override(case_id: str, body: OverrideIn, services: Changing, principal: PatientOrAmbulanceOrDispatcher) -> Envelope[CaseOut]:
    if principal.role == "patient" and not owns_case(services.log._engine, principal, case_id):
        raise HTTPException(status_code=404, detail="No case called that for this account.")
    if principal.role == "ambulance" and not _case_visible(services, principal, case_id):
        raise HTTPException(status_code=404, detail="No case called that for this account.")
    try:
        case = services.live.override(case_id, body.hospital_id)
    except CaseNotFound:
        raise HTTPException(status_code=404, detail=f"No case called {case_id}.") from None
    except KeyError:
        raise HTTPException(
            status_code=404, detail=f"No hospital called {body.hospital_id}."
        ) from None
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error).capitalize() + ".") from None
    services.changed()
    return Envelope(data=case_out(case, services.live))


@router.post("/cases/{case_id}/handover")
async def handover(case_id: str, body: HandoverIn, services: Changing, principal: HospitalStaff) -> Envelope[CaseOut]:
    """The destination hospital confirms it is ready, or says it cannot take the patient."""
    if principal.role in ("hospital", "doctor") and principal.resource_id != body.hospital_id:
        raise HTTPException(status_code=403, detail="You can only update your own hospital's handover.")
    live = services.live
    try:
        if body.answer == "ready":
            case = live.acknowledge(case_id, body.hospital_id)
        else:
            case = live.decline(case_id, body.hospital_id)
    except CaseNotFound:
        raise HTTPException(status_code=404, detail=f"No case called {case_id}.") from None
    except KeyError:
        raise HTTPException(
            status_code=404, detail=f"No hospital called {body.hospital_id}."
        ) from None
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error).capitalize() + ".") from None
    services.changed()
    return Envelope(data=case_out(case, live))


# ------------------------------------------------------------- simulation


@router.post("/sim/clock")
async def set_clock(body: ClockIn, services: Changing, _principal: Dispatcher) -> Envelope[StateOut]:
    if body.speed is not None:
        if body.speed not in SPEEDS:
            raise HTTPException(status_code=422, detail=f"Speed must be one of {list(SPEEDS)}.")
        services.runner.speed = body.speed
    if body.running is not None:
        services.runner.running = body.running
    services.changed()
    return Envelope(data=_state(services))


@router.post("/sim/delay")
async def set_delay(body: DelayIn, services: Changing, _principal: Dispatcher) -> Envelope[StateOut]:
    services.live.set_info_delay(body.minutes)
    services.changed()
    return Envelope(data=_state(services))


@router.post("/sim/reset")
async def reset(services: Changing, _principal: Dispatcher) -> Envelope[StateOut]:
    services.demo.cancel()
    services.live.reset()
    services.runner.running = True
    services.changed()
    return Envelope(data=_state(services))


@router.post("/sim/demo", status_code=201)
async def start_demo(services: Changing, _principal: Dispatcher) -> Envelope[CaseOut]:
    """Reset the world and play the scripted three-step emergency."""
    case = services.demo.start()
    services.runner.running = True
    services.changed()
    return Envelope(data=case_out(case, services.live))


@router.post("/sim/incidents", status_code=201)
async def add_incident(body: IncidentIn, services: Changing, _principal: Dispatcher) -> Envelope[StateOut]:
    live = services.live
    try:
        if body.kind == "traffic_jam":
            if body.case_id:
                interventions.traffic_jam_ahead(live, body.case_id)
            elif body.lat is not None and body.lon is not None:
                check_on_map(services, body.lat, body.lon)
                interventions.traffic_jam(live, body.lat, body.lon)
            else:
                raise HTTPException(
                    status_code=422, detail="A traffic jam needs a case or a location."
                )
        elif body.hospital_id is None:
            raise HTTPException(status_code=422, detail="Choose a hospital for this incident.")
        elif body.kind == "er_surge":
            interventions.er_surge(live, body.hospital_id)
        elif body.kind == "icu_full":
            interventions.fill_icu(live, body.hospital_id)
        elif body.kind == "outage":
            if not body.capability:
                raise HTTPException(
                    status_code=422, detail="Choose which service is out of action."
                )
            interventions.set_capability(live, body.hospital_id, body.capability, False)
        else:
            interventions.set_closed(live, body.hospital_id, True, "Closed from the control panel.")
    except CaseNotFound:
        raise HTTPException(status_code=404, detail=f"No case called {body.case_id}.") from None
    except KeyError:
        raise HTTPException(status_code=404, detail="No such hospital.") from None
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error).capitalize() + ".") from None
    services.changed()
    return Envelope(data=_state(services))


@router.delete("/sim/incidents/{incident_id}")
async def remove_incident(incident_id: str, services: Changing, _principal: Dispatcher) -> Envelope[StateOut]:
    try:
        interventions.clear_incident(services.live, incident_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"No incident called {incident_id}.") from None
    services.changed()
    return Envelope(data=_state(services))
