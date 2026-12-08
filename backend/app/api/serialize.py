"""Turns the live world's records into the shapes the API returns."""

from __future__ import annotations

from app.api.presets import ACUITY_LABELS
from app.api.schemas import (
    AmbulanceOut,
    AssessmentOut,
    BaselineOut,
    CandidateOut,
    CapabilityOut,
    CaseOut,
    ClockOut,
    DecisionOut,
    EventOut,
    ExplanationOut,
    FactorOut,
    FrameOut,
    HospitalOut,
    IncidentOut,
    NeedOut,
    PatientIn,
    ReviewOut,
    RiskOut,
    StateOut,
    VitalsIn,
)
from app.core.params import MINUTES_PER_DAY
from app.domain.models import Assessment, Patient, er_load, icu_free
from app.domain.requirements import ICU_BED, Needs, RequirementTable
from app.domain.rerouting import HOLD_SMALL_GAIN, HOLD_TOO_CLOSE
from app.domain.scoring import NOT_ACCEPTING, Candidate
from app.live.state import EN_ROUTE, RESPONDING, LiveCase, LiveEvent, LiveIncident
from app.live.world import BACKGROUND_KEY_OFFSET, LiveWorld
from app.ml.forecast import ForecastInput
from app.sim.dispatch import LOOK_BACK_MINUTES

DAY_NAMES = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
TREND_STEP_MINUTES = 5
TREND_POINTS = 13  # the past hour
FORECAST_AHEAD_MINUTES = 30
EVENTS_IN_STATE = 40


def clock_label(minute: float) -> str:
    whole = int(minute)
    day = DAY_NAMES[(whole // MINUTES_PER_DAY) % 7]
    return f"{day} {(whole // 60) % 24:02d}:{whole % 60:02d}"


def patient_out(patient: Patient) -> PatientIn:
    vitals = patient.vitals
    return PatientIn(
        name=patient.name,
        age=patient.age,
        sex=patient.sex,  # type: ignore[arg-type]
        category=patient.category,
        vitals=VitalsIn(
            heart_rate=vitals.heart_rate,
            resp_rate=vitals.resp_rate,
            systolic_bp=vitals.systolic_bp,
            diastolic_bp=vitals.diastolic_bp,
            spo2=vitals.spo2,
            temperature_c=vitals.temperature_c,
            consciousness=vitals.consciousness,
            on_oxygen=vitals.on_oxygen,
            pain=vitals.pain,
            blood_glucose_mg_dl=vitals.blood_glucose_mg_dl,
        ),
    )


def assessment_out(assessment: Assessment, rule_acuity: int) -> AssessmentOut:
    return AssessmentOut(
        acuity=assessment.acuity,
        acuity_label=ACUITY_LABELS[assessment.acuity],
        news2=assessment.news2,
        source=assessment.source,  # type: ignore[arg-type]
        rule_acuity=rule_acuity,
        red_flags=list(assessment.red_flags),
        probabilities=list(assessment.probabilities) if assessment.probabilities else None,
        factors=[FactorOut(label=f.label, impact=round(f.impact, 3)) for f in assessment.factors],
    )


def needs_out(needs: Needs, table: RequirementTable) -> list[NeedOut]:
    required = [
        NeedOut(key=c, label=table.capability_label(c), chance=1.0) for c in sorted(needs.required)
    ]
    possible = [
        NeedOut(key=c, label=table.capability_label(c), chance=p) for c, p in needs.possible
    ]
    return required + possible


def ruled_out_labels(candidate: Candidate, table: RequirementTable) -> list[str]:
    labels = []
    for key in candidate.excluded_because:
        if key == NOT_ACCEPTING:
            labels.append("Not accepting ambulances")
        elif key == ICU_BED:
            labels.append("No free ICU bed")
        else:
            labels.append(f"No {table.capability_label(key).lower()}")
    return labels


def candidates_out(case: LiveCase, live: LiveWorld) -> list[CandidateOut]:
    recommendation = case.recommendation
    if recommendation is None:
        return []
    destination = live.city.hospitals[case.trip.hospital_index].id
    return [
        CandidateOut(
            hospital_id=c.hospital_id,
            name=live.hospitals[c.hospital_id].name,
            rank=rank,
            feasible=c.feasible,
            excluded_because=ruled_out_labels(c, live.table),
            travel_min=round(c.travel_min, 1),
            wait_min=round(c.wait_min, 1),
            risk_min=round(c.risk_min, 1),
            total_min=round(c.total_min, 1),
            current_load=round(c.current_load, 3),
            load_at_arrival=round(c.load_at_arrival, 3),
            icu_free=c.icu_free,
            risks=[
                RiskOut(
                    key=r.capability,
                    label=live.table.capability_label(r.capability),
                    need_chance=round(r.need_chance, 3),
                    unavailable_chance=round(r.unavailable_chance, 3),
                    transfer_min=round(r.transfer_min, 1),
                    expected_min=round(r.expected_min, 1),
                )
                for r in c.risks
            ],
            is_destination=c.hospital_id == destination,
            is_nearest=c.hospital_id == recommendation.nearest_id,
            is_best=c.hospital_id == recommendation.chosen.hospital_id,
        )
        for rank, c in enumerate(recommendation.candidates, start=1)
    ]


def review_out(case: LiveCase, live: LiveWorld) -> ReviewOut | None:
    """Only worth showing when a better hospital exists but the switching rule said to hold."""
    review = case.review
    if review is None or review.reason not in (HOLD_SMALL_GAIN, HOLD_TOO_CLOSE):
        return None
    if case.recommendation is None:
        return None
    better = case.recommendation.chosen.hospital_id
    return ReviewOut(
        reason=review.reason,
        better_id=better,
        better_name=live.hospitals[better].name,
        gain_min=round(review.gain_min, 1),
        threshold_min=round(review.threshold_min, 1),
    )


def baseline_out(case: LiveCase, live: LiveWorld) -> BaselineOut:
    if case.recommendation is None:
        station = live.city.hospitals[case.trip.hospital_index]
        return BaselineOut(
            nearest_id=station.id,
            nearest_name=station.name,
            nearest_is_choice=True,
            nearest_care_min=0.0,
            planned_care_min=0.0,
            saved_min=0.0,
            why_not=[],
            nearest_drive_min=0.0,
            nearest_transfer=False,
            transfer_delay_min=live.params.transfer.delay_minutes,
            route=[],
        )
    nearest_id = case.nearest_id or case.recommendation.nearest_id
    initial_choice = next((decision for decision in case.decisions if decision.kind == "pickup"), None)
    destination_at_dispatch = initial_choice.hospital_id if initial_choice else nearest_id
    same = nearest_id == destination_at_dispatch
    why: list[str] = []
    nearest = case.recommendation.candidate(nearest_id)
    if not same and nearest is not None:
        why = ruled_out_labels(nearest, live.table)
        if not why:
            why = ["Longer expected wait or higher transfer risk"]
    return BaselineOut(
        nearest_id=nearest_id,
        nearest_name=live.hospitals[nearest_id].name,
        nearest_is_choice=same,
        nearest_care_min=round(case.nearest_care_min, 1),
        planned_care_min=round(case.planned_care_min, 1),
        saved_min=round(max(0.0, case.nearest_care_min - case.planned_care_min), 1),
        why_not=why,
        nearest_drive_min=round(case.nearest_drive_min, 1),
        nearest_transfer=case.nearest_transfer,
        transfer_delay_min=live.params.transfer.delay_minutes,
        route=list(case.nearest_route),
    )


def case_out(case: LiveCase, live: LiveWorld) -> CaseOut:
    moving = case.status in (RESPONDING, EN_ROUTE)
    destination = live.city.hospitals[case.trip.hospital_index]
    responding = case.status == RESPONDING
    graph = live.city.graph
    if responding:
        explanation_out = ExplanationOut(
            headline="Ambulance responding to the patient; hospital selection happens at pickup.",
            reasons=[],
            cautions=[],
            narrative=case.narrative,
        )
    else:
        explanation = case.explanation
        assert explanation is not None
        explanation_out = ExplanationOut(
            headline=explanation.headline,
            reasons=list(explanation.reasons),
            cautions=list(explanation.cautions),
            narrative=case.narrative,
        )
    return CaseOut(
        id=case.id,
        status=case.status,  # type: ignore[arg-type]
        created_minute=case.created_minute,
        created_clock=clock_label(case.created_minute),
        patient=patient_out(case.patient),
        ambulance_id=case.ambulance_id,
        ambulance_registration_no=case.ambulance_registration_no,
        ambulance_type=case.ambulance_type,
        ambulance_base_id=case.ambulance_base_id,
        ambulance_base_name=live.hospitals[case.ambulance_base_id].name,
        ambulance_match=list(case.ambulance_match),
        category_label=live.table.category_label(case.patient.category),
        assessment=assessment_out(case.assessment, case.rule_acuity),
        needs=needs_out(case.needs, live.table),
        origin=case.origin,
        position=case.trip.position(graph) if moving else (destination.lat, destination.lon),
        destination_id=destination.id,
        destination_name="Patient location" if responding else destination.name,
        eta_min=round(case.trip.remaining_min, 1) if moving else 0.0,
        route=case.trip.polyline(graph) if moving else [],
        candidates=[] if responding else candidates_out(case, live),
        explanation=explanation_out,
        baseline=baseline_out(case, live),
        review=review_out(case, live) if moving else None,
        decisions=[
            DecisionOut(
                minute=d.minute,
                clock=clock_label(d.minute),
                kind=d.kind,
                hospital_id=d.hospital_id,
                hospital_name=live.hospitals[d.hospital_id].name,
                text=d.text,
            )
            for d in case.decisions
        ],
        reroutes=case.reroutes,
        overridden=case.overridden,
        fallback=case.recommendation.fallback if case.recommendation is not None else False,
        hospital_ready=moving and case.ready_at == destination.id,
        declined_by=[live.hospitals[h].name for h in sorted(case.declined)],
        arrived_clock=clock_label(case.arrived_minute) if case.arrived_minute is not None else None,
        minutes_to_arrival=(
            case.arrived_minute - case.created_minute if case.arrived_minute is not None else None
        ),
        minutes_to_care=case.care_minute - case.created_minute
        if case.care_minute is not None
        else None,
    )


def hospitals_out(live: LiveWorld) -> list[HospitalOut]:
    now = live.minute
    observed = max(0, now - live.info_delay)
    inputs = [
        ForecastInput(
            hospital=hospital,
            observed_minute=observed,
            loads=tuple(live.world.load_at(index, observed - back) for back in LOOK_BACK_MINUTES),
            target_minute=now + FORECAST_AHEAD_MINUTES,
            unseen_ambulances=live.board.unseen(index, observed, now + FORECAST_AHEAD_MINUTES),
        )
        for index, hospital in enumerate(live.city.hospitals)
    ]
    forecast = live.forecaster.predict(inputs)
    result = []
    for index, hospital in enumerate(live.city.hospitals):
        status = live.world.status(index)
        down = live.offline(hospital.id)
        reported = live.world.status(index, observed)
        result.append(
            HospitalOut(
                id=hospital.id,
                name=hospital.name,
                kind=hospital.kind,
                lat=hospital.lat,
                lon=hospital.lon,
                er_bays=hospital.er_bays,
                icu_beds=hospital.icu_beds,
                icu_beds_available=hospital.active_icu_beds,
                capabilities=[
                    CapabilityOut(
                        key=c, label=live.table.capability_label(c), available=c not in down
                    )
                    for c in sorted(hospital.capabilities)
                    if c != "emergency"
                ],
                load=round(er_load(status, hospital), 3),
                reported_load=round(er_load(reported, hospital), 3),
                forecast_load=round(forecast[index], 3),
                occupied=status.er_occupied,
                waiting=status.er_waiting,
                icu_free=icu_free(status, hospital),
                accepting=status.accepting,
                inbound=live.board.inbound(index),
                trend=[
                    round(live.world.load_at(index, now - step * TREND_STEP_MINUTES), 3)
                    for step in range(TREND_POINTS - 1, -1, -1)
                ],
            )
        )
    return result


def ambulances_out(live: LiveWorld) -> list[AmbulanceOut]:
    graph, hospitals = live.city.graph, live.city.hospitals
    result = []
    for case in live.cases.values():
        if case.status not in (RESPONDING, EN_ROUTE):
            continue
        lat, lon = case.trip.position(graph)
        result.append(
            AmbulanceOut(
                id=case.id,
                kind="case",
                lat=lat,
                lon=lon,
                destination_id=hospitals[case.trip.hospital_index].id,
                eta_min=round(case.trip.remaining_min, 1),
                acuity=case.assessment.acuity,
            )
        )
    for key, ambulance in live.background.items():
        lat, lon = ambulance.trip.position(graph)
        result.append(
            AmbulanceOut(
                id=f"B-{key - BACKGROUND_KEY_OFFSET}",
                kind="background",
                lat=lat,
                lon=lon,
                destination_id=hospitals[ambulance.trip.hospital_index].id,
                eta_min=round(ambulance.trip.remaining_min, 1),
                acuity=ambulance.emergency.acuity,
            )
        )
    return result


def incident_out(incident: LiveIncident, now: int) -> IncidentOut:
    return IncidentOut(
        id=incident.id,
        kind=incident.kind,
        label=incident.label,
        started_clock=clock_label(incident.started_minute),
        minutes_left=None if incident.ends_minute is None else max(0, incident.ends_minute - now),
        lat=incident.lat,
        lon=incident.lon,
        radius_m=incident.radius_m,
        hospital_id=incident.hospital_id,
        capability=incident.capability,
    )


def event_out(event: LiveEvent) -> EventOut:
    return EventOut(
        id=event.id,
        minute=event.minute,
        clock=clock_label(event.minute),
        kind=event.kind,
        tone=event.tone,  # type: ignore[arg-type]
        title=event.title,
        detail=event.detail,
        case_id=event.case_id,
        hospital_id=event.hospital_id,
    )


def clock_out(live: LiveWorld, running: bool, speed: float) -> ClockOut:
    return ClockOut(
        minute=round(live.clock, 3), label=clock_label(live.clock), running=running, speed=speed
    )


def state_out(
    live: LiveWorld, running: bool, speed: float, demo_active: bool, revision: int = 0
) -> StateOut:
    return StateOut(
        generation=live.generation,
        revision=revision,
        clock=clock_out(live, running, speed),
        info_delay_min=live.info_delay,
        hospitals=hospitals_out(live),
        cases=[
            case_out(case, live) for case in sorted(live.cases.values(), key=lambda c: -c.number)
        ],
        ambulances=ambulances_out(live),
        incidents=[incident_out(i, live.minute) for i in live.incidents.values()],
        events=[event_out(e) for e in list(live.events)[-EVENTS_IN_STATE:]][::-1],
        demo_active=demo_active,
    )


def frame_out(live: LiveWorld, running: bool, speed: float) -> FrameOut:
    return FrameOut(clock=clock_out(live, running, speed), ambulances=ambulances_out(live))
