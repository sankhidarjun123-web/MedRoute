"""Replays simulated days under one policy and records what happened to every patient.

For each ambulance call: choose a hospital, drive there (re-checking the choice on the
way if the policy allows), and see how long it really took for the right care to begin.
If the patient arrives somewhere that cannot treat them, they are transferred, and that
time counts.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from app.core.city import City
from app.core.params import MINUTES_PER_DAY, WorldParams
from app.domain.models import CRITICAL_ACUITY, Category, er_load
from app.domain.requirements import ICU_BED, RequirementTable
from app.domain.rerouting import decide_reroute
from app.domain.scoring import HospitalView
from app.ml.forecast import Forecaster
from app.routing.travel import TravelTables, TravelTimes
from app.routing.trip import Trip, redirect, start_trip
from app.sim.dispatch import DispatchBoard, Leg, build_views
from app.sim.streams import Emergency, Scenario, generate_streams
from app.sim.world import World
from experiments.policies import MEDROUTE, Policy, choose_hospital

MAX_TRANSFERS = 2
SETTLE_MINUTES = 6 * 60  # extra simulated time so the last patients can finish
TIME_CRITICAL = frozenset({Category.CARDIAC, Category.STROKE, Category.TRAUMA})


@dataclass(frozen=True)
class Outcome:
    case_id: int
    category: Category
    acuity: int
    call_minute: int
    time_to_care: float | None  # None if care had not begun when the simulation ended
    transport_min: float  # call to first hospital arrival: how long the ambulance was tied up
    transfers: int
    arrived_full: bool  # the first hospital's emergency department was full on arrival
    reroutes: int
    first_hospital: str

    @property
    def time_critical(self) -> bool:
        return self.category in TIME_CRITICAL and self.acuity <= CRITICAL_ACUITY


@dataclass
class _Journey:
    """Working state for one patient who is still on the road."""

    emergency: Emergency
    trip: Trip
    tables: TravelTables
    started_minute: int
    leg_started: int = 0  # when it set off for its present destination
    transfers: int = 0
    reroutes: int = 0
    first_arrival: int | None = None
    first_hospital: str = ""
    arrived_full: bool = False


class Simulation:
    def __init__(
        self,
        city: City,
        params: WorldParams,
        table: RequirementTable,
        travel: TravelTimes,
        policy: Policy,
        forecaster: Forecaster,
        scenario: Scenario,
        seed: int,
        days: int,
    ) -> None:
        self.city, self.params, self.table = city, params, table
        self.travel, self.policy, self.forecaster = travel, policy, forecaster
        self.measure_until = days * MINUTES_PER_DAY
        streams = generate_streams(
            city.hospitals,
            city.graph,
            params,
            table,
            seed,
            self.measure_until + SETTLE_MINUTES,
            scenario,
        )
        self.world = World(city.hospitals, streams, params)
        self.board = DispatchBoard()
        self._index = {h.id: i for i, h in enumerate(city.hospitals)}
        self._journeys: dict[int, _Journey] = {}
        self._waiting_transfer: list[
            tuple[int, _Journey, int]
        ] = []  # (ready minute, journey, from)
        self._care_started: dict[int, int] = {}
        self._finished: dict[int, _Journey] = {}
        self._dispatched: dict[int, _Journey] = {}
        self.legs: list[tuple[int, int, int]] = []  # (hospital, dispatch minute, arrival minute)
        self.outcomes: list[Outcome] = []

    # ------------------------------------------------------------- helpers

    def _between(self, tables: TravelTables) -> Callable[[str, str], float]:
        return lambda a, b: tables.between(self._index[a], self._index[b])

    def _views(
        self, node: int, now: int, tables: TravelTables, case_id: int, lead_in: float = 0.0
    ) -> list[HospitalView]:
        return build_views(
            world=self.world,
            tables=tables,
            node=node,
            now=now,
            forecaster=self.forecaster,
            board=self.board,
            info_delay=self.params.decision.info_delay_minutes,
            lead_in=lead_in,
            exclude_case=case_id,
        )

    def _post(self, journey: _Journey, now: int) -> None:
        self.board.set(
            journey.emergency.id,
            Leg(
                hospital_index=journey.trip.hospital_index,
                arrival_minute=now + journey.trip.remaining_min,
                needs_icu=ICU_BED
                in self.table.needs_for(
                    journey.emergency.category, journey.emergency.acuity
                ).required,
            ),
        )

    # -------------------------------------------------------- the journey

    def _dispatch(self, emergency: Emergency, now: int, tables: TravelTables) -> None:
        needs = self.table.needs_for(emergency.category, emergency.acuity)
        views = self._views(emergency.node, now, tables, emergency.id)
        chosen, _ = choose_hospital(
            self.policy,
            emergency,
            needs,
            views,
            self._between(tables),
            self.world,
            self.params,
            now,
        )
        trip = start_trip(tables, emergency.node, self._index[chosen])
        journey = _Journey(emergency, trip, tables, now, leg_started=now)
        self._journeys[emergency.id] = journey
        self._dispatched[emergency.id] = journey
        self._post(journey, now)

    def _recheck(self, journey: _Journey, now: int, tables: TravelTables) -> None:
        """Re-plan a moving ambulance: new traffic, a closed hospital, or a better option."""
        emergency, trip = journey.emergency, journey.trip
        if tables is not journey.tables:  # traffic changed: re-plan the route itself
            trip = redirect(trip, tables, trip.hospital_index)
            journey.trip, journey.tables = trip, tables

        destination_open = self.world.status(trip.hospital_index).accepting
        if journey.transfers > 0 or (self.policy.kind != MEDROUTE and destination_open):
            self._post(journey, now)
            return  # transfers, and policies that never reconsider, keep their destination

        needs = self.table.needs_for(emergency.category, emergency.acuity)
        views = self._views(trip.next_node, now, tables, emergency.id, trip.lead_in)
        chosen, recommendation = choose_hospital(
            self.policy,
            emergency,
            needs,
            views,
            self._between(tables),
            self.world,
            self.params,
            now,
        )
        current_id = self.city.hospitals[trip.hospital_index].id
        if self.policy.kind == MEDROUTE and self.policy.reroute:
            current = recommendation.candidate(current_id)
            switch = (
                current is not None
                and decide_reroute(current, recommendation.chosen, self.params.decision).switch
            )
        else:
            switch = not destination_open and chosen != current_id
        if switch:
            journey.trip = redirect(trip, tables, self._index[chosen])
            journey.reroutes += 1
            journey.leg_started = now
        self._post(journey, now)

    def _arrive(self, journey: _Journey, now: int, tables: TravelTables) -> None:
        emergency = journey.emergency
        index = journey.trip.hospital_index
        hospital = self.city.hospitals[index]
        status = self.world.status(index)
        self.legs.append((index, journey.leg_started, now))
        self.board.delivered(emergency.id, now)
        del self._journeys[emergency.id]

        if journey.first_arrival is None:
            journey.first_arrival = now
            journey.first_hospital = hospital.id
            journey.arrived_full = er_load(status, hospital) >= 1.0

        static_needs = emergency.actual_needs - {ICU_BED}
        needs_bed = ICU_BED in emergency.actual_needs
        can_treat = status.accepting and static_needs <= hospital.capabilities
        last_resort = journey.transfers >= MAX_TRANSFERS

        if can_treat and needs_bed and self.world.take_icu_bed(index, emergency.icu_stay_min):
            self._care_started[emergency.id] = now
        elif (can_treat and not needs_bed) or last_resort:
            self.world.admit(index, emergency.id, emergency.acuity, emergency.treatment_min)
        else:
            journey.transfers += 1
            ready = now + round(self.params.transfer.delay_minutes)
            self._waiting_transfer.append((ready, journey, index))
            return
        self._finished[emergency.id] = journey

    def _start_transfer(
        self, journey: _Journey, origin: int, now: int, tables: TravelTables
    ) -> None:
        emergency = journey.emergency
        static_needs = emergency.actual_needs - {ICU_BED}
        needs_bed = ICU_BED in emergency.actual_needs

        def suitable(index: int, require_bed: bool) -> bool:
            hospital, status = self.city.hospitals[index], self.world.status(index)
            bed_ok = not require_bed or hospital.icu_beds - status.icu_occupied > 0
            return (
                index != origin
                and status.accepting
                and static_needs <= hospital.capabilities
                and bed_ok
            )

        everyone = range(len(self.city.hospitals))
        options = [i for i in everyone if suitable(i, needs_bed)] or [
            i for i in everyone if suitable(i, False)
        ]
        if not options:  # nowhere better: care has to begin where the patient is
            self.world.admit(origin, emergency.id, emergency.acuity, emergency.treatment_min)
            self._finished[emergency.id] = journey
            return
        target = min(options, key=lambda i: tables.between(origin, i))
        journey.trip = start_trip(tables, self.city.hospitals[origin].node, target)
        journey.tables, journey.started_minute, journey.leg_started = tables, now, now
        self._journeys[emergency.id] = journey
        self._post(journey, now)

    # ---------------------------------------------------------- the clock

    def run(self) -> list[Outcome]:
        emergencies = self.world.streams.emergencies
        upcoming = 0
        every = self.params.decision.reevaluate_every_minutes
        while not self.world.finished:
            now = self.world.minute
            tables = self.travel.at(now)

            while upcoming < len(emergencies) and emergencies[upcoming].minute == now:
                if now < self.measure_until:
                    self._dispatch(emergencies[upcoming], now, tables)
                upcoming += 1

            for entry in [e for e in self._waiting_transfer if e[0] <= now]:
                self._waiting_transfer.remove(entry)
                self._start_transfer(entry[1], entry[2], now, tables)

            for journey in list(self._journeys.values()):
                if journey.trip.arrived:
                    self._arrive(journey, now, tables)
                elif now > journey.started_minute and (now - journey.started_minute) % every == 0:
                    self._recheck(journey, now, tables)

            self.world.step()
            for journey in self._journeys.values():
                journey.trip = journey.trip.advanced(1.0)
        self.outcomes = self._outcomes()
        return self.outcomes

    def _outcomes(self) -> list[Outcome]:
        outcomes = []
        for case_id, journey in self._dispatched.items():
            emergency = journey.emergency
            started = self._care_started.get(case_id, self.world.treatment_started(case_id))
            outcomes.append(
                Outcome(
                    case_id=case_id,
                    category=emergency.category,
                    acuity=emergency.acuity,
                    call_minute=emergency.minute,
                    time_to_care=None if started is None else float(started - emergency.minute),
                    transport_min=float(
                        (
                            emergency.minute
                            if journey.first_arrival is None
                            else journey.first_arrival
                        )
                        - emergency.minute
                    ),
                    transfers=journey.transfers,
                    arrived_full=journey.arrived_full,
                    reroutes=journey.reroutes,
                    first_hospital=journey.first_hospital,
                )
            )
        return sorted(outcomes, key=lambda o: o.case_id)


def simulate(
    city: City,
    params: WorldParams,
    table: RequirementTable,
    travel: TravelTimes,
    policy: Policy,
    forecaster: Forecaster,
    scenario: Scenario,
    seed: int,
    days: int = 3,
) -> Simulation:
    """Run one simulation to the end and return it (results in `.outcomes`)."""
    simulation = Simulation(city, params, table, travel, policy, forecaster, scenario, seed, days)
    simulation.run()
    return simulation


def measured(outcomes: list[Outcome], warmup_days: int = 1) -> list[Outcome]:
    """Outcomes that count: called after the warm-up, with care begun before the end."""
    start = warmup_days * MINUTES_PER_DAY
    return [o for o in outcomes if o.call_minute >= start and o.time_to_care is not None]


def unfinished(outcomes: list[Outcome], warmup_days: int = 1) -> int:
    start = warmup_days * MINUTES_PER_DAY
    return sum(1 for o in outcomes if o.call_minute >= start and o.time_to_care is None)
