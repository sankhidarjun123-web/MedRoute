"""The ways the live system could go wrong, and proof that it does not."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Sequence

import pytest
from fastapi.testclient import TestClient

from app.api.services import build_services
from app.core.city import City
from app.core.params import DecisionParams, WorldParams
from app.domain.requirements import RequirementTable
from app.domain.rerouting import (
    HOLD_NO_BETTER,
    SWITCH_INFEASIBLE,
    decide_reroute,
)
from app.domain.scoring import NOT_ACCEPTING, Candidate
from app.live import interventions
from app.live.demo import DEMO_PATIENT
from app.live.state import IN_CARE
from app.live.world import LiveWorld
from app.llm.base import ToolSpec
from app.main import create_app
from app.ml.forecast import PersistenceForecaster
from app.ml.severity import RuleSeverity
from app.routing.travel import TravelTimes
from app.sim.dispatch import DispatchBoard, Leg
from tests.api.conftest import HEART_ATTACK, corner, settings_for_tests

RULES = DecisionParams(
    info_delay_minutes=10,
    reroute_min_gain_minutes=3,
    reroute_gain_fraction=0.15,
    no_switch_zone_minutes=3,
    reevaluate_every_minutes=2,
)


def candidate(hospital_id: str, travel: float, excluded: tuple[str, ...] = ()) -> Candidate:
    return Candidate(
        hospital_id=hospital_id,
        feasible=not excluded,
        excluded_because=excluded,
        travel_min=travel,
        wait_min=0.0,
        risk_min=0.0,
        total_min=travel,
        current_load=0.5,
        load_at_arrival=0.5,
        icu_free=2,
    )


@pytest.fixture
def live(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> LiveWorld:
    return LiveWorld(city, params, table, travel, PersistenceForecaster(), RuleSeverity())


def far_corner(city: City) -> tuple[float, float]:
    node = city.graph.node_count - 1
    return float(city.graph.lat[node]), float(city.graph.lon[node])


# ------------------------------------------------------------------ rerouting


def test_an_ambulance_never_keeps_driving_to_a_closed_hospital() -> None:
    """Even when no other hospital has everything the patient needs, an open hospital
    beats a closed one."""
    closed = candidate("A", 6, (NOT_ACCEPTING, "cath_lab"))
    open_but_lacking = candidate("B", 9, ("cath_lab",))
    decision = decide_reroute(closed, open_but_lacking, RULES)
    assert decision.switch
    assert decision.reason == SWITCH_INFEASIBLE


def test_no_switch_between_two_open_hospitals_that_both_lack_something() -> None:
    decision = decide_reroute(
        candidate("A", 6, ("cath_lab",)), candidate("B", 4, ("cath_lab",)), RULES
    )
    assert not decision.switch
    assert decision.reason == HOLD_NO_BETTER


def test_no_switch_from_one_closed_hospital_to_another() -> None:
    decision = decide_reroute(
        candidate("A", 6, (NOT_ACCEPTING,)), candidate("B", 4, (NOT_ACCEPTING,)), RULES
    )
    assert not decision.switch


def test_live_ambulance_leaves_a_closed_hospital_even_with_no_perfect_alternative(
    live: LiveWorld, city: City
) -> None:
    """Close every hospital that could treat the patient: the ambulance must still end up
    heading somewhere that is open."""
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    for hospital in city.hospitals:
        if "cath_lab" in hospital.capabilities:
            interventions.set_closed(live, hospital.id, True)
    destination = city.hospitals[live.cases[case.id].trip.hospital_index]
    assert "cath_lab" not in destination.capabilities
    assert live.world.status(city.hospital_index(destination.id)).accepting


# ---------------------------------------------------------------------- resets


def test_reset_restores_every_setting(live: LiveWorld) -> None:
    default = live.info_delay
    generation = live.generation
    live.set_info_delay(default + 20)
    live.reset()
    assert live.info_delay == default
    assert live.generation == generation + 1


def test_a_reworded_explanation_from_before_a_reset_is_not_attached_to_a_new_case(
    live: LiveWorld, city: City
) -> None:
    old = live.create_case(DEMO_PATIENT, *far_corner(city))
    old_generation = live.generation
    live.reset()
    new = live.create_case(DEMO_PATIENT, *far_corner(city))
    assert new.id == old.id  # case numbers start again after a reset

    assert not live.set_narrative(
        new.id, new.narrative_version, "Written for the old case.", old_generation
    )
    assert live.cases[new.id].narrative is None
    assert live.set_narrative(
        new.id, new.narrative_version, "Written for this case.", live.generation
    )


# ------------------------------------------------------------------ the clock


def test_treatment_event_carries_the_minute_treatment_began(live: LiveWorld, city: City) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    live.advance(240.0)
    done = live.cases[case.id]
    assert done.status == IN_CARE
    event = next(e for e in live.events if e.kind == "care" and e.case_id == case.id)
    assert event.minute == done.care_minute


def test_one_failing_ambulance_does_not_stop_the_clock(
    live: LiveWorld, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def explode(*_: object) -> None:
        raise RuntimeError("unexpected")

    monkeypatch.setattr(live, "_dispatch_background", explode)
    start = live.minute
    with caplog.at_level(logging.ERROR):
        live.advance(60.0)
    assert live.minute == start + 60, "time must keep moving"
    assert "the simulation is carrying on" in caplog.text
    assert live.background == {}


def test_a_failing_recheck_does_not_stop_the_clock(
    live: LiveWorld, city: City, monkeypatch: pytest.MonkeyPatch
) -> None:
    live.create_case(DEMO_PATIENT, *far_corner(city))
    start = live.minute

    def explode(*_: object) -> None:
        raise RuntimeError("unexpected")

    monkeypatch.setattr(live, "_review", explode)
    live.advance(3.0)
    assert live.minute == start + 3


# ------------------------------------------------------------- dispatch board


def test_a_patient_delivered_in_the_reports_own_minute_counts_as_unseen() -> None:
    """A status report describes the start of its minute, so it cannot include a patient
    who was delivered during that minute."""
    board = DispatchBoard()
    board.set(1, Leg(hospital_index=0, arrival_minute=100, needs_icu=False))
    board.delivered(1, 100)
    assert board.unseen(0, after=100, until=120) == 1
    assert board.unseen(0, after=101, until=120) == 0
    assert board.unseen(1, after=100, until=120) == 0


# ---------------------------------------------- the API with a language model


class RewordingModel:
    """A stand-in for Gemini that rewords by repeating the facts it was given."""

    def __init__(self) -> None:
        self.asked = 0

    async def text(self, system: str, prompt: str) -> str:
        self.asked += 1
        await asyncio.sleep(0)
        return prompt

    async def converse(
        self,
        system: str,
        turns: Sequence[tuple[str, str]],
        tools: Sequence[ToolSpec],
        run_tool: Callable[[str, dict], dict],
    ) -> str:
        return "From the model."


def test_actions_work_when_a_language_model_is_configured(city: City) -> None:
    """With a model present, every change schedules a background rewording. That must not
    break the request, which is what happens if it is attempted off the event loop."""
    model = RewordingModel()
    services = build_services(settings_for_tests(), city=city, model=model)
    with TestClient(create_app(settings_for_tests(), services)) as client:
        services.runner.running = False
        created = client.post("/api/cases", json={"patient": HEART_ATTACK, **corner(city)})
        assert created.status_code == 201, created.text
        case = created.json()["data"]

        closed = client.post(
            "/api/sim/incidents", json={"kind": "closure", "hospital_id": case["destination_id"]}
        )
        assert closed.status_code == 201, closed.text
        assert client.post("/api/sim/delay", json={"minutes": 5}).status_code == 200
        assert client.post("/api/sim/demo").status_code == 201
        assert client.post("/api/sim/reset").status_code == 200

        chat = client.post("/api/assistant", json={"message": "Why this hospital?"}).json()["data"]
        assert chat == {
            "reply": "From the model.",
            "source": "gemini",
            "suggestions": chat["suggestions"],
        }
    assert model.asked >= 1, "the explanation should have been sent for rewording"


def test_the_reworded_explanation_reaches_the_case(city: City) -> None:
    model = RewordingModel()
    services = build_services(settings_for_tests(), city=city, model=model)
    with TestClient(create_app(settings_for_tests(), services)) as client:
        services.runner.running = False
        case = client.post("/api/cases", json={"patient": HEART_ATTACK, **corner(city)}).json()[
            "data"
        ]
        narrative = None
        for _ in range(40):  # the rewording happens in the background, a moment later
            narrative = client.get(f"/api/cases/{case['id']}").json()["data"]["explanation"][
                "narrative"
            ]
            if narrative:
                break
        assert narrative is not None
        assert case["destination_name"] in narrative
