"""Builds the long-lived objects the API uses, and hands them to the routes."""

from __future__ import annotations

import itertools
import json
import time
from collections import defaultdict, deque
from collections.abc import Iterator
from dataclasses import dataclass, field

from fastapi import HTTPException, Request

from app.api.schemas import StateOut
from app.api.serialize import frame_out, state_out
from app.core.city import City, load_city
from app.core.params import load_world_params
from app.core.settings import Settings
from app.db.log import DecisionLog, make_engine
from app.domain.requirements import load_requirements
from app.live.demo import GuidedDemo
from app.live.runner import LiveRunner
from app.live.world import LiveWorld
from sqlalchemy.orm import Session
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
    city = city or load_city()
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
    )
    # Register account and portal records before the shared SQL schema is created.
    from app.auth import AccountRow, CaseOwnerRow
    from app.api.routes.portals import HospitalProfileRow
    from app.live import interventions

    _ = AccountRow, CaseOwnerRow
    log = DecisionLog(make_engine(settings.database_url))
    # Apply hospital-owned operational records after creating the schema.
    with Session(log._engine) as session:
        profiles = list(session.query(HospitalProfileRow).all())
    for profile in profiles:
        if profile.hospital_id not in live.hospitals:
            continue
        live.world.set_accepting(city.hospital_index(profile.hospital_id), profile.accepting)
        for capability in json.loads(profile.unavailable_capabilities):
            interventions.set_capability(live, profile.hospital_id, capability, False)
    live.on_decision(log.record)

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
