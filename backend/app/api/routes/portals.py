"""Role-scoped actions for hospital and ambulance accounts."""

from __future__ import annotations

import secrets
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.services import Services, get_services
from app.auth import Principal, require_role
from app.db.models import (
    AmbulanceCrewRow,
    AmbulanceInventoryRow,
    AmbulanceProfileRow,
    AmbulanceRow,
    HospitalCapabilityRow,
    HospitalRow,
)
from app.live import interventions

router = APIRouter(prefix="/api/portal", tags=["role dashboards"])
Svc = Annotated[Services, Depends(get_services)]
HospitalUser = Annotated[Principal, Depends(require_role("hospital", "doctor"))]
AmbulanceUser = Annotated[Principal, Depends(require_role("ambulance"))]


class HospitalUpdate(BaseModel):
    accepting: bool | None = None
    capability: str | None = Field(default=None, max_length=32)
    capability_available: bool | None = None


class CapabilityUpdate(BaseModel):
    key: str = Field(min_length=1, max_length=32, pattern=r"^[a-z0-9_]+$")
    available: bool


class HospitalResourcesUpdate(BaseModel):
    icu_beds_available: int = Field(ge=0)


class HospitalCapabilitiesUpdate(BaseModel):
    capabilities: list[CapabilityUpdate] = Field(max_length=50)


class AmbulanceUpdate(BaseModel):
    status: Literal["available", "on_duty", "maintenance"]
    notes: str = Field(default="", max_length=500)


def _hospital_resources(session: Session, hospital_id: str, services: Services) -> dict[str, object]:
    hospital = session.get(HospitalRow, hospital_id)
    if hospital is None:
        raise HTTPException(status_code=404, detail="Hospital record not found.")
    return {
        "id": hospital.id,
        "name": hospital.name,
        "kind": hospital.kind,
        "latitude": hospital.latitude,
        "longitude": hospital.longitude,
        "node": hospital.node,
        "er_bays": hospital.er_bays,
        "icu_beds": hospital.icu_beds,
        "icu_beds_total": hospital.icu_beds,
        "icu_beds_available": hospital.icu_beds_available,
        "daily_walkins": hospital.daily_walkins,
        "icu_target_occupancy": hospital.icu_target_occupancy,
        "accepting": hospital.accepting,
        "capabilities": [
            {"key": row.capability, "label": services.live.table.capability_label(row.capability), "available": row.available}
            for row in session.scalars(select(HospitalCapabilityRow).where(HospitalCapabilityRow.hospital_id == hospital_id).order_by(HospitalCapabilityRow.capability))
            if row.capability != "emergency"
        ],
        "capability_options": [
            {"key": key, "label": label}
            for key, label in sorted(services.live.table.capabilities.items())
            if key != "emergency"
        ],
    }


@router.get("/hospital/resources")
def get_hospital_resources(principal: HospitalUser, services: Svc):
    hospital_id = principal.resource_id
    if not hospital_id or hospital_id not in services.live.hospitals:
        raise HTTPException(status_code=403, detail="This account has no hospital assigned.")
    with Session(services.log._engine) as session:
        result = _hospital_resources(session, hospital_id, services)
    return {"success": True, "data": result, "error": None}


@router.put("/hospital/resources")
def update_hospital_resources(body: HospitalResourcesUpdate, principal: HospitalUser, services: Svc):
    hospital_id = principal.resource_id
    if not hospital_id or hospital_id not in services.live.hospitals:
        raise HTTPException(status_code=403, detail="This account has no hospital assigned.")
    with Session(services.log._engine) as session:
        row = session.get(HospitalRow, hospital_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Hospital record not found.")
        if body.icu_beds_available > row.icu_beds:
            raise HTTPException(status_code=422, detail="Beds in service cannot exceed total ICU beds.")
        row.icu_beds_available = body.icu_beds_available
        row.updated_by = principal.id
        session.commit()
        result = _hospital_resources(session, hospital_id, services)
    services.live.set_icu_capacity(hospital_id, body.icu_beds_available)
    services.city = services.live.city
    services.changed()
    return {"success": True, "data": result, "error": None}


@router.put("/hospital/capabilities")
def update_hospital_capabilities(body: HospitalCapabilitiesUpdate, principal: HospitalUser, services: Svc):
    hospital_id = principal.resource_id
    if not hospital_id or hospital_id not in services.live.hospitals:
        raise HTTPException(status_code=403, detail="This account has no hospital assigned.")
    keys = [item.key for item in body.capabilities]
    if len(keys) != len(set(keys)):
        raise HTTPException(status_code=422, detail="Each hospital capability can be listed only once.")
    unknown = set(keys) - (set(services.live.table.capabilities) - {"emergency"})
    if unknown:
        raise HTTPException(status_code=422, detail="One or more capabilities are not supported by this application.")
    wanted = {item.key: item.available for item in body.capabilities}
    wanted["emergency"] = True
    with Session(services.log._engine) as session:
        rows = {
            item.capability: item
            for item in session.scalars(
                select(HospitalCapabilityRow).where(HospitalCapabilityRow.hospital_id == hospital_id)
            )
        }
        for capability, current in rows.items():
            if capability not in wanted:
                session.delete(current)
            else:
                current.available = wanted[capability]
        for capability, available in wanted.items():
            if capability not in rows:
                session.add(HospitalCapabilityRow(hospital_id=hospital_id, capability=capability, available=available))
        hospital = session.get(HospitalRow, hospital_id)
        if hospital is None:
            raise HTTPException(status_code=404, detail="Hospital record not found.")
        hospital.updated_by = principal.id
        session.commit()
        result = _hospital_resources(session, hospital_id, services)

    old = services.live.hospitals[hospital_id]
    for capability in old.capabilities:
        if capability not in wanted or wanted[capability]:
            if capability in services.live.offline(hospital_id):
                interventions.set_capability(services.live, hospital_id, capability, True)
    capabilities = frozenset(wanted)
    services.live.set_hospital_capabilities(hospital_id, capabilities)
    for capability, available in wanted.items():
        if capability != "emergency" and not available:
            interventions.set_capability(services.live, hospital_id, capability, False)
    services.city = services.live.city
    services.changed()
    return {"success": True, "data": result, "error": None}


@router.post("/hospital/enrollment-code/rotate")
def rotate_hospital_enrollment_code(principal: HospitalUser, services: Svc):
    hospital_id = principal.resource_id
    if not hospital_id or hospital_id not in services.live.hospitals:
        raise HTTPException(status_code=403, detail="This account has no hospital assigned.")
    with Session(services.log._engine) as session:
        hospital = session.get(HospitalRow, hospital_id)
        if hospital is None:
            raise HTTPException(status_code=404, detail="Hospital record not found.")
        hospital.enrollment_code = secrets.token_hex(32)
        hospital.updated_by = principal.id
        code = hospital.enrollment_code
        session.commit()
    return {"success": True, "data": {"enrollment_code": code}, "error": None}


def _ambulance_profile(session: Session, user_id: int) -> dict[str, object]:
    profile = session.get(AmbulanceProfileRow, user_id)
    if profile is None:
        raise HTTPException(status_code=403, detail="This account has no ambulance registered.")
    ambulance = session.get(AmbulanceRow, profile.ambulance_id)
    if ambulance is None:
        raise HTTPException(status_code=404, detail="The linked ambulance record was not found.")
    hospital = session.get(HospitalRow, ambulance.hospital_id)
    return {
        "user_id": profile.user_id,
        "email": profile.email,
        "username": profile.username,
        "ambulance_id": ambulance.id,
        "registration_no": ambulance.registration_no,
        "ambulance_type": ambulance.ambulance_type,
        "vehicle_status": ambulance.status,
        "hospital_id": ambulance.hospital_id,
        "hospital_name": hospital.name if hospital else "Unknown hospital",
        "spo2_monitor_available": ambulance.spo2_monitor_available,
        "spo2_monitor_count": ambulance.spo2_monitor_count,
        "onboard_oxygen_cylinders": ambulance.onboard_oxygen_cylinders,
        "crew": [
            {
                "position": crew.crew_position,
                "full_name": crew.full_name,
                "role": crew.role,
                "phone": crew.phone,
                "license_no": crew.license_no,
                "shift_status": crew.shift_status,
            }
            for crew in session.scalars(
                select(AmbulanceCrewRow)
                .where(AmbulanceCrewRow.ambulance_id == ambulance.id)
                .order_by(AmbulanceCrewRow.crew_position)
            )
        ],
        "inventory": [
            {
                "item_name": item.item_name,
                "quantity": item.quantity,
                "unit": item.unit,
                "available": item.available,
                "expires_on": item.expires_on,
            }
            for item in session.scalars(
                select(AmbulanceInventoryRow)
                .where(AmbulanceInventoryRow.ambulance_id == ambulance.id)
                .order_by(AmbulanceInventoryRow.item_name)
            )
        ],
        "status": profile.status,
        "notes": profile.notes,
    }


@router.get("/ambulance/profile")
def get_ambulance_profile(principal: AmbulanceUser, services: Svc):
    with Session(services.log._engine) as session:
        result = _ambulance_profile(session, principal.id)
    return {"success": True, "data": result, "error": None}


@router.put("/ambulance/profile")
def update_ambulance_profile(body: AmbulanceUpdate, principal: AmbulanceUser, services: Svc):
    with Session(services.log._engine) as session:
        profile = session.get(AmbulanceProfileRow, principal.id)
        if profile is None:
            raise HTTPException(status_code=403, detail="This account has no ambulance registered.")
        profile.status = body.status
        profile.notes = body.notes
        session.commit()
        result = _ambulance_profile(session, principal.id)
    return {"success": True, "data": result, "error": None}


@router.put("/hospital/status")
def update_hospital_status(body: HospitalUpdate, principal: HospitalUser, services: Svc):
    hospital_id = principal.resource_id
    if not hospital_id or hospital_id not in services.live.hospitals:
        raise HTTPException(status_code=403, detail="This account has no hospital assigned.")
    if body.accepting is None and body.capability is None:
        raise HTTPException(status_code=422, detail="Provide an acceptance status or service availability.")
    if body.capability is not None and body.capability_available is None:
        raise HTTPException(status_code=422, detail="Set capability_available with the service name.")
    try:
        with Session(services.log._engine) as session:
            hospital = session.get(HospitalRow, hospital_id)
            if hospital is None:
                raise HTTPException(status_code=404, detail="Hospital record not found.")
            if body.accepting is not None:
                hospital.accepting = body.accepting
            hospital.updated_by = principal.id
            if body.capability is not None:
                capability = session.get(HospitalCapabilityRow, (hospital_id, body.capability))
                if capability is None:
                    raise HTTPException(status_code=422, detail="That service is not listed for this hospital.")
                capability.available = bool(body.capability_available)
            session.commit()
        if body.accepting is not None:
            interventions.set_closed(services.live, hospital_id, not body.accepting, "Updated by hospital staff.")
        if body.capability is not None:
            interventions.set_capability(services.live, hospital_id, body.capability, bool(body.capability_available))
    except KeyError:
        raise HTTPException(status_code=422, detail="That service is not listed for this hospital.") from None
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error).capitalize() + ".") from None
    services.changed()
    state = services.state()
    hospital = next(item for item in state.hospitals if item.id == hospital_id)
    return {"success": True, "data": hospital.model_dump(), "error": None}
