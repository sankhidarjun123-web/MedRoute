"""What a hospital desk can do: confirm it is ready, turn a patient away, report a service down."""

from __future__ import annotations

import pytest

from app.core.city import City
from app.core.params import WorldParams
from app.domain.models import Category, Patient, Vitals
from app.domain.requirements import ICU_BED, RequirementTable
from app.live import interventions
from app.live.demo import DEMO_PATIENT, GuidedDemo
from app.live.state import EN_ROUTE, OUTAGE, LiveCase
from app.live.world import CaseNotFound, LiveWorld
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


def destination_of(live: LiveWorld, case: LiveCase) -> str:
    return live.city.hospitals[live.cases[case.id].trip.hospital_index].id


def needed_service(case: LiveCase) -> str:
    return sorted(case.needs.required - {ICU_BED})[0]


def other_hospital(live: LiveWorld, *taken: str) -> str:
    return next(h for h in live.hospitals if h not in taken)


# ------------------------------------------------------------ service outages


def test_losing_the_needed_service_reroutes_but_the_hospital_stays_open(
    live: LiveWorld, city: City
) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    first = destination_of(live, case)
    incident = interventions.set_capability(live, first, needed_service(case), False)

    assert incident is not None and incident.kind == OUTAGE
    assert live.offline(first) == {needed_service(case)}
    assert destination_of(live, case) != first
    assert live.cases[case.id].reroutes == 1
    index = city.hospital_index(first)
    assert live.world.status(index).accepting, "only one service is down, not the hospital"


def test_an_outage_does_not_rule_a_hospital_out_for_patients_who_do_not_need_it(
    live: LiveWorld, city: City
) -> None:
    minor = live.create_case(MINOR, *far_corner(city))
    spare = {"emergency"} | set(minor.needs.required)
    equipped = next(h for h in city.hospitals if h.capabilities - spare)
    service = sorted(equipped.capabilities - spare)[0]
    going_to = destination_of(live, minor)

    interventions.set_capability(live, equipped.id, service, False)

    after = live.cases[minor.id]
    candidate = after.recommendation.candidate(equipped.id)
    assert candidate is not None and candidate.feasible, "a minor injury does not need it"
    assert destination_of(live, minor) == going_to
    assert after.reroutes == 0


def test_repeating_an_outage_changes_nothing_and_it_can_be_put_right(
    live: LiveWorld, city: City
) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    hospital, service = destination_of(live, case), needed_service(case)
    first = interventions.set_capability(live, hospital, service, False)
    again = interventions.set_capability(live, hospital, service, False)
    assert first is not None and again is not None and again.id == first.id
    assert len(live.incidents) == 1

    interventions.clear_incident(live, first.id)
    assert live.incidents == {} and live.offline(hospital) == frozenset()
    assert list(live.events)[-1].tone == "good"


def test_an_outage_needs_a_service_the_hospital_actually_has(live: LiveWorld) -> None:
    hospital = next(iter(live.hospitals))
    with pytest.raises(ValueError, match="does not have this service"):
        interventions.set_capability(live, hospital, "teleporter", False)
    with pytest.raises(KeyError):
        interventions.set_capability(live, "NOPE", "cath_lab", False)


def test_a_reset_forgets_every_outage(live: LiveWorld, city: City) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    hospital = destination_of(live, case)
    interventions.set_capability(live, hospital, needed_service(case), False)
    live.reset()
    assert live.offline(hospital) == frozenset()


# ------------------------------------------------------- ready / cannot take


def test_the_destination_can_confirm_it_is_ready_once(live: LiveWorld, city: City) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    hospital = destination_of(live, case)
    events_before = len(live.events)

    ready = live.acknowledge(case.id, hospital)
    assert ready.ready_at == hospital
    assert ready.decisions[-1].kind == "ready"
    assert list(live.events)[-1].kind == "ready"

    live.acknowledge(case.id, hospital)  # a second click changes nothing
    assert len(live.events) == events_before + 1
    assert len(live.cases[case.id].decisions) == len(ready.decisions)


def test_a_hospital_that_cannot_take_the_patient_is_never_tried_again(
    live: LiveWorld, city: City
) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    first = destination_of(live, case)
    live.acknowledge(case.id, first)

    after = live.decline(case.id, first)
    assert destination_of(live, case) != first
    assert after.declined == {first} and after.ready_at == ""
    assert [d.kind for d in after.decisions][-2:] == ["declined", "reroute"]
    assert live.world.status(city.hospital_index(first)).accepting, "it is still open to others"

    for _ in range(8):
        live.advance(1.0)
        if live.cases[case.id].status != EN_ROUTE:
            break
        assert destination_of(live, case) != first

    if live.cases[case.id].status == EN_ROUTE:
        with pytest.raises(ValueError, match="cannot take this patient"):
            live.override(case.id, first)


def test_declining_also_ends_a_crew_override(live: LiveWorld, city: City) -> None:
    case = live.create_case(MINOR, *far_corner(city))
    chosen = other_hospital(live, destination_of(live, case))
    live.override(case.id, chosen)
    assert live.cases[case.id].overridden

    live.decline(case.id, chosen)
    assert not live.cases[case.id].overridden
    assert destination_of(live, case) != chosen


def test_only_the_current_destination_of_a_moving_ambulance_can_answer(
    live: LiveWorld, city: City
) -> None:
    case = live.create_case(MINOR, *far_corner(city))
    going_to = destination_of(live, case)
    elsewhere = other_hospital(live, going_to)

    for answer in (live.acknowledge, live.decline):
        with pytest.raises(ValueError, match="not heading to that hospital"):
            answer(case.id, elsewhere)
        with pytest.raises(KeyError):
            answer(case.id, "NOPE")
        with pytest.raises(CaseNotFound):
            answer("C-999", going_to)

    for _ in range(400):
        if live.cases[case.id].status != EN_ROUTE:
            break
        live.advance(0.5)
    arrived_at = destination_of(live, case)
    for answer in (live.acknowledge, live.decline):
        with pytest.raises(ValueError, match="already arrived"):
            answer(case.id, arrived_at)


# ------------------------------------------------- the comparison, in phases


def test_the_road_not_taken_is_recorded_in_phases(live: LiveWorld) -> None:
    demo = GuidedDemo(live)
    case = demo.start()
    assert case.nearest_transfer, "the demo is built so the nearest hospital cannot help"
    assert 0 < case.nearest_drive_min < case.nearest_care_min
    assert case.nearest_drive_min + live.params.transfer.delay_minutes < case.nearest_care_min


def test_no_transfer_is_claimed_when_the_nearest_hospital_could_have_coped(
    live: LiveWorld, city: City
) -> None:
    case = live.create_case(MINOR, *far_corner(city))
    nearest = case.recommendation.candidate(case.nearest_id)
    assert nearest is not None and nearest.feasible
    assert not case.nearest_transfer
    assert case.nearest_drive_min == pytest.approx(nearest.travel_min)


def test_the_guided_demo_ends_with_the_needed_service_going_down(live: LiveWorld) -> None:
    demo = GuidedDemo(live)
    case = demo.start()
    first = destination_of(live, case)
    for _ in range(240):
        live.advance(0.25)
        if not demo.active:
            break
    kinds = {incident.kind for incident in live.incidents.values()}
    assert OUTAGE in kinds
    assert live.offline(first) == {"cath_lab"}
    assert live.cases[case.id].reroutes >= 1
    assert destination_of(live, case) != first


# ------------------------------------------------------------- edge cases


def test_a_change_of_plan_means_the_new_hospital_has_not_confirmed(
    live: LiveWorld, city: City
) -> None:
    case = live.create_case(MINOR, *far_corner(city))
    first = destination_of(live, case)
    live.acknowledge(case.id, first)
    elsewhere = other_hospital(live, first)

    assert live.override(case.id, elsewhere).ready_at == ""
    back = live.override(case.id, first)
    assert back.ready_at == "", "it confirmed for the earlier plan, not this one"


def test_an_automatic_reroute_also_clears_the_confirmation(live: LiveWorld, city: City) -> None:
    case = live.create_case(DEMO_PATIENT, *far_corner(city))
    first = destination_of(live, case)
    live.acknowledge(case.id, first)
    interventions.set_closed(live, first, True)
    assert destination_of(live, case) != first
    assert live.cases[case.id].ready_at == ""


def test_a_hospital_cannot_decline_twice_or_confirm_after_declining(
    live: LiveWorld, city: City
) -> None:
    case = live.create_case(MINOR, *far_corner(city))
    first = destination_of(live, case)
    for hospital_id in live.hospitals:
        if hospital_id != first:
            interventions.set_closed(live, hospital_id, True)

    stuck = live.decline(case.id, first)
    assert destination_of(live, case) == first, "every other door is closed"
    assert stuck.declined == {first}
    assert list(live.events)[-1].title == f"{case.id} has nowhere else to go"

    with pytest.raises(ValueError, match="already said"):
        live.decline(case.id, first)
    with pytest.raises(ValueError, match="cannot take this patient"):
        live.acknowledge(case.id, first)


def test_the_emergency_department_itself_cannot_be_put_out_of_action(live: LiveWorld) -> None:
    hospital = next(iter(live.hospitals))
    with pytest.raises(ValueError, match="close the hospital instead"):
        interventions.set_capability(live, hospital, "emergency", False)
    assert live.incidents == {}
