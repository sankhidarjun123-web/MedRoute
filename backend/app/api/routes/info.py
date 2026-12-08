"""Routes that describe the system: health, city details, evidence, the log, the assistant."""

from __future__ import annotations

import json
import logging
import math
from functools import lru_cache
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi import HTTPException

from app.api.presets import ACUITY_LABELS, DISCLAIMER, PRESETS
from app.api.schemas import (
    AssistantIn,
    AssistantOut,
    CategoryOut,
    Envelope,
    HealthOut,
    LogEntryOut,
    LogOut,
    MetaOut,
    RoadsOut,
)
from app.api.serialize import clock_label
from app.api.services import Services, client_of, get_services
from app.auth import Principal, owns_case, require_role
from app.core.city import City
from app.core.params import MODELS_DIR, REPO_ROOT
from app.domain.models import Category
from app.live.runner import SPEEDS
from app.llm.assistant import suggestions
from app.routing.roads import major_road_lines

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["info"])
Svc = Annotated[Services, Depends(get_services)]

EVIDENCE_FILES = {
    "experiments": REPO_ROOT / "backend" / "results" / "experiments.json",
    "forecast": MODELS_DIR / "forecast_meta.json",
    "severity": MODELS_DIR / "severity_meta.json",
}


@router.get("/health")
def health(services: Svc) -> Envelope[HealthOut]:
    live = services.live
    return Envelope(
        data=HealthOut(
            status="ok",
            clock=clock_label(live.clock),
            hospitals=len(live.hospitals),
            severity_source=live.severity.name,
            forecaster=live.forecaster.name,
        )
    )


@router.get("/meta")
def meta(services: Svc) -> Envelope[MetaOut]:
    city, live = services.city, services.live
    return Envelope(
        data=MetaOut(
            city=city.name,
            centre=(city.lat, city.lon),
            bounds=city.graph.bounds,
            radius_m=city.radius_m,
            categories=[
                CategoryOut(key=c.value, label=live.table.category_label(c)) for c in Category
            ],
            presets=list(PRESETS),
            acuity_labels=ACUITY_LABELS,
            severity_source=live.severity.name,
            forecaster=live.forecaster.name,
            assistant=services.assistant.source,  # type: ignore[arg-type]
            speeds=list(SPEEDS),
            disclaimer=DISCLAIMER,
        )
    )


@lru_cache(maxsize=2)
def _roads(city: City) -> RoadsOut:
    return RoadsOut(
        major=major_road_lines(city.graph, ("motorway", "trunk", "primary")),
        medium=major_road_lines(city.graph, ("secondary", "tertiary")),
        minor=major_road_lines(city.graph, ("residential", "service")),
    )


@router.get("/roads")
def roads(services: Svc) -> Envelope[RoadsOut]:
    return Envelope(data=_roads(services.city))


@router.get("/log")
def decision_log(
    services: Svc,
    _principal: Annotated[Principal, Depends(require_role("dispatcher"))],
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> Envelope[LogOut]:
    hospitals = services.live.hospitals
    entries = [
        LogEntryOut(
            id=row.id,
            recorded_at=row.recorded_at.isoformat(timespec="seconds"),
            case_id=row.case_id,
            clock=clock_label(row.sim_minute),
            kind=row.kind,
            hospital_name=hospitals[row.hospital_id].name
            if row.hospital_id in hospitals
            else row.hospital_id,
            category=row.category,
            acuity=row.acuity,
            text=row.text,
        )
        for row in services.log.recent(limit)
    ]
    return Envelope(data=LogOut(total=services.log.count(), entries=entries))


def _without_nan(value: Any) -> Any:
    """NaN is not valid JSON; a browser would reject the whole response over one of them."""
    if isinstance(value, float) and math.isnan(value):
        return None
    if isinstance(value, dict):
        return {key: _without_nan(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_without_nan(item) for item in value]
    return value


@router.get("/evidence")
def evidence() -> Envelope[dict[str, Any]]:
    """The experiment results and model accuracy figures, as written by the training
    and experiment scripts. A part that has not been generated yet is null."""
    document: dict[str, Any] = {}
    for name, path in EVIDENCE_FILES.items():
        try:
            document[name] = _without_nan(json.loads(path.read_text(encoding="utf-8")))
        except FileNotFoundError:
            document[name] = None
        except (OSError, json.JSONDecodeError):
            log.exception("Could not read %s", path)
            document[name] = None
    return Envelope(data=document)


@router.post("/assistant")
async def ask_assistant(
    body: AssistantIn,
    request: Request,
    services: Svc,
    principal: Annotated[Principal, Depends(require_role("patient", "hospital", "doctor", "ambulance", "dispatcher"))],
) -> Envelope[AssistantOut]:
    if body.case_id:
        case = services.live.cases.get(body.case_id)
        visible = principal.role == "dispatcher" or (principal.role == "patient" and owns_case(services.log._engine, principal, body.case_id))
        if case and principal.role in ("hospital", "doctor"):
            visible = services.city.hospitals[case.trip.hospital_index].id == principal.resource_id
        if case and principal.role == "ambulance":
            visible = case.ambulance_id == principal.resource_id
        if not case or not visible:
            raise HTTPException(status_code=404, detail="No case called that for this account.")
    services.chat.check(client_of(request))
    history = [(turn.role, turn.text) for turn in body.history]
    reply, source = await services.assistant.reply(body.message, body.case_id, history)
    return Envelope(
        data=AssistantOut(reply=reply, source=source, suggestions=suggestions(body.case_id))  # type: ignore[arg-type]
    )
