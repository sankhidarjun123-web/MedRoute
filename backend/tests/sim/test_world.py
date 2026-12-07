from __future__ import annotations

import numpy as np
import pytest

from app.core.city import City
from app.core.params import MINUTES_PER_DAY, WorldParams
from app.domain.models import Category
from app.domain.requirements import RequirementTable
from app.sim.hospital import HospitalSim
from app.sim.streams import Closure, MassCasualty, Scenario, Streams, generate_streams
from app.sim.world import World

DAY = MINUTES_PER_DAY

# ------------------------------------------------------- one hospital


def test_most_urgent_patient_is_seen_first() -> None:
    sim = HospitalSim(bays=1, icu_beds=0)
    sim.add_patient(0, acuity=3, treatment_min=10, key="first")
    assert sim.step(0) == ["first"]
    sim.add_patient(1, acuity=4, treatment_min=10, key="minor")
    sim.add_patient(2, acuity=1, treatment_min=10, key="critical")
    assert sim.step(5) == []  # the only bay is busy until minute 10
    assert sim.step(10) == ["critical"]
    assert sim.step(20) == ["minor"]


def test_equally_urgent_patients_are_seen_in_arrival_order() -> None:
    sim = HospitalSim(bays=1, icu_beds=0)
    for minute, key in enumerate(["a", "b", "c"]):
        sim.add_patient(minute, acuity=3, treatment_min=5, key=key)
    seen = [sim.step(minute) for minute in (0, 5, 10)]
    assert seen == [["a"], ["b"], ["c"]]


def test_bays_limit_how_many_are_treated_at_once() -> None:
    sim = HospitalSim(bays=2, icu_beds=0)
    for _ in range(5):
        sim.add_patient(0, acuity=3, treatment_min=30)
    sim.step(0)
    assert (sim.occupied, sim.waiting) == (2, 3)
    sim.step(30)
    assert (sim.occupied, sim.waiting) == (2, 1)


def test_icu_beds_run_out_and_free_up() -> None:
    sim = HospitalSim(bays=1, icu_beds=2)
    assert sim.take_icu_bed(0, 100)
    assert sim.take_icu_bed(0, 50)
    assert not sim.take_icu_bed(0, 10)
    sim.step(50)
    assert sim.icu_free == 1
    assert sim.take_icu_bed(50, 10)


def test_copy_is_independent() -> None:
    sim = HospitalSim(bays=1, icu_beds=1)
    sim.add_patient(0, 3, 10)
    clone = sim.copy()
    clone.step(0)
    clone.take_icu_bed(0, 10)
    assert (sim.occupied, sim.waiting, sim.icu_occupied) == (0, 1, 0)
    assert (clone.occupied, clone.waiting, clone.icu_occupied) == (1, 0, 1)


# -------------------------------------------------------------- streams


def streams_for(
    city: City,
    params: WorldParams,
    table: RequirementTable,
    seed: int = 7,
    minutes: int = 2 * DAY,
    scenario: Scenario | None = None,
) -> Streams:
    return generate_streams(city.hospitals, city.graph, params, table, seed, minutes, scenario)


def test_same_seed_gives_the_same_streams(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    first, second = streams_for(city, params, table), streams_for(city, params, table)
    np.testing.assert_array_equal(first.walkin_counts, second.walkin_counts)
    assert first.emergencies == second.emergencies


def test_different_seeds_give_different_streams(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    assert (
        streams_for(city, params, table, seed=1).emergencies
        != streams_for(city, params, table, seed=2).emergencies
    )


def test_walkin_volume_matches_each_hospital(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    streams = streams_for(city, params, table, minutes=14 * DAY)
    for index, hospital in enumerate(city.hospitals):
        per_day = streams.walkin_counts[index].sum() / 14
        assert per_day == pytest.approx(hospital.daily_walkins, rel=0.1)


def test_nights_are_quieter_than_afternoons(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    counts = streams_for(city, params, table, minutes=14 * DAY).walkin_counts.sum(axis=0)
    by_hour = counts.reshape(14, 24, 60).sum(axis=(0, 2))
    assert by_hour[3] < by_hour[14] / 2


def test_ambulance_share_of_patients(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    streams = streams_for(city, params, table, minutes=14 * DAY)
    ambulance = len(streams.emergencies)
    share = ambulance / (ambulance + streams.walkin_counts.sum())
    assert share == pytest.approx(params.arrivals.ambulance_share, abs=0.03)


def test_emergencies_are_valid_and_in_time_order(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    emergencies = streams_for(city, params, table).emergencies
    assert [e.id for e in emergencies] == list(range(len(emergencies)))
    assert [e.minute for e in emergencies] == sorted(e.minute for e in emergencies)
    for emergency in emergencies:
        assert 1 <= emergency.acuity <= 5
        assert 0 <= emergency.node < city.graph.node_count
        assert emergency.treatment_min >= 5
        assert (
            table.needs_for(emergency.category, emergency.acuity).required <= emergency.actual_needs
        )


def test_mass_casualty_adds_casualties_near_the_scene(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    lat, lon = city.graph.centre
    event = MassCasualty(
        start_minute=DAY, duration_minutes=40, casualties=30, lat=lat, lon=lon, radius_m=500
    )
    normal = streams_for(city, params, table)
    surge = streams_for(
        city, params, table, scenario=Scenario("surge", "Surge", mass_casualty=event)
    )
    assert len(surge.emergencies) == len(normal.emergencies) + 30
    window = [e for e in surge.emergencies if DAY <= e.minute < DAY + 40]
    casualties = [e for e in window if e.category in (Category.TRAUMA, Category.BURN)]
    assert len(casualties) >= 30
    assert surge.walkin_counts.sum() > normal.walkin_counts.sum()


def test_minutes_must_be_positive(city: City, params: WorldParams, table: RequirementTable) -> None:
    with pytest.raises(ValueError, match="positive"):
        streams_for(city, params, table, minutes=0)


# ---------------------------------------------------------------- world


def world_for(city: City, params: WorldParams, table: RequirementTable, **kwargs: object) -> World:
    return World(city.hospitals, streams_for(city, params, table, **kwargs), params)  # type: ignore[arg-type]


def test_same_seed_replays_exactly(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    first, second = world_for(city, params, table), world_for(city, params, table)
    first.run_until(2 * DAY)
    second.run_until(2 * DAY)
    for index in range(len(city.hospitals)):
        np.testing.assert_array_equal(first.load_history(index), second.load_history(index))
        np.testing.assert_array_equal(first.icu_history(index), second.icu_history(index))


def test_load_follows_the_daily_rhythm(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    world = world_for(city, params, table, minutes=3 * DAY)
    world.run_until(3 * DAY)
    for index in range(len(city.hospitals)):
        load = world.load_history(index)[DAY:]
        by_hour = load[: 2 * DAY].reshape(2, 24, 60).mean(axis=(0, 2))
        assert by_hour[4] < by_hour[15], "the small hours should be quieter than mid-afternoon"
        assert 0 < load.mean() < 3, "average load should stay in a believable range"


def test_icu_starts_near_its_usual_occupancy_and_never_overflows(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    world = world_for(city, params, table)
    world.run_until(2 * DAY)
    for index, hospital in enumerate(city.hospitals):
        history = world.icu_history(index)
        assert history[0] == round(hospital.icu_target_occupancy * hospital.icu_beds)
        assert history.max() <= hospital.icu_beds


def test_status_reports_the_past(city: City, params: WorldParams, table: RequirementTable) -> None:
    world = world_for(city, params, table)
    world.run_until(600)
    now, earlier = world.status(0), world.status(0, 300)
    assert (now.minute, earlier.minute) == (600, 300)
    assert earlier.er_occupied + earlier.er_waiting == round(
        world.load_history(0)[300] * city.hospitals[0].er_bays
    )
    assert world.status(0, 9_999).minute == 600  # the future is clamped to now
    assert world.load_at(0, 300) == pytest.approx(world.load_history(0)[300])


def test_admitted_patient_gets_a_treatment_start(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    world = world_for(city, params, table)
    world.run_until(200)
    world.admit(0, "case-1", acuity=1, treatment_min=60)
    assert world.treatment_started("case-1") is None
    world.run_until(260)
    started = world.treatment_started("case-1")
    assert started is not None and 200 <= started < 260


def test_closures_follow_the_scenario(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    closure = Closure(city.hospitals[0].id, start_minute=100, end_minute=200)
    world = world_for(
        city, params, table, scenario=Scenario("outage", "Outage", closures=(closure,))
    )
    world.run_until(100)
    assert world.status(0).accepting
    world.step()
    assert not world.status(0).accepting
    world.run_until(201)
    assert world.status(0).accepting


def test_interventions_change_the_hospital(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    world = world_for(city, params, table)
    world.run_until(300)
    before = world.status(1)
    world.add_walkins(1, [3] * 25, treatment_min=120)
    assert world.status(1).er_waiting == before.er_waiting + 25

    world.set_accepting(1, False)
    assert not world.status(1).accepting

    filled = world.fill_icu(0, stay_min=600)
    assert filled == city.hospitals[0].icu_beds - before_icu(world, 0, filled)
    assert not world.take_icu_bed(0, 60)


def before_icu(world: World, index: int, filled: int) -> int:
    return world.status(index).icu_occupied - filled


def test_foresight_matches_what_really_happens(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    """With no other ambulances, the oracle's predicted wait is exactly the real wait."""
    world = world_for(city, params, table, minutes=3 * DAY)
    world.run_until(DAY + 17 * 60)
    arrival = world.minute + 25
    predicted = world.foresee_wait(0, arrival, acuity=4, treatment_min=80)

    world.run_until(arrival)
    world.admit(0, "probe", acuity=4, treatment_min=80)
    world.run_until(min(world.streams.minutes, arrival + 700))
    started = world.treatment_started("probe")
    assert started is not None
    assert predicted == started - arrival


def test_cannot_run_past_the_end(city: City, params: WorldParams, table: RequirementTable) -> None:
    world = world_for(city, params, table, minutes=30)
    world.run_until(30)
    assert world.finished
    with pytest.raises(RuntimeError, match="reached the end"):
        world.step()


def test_streams_must_match_the_hospitals(
    city: City, params: WorldParams, table: RequirementTable
) -> None:
    streams = streams_for(city, params, table, minutes=30)
    with pytest.raises(ValueError, match="different set of hospitals"):
        World(city.hospitals[:2], streams, params)
