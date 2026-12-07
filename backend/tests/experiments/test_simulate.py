from __future__ import annotations

import pytest

from app.core.city import City
from app.core.params import MINUTES_PER_DAY, WorldParams
from app.domain.requirements import RequirementTable
from app.ml.forecast import PersistenceForecaster
from app.routing.travel import TravelTimes
from app.sim.streams import Closure, Scenario
from experiments.policies import POLICIES, policy_named
from experiments.simulate import Outcome, Simulation, measured, simulate, unfinished

NORMAL = Scenario("normal", "Normal day")


def run(
    city: City,
    params: WorldParams,
    table: RequirementTable,
    travel: TravelTimes,
    policy: str,
    scenario: Scenario = NORMAL,
    seed: int = 3,
    days: int = 2,
) -> Simulation:
    return simulate(
        city,
        params,
        table,
        travel,
        policy_named(policy),
        PersistenceForecaster(),
        scenario,
        seed,
        days,
    )


def mean_time(outcomes: list[Outcome]) -> float:
    counted = measured(outcomes)
    return sum(o.time_to_care for o in counted) / len(counted)  # type: ignore[misc]


@pytest.fixture(scope="module")
def by_policy(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> dict[str, list[Outcome]]:
    return {
        p.name: run(city, params, table, travel, p.name).outcomes
        for p in POLICIES
        if p.forecaster == "persistence"
    }


def test_every_policy_handles_every_call(by_policy: dict[str, list[Outcome]]) -> None:
    sizes = {name: len(outcomes) for name, outcomes in by_policy.items()}
    assert len(set(sizes.values())) == 1, f"policies saw different numbers of calls: {sizes}"
    assert min(sizes.values()) > 100


def test_policies_face_the_identical_stream_of_calls(by_policy: dict[str, list[Outcome]]) -> None:
    calls = [
        [(o.case_id, o.call_minute, o.category, o.acuity) for o in outcomes]
        for outcomes in by_policy.values()
    ]
    assert all(c == calls[0] for c in calls)


def test_outcomes_are_consistent(by_policy: dict[str, list[Outcome]]) -> None:
    for outcomes in by_policy.values():
        assert unfinished(outcomes) <= len(outcomes) * 0.02
        for outcome in measured(outcomes):
            assert outcome.time_to_care is not None
            assert outcome.time_to_care >= outcome.transport_min >= 0
            assert outcome.transfers >= 0 and outcome.reroutes >= 0
            assert outcome.first_hospital


def test_same_seed_gives_the_same_result(
    city: City,
    params: WorldParams,
    table: RequirementTable,
    travel: TravelTimes,
    by_policy: dict[str, list[Outcome]],
) -> None:
    assert (
        run(city, params, table, travel, "medroute_current").outcomes
        == by_policy["medroute_current"]
    )


def test_nearest_sends_more_patients_to_hospitals_that_cannot_treat_them(
    by_policy: dict[str, list[Outcome]],
) -> None:
    def transferred(name: str) -> int:
        return sum(1 for o in measured(by_policy[name]) if o.transfers > 0)

    assert transferred("nearest") > transferred("nearest_capable")
    assert transferred("nearest") > transferred("medroute_current")


def test_nearest_has_the_shortest_drive(by_policy: dict[str, list[Outcome]]) -> None:
    def drive(name: str) -> float:
        counted = measured(by_policy[name])
        return sum(o.transport_min for o in counted) / len(counted)

    assert drive("nearest") <= drive("nearest_capable") <= drive("medroute_current") + 1.0


def test_medroute_beats_nearest_on_time_to_care(by_policy: dict[str, list[Outcome]]) -> None:
    assert mean_time(by_policy["medroute_current"]) < mean_time(by_policy["nearest"])


def test_oracle_is_at_least_as_good_as_every_real_policy(
    by_policy: dict[str, list[Outcome]],
) -> None:
    oracle = mean_time(by_policy["oracle"])
    for name, outcomes in by_policy.items():
        assert oracle <= mean_time(outcomes) + 0.5, f"oracle lost to {name}"


def test_only_rerouting_policies_reroute_on_a_normal_day(
    by_policy: dict[str, list[Outcome]],
) -> None:
    assert sum(o.reroutes for o in by_policy["nearest"]) == 0
    assert sum(o.reroutes for o in by_policy["nearest_capable"]) == 0


def test_ambulances_divert_when_their_hospital_closes(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> None:
    busy = city.hospitals[0].id
    closure = Closure(busy, MINUTES_PER_DAY + 10 * 60, MINUTES_PER_DAY + 16 * 60)
    scenario = Scenario("outage", "Outage", closures=(closure,))
    outcomes = run(city, params, table, travel, "nearest", scenario).outcomes
    during = [
        o for o in outcomes if closure.start_minute <= o.call_minute < closure.end_minute - 60
    ]
    assert during
    assert all(o.first_hospital != busy for o in during)


def test_an_ambulance_already_on_its_way_turns_when_its_hospital_closes(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> None:
    from app.domain.models import Category
    from app.sim.streams import Emergency

    simulation = Simulation(
        city, params, table, travel, policy_named("nearest"), PersistenceForecaster(), NORMAL, 3, 1
    )
    simulation.world.run_until(600)
    tables = travel.at(600)
    call = Emergency(10_000, 600, 0, Category.GENERAL, 3, 60, 600, frozenset())
    simulation._dispatch(call, 600, tables)
    journey = simulation._journeys[call.id]
    first_choice = journey.trip.hospital_index

    simulation._recheck(journey, 602, tables)
    assert journey.trip.hospital_index == first_choice, "nothing changed, so no reroute"

    simulation.world.set_accepting(first_choice, False)
    simulation._recheck(journey, 604, tables)
    assert journey.trip.hospital_index != first_choice
    assert journey.reroutes == 1


def test_time_critical_flag() -> None:
    from app.domain.models import Category

    def outcome(category: Category, acuity: int) -> Outcome:
        return Outcome(1, category, acuity, 0, 10.0, 5.0, 0, False, 0, "H")

    assert outcome(Category.STROKE, 2).time_critical
    assert not outcome(Category.STROKE, 3).time_critical
    assert not outcome(Category.GENERAL, 1).time_critical
