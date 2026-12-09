"""Builds the long-lived objects the API uses, and hands them to the routes."""

from __future__ import annotations

import itertools
import time
from collections import defaultdict, deque
from collections.abc import Iterator
from dataclasses import dataclass, field

from fastapi import HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.schemas import StateOut
from app.api.serialize import frame_out, state_out
from app.core.city import City, load_city_from_database
from app.core.params import DATA_DIR, load_world_params
from app.core.settings import Settings
from app.db.log import DecisionLog, make_engine
from app.domain.requirements import load_requirements
from app.live.demo import GuidedDemo
from app.live.runner import LiveRunner
from app.live.world import LiveWorld
from app.llm.assistant import Assistant
from app.llm.base import ChatModel
from app.llm.narrator import Narrator
from app.ml.forecast import load_forecaster
from app.ml.severity import RuleSeverity, load_severity_model
from app.routing.travel import TravelTimes

WINDOW_SECONDS = 60.0


class RateLimiter:
    """At most `limit` requests per client per minute. Small, in-memory, good enough here."""

    def __init__(self, limit: int) -> None:
        self._limit = limit
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, client: str) -> None:
        now = time.monotonic()
        hits = self._hits[client]
        while hits and now - hits[0] > WINDOW_SECONDS:
            hits.popleft()
        if len(hits) >= self._limit:
            raise HTTPException(status_code=429, detail="Too many requests. Please wait a moment.")
        hits.append(now)


@dataclass
class Services:
    settings: Settings
    city: City
    live: LiveWorld
    runner: LiveRunner
    demo: GuidedDemo
    log: DecisionLog
    assistant: Assistant
    narrator: Narrator
    changes: RateLimiter
    chat: RateLimiter
    _revisions: Iterator[int] = field(default_factory=lambda: itertools.count(1))

    def state(self) -> StateOut:
        """The full state, stamped with the next revision number."""
        return state_out(
            self.live,
            self.runner.running,
            self.runner.speed,
            self.demo.active,
            revision=next(self._revisions),
        )

    def state_json(self) -> str:
        return self.state().model_dump_json()

    def frame_json(self) -> str:
        return frame_out(self.live, self.runner.running, self.runner.speed).model_dump_json()

    def changed(self) -> None:
        """Call after anything changes: starts any rewording and updates every dashboard."""
        self.narrator.sync()
        self.runner.push_state()


def _language_model(settings: Settings) -> ChatModel | None:
    if not settings.gemini_api_key:
        return None
    from app.llm.client import GeminiModel

    return GeminiModel(settings.gemini_api_key, settings.gemini_model, settings.llm_timeout_seconds)


def build_services(
    settings: Settings, city: City | None = None, model: ChatModel | None = None
) -> Services:
    if not settings.database_url:
        raise RuntimeError("Set DATABASE_URL to your PostgreSQL connection string before starting MedRoute.")
    if city is None and not settings.database_url.startswith(
        ("postgresql://", "postgresql+psycopg://", "postgres://")
    ):
        raise RuntimeError("MedRoute requires PostgreSQL. Set DATABASE_URL to your Neon connection string.")

    # Import every mapped table before create_all; the SQL files in /sql are the
    # canonical Neon schema and seed data, while create_all supports fresh local setup.
    from app.auth import AccountRow, CaseOwnerRow
    from app.db.models import (
        AmbulanceCrewRow,
        AmbulanceInventoryRow,
        AmbulanceProfileRow,
        AmbulanceRow,
        CitySettingsRow,
        HospitalCapabilityRow,
        HospitalNotificationRow,
        HospitalRow,
    )
    from app.live.state import AmbulanceSupply, AmbulanceUnit

    _ = AccountRow, CaseOwnerRow, AmbulanceProfileRow, CitySettingsRow
    _ = AmbulanceCrewRow, AmbulanceInventoryRow, AmbulanceRow, HospitalCapabilityRow
    _ = HospitalNotificationRow, HospitalRow
    log = DecisionLog(make_engine(settings.database_url))
    city = city or load_city_from_database(DATA_DIR / "city" / "roads.npz", log._engine)
    with Session(log._engine) as session:
        vehicle_rows = list(session.scalars(select(AmbulanceRow).order_by(AmbulanceRow.id)))
        inventory_rows = list(session.scalars(select(AmbulanceInventoryRow)))
        crew_rows = list(session.scalars(select(AmbulanceCrewRow)))
        profile_rows = list(session.scalars(select(AmbulanceProfileRow)))
    inventory_by_vehicle: dict[str, list[AmbulanceSupply]] = {}
    for row in inventory_rows:
        inventory_by_vehicle.setdefault(row.ambulance_id, []).append(
            AmbulanceSupply(row.item_name, row.quantity, row.available)
        )
    crew_by_vehicle: dict[str, list[str]] = {}
    for row in crew_rows:
        if row.shift_status == "on_shift":
            crew_by_vehicle.setdefault(row.ambulance_id, []).append(row.role)
    profile_status = {row.ambulance_id: row.status for row in profile_rows}
    ambulance_fleet = tuple(
        AmbulanceUnit(
            id=row.id,
            registration_no=row.registration_no,
            hospital_id=row.hospital_id,
            ambulance_type=row.ambulance_type,
            status=(row.status if row.status != "available" else profile_status.get(row.id, "available")),
            spo2_monitor_count=(row.spo2_monitor_count if row.spo2_monitor_available else 0),
            oxygen_cylinders=row.onboard_oxygen_cylinders,
            supplies=tuple(inventory_by_vehicle.get(row.id, ())),
            crew_roles=tuple(crew_by_vehicle.get(row.id, ())),
        )
        for row in vehicle_rows
    )
    params = load_world_params()
    travel = TravelTimes(city.graph, [h.node for h in city.hospitals], params.traffic)
    live = LiveWorld(
        city,
        params,
        load_requirements(),
        travel,
        load_forecaster(settings.forecaster, hospital_ids=[h.id for h in city.hospitals]),
        load_severity_model() if settings.severity == "model" else RuleSeverity(),
        seed=settings.seed,
        background=settings.background_ambulances,
        ambulance_fleet=ambulance_fleet,
    )
    from app.live import interventions

    # Restore persisted acceptance and capability availability into the live world.
    with Session(log._engine) as session:
        hospitals = list(session.scalars(select(HospitalRow)).all())
        unavailable = list(
            session.scalars(
                select(HospitalCapabilityRow).where(
                    HospitalCapabilityRow.available.is_(False),
                    HospitalCapabilityRow.capability != "emergency",
                )
            ).all()
        )
    for hospital in hospitals:
        if hospital.id in live.hospitals:
            live.world.set_accepting(city.hospital_index(hospital.id), hospital.accepting)
    for capability in unavailable:
        if capability.hospital_id in live.hospitals:
            interventions.set_capability(live, capability.hospital_id, capability.capability, False)
    live.on_decision(log.record)
    from app.db.notifications import HospitalNotificationLog

    live.on_decision(HospitalNotificationLog(log._engine, live).record)

    runner = LiveRunner(live, settings.speed)
    model = model or _language_model(settings)
    services = Services(
        settings=settings,
        city=city,
        live=live,
        runner=runner,
        demo=GuidedDemo(live),
        log=log,
        assistant=Assistant(live, model, settings.llm_timeout_seconds),
        narrator=Narrator(live, model, runner.push_state),
        changes=RateLimiter(240),
        chat=RateLimiter(settings.assistant_requests_per_minute),
    )
    runner.set_serializers(services.frame_json, services.state_json)
    runner.after_each_minute(services.narrator.sync)
    return services


def get_services(request: Request) -> Services:
    return request.app.state.services


def client_of(request: Request) -> str:
    return request.client.host if request.client else "unknown"
