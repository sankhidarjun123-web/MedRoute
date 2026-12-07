"""The guided demo: one scripted emergency that shows the whole idea in about a minute.

    1. A critical heart-attack patient, picked so the closest hospital cannot treat them.
    2. A traffic jam appears on the road ahead.
    3. The hospital the ambulance is heading to loses the one service this patient needs.

The world is reset to the same seed first, so the demo plays out the same way every time.
"""

from __future__ import annotations

import numpy as np

from app.domain.models import Category, Consciousness, Patient, Vitals
from app.live import interventions
from app.live.state import EN_ROUTE, RESPONDING, LiveCase
from app.live.world import LiveWorld

NEEDED = "cath_lab"
NEAR_MINUTES = (1.5, 4.0)  # how close the patient is to the hospital that cannot help
IDEAL_DRIVE_MINUTES = 11.0  # a drive long enough for two things to happen on the way
JAM_AT, CLOSURE_AT = 0.25, 0.55  # fractions of the original drive time

DEMO_PATIENT = Patient(
    age=58,
    sex="M",
    category=Category.CARDIAC,
    vitals=Vitals(
        heart_rate=118,
        resp_rate=24,
        systolic_bp=92,
        diastolic_bp=58,
        spo2=91,
        temperature_c=36.8,
        consciousness=Consciousness.ALERT,
        pain=9,
    ),
)


def pick_origin(live: LiveWorld) -> tuple[float, float]:
    """A spot whose closest hospital has no cath lab, a sensible drive from one that does."""
    graph = live.city.graph
    minutes = live.travel.at(live.minute).minutes
    equipped = np.array([NEEDED in h.capabilities for h in live.city.hospitals])
    if not equipped.any() or equipped.all():
        return live.city.lat, live.city.lon

    closest = minutes.argmin(axis=0)
    to_closest = minutes.min(axis=0)
    to_equipped = minutes[equipped].min(axis=0)
    suitable = (
        ~equipped[closest] & (to_closest >= NEAR_MINUTES[0]) & (to_closest <= NEAR_MINUTES[1])
    )
    if not suitable.any():
        return live.city.lat, live.city.lon
    score = np.where(suitable, np.abs(to_equipped - IDEAL_DRIVE_MINUTES), np.inf)
    node = int(score.argmin())
    return float(graph.lat[node]), float(graph.lon[node])


class GuidedDemo:
    def __init__(self, live: LiveWorld) -> None:
        self._live = live
        self._case_id: str | None = None
        self._steps: list[tuple[int, str]] = []
        live.every_minute(self._on_minute)

    @property
    def active(self) -> bool:
        return self._case_id is not None

    def start(self) -> LiveCase:
        live = self._live
        live.reset()
        lat, lon = pick_origin(live)
        case = live.create_case(DEMO_PATIENT, lat, lon)
        source = live.city.hospitals[case.trip.hospital_index].name
        live.emit(
            "demo",
            "info",
            "Guided demo, step 1 of 3: emergency call",
            f"A 58-year-old with crushing chest pain. An ambulance is responding from {source}; destination selection follows pickup.",
            case.id,
        )
        self._case_id = case.id
        self._steps = []
        return case

    def cancel(self) -> None:
        self._steps = []
        self._case_id = None

    def _on_minute(self) -> None:
        live = self._live
        if self._case_id is None or self._case_id not in live.cases:
            self._steps = []
            self._case_id = None
            return
        case = live.cases[self._case_id]
        if case.status == RESPONDING:
            return
        if case.status != EN_ROUTE:
            self._steps = []
            self._case_id = None
            return
        if not self._steps:
            drive = case.trip.remaining_min
            self._steps = [
                (live.minute + max(2, round(drive * JAM_AT)), "jam"),
                (live.minute + max(4, round(drive * CLOSURE_AT)), "closure"),
            ]
        while self._steps and self._steps[0][0] <= live.minute:
            _, step = self._steps.pop(0)
            case = live.cases[self._case_id]
            if case.status != EN_ROUTE:
                self._steps = []
                return
            if step == "jam":
                self._jam(case)
            else:
                self._closure(case)

    def _jam(self, case: LiveCase) -> None:
        live = self._live
        try:
            interventions.traffic_jam_ahead(live, case.id)
        except ValueError:
            return  # too close to the hospital for a jam to matter; skip this step
        live.emit(
            "demo",
            "info",
            "Guided demo, step 2 of 3: traffic jam ahead",
            "The route is re-planned around it, and every hospital is scored again.",
            case.id,
        )

    def _closure(self, case: LiveCase) -> None:
        live = self._live
        destination = live.city.hospitals[case.trip.hospital_index]
        live.emit(
            "demo",
            "info",
            "Guided demo, step 3 of 3: the destination can no longer treat this patient",
            f"{destination.name} reports its cath lab is out of action.",
            case.id,
            destination.id,
        )
        if NEEDED in destination.capabilities:
            interventions.set_capability(live, destination.id, NEEDED, False)
        else:
            interventions.set_closed(live, destination.id, True, "No longer able to help.")
