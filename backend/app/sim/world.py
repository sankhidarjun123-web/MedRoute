"""The simulated world: every hospital, advancing one minute at a time.

The world knows nothing about ambulances or decisions. Callers hand it patients
(`admit`, `take_icu_bed`) and ask it what the hospitals looked like at any past minute
(`status`). That keeps one simulator usable for three jobs: generating training data,
running the live demo and running the experiments.
"""

from __future__ import annotations

from collections.abc import Hashable, Sequence

import numpy as np

from app.core.params import WorldParams
from app.domain.models import Hospital, HospitalStatus
from app.sim.hospital import HospitalSim
from app.sim.streams import Streams

MAX_FORESIGHT_MINUTES = 720
_OCCUPIED, _WAITING, _ICU = 0, 1, 2


class World:
    def __init__(
        self, hospitals: Sequence[Hospital], streams: Streams, params: WorldParams
    ) -> None:
        if streams.walkin_counts.shape[0] != len(hospitals):
            raise ValueError("the streams were generated for a different set of hospitals")
        self.hospitals = tuple(hospitals)
        self.streams = streams
        self.params = params
        self.minute = 0
        self._index = {h.id: i for i, h in enumerate(self.hospitals)}
        self._sims = [HospitalSim(h.er_bays, h.active_icu_beds) for h in self.hospitals]
        self._walkin_next = [0] * len(self.hospitals)
        self._icu_next = [0] * len(self.hospitals)
        self._started: dict[Hashable, int] = {}
        self._incident_keys: dict[str, set[Hashable]] = {}
        # history[h, m] is the state at the START of minute m (index 0 is the initial state).
        self._history = np.zeros((len(self.hospitals), streams.minutes + 1, 3), dtype=np.int16)
        self._accepting = np.ones((len(self.hospitals), streams.minutes + 1), dtype=bool)
        self._warm_start()
        self._record(0)

    # ----------------------------------------------------------------- set-up

    def _warm_start(self) -> None:
        """Start every ICU near its usual occupancy instead of empty.

        ICU stays last days, so an empty start would take days to look realistic.
        Emergency departments turn over in hours and warm up on their own.
        """
        rng = np.random.default_rng(
            np.random.SeedSequence(list(self.streams.warm_start_seed) or [0])
        )
        stay = self.params.icu.mean_stay_minutes
        for hospital, sim in zip(self.hospitals, self._sims, strict=True):
            for _ in range(round(hospital.icu_target_occupancy * hospital.active_icu_beds)):
                sim.take_icu_bed(0, int(max(1, rng.exponential(stay))))

    def _record(self, index: int) -> None:
        for h, sim in enumerate(self._sims):
            self._history[h, index] = (sim.occupied, sim.waiting, sim.icu_occupied)
            self._accepting[h, index] = sim.accepting

    # ------------------------------------------------------------ the clock

    @property
    def finished(self) -> bool:
        return self.minute >= self.streams.minutes

    def step(self) -> None:
        """Advance one minute: arrivals join, finished patients leave, the next are seen."""
        if self.finished:
            raise RuntimeError("the simulation has reached the end of its generated streams")
        minute = self.minute
        for closure in self.streams.closures:
            if closure.start_minute == minute:
                self._sims[self._index[closure.hospital_id]].accepting = False
            if closure.end_minute == minute:
                self._sims[self._index[closure.hospital_id]].accepting = True

        for h, sim in enumerate(self._sims):
            for _ in range(int(self.streams.walkin_counts[h, minute])):
                position = self._walkin_next[h]
                sim.add_patient(
                    minute,
                    int(self.streams.walkin_acuity[h][position]),
                    int(self.streams.walkin_treatment[h][position]),
                )
                self._walkin_next[h] = position + 1
            for key in sim.step(minute):
                self._started[key] = minute
            # The ICU's own admissions come after discharges; with no bed they go elsewhere.
            for _ in range(int(self.streams.icu_counts[h, minute])):
                sim.take_icu_bed(minute, int(self.streams.icu_stays[h][self._icu_next[h]]))
                self._icu_next[h] += 1

        self.minute = minute + 1
        self._record(self.minute)

    def run_until(self, minute: int) -> None:
        while self.minute < minute:
            self.step()

    def set_icu_capacity(self, hospital_index: int, beds: int) -> None:
        """Change beds in service without resetting current occupancy."""
        if beds < 0:
            raise ValueError("ICU bed capacity cannot be negative")
        self._sims[hospital_index].icu_beds = beds

    # ---------------------------------------------------------- patients in

    def admit(self, hospital_index: int, key: Hashable, acuity: int, treatment_min: int) -> None:
        """An ambulance patient joins the emergency-department queue this minute."""
        self._sims[hospital_index].add_patient(self.minute, acuity, treatment_min, key)

    def take_icu_bed(
        self, hospital_index: int, stay_min: int, key: Hashable | None = None
    ) -> bool:
        return self._sims[hospital_index].take_icu_bed(self.minute, stay_min, key)

    def treatment_started(self, key: Hashable) -> int | None:
        """The minute a tracked patient reached a treatment bay, if they have."""
        return self._started.get(key)

    # --------------------------------------------- interventions (live demo)

    def set_accepting(self, hospital_index: int, accepting: bool) -> None:
        self._sims[hospital_index].accepting = accepting
        self._accepting[hospital_index, self.minute] = accepting

    def add_walkins(
        self,
        hospital_index: int,
        acuities: Sequence[int],
        treatment_min: int,
        incident_id: str | None = None,
    ) -> None:
        """A sudden rush of patients at one hospital."""
        for position, acuity in enumerate(acuities):
            key = f"{incident_id}:{position}" if incident_id is not None else None
            self._sims[hospital_index].add_patient(self.minute, acuity, treatment_min, key)
            if incident_id is not None:
                self._incident_keys.setdefault(incident_id, set()).add(key)
        self._record(self.minute)

    def fill_icu(self, hospital_index: int, stay_min: int, incident_id: str | None = None) -> int:
        """Occupy every free ICU bed. Returns how many were filled."""
        filled = 0
        while self._sims[hospital_index].icu_free > 0:
            key = f"{incident_id}:{filled}" if incident_id is not None else None
            if not self._sims[hospital_index].take_icu_bed(self.minute, stay_min, key):
                break
            if incident_id is not None:
                self._incident_keys.setdefault(incident_id, set()).add(key)
            filled += 1
        self._record(self.minute)
        return filled

    def clear_incident_effects(self, hospital_index: int, incident_id: str) -> None:
        keys = self._incident_keys.pop(incident_id, set())
        self._sims[hospital_index].cancel(keys)
        for key in keys:
            self._started.pop(key, None)
        self._record(self.minute)

    # ------------------------------------------------------------ looking

    def status(self, hospital_index: int, minute: int | None = None) -> HospitalStatus:
        """The hospital's state at the start of `minute` (default: now)."""
        at = self.minute if minute is None else max(0, min(minute, self.minute))
        occupied, waiting, icu = self._history[hospital_index, at]
        return HospitalStatus(
            hospital_id=self.hospitals[hospital_index].id,
            minute=at,
            er_occupied=int(occupied),
            er_waiting=int(waiting),
            icu_occupied=int(icu),
            # Whether a hospital is accepting ambulances is broadcast at once, not delayed.
            accepting=bool(self._accepting[hospital_index, self.minute]),
        )

    def load_at(self, hospital_index: int, minute: int) -> float:
        """Emergency-department load at the start of `minute` (clamped to what has happened)."""
        at = max(0, min(minute, self.minute))
        occupied, waiting, _ = self._history[hospital_index, at]
        return float(int(occupied) + int(waiting)) / self.hospitals[hospital_index].er_bays

    def load_history(self, hospital_index: int) -> np.ndarray:
        """Emergency-department load for every minute so far."""
        past = self._history[hospital_index, : self.minute + 1]
        return (past[:, _OCCUPIED] + past[:, _WAITING]) / self.hospitals[hospital_index].er_bays

    def icu_history(self, hospital_index: int) -> np.ndarray:
        return self._history[hospital_index, : self.minute + 1, _ICU].copy()

    def foresee_wait(
        self, hospital_index: int, arrival_minute: int, acuity: int, treatment_min: int
    ) -> float:
        """Perfect foresight: how long a patient arriving at `arrival_minute` would
        really wait, replaying the walk-ins that are already written in the streams.

        Only the oracle policy may use this. It ignores ambulances dispatched later.
        """
        sim = self._sims[hospital_index].copy()
        position = self._walkin_next[hospital_index]
        counts = self.streams.walkin_counts[hospital_index]
        last = min(self.streams.minutes, arrival_minute + MAX_FORESIGHT_MINUTES)
        probe = object()
        for minute in range(self.minute, last):
            for _ in range(int(counts[minute])):
                sim.add_patient(
                    minute,
                    int(self.streams.walkin_acuity[hospital_index][position]),
                    int(self.streams.walkin_treatment[hospital_index][position]),
                )
                position += 1
            if minute == arrival_minute:
                sim.add_patient(minute, acuity, treatment_min, probe)
            if probe in sim.step(minute):
                return float(minute - arrival_minute)
        return float(max(0, last - arrival_minute))
