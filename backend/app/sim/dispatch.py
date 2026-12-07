"""The bridge between the world and the decision: what the system knows right now.

`DispatchBoard` remembers which ambulances are heading to which hospital. That is
knowledge only the dispatch system has, and it matters: a hospital that looks quiet in
its last status report may already have three ambulances on the way.

`build_views` gathers, for every hospital, the last reported status, the travel time
and the load forecast for the moment of arrival.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from app.domain.scoring import HospitalView
from app.ml.forecast import Forecaster, ForecastInput
from app.routing.travel import TravelTables
from app.sim.world import World

LOOK_BACK_MINUTES = (0, 15, 30, 60)


@dataclass(frozen=True)
class Leg:
    """One ambulance on its way to a hospital."""

    hospital_index: int
    arrival_minute: float
    needs_icu: bool


class DispatchBoard:
    """Which ambulances are going where. Mutable: it is the dispatcher's whiteboard."""

    def __init__(self) -> None:
        self._active: dict[int, Leg] = {}
        self._delivered: dict[int, list[float]] = defaultdict(list)

    def set(self, case_id: int, leg: Leg) -> None:
        """Record or update where a case's ambulance is heading."""
        self._active[case_id] = leg

    def delivered(self, case_id: int, minute: int) -> None:
        leg = self._active.pop(case_id, None)
        if leg is not None:
            self._delivered[leg.hospital_index].append(float(minute))

    def remove(self, case_id: int) -> None:
        self._active.pop(case_id, None)

    def unseen(
        self, hospital_index: int, after: int, until: float, exclude: int | None = None
    ) -> int:
        """Ambulance patients a status report from minute `after` does not include yet:
        those delivered since, plus those due to arrive by `until`.

        A report describes the hospital at the start of its minute, so a patient
        delivered during that same minute is not in it either.
        """
        recent = sum(1 for minute in self._delivered[hospital_index] if minute >= after)
        coming = sum(
            1
            for case_id, leg in self._active.items()
            if case_id != exclude
            and leg.hospital_index == hospital_index
            and leg.arrival_minute <= until
        )
        return recent + coming

    def inbound(self, hospital_index: int) -> int:
        """Ambulances currently heading to this hospital."""
        return sum(1 for leg in self._active.values() if leg.hospital_index == hospital_index)

    def inbound_icu(self, hospital_index: int, exclude: int | None = None) -> int:
        """Ambulances heading to this hospital whose patient needs an ICU bed."""
        return sum(
            1
            for case_id, leg in self._active.items()
            if case_id != exclude and leg.hospital_index == hospital_index and leg.needs_icu
        )

    def forget_before(self, minute: int) -> None:
        """Drop delivery records too old to matter (keeps a long-running board small)."""
        for hospital_index, minutes in self._delivered.items():
            self._delivered[hospital_index] = [m for m in minutes if m >= minute]


def build_views(
    *,
    world: World,
    tables: TravelTables,
    node: int,
    now: int,
    forecaster: Forecaster,
    board: DispatchBoard,
    info_delay: int,
    lead_in: float = 0.0,
    exclude_case: int | None = None,
) -> list[HospitalView]:
    """What the system knows about every hospital, for an ambulance at `node`.

    `lead_in` is the time the ambulance still needs to reach `node` (it may be mid-road).
    `info_delay` is how old the hospital status reports are, in minutes.
    """
    observed = max(0, now - info_delay)
    statuses, travel_times, inputs = [], [], []
    for index, hospital in enumerate(world.hospitals):
        travel = lead_in + tables.to_hospital(node, index)
        loads = tuple(world.load_at(index, observed - back) for back in LOOK_BACK_MINUTES)
        arrival = now + travel
        statuses.append(world.status(index, observed))
        travel_times.append(travel)
        inputs.append(
            ForecastInput(
                hospital=hospital,
                observed_minute=observed,
                loads=loads,
                target_minute=round(arrival),
                unseen_ambulances=board.unseen(index, observed, arrival, exclude_case),
            )
        )

    forecast = forecaster.predict(inputs)
    return [
        HospitalView(
            hospital=hospital,
            status=statuses[index],
            travel_min=travel_times[index],
            load_at_arrival=forecast[index],
            inbound_icu=board.inbound_icu(index, exclude_case),
        )
        for index, hospital in enumerate(world.hospitals)
    ]
