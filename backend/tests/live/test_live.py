from __future__ import annotations

import pytest

from app.core.city import City
from app.core.params import MINUTES_PER_DAY, WorldParams
from app.domain.models import Category, Patient, Vitals
from app.domain.requirements import RequirementTable
from app.live import interventions
from app.live.demo import DEMO_PATIENT, GuidedDemo, pick_origin
from app.live.runner import LiveRunner
from app.live.state import ARRIVED, EN_ROUTE, IN_CARE
from app.live.world import DEFAULT_START_MINUTE, CaseNotFound, LiveWorld
from app.ml.forecast import PersistenceForecaster
from app.ml.severity import RuleSeverity
from app.routing.travel import TravelTimes

MINOR = Patient(24, "M", Category.TRAUMA, Vitals(82, 16, 124, 99, 36.8))


@pytest.fixture
def live(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> LiveWorld:
    return LiveWorld(city, params, table, travel, PersistenceForecaster(), RuleSeverity())


def far_corner(city: City) -> tuple[float, float]:
    node = city.graph.node_count - 1
    return float(city.graph.lat[node]), float(city.graph.lon[node])


def drive_until_arrival(live: LiveWorld, case_id: str, limit_minutes: int = 120) -> None:
    for _ in range(limit_minutes * 4):
        if live.cases[case_id].status != EN_ROUTE:
            return
        live.advance(0.25)
    raise AssertionError("the ambulance never arrived")


# ----------------------------------------------------------------- start-up


def test_starts_in_the_evening_rush_with_busy_hospitals(live: LiveWorld) -> None:
    assert live.minute == DEFAULT_START_MINUTE
    loads = [live.world.load_at(i, live.minute) for i in range(len(live.city.hospitals))]
    assert max(loads) > 0.5, "hospitals should already be busy when the demo begins"
    assert list(live.events)[-1].title == "Simulation ready"


def test_reset_always_gives_the_same_world(live: LiveWorld, city: City) -> None:
    def snapshot() -> list:
        return [live.world.status(i) for i in range(len(city.hospitals))]

    first = snapshot()
    live.create_case(DEMO_PATIENT, *far_corner(city))
    live.advance(30.0)
    assert snapshot() != first
    live.reset()
    assert snapshot() == first
    assert live.cases == {} and live.incidents == {}


# ------------------------------------------------------------------- a case


def test_a_case_is_assessed_dispatched_and_logged(live: LiveWorld, city: City) -> None:
    seen = []
    live.on_decision(lambda case, decision: seen.append((case.id, decision.kind)))
    case = live.create_case(DEMO_PATIENT, *far_corner(city))

    assert case.id == "C-001" and case.status == EN_ROUTE
    assert case.assessment.acuity == 1 and case.rule_acuity == 1
    assert "cath_lab" in case.needs.required
    destination = city.hospitals[case.trip.hospital_index]
    assert "cath_lab" in destination.capabilities
    assert case.recommendation.chosen.hospital_id == destination.id
    assert case.explanation.headline.startswith(destination.name)
    assert seen == [("C-001", "dispatch")]
    assert live.board.inbound(case.trip.hospital_index) >= 1


def test_ambulance_moves_and_reaches_care(live: LiveWorld, city: City) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    start_position, start_eta = case.trip.position(city.graph), case.trip.remaining_min

    assert live.advance(0.25) is False  # a quarter of a minute: no whole minute yet
    moved = live.cases[case.id]
    assert moved.trip.position(city.graph) != start_position
    assert moved.trip.remaining_min == pytest.approx(start_eta - 0.25)
    assert live.advance(1.0) is True

    drive_until_arrival(live, case.id)
    arrived = live.cases[case.id]
    assert arrived.status in (ARRIVED, IN_CARE)
    assert arrived.arrived_minute is not None
    assert arrived.arrived_minute - arrived.created_minute >= int(start_eta)

    live.advance(240.0)
    done = live.cases[case.id]
    assert done.status == IN_CARE and done.care_minute is not None
    assert done.care_minute >= done.arrived_minute  # type: ignore[operator]
    kinds = [d.kind for d in done.decisions]
    assert kinds[0] == "dispatch" and "arrival" in kinds and kinds[-1] == "care"


def test_patient_who_needs_intensive_care_takes_an_icu_bed(live: LiveWorld, city: City) -> None:
    breathless = Patient(
        66, "F", Category.RESPIRATORY, Vitals(112, 30, 104, 84, 37.9, on_oxygen=True)
    )
    case = live.create_case(breathless, *far_corner(city))
    assert case.needs_icu_bed
    index = case.trip.hospital_index
    assert city.hospitals[index].icu_beds > 0
    drive_until_arrival(live, case.id)
    arrived = live.cases[case.id]
    assert arrived.status == IN_CARE and arrived.care_minute == arrived.arrived_minute


def test_unknown_case_raises(live: LiveWorld) -> None:
    with pytest.raises(CaseNotFound):
        live.case("C-404")


def test_advancing_by_nothing_does_nothing(live: LiveWorld) -> None:
    assert live.advance(0.0) is False
    assert live.advance(-1.0) is False
    assert live.minute == DEFAULT_START_MINUTE


# ---------------------------------------------------------------- rerouting


def test_closing_the_destination_reroutes_immediately(live: LiveWorld, city: City) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    first = city.hospitals[case.trip.hospital_index]
    interventions.set_closed(live, first.id, True, "Test closure.")

    after = live.cases[case.id]
    assert city.hospitals[after.trip.hospital_index].id != first.id
    assert after.reroutes == 1
    assert after.narrative_version == case.narrative_version + 1
    assert "can no longer take this patient (not accepting ambulances)" in after.decisions[-1].text
    assert any(e.kind == "reroute" and e.tone == "warn" for e in live.events)


def test_reopening_removes_the_incident(live: LiveWorld, city: City) -> None:
    hospital = city.hospitals[0]
    incident = interventions.set_closed(live, hospital.id, True)
    assert incident is not None and incident.id in live.incidents
    assert (
        interventions.set_closed(live, hospital.id, True) is incident
    )  # closing twice changes nothing
    interventions.clear_incident(live, incident.id)
    assert live.incidents == {} and live.world.status(0).accepting


def test_a_rush_is_only_acted_on_once_the_status_report_catches_up(
    live: LiveWorld, city: City
) -> None:
    """Hospital status reaches the system late. A sudden rush at the destination is
    invisible until the next report, then the ambulance is redirected."""
    live.set_info_delay(10)
    case = live.create_case(MINOR, *far_corner(city))
    first = city.hospitals[case.trip.hospital_index]
    interventions.er_surge(live, first.id)
    interventions.er_surge(live, first.id)
    assert live.cases[case.id].reroutes == 0, "the rush has not been reported yet"

    live.set_info_delay(0)  # the report arrives
    after = live.cases[case.id]
    assert after.reroutes == 1
    assert "sooner to care than continuing" in after.decisions[-1].text


def test_crew_override_is_respected_until_that_hospital_closes(live: LiveWorld, city: City) -> None:
    live.set_info_delay(0)
    case = live.create_case(MINOR, *far_corner(city))
    recommended = city.hospitals[case.trip.hospital_index].id
    other = next(
        c.hospital_id for c in case.recommendation.candidates if c.hospital_id != recommended
    )

    overridden = live.override(case.id, other)
    assert overridden.overridden and city.hospitals[overridden.trip.hospital_index].id == other
    interventions.er_surge(live, other)  # worse for the patient, but the crew decided
    assert city.hospitals[live.cases[case.id].trip.hospital_index].id == other

    interventions.set_closed(live, other, True)
    after = live.cases[case.id]
    assert city.hospitals[after.trip.hospital_index].id != other
    assert not after.overridden


def test_override_rejects_bad_requests(live: LiveWorld, city: City) -> None:
    case = live.create_case(MINOR, *far_corner(city))
    current = city.hospitals[case.trip.hospital_index].id
    with pytest.raises(ValueError, match="already heading"):
        live.override(case.id, current)
    with pytest.raises(KeyError, match="unknown hospital"):
        live.override(case.id, "NOPE")
    drive_until_arrival(live, case.id)
    with pytest.raises(ValueError, match="already arrived"):
        live.override(case.id, city.hospitals[0].id)


# ---------------------------------------------------------------- incidents


def test_traffic_jam_slows_the_trip_and_then_clears(live: LiveWorld, city: City) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    hospital = city.hospitals[case.trip.hospital_index]
    before = case.trip.remaining_min
    jam = interventions.traffic_jam(live, hospital.lat, hospital.lon)

    slowed = live.cases[case.id]
    still_going_there = slowed.trip.hospital_index == case.trip.hospital_index
    assert slowed.reroutes == 1 or (still_going_there and slowed.trip.remaining_min > before)
    assert jam.id in live.incidents and live.jams

    live.advance(float(interventions.JAM_MINUTES + 1))
    assert jam.id not in live.incidents and not live.jams
    assert any("cleared" in e.title for e in live.events)


def test_jam_ahead_needs_a_moving_ambulance_with_road_left(live: LiveWorld, city: City) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    incident = interventions.traffic_jam_ahead(live, case.id)
    assert case.id in incident.label
    drive_until_arrival(live, case.id)
    with pytest.raises(ValueError, match="already arrived"):
        interventions.traffic_jam_ahead(live, case.id)

    near = live.create_case(MINOR, *far_corner(city))
    while live.cases[near.id].trip.remaining_min >= interventions.MIN_REMAINING_FOR_JAM - 0.5:
        live.advance(0.25)
    assert live.cases[near.id].status == EN_ROUTE
    with pytest.raises(ValueError, match="too close"):
        interventions.traffic_jam_ahead(live, near.id)


def test_full_icu_and_unknown_ids(live: LiveWorld, city: City) -> None:
    hospital = city.hospitals[0]
    interventions.fill_icu(live, hospital.id)
    assert live.world.status(0).icu_occupied == hospital.icu_beds
    with pytest.raises(KeyError):
        interventions.er_surge(live, "NOPE")
    with pytest.raises(KeyError):
        interventions.clear_incident(live, "I-999")


# ------------------------------------------------------ the rest of the city


def test_other_ambulances_come_and_go(live: LiveWorld) -> None:
    seen = 0
    for _ in range(90):
        live.advance(1.0)
        seen = max(seen, len(live.background))
    assert seen >= 1, "other ambulances should be on the road during the evening rush"
    assert all(not a.trip.arrived or a.trip.remaining_min == 0 for a in live.background.values())


def test_background_ambulances_can_be_switched_off(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> None:
    quiet = LiveWorld(
        city, params, table, travel, PersistenceForecaster(), RuleSeverity(), background=False
    )
    quiet.advance(60.0)
    assert quiet.background == {}


def test_world_restarts_when_its_generated_days_run_out(
    city: City,
    params: WorldParams,
    table: RequirementTable,
    travel: TravelTimes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("app.live.world.HORIZON_DAYS", 2)
    short = LiveWorld(
        city,
        params,
        table,
        travel,
        PersistenceForecaster(),
        RuleSeverity(),
        start_minute=2 * MINUTES_PER_DAY - 6,
    )
    short.advance(10.0)
    assert any(e.title == "Simulation restarted" for e in short.events)
    assert short.minute >= 2 * MINUTES_PER_DAY - 6


def test_narrative_is_only_attached_to_the_explanation_it_was_written_for(
    live: LiveWorld, city: City
) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    assert not live.set_narrative(case.id, case.narrative_version + 1, "stale")
    assert not live.set_narrative("C-404", 1, "nobody")
    assert live.set_narrative(case.id, case.narrative_version, "Fresh wording.")
    assert live.cases[case.id].narrative == "Fresh wording."


def test_preview_does_not_create_a_case(live: LiveWorld, city: City) -> None:
    recommendation, acuity = live.preview(DEMO_PATIENT, *far_corner(city))
    assert acuity == 1 and recommendation.chosen.feasible
    assert live.cases == {}


# ------------------------------------------------------------ guided demo


def run_demo(live: LiveWorld) -> list[str]:
    demo = GuidedDemo(live)
    case = demo.start()
    assert demo.active
    drive_until_arrival(live, case.id)
    return [d.kind for d in live.cases[case.id].decisions] + [
        d.text for d in live.cases[case.id].decisions
    ]


def test_guided_demo_plays_out_and_is_repeatable(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> None:
    def fresh() -> LiveWorld:
        return LiveWorld(city, params, table, travel, PersistenceForecaster(), RuleSeverity())

    first, second = run_demo(fresh()), run_demo(fresh())
    assert first == second, "the demo must play out identically every time"
    assert first[0] == "dispatch" and "reroute" in first and "arrival" in first


def test_demo_origin_is_near_a_hospital_that_cannot_help(live: LiveWorld, city: City) -> None:
    lat, lon = pick_origin(live)
    recommendation, _ = live.preview(DEMO_PATIENT, lat, lon)
    nearest = live.hospitals[recommendation.nearest_id]
    assert "cath_lab" not in nearest.capabilities
    assert recommendation.chosen.hospital_id != nearest.id


def test_demo_can_be_cancelled(live: LiveWorld) -> None:
    demo = GuidedDemo(live)
    case = demo.start()
    demo.cancel()
    assert not demo.active
    drive_until_arrival(live, case.id)
    assert live.cases[case.id].reroutes == 0


# ------------------------------------------------------------------ runner


def test_runner_steps_time_and_notifies_listeners(live: LiveWorld) -> None:
    runner = LiveRunner(live, speed=1.0)
    runner.set_serializers(lambda: "frame", lambda: "state")
    minutes_seen = []
    runner.after_each_minute(lambda: minutes_seen.append(live.minute))
    queue = runner.subscribe()

    assert runner.step(0.5) is False
    assert runner.step(0.6) is True
    assert minutes_seen == [DEFAULT_START_MINUTE + 1]

    runner.push_state()
    assert queue.get_nowait() == ("state", "state")
    runner.running = False
    assert runner.step(5.0) is False and live.minute == DEFAULT_START_MINUTE + 1


def test_a_slow_listener_loses_old_updates_not_new_ones(live: LiveWorld) -> None:
    from app.live.runner import QUEUE_SIZE

    runner = LiveRunner(live, speed=1.0)
    counter = iter(range(10_000))
    runner.set_serializers(lambda: "frame", lambda: str(next(counter)))
    queue = runner.subscribe()
    for _ in range(QUEUE_SIZE + 5):
        runner.push_state()
    assert queue.qsize() == QUEUE_SIZE
    assert queue.get_nowait() == ("state", "5")
