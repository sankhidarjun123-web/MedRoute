"""Role-scoped actions for hospital and ambulance accounts."""

from __future__ import annotations

from typing import Annotated, Literal
import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, Integer, String
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.api.services import Services, get_services
from app.auth import Principal, require_role
from app.db.log import Base
from app.live import interventions

router = APIRouter(prefix="/api/portal", tags=["role dashboards"])
Svc = Annotated[Services, Depends(get_services)]
HospitalUser = Annotated[Principal, Depends(require_role("hospital", "doctor"))]
AmbulanceUser = Annotated[Principal, Depends(require_role("ambulance"))]


class HospitalUpdate(BaseModel):
    accepting: bool | None = None
    capability: str | None = Field(default=None, max_length=32)
    capability_available: bool | None = None


class AmbulanceUpdate(BaseModel):
    status: Literal["available", "on_duty", "maintenance"]
    notes: str = Field(default="", max_length=500)


class AmbulanceProfileRow(Base):
    __tablename__ = "ambulance_profiles"

    resource_id: Mapped[str] = mapped_column(String(40), primary_key=True)
    status: Mapped[str] = mapped_column(String(20), default="available")
    notes: Mapped[str] = mapped_column(String(500), default="")
    updated_by: Mapped[int] = mapped_column(Integer)


class HospitalProfileRow(Base):
    __tablename__ = "hospital_profiles"

    hospital_id: Mapped[str] = mapped_column(String(16), primary_key=True)
    accepting: Mapped[bool] = mapped_column(Boolean, default=True)
    unavailable_capabilities: Mapped[str] = mapped_column(String(1000), default="[]")
    updated_by: Mapped[int] = mapped_column(Integer)


@router.get("/ambulance/profile")
def get_ambulance_profile(principal: AmbulanceUser, services: Svc):
    engine = services.log._engine
    with Session(engine) as session:
        profile = session.get(AmbulanceProfileRow, principal.resource_id)
        return {"success": True, "data": {"resource_id": principal.resource_id, "status": profile.status if profile else "available", "notes": profile.notes if profile else ""}, "error": None}


@router.put("/ambulance/profile")
def update_ambulance_profile(body: AmbulanceUpdate, principal: AmbulanceUser, services: Svc):
    if not principal.resource_id:
        raise HTTPException(status_code=403, detail="This account has no ambulance assigned.")
    with Session(services.log._engine) as session:
        profile = session.get(AmbulanceProfileRow, principal.resource_id)
        if profile is None:
            profile = AmbulanceProfileRow(resource_id=principal.resource_id, updated_by=principal.id)
        profile.status = body.status
        profile.notes = body.notes
        profile.updated_by = principal.id
        session.add(profile)
        session.commit()
    return {"success": True, "data": {"resource_id": principal.resource_id, "status": body.status, "notes": body.notes}, "error": None}


@router.put("/hospital/status")
def update_hospital_status(body: HospitalUpdate, principal: HospitalUser, services: Svc):
    hospital_id = principal.resource_id
    if not hospital_id or hospital_id not in services.live.hospitals:
        raise HTTPException(status_code=403, detail="This account has no hospital assigned.")
    if body.accepting is None and body.capability is None:
        raise HTTPException(status_code=422, detail="Provide an acceptance status or service availability.")
    try:
        with Session(services.log._engine) as session:
            profile = session.get(HospitalProfileRow, hospital_id)
            if profile is None:
                profile = HospitalProfileRow(
                    hospital_id=hospital_id,
                    accepting=True,
                    unavailable_capabilities="[]",
                    updated_by=principal.id,
                )
            if body.accepting is not None:
                profile.accepting = body.accepting
            unavailable = set(json.loads(profile.unavailable_capabilities))
            if body.capability is not None:
                if body.capability_available is False:
                    unavailable.add(body.capability)
                else:
                    unavailable.discard(body.capability)
                profile.unavailable_capabilities = json.dumps(sorted(unavailable))
            profile.updated_by = principal.id
            session.add(profile)
            session.commit()
        if body.accepting is not None:
            interventions.set_closed(services.live, hospital_id, not body.accepting, "Updated by hospital staff.")
        if body.capability is not None:
            if body.capability_available is None:
                raise HTTPException(status_code=422, detail="Set capability_available with the service name.")
            interventions.set_capability(services.live, hospital_id, body.capability, body.capability_available)
    except KeyError:
        raise HTTPException(status_code=422, detail="That service is not listed for this hospital.") from None
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error).capitalize() + ".") from None
    services.changed()
    state = services.state()
    hospital = next(item for item in state.hospitals if item.id == hospital_id)
    return {"success": True, "data": hospital.model_dump(), "error": None}
