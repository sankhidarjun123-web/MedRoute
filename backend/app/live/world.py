"""The live world behind the dashboard.

It wraps the same simulator the experiments use and adds what a demo needs: cases
created by hand, ambulances that move smoothly, incidents triggered from the control
panel, and automatic re-checking of every ambulance's destination.

Time moves in small fractions of a simulated minute so ambulances glide along the road.
Each time a whole minute has passed, `_on_minute` runs the real logic: arrivals,
re-checks and the hospital simulation.
"""

from __future__ import annotations

import logging
from collections import deque
from collections.abc import Callable
from dataclasses import replace

from app.core.city import City
from app.core.params import MINUTES_PER_DAY, WorldParams
from app.domain.explain import explain, explain_reroute
from app.domain.models import Patient
from app.domain.requirements import ICU_BED, RequirementTable
from app.domain.rerouting import RerouteDecision, decide_reroute
from app.domain.scoring import NOT_ACCEPTING, HospitalView, Recommendation, recommend
from app.domain.triage import rule_assessment
from app.live.state import (
    ARRIVED,
    EN_ROUTE,
    ER_SURGE,
    ICU_FULL,
    IN_CARE,
    OUTAGE,
    RESPONDING,
    AmbulanceUnit,
    BackgroundAmbulance,
    Decision,
    LiveCase,
    LiveEvent,
    LiveIncident,
)
from app.ml.forecast import Forecaster
from app.ml.severity import SeverityModel
from app.routing.traffic import Incident
from app.routing.travel import TravelTimes
from app.routing.trip import redirect, start_trip, start_trip_from_hospital
from app.sim.dispatch import DispatchBoard, Leg, build_views
from app.sim.streams import Emergency, generate_streams
from app.sim.world import World

log = logging.getLogger(__name__)

DEFAULT_START_MINUTE = MINUTES_PER_DAY + 17 * 60 + 30  # Tuesday 17:30, the evening rush
HORIZON_DAYS = 10
BACKGROUND_KEY_OFFSET = 1_000_000
MAX_EVENTS = 200
KEEP_DELIVERIES_MINUTES = 180
REPLAN_WORTH_NOTING_MIN = 1.0


class CaseNotFound(KeyError):
    pass


class LiveWorld:
    def __init__(
        self,
        city: City,
        params: WorldParams,
        table: RequirementTable,
        travel: TravelTimes,
        forecaster: Forecaster,
        severity: SeverityModel,
        seed: int = 2026,
        start_minute: int = DEFAULT_START_MINUTE,
        background: bool = True,
        ambulance_fleet: tuple[AmbulanceUnit, ...] = (),
    ) -> None:
        self.city, self.params, self.table = city, params, table
        self.travel, self.forecaster, self.severity = travel, forecaster, severity
        self.seed, self.start_minute, self.background_enabled = seed, start_minute, background
        self.ambulance_fleet = ambulance_fleet
        self.info_delay = params.decision.info_delay_minutes
        self.hospitals = {h.id: h for h in city.hospitals}
        self._index = {h.id: i for i, h in enumerate(city.hospitals)}
        self._listeners: list[Callable[[LiveCase, Decision], None]] = []
        self._minute_hooks: list[Callable[[], None]] = []
        self.generation = 0  # goes up by one on every reset
        self.reset()

    # ------------------------------------------------------------ lifecycle

    def reset(self) -> None:
        """Back to the starting moment. The same seed always gives the same world."""
        self.generation += 1
        self.info_delay = self.params.decision.info_delay_minutes
        streams = generate_streams(
            self.city.hospitals,
            self.city.graph,
            self.params,
            self.table,
            self.seed,
            HORIZON_DAYS * MINUTES_PER_DAY,
        )
        self.world = World(self.city.hospitals, streams, self.params)
        self.board = DispatchBoard()
        self.cases: dict[str, LiveCase] = {}
        self.background: dict[int, BackgroundAmbulance] = {}
        self.incidents: dict[str, LiveIncident] = {}
        self.events: deque[LiveEvent] = deque(maxlen=MAX_EVENTS)
        self._jams: dict[str, Incident] = {}
        self._fraction = 0.0
        self._next_case = 1
        self._next_event = 1
        self._next_incident = 1
        self._next_emergency = 0
        self._fast_forward(self.start_minute)
        self._tables = self.travel.at(self.minute, self.jams)
        self.emit(
            "system",
            "info",
            "Simulation ready",
            f"{self.city.name}, {len(self.hospitals)} hospitals.",
        )

    def _fast_forward(self, minute: int) -> None:
        """Run the world up to the starting moment, with the usual ambulance arrivals,
        so the hospitals are realistically busy when the demo begins."""
        emergencies = self.world.streams.emergencies
        while self.world.minute < minute:
            now = self.world.minute
            while (
                self._next_emergency < len(emergencies)
                and emergencies[self._next_emergency].minute <= now
            ):
                self._admit_directly(emergencies[self._next_emergency], now)
                self._next_emergency += 1
            self.world.step()

    def _admit_directly(self, emergency: Emergency, now: int) -> None:
        """During the fast-forward, ambulance patients appear at a suitable nearby hospital."""
        tables = self.travel.at(now)
        static = emergency.actual_needs - {ICU_BED}
        able = [i for i, h in enumerate(self.city.hospitals) if static <= h.capabilities]
        target = min(
            able or range(len(self.city.hospitals)),
            key=lambda i: tables.to_hospital(emergency.node, i),
        )
        if ICU_BED in emergency.actual_needs and self.world.take_icu_bed(
            target, emergency.icu_stay_min
        ):
            return
        self.world.admit(target, None, emergency.acuity, emergency.treatment_min)

    def on_decision(self, listener: Callable[[LiveCase, Decision], None]) -> None:
        """Be told about every decision (used to write the audit log)."""
        self._listeners.append(listener)

    def every_minute(self, hook: Callable[[], None]) -> None:
        """Run `hook` after each simulated minute (used by the guided demo)."""
        self._minute_hooks.append(hook)

    # --------------------------------------------------------------- basics

    @property
    def minute(self) -> int:
        return self.world.minute

    @property
    def clock(self) -> float:
        return self.world.minute + self._fraction

    @property
    def jams(self) -> tuple[Incident, ...]:
        return tuple(self._jams.values())

    def emit(
        self,
        kind: str,
        tone: str,
        title: str,
        detail: str = "",
        case_id: str | None = None,
        hospital_id: str | None = None,
        minute: int | None = None,
    ) -> LiveEvent:
        happened = self.minute if minute is None else minute
        event = LiveEvent(
            self._next_event, happened, kind, tone, title, detail, case_id, hospital_id
        )
        self._next_event += 1
        self.events.append(event)
        return event

    def case(self, case_id: str) -> LiveCase:
        try:
            return self.cases[case_id]
        except KeyError:
            raise CaseNotFound(case_id) from None

    def set_icu_capacity(self, hospital_id: str, beds: int) -> None:
        """Apply a persisted capacity change to routing and the live simulation."""
        index = self.city.hospital_index(hospital_id)
        hospital = replace(self.city.hospitals[index], icu_beds_available=beds)
        hospitals = list(self.city.hospitals)
        hospitals[index] = hospital
        self.city = replace(self.city, hospitals=tuple(hospitals))
        self.hospitals[hospital_id] = hospital
        self.world.hospitals = tuple(hospitals)
        self.world.set_icu_capacity(index, beds)
        self.review_all()

    def set_ambulance_status(self, ambulance_id: str, status: str) -> None:
        """Apply a crew's latest availability report to future vehicle matching."""
        self.ambulance_fleet = tuple(
            replace(vehicle, status=status) if vehicle.id == ambulance_id else vehicle
            for vehicle in self.ambulance_fleet
        )

    def set_ambulance_unit(self, unit: AmbulanceUnit) -> None:
        """Replace a database-backed vehicle after its crew updates resources."""
        self.ambulance_fleet = tuple(
            unit if vehicle.id == unit.id else vehicle for vehicle in self.ambulance_fleet
        )

    def set_hospital_capabilities(self, hospital_id: str, capabilities: frozenset[str]) -> None:
        """Update the hospital's supported services and re-score moving ambulances."""
        index = self.city.hospital_index(hospital_id)
        hospital = replace(self.city.hospitals[index], capabilities=capabilities)
        hospitals = list(self.city.hospitals)
        hospitals[index] = hospital
        self.city = replace(self.city, hospitals=tuple(hospitals))
        self.hospitals[hospital_id] = hospital
        self.world.hospitals = tuple(hospitals)
        self.review_all()

    def _between(self, a: str, b: str) -> float:
        return self._tables.between(self._index[a], self._index[b])

    def offline(self, hospital_id: str) -> frozenset[str]:
        """Services this hospital has reported as out of action right now."""
        return frozenset(
            incident.capability
            for incident in self.incidents.values()
            if incident.kind == OUTAGE
            and incident.hospital_id == hospital_id
            and incident.capability
        )

    def views_from(
        self,
        node: int,
        lead_in: float = 0.0,
        exclude: int | None = None,
        declined: frozenset[str] = frozenset(),
    ) -> list[HospitalView]:
        """What is known about every hospital, as seen from `node`.

        A service reported as out of action is treated as missing, and a hospital
        that has said it cannot take this patient as closed to them.
        """
        views = self._raw_views(node, lead_in, exclude)
        return [self._as_known(view, declined) for view in views]

    def _as_known(self, view: HospitalView, declined: frozenset[str]) -> HospitalView:
        hospital, status = view.hospital, view.status
        down = self.offline(hospital.id)
        if down:
            hospital = replace(hospital, capabilities=hospital.capabilities - down)
        if hospital.id in declined:
            status = replace(status, accepting=False)
        if hospital is view.hospital and status is view.status:
            return view
        return replace(view, hospital=hospital, status=status)

    def _raw_views(self, node: int, lead_in: float, exclude: int | None) -> list[HospitalView]:
        return build_views(
            world=self.world,
            tables=self._tables,
            node=node,
            now=self.minute,
            forecaster=self.forecaster,
            board=self.board,
            info_delay=self.info_delay,
            lead_in=lead_in,
            exclude_case=exclude,
        )

    def _post(self, key: int, hospital_index: int, remaining: float, needs_icu: bool) -> None:
        self.board.set(key, Leg(hospital_index, self.clock + remaining, needs_icu))

    def _log(self, case: LiveCase, decision: Decision) -> LiveCase:
        updated = replace(case, decisions=(*case.decisions, decision))
        self.cases[case.id] = updated
        for listener in self._listeners:
            listener(updated, decision)
        return updated

    # ---------------------------------------------------------------- cases

    def create_case(self, patient: Patient, lat: float, lon: float) -> LiveCase:
        """Dispatch the best available fleet ambulance; choose the hospital at pickup."""
        node = self.city.graph.nearest_node(lat, lon)
        assessment = self.severity.assess(patient)
        needs = self.table.needs_for(patient.category, assessment.acuity)
        number = self._next_case
        active_ambulances = {
            case.ambulance_id
            for case in self.cases.values()
            if case.status in (RESPONDING, EN_ROUTE)
        }
        vehicle, source_index, match = self._select_ambulance(
            patient, assessment.acuity, node, active_ambulances
        )
        source = self.city.hospitals[source_index]
        trip = start_trip_from_hospital(self._tables, source_index, node)
        self._next_case += 1
        case = LiveCase(
            id=f"C-{number:03d}",
            number=number,
            patient=patient,
            assessment=assessment,
            rule_acuity=rule_assessment(patient).acuity,
            needs=needs,
            origin=(float(self.city.graph.lat[node]), float(self.city.graph.lon[node])),
            created_minute=self.minute,
            status=RESPONDING,
            trip=trip,
            ambulance_id=vehicle.id,
            ambulance_registration_no=vehicle.registration_no,
            ambulance_type=vehicle.ambulance_type,
            ambulance_base_id=source.id,
            ambulance_match=match,
            recommendation=None,
            explanation=None,
            decisions=(),
            narrative_version=1,
            nearest_id=source.id,
        )
        self.cases[case.id] = case
        self.emit(
            "case",
            "info",
            f"{case.id}: ambulance dispatched from {source.name}",
            f"An ambulance is on its way to the patient. Hospital choice will be made at the scene.",
            case.id,
            source.id,
        )
        return self._log(
            case,
            Decision(
                self.minute,
                "dispatch",
                source.id,
                f"{vehicle.registration_no} dispatched from {source.name} to the scene. "
                + "; ".join(match),
            ),
        )

    def _select_ambulance(
        self,
        patient: Patient,
        acuity: int,
        scene_node: int,
        active_ambulances: set[str],
    ) -> tuple[AmbulanceUnit, int, tuple[str, ...]]:
        """Rank free vehicles by equipment fit, crew skill, acuity support, then drive time."""
        if not self.ambulance_fleet:
            source_index = int(self._tables.from_minutes[:, scene_node].argmin())
            hospital = self.city.hospitals[source_index]
            fallback = AmbulanceUnit(
                id=f"SIM-{hospital.id}",
                registration_no=f"Simulation unit at {hospital.id}",
                hospital_id=hospital.id,
                ambulance_type="MICU" if acuity <= 2 else "ALS",
                status="available",
                spo2_monitor_count=1,
                oxygen_cylinders=2,
                crew_roles=("paramedic",),
            )
            return fallback, source_index, ("Closest simulated ambulance base",)

        vitals = patient.vitals
        required: list[str] = []
        if vitals.spo2 <= 94 or vitals.on_oxygen:
            required.append("pulse oximeter")
        if vitals.spo2 <= 92 or vitals.on_oxygen:
            required.append("oxygen cylinder")
        if vitals.blood_glucose_mg_dl is not None and (
            vitals.blood_glucose_mg_dl < 70 or vitals.blood_glucose_mg_dl > 250
        ):
            required.append("glucose meter")
        if patient.category.value in {"respiratory", "trauma"} and acuity <= 2:
            required.append("bag valve mask")

        ranked: list[tuple[tuple[int, int, int, float, str], AmbulanceUnit, int, tuple[str, ...]]] = []
        for vehicle in self.ambulance_fleet:
            if vehicle.status != "available" or vehicle.id in active_ambulances:
                continue
            source_index = self._index.get(vehicle.hospital_id)
            if source_index is None:
                continue
            inventory = {
                supply.item_name.casefold(): supply
                for supply in vehicle.supplies
            }
            missing: list[str] = []
            for item_name in required:
                supply = inventory.get(item_name.casefold())
                has_item = bool(supply and supply.available and supply.quantity > 0)
                if item_name == "pulse oximeter":
                    has_item = (
                        has_item if supply is not None else vehicle.spo2_monitor_count > 0
                    )
                elif item_name == "oxygen cylinder":
                    has_item = has_item if supply is not None else vehicle.oxygen_cylinders > 0
                if not has_item:
                    missing.append(item_name)

            unit_type = vehicle.ambulance_type.upper()
            type_penalty = 0 if acuity > 2 or unit_type == "MICU" else 1 if unit_type == "ALS" else 2
            paramedic = any("paramedic" in role.casefold() for role in vehicle.crew_roles)
            crew_penalty = 0 if paramedic or acuity > 2 else 1
            drive_min = float(self._tables.from_minutes[source_index, scene_node])
            match = [f"{drive_min:.1f} min response from {self.city.hospitals[source_index].name}"]
            if required:
                equipped = [item for item in required if item not in missing]
                match.append("Equipment matched: " + (", ".join(equipped) if equipped else "none required"))
            if missing:
                match.append("Missing onboard: " + ", ".join(missing))
            if acuity <= 2:
                match.append(f"{unit_type} support" + (" with paramedic crew" if paramedic else ""))
            rank = (len(missing), type_penalty, crew_penalty, drive_min, vehicle.id)
            ranked.append((rank, vehicle, source_index, tuple(match)))

        if not ranked:
            raise ValueError("No available ambulance can be dispatched right now.")
        _, vehicle, source_index, match = min(ranked, key=lambda option: option[0])
        return vehicle, source_index, match

    def override(self, case_id: str, hospital_id: str) -> LiveCase:
        """The crew chooses a different hospital. The system respects it from then on."""
        case = self.case(case_id)
        if case.status != EN_ROUTE:
            raise ValueError("this ambulance has already arrived")
        if hospital_id not in self.hospitals:
            raise KeyError(f"unknown hospital: {hospital_id}")
        if hospital_id == self.city.hospitals[case.trip.hospital_index].id:
            raise ValueError("the ambulance is already heading to that hospital")
        if hospital_id in case.declined:
            raise ValueError("that hospital has said it cannot take this patient")
        trip = redirect(case.trip, self._tables, self._index[hospital_id])
        name = self.hospitals[hospital_id].name
        updated = replace(case, trip=trip, overridden=True, review=None, ready_at="")
        self.cases[case.id] = updated
        self._post(case.number, trip.hospital_index, trip.remaining_min, case.needs_icu_bed)
        self.emit("reroute", "info", f"{case.id}: crew chose {name}", "", case.id, hospital_id)
        updated = self._log(
            updated,
            Decision(self.minute, "override", hospital_id, f"Crew override: heading to {name}."),
        )
        return self._review(updated)

    def _review(self, case: LiveCase) -> LiveCase:
        """Re-score every hospital from where the ambulance is now; switch if the rule says so."""
        if case.status != EN_ROUTE:
            return case
        trip = case.trip
        recommendation = recommend(
            case.needs,
            case.assessment.acuity,
            self.views_from(
                trip.next_node, trip.lead_in, exclude=case.number, declined=case.declined
            ),
            self._between,
            self.params,
            self.minute,
        )
        current_id = self.city.hospitals[trip.hospital_index].id
        current = recommendation.candidate(current_id)
        best = recommendation.chosen
        decision = decide_reroute(current, best, self.params.decision) if current else None
        switch = bool(decision and decision.switch)
        if case.overridden and current is not None:
            switch = switch and NOT_ACCEPTING in current.excluded_because

        if not switch or current is None or decision is None:
            updated = replace(case, recommendation=recommendation, review=decision)
            self.cases[case.id] = updated
            return updated

        trip = redirect(trip, self._tables, self._index[best.hospital_id])
        text = explain_reroute(current, best, decision, self.hospitals, self.table)
        updated = replace(
            case,
            trip=trip,
            recommendation=recommendation,
            review=RerouteDecision(False, "already_best"),
            explanation=explain(recommendation, self.hospitals, case.needs, self.table),
            reroutes=case.reroutes + 1,
            overridden=False,
            ready_at="",
            narrative=None,
            narrative_version=case.narrative_version + 1,
        )
        self.cases[case.id] = updated
        self._post(case.number, trip.hospital_index, trip.remaining_min, case.needs_icu_bed)
        self.emit("reroute", "warn", f"{case.id} rerouted", text, case.id, best.hospital_id)
        return self._log(updated, Decision(self.minute, "reroute", best.hospital_id, text))

    def _heading_to(self, case_id: str, hospital_id: str) -> LiveCase:
        """The case, checked to be an ambulance still on its way to this hospital."""
        case = self.case(case_id)
        if hospital_id not in self.hospitals:
            raise KeyError(f"unknown hospital: {hospital_id}")
        if case.status != EN_ROUTE:
            raise ValueError("this ambulance has already arrived")
        if hospital_id != self.city.hospitals[case.trip.hospital_index].id:
            raise ValueError("this ambulance is not heading to that hospital")
        return case

    def acknowledge(self, case_id: str, hospital_id: str) -> LiveCase:
        """The destination confirms it has the patient's details and is getting ready."""
        case = self._heading_to(case_id, hospital_id)
        if hospital_id in case.declined:
            raise ValueError("that hospital has said it cannot take this patient")
        if case.ready_at == hospital_id:
            return case
        name = self.hospitals[hospital_id].name
        updated = replace(case, ready_at=hospital_id)
        self.cases[case.id] = updated
        self.emit(
            "ready",
            "good",
            f"{name} is ready for {case.id}",
            "The team has the patient's details and is preparing.",
            case.id,
            hospital_id,
        )
        return self._log(
            updated,
            Decision(self.minute, "ready", hospital_id, f"{name} confirmed it is ready."),
        )

    def decline(self, case_id: str, hospital_id: str) -> LiveCase:
        """The destination says it cannot take this patient; find the next best hospital."""
        case = self._heading_to(case_id, hospital_id)
        if hospital_id in case.declined:
            raise ValueError("that hospital has already said it cannot take this patient")
        name = self.hospitals[hospital_id].name
        updated = replace(
            case, declined=case.declined | {hospital_id}, overridden=False, ready_at=""
        )
        self.cases[case.id] = updated
        self.emit(
            "incident",
            "warn",
            f"{name} cannot take {case.id}",
            "Looking for the next best hospital.",
            case.id,
            hospital_id,
        )
        updated = self._log(
            updated,
            Decision(self.minute, "declined", hospital_id, f"{name} said it cannot take them."),
        )
        reviewed = self._review(updated)
        if self.city.hospitals[reviewed.trip.hospital_index].id == hospital_id:
            # Every other hospital is closed too: there is nowhere better to go.
            self.emit(
                "incident",
                "warn",
                f"{case.id} has nowhere else to go",
                f"No other hospital is open, so it continues to {name}.",
                case.id,
                hospital_id,
            )
        return reviewed

    def review_all(self) -> None:
        for case in list(self.cases.values()):
            self._review(case)

    def _arrive(self, case: LiveCase) -> None:
        if case.status == RESPONDING:
            self._pick_up(case)
            return
        index = case.trip.hospital_index
        hospital = self.city.hospitals[index]
        self.board.delivered(case.number, self.minute)
        in_icu = case.needs_icu_bed and self.world.take_icu_bed(
            index, round(self.params.icu.mean_stay_minutes)
        )
        if in_icu:
            status, care = IN_CARE, self.minute
        else:
            self.world.admit(index, case.id, case.assessment.acuity, self._treatment_minutes(case))
            status, care = ARRIVED, None
        updated = replace(
            case, status=status, arrived_minute=self.minute, care_minute=care, review=None
        )
        self.cases[case.id] = updated
        took = self.minute - case.created_minute
        self.emit(
            "arrival",
            "good",
            f"{case.id} arrived at {hospital.name}",
            f"{took} min after the call.",
            case.id,
            hospital.id,
        )
        self._log(
            updated,
            Decision(
                self.minute, "arrival", hospital.id, f"Arrived at {hospital.name} after {took} min."
            ),
        )

    def _pick_up(self, case: LiveCase) -> None:
        """Score hospitals when the ambulance reaches the patient, then start transport."""
        node = self.city.graph.nearest_node(*case.origin)
        recommendation = recommend(
            case.needs,
            case.assessment.acuity,
            self.views_from(node, exclude=case.number),
            self._between,
            self.params,
            self.minute,
        )
        chosen = recommendation.chosen.hospital_id
        trip = start_trip(self._tables, node, self._index[chosen])
        explanation = explain(recommendation, self.hospitals, case.needs, self.table)
        nearest_id = recommendation.nearest_id
        nearest = recommendation.candidate(nearest_id)
        nearest_route: tuple[tuple[float, float], ...] = ()
        if nearest_id != chosen:
            nearest_trip = start_trip(self._tables, node, self._index[nearest_id])
            nearest_route = tuple(nearest_trip.polyline(self.city.graph))
        updated = replace(
            case,
            status=EN_ROUTE,
            trip=trip,
            recommendation=recommendation,
            explanation=explanation,
            nearest_id=nearest_id,
            nearest_care_min=recommendation.nearest_care_min,
            planned_care_min=recommendation.chosen.total_min,
            nearest_route=nearest_route,
            nearest_drive_min=nearest.travel_min if nearest else 0.0,
            nearest_transfer=bool(nearest and not nearest.feasible and not recommendation.fallback),
            narrative_version=case.narrative_version + 1,
        )
        self.cases[case.id] = updated
        self._post(case.number, trip.hospital_index, trip.remaining_min, case.needs_icu_bed)
        self.emit(
            "case",
            "info",
            f"{case.id} picked up; heading to {self.hospitals[chosen].name}",
            f"{case.patient.name} is onboard {case.ambulance_registration_no} ({case.ambulance_type}). {explanation.headline}",
            case.id,
            chosen,
        )
        self._log(updated, Decision(self.minute, "pickup", chosen, explanation.headline))

    def _treatment_minutes(self, case: LiveCase) -> int:
        return round(self.params.treatment.mean_minutes_by_acuity[case.assessment.acuity - 1])

    def _mark_care_started(self) -> None:
        for case in list(self.cases.values()):
            started = self.world.treatment_started(case.id) if case.status == ARRIVED else None
            if started is None:
                continue
            updated = replace(case, status=IN_CARE, care_minute=started)
            self.cases[case.id] = updated
            total = started - case.created_minute
            name = self.city.hospitals[case.trip.hospital_index].name
            self.emit(
                "care",
                "good",
                f"{case.id}: treatment started",
                f"{total} min from call to care at {name}.",
                case.id,
                minute=started,
            )
            self._log(
                updated,
                Decision(
                    started,
                    "care",
                    self.city.hospitals[case.trip.hospital_index].id,
                    f"Treatment started {total} min after the call.",
                ),
            )

    # ------------------------------------------------------ other ambulances

    def _dispatch_background(self, emergency: Emergency) -> None:
        key = BACKGROUND_KEY_OFFSET + emergency.id
        needs = self.table.needs_for(emergency.category, emergency.acuity)
        chosen = recommend(
            needs,
            emergency.acuity,
            self.views_from(emergency.node, exclude=key),
            self._between,
            self.params,
            self.minute,
        ).chosen.hospital_id
        trip = start_trip(self._tables, emergency.node, self._index[chosen])
        self.background[key] = BackgroundAmbulance(emergency, trip)
        self._post(key, trip.hospital_index, trip.remaining_min, ICU_BED in needs.required)

    def _arrive_background(self, key: int, ambulance: BackgroundAmbulance) -> None:
        emergency, index = ambulance.emergency, ambulance.trip.hospital_index
        self.board.delivered(key, self.minute)
        del self.background[key]
        if ICU_BED in emergency.actual_needs and self.world.take_icu_bed(
            index, emergency.icu_stay_min
        ):
            return
        self.world.admit(index, None, emergency.acuity, emergency.treatment_min)

    # ---------------------------------------------------------------- time

    def refresh_routes(self) -> None:
        """Traffic changed: re-plan every moving ambulance's route under the new travel times."""
        tables = self.travel.at(self.minute, self.jams)
        if tables is self._tables:
            return
        self._tables = tables
        for key, ambulance in self.background.items():
            self.background[key] = replace(
                ambulance, trip=redirect(ambulance.trip, tables, ambulance.trip.hospital_index)
            )
        for case in list(self.cases.values()):
            if case.status != EN_ROUTE:
                continue
            trip = redirect(case.trip, tables, case.trip.hospital_index)
            change = trip.remaining_min - case.trip.remaining_min
            updated = replace(case, trip=trip)
            self.cases[case.id] = updated
            self._post(case.number, trip.hospital_index, trip.remaining_min, case.needs_icu_bed)
            if abs(change) >= REPLAN_WORTH_NOTING_MIN:
                direction = "longer" if change > 0 else "shorter"
                text = f"Route re-planned for traffic: about {abs(round(change))} min {direction}."
                self._log(
                    updated,
                    Decision(
                        self.minute, "replan", self.city.hospitals[trip.hospital_index].id, text
                    ),
                )

    def advance(self, minutes: float) -> bool:
        """Move time forward. Returns True if at least one whole minute passed."""
        if minutes <= 0:
            return False
        for key, ambulance in self.background.items():
            self.background[key] = replace(ambulance, trip=ambulance.trip.advanced(minutes))
        for case in self.cases.values():
            if case.status in (RESPONDING, EN_ROUTE):
                self.cases[case.id] = replace(case, trip=case.trip.advanced(minutes))
        self._fraction += minutes
        ticked = False
        while self._fraction >= 1.0:
            self._fraction -= 1.0
            self._on_minute()
            ticked = True
        return ticked

    def _on_minute(self) -> None:
        if self.world.minute >= self.world.streams.minutes - 2:
            self.reset()
            self.emit(
                "system",
                "info",
                "Simulation restarted",
                "It reached the end of its generated days.",
            )
            return
        now = self.minute
        self._expire_incidents(now)
        self.refresh_routes()

        # Each step below is guarded on its own. If one ambulance hits an unexpected
        # problem it is logged and skipped; the clock and everything else carry on.
        emergencies = self.world.streams.emergencies
        while (
            self._next_emergency < len(emergencies)
            and emergencies[self._next_emergency].minute <= now
        ):
            emergency = emergencies[self._next_emergency]
            self._next_emergency += 1  # first, so a failure cannot make this call repeat for ever
            if self.background_enabled:
                self._guarded(
                    "dispatching a background ambulance", self._dispatch_background, emergency
                )

        for key, ambulance in list(self.background.items()):
            if ambulance.trip.arrived:
                self._guarded(
                    "a background ambulance arriving", self._arrive_background, key, ambulance
                )
        for case in list(self.cases.values()):
            if case.status in (RESPONDING, EN_ROUTE) and case.trip.arrived:
                action = (
                    "arriving at the patient"
                    if case.status == RESPONDING
                    else "arriving at hospital"
                )
                self._guarded(f"{case.id} {action}", self._arrive, case)
        for case in list(self.cases.values()):
            self._guarded(f"re-checking {case.id}", self._review, case)

        self.world.step()
        self._mark_care_started()
        self.board.forget_before(now - KEEP_DELIVERIES_MINUTES)
        for hook in self._minute_hooks:
            hook()

    def _guarded(self, doing: str, action: Callable[..., object], *args: object) -> None:
        """Run one step of the minute; log and move on if it fails."""
        try:
            action(*args)
        except Exception:
            log.exception("Problem while %s; the simulation is carrying on.", doing)

    def _expire_incidents(self, now: int) -> None:
        for incident in list(self.incidents.values()):
            if incident.ends_minute is not None and incident.ends_minute <= now:
                if incident.kind in (ER_SURGE, ICU_FULL) and incident.hospital_id:
                    self.world.clear_incident_effects(
                        self.city.hospital_index(incident.hospital_id), incident.id
                    )
                del self.incidents[incident.id]
                self._jams.pop(incident.id, None)
                self.emit(
                    "incident",
                    "info",
                    f"{incident.label} cleared",
                    "",
                    hospital_id=incident.hospital_id,
                )

    # ------------------------------------------------ what-if for one patient

    def preview(self, patient: Patient, lat: float, lon: float) -> tuple[Recommendation, int]:
        """What the system would recommend, without creating a case."""
        node = self.city.graph.nearest_node(lat, lon)
        acuity = self.severity.assess(patient).acuity
        needs = self.table.needs_for(patient.category, acuity)
        return recommend(
            needs, acuity, self.views_from(node), self._between, self.params, self.minute
        ), acuity

    def set_narrative(
        self, case_id: str, version: int, text: str, generation: int | None = None
    ) -> bool:
        """Attach a reworded explanation, unless the explanation has changed since it was
        requested, or the simulation has been reset (case numbers start again after a reset)."""
        case = self.cases.get(case_id)
        stale_run = generation is not None and generation != self.generation
        if case is None or stale_run or case.narrative_version != version:
            return False
        self.cases[case_id] = replace(case, narrative=text)
        return True

    def set_info_delay(self, minutes: int) -> None:
        """Change how old the hospital status reports are, and re-check every ambulance."""
        self.info_delay = minutes
        self.emit("system", "info", f"Hospital status reports are now {minutes} min old")
        self.review_all()

    def next_incident_id(self) -> str:
        identifier = f"I-{self._next_incident:03d}"
        self._next_incident += 1
        return identifier
