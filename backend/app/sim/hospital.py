"""One hospital's emergency department and ICU, simulated minute by minute.

The emergency department is a set of treatment bays with one waiting queue. The most
urgent patient waiting is always seen next; among equally urgent patients, the one who
arrived first. A patient already in a bay is never interrupted.

Unlike the rest of the code this class is deliberately mutable: it is the inside of the
simulation engine and runs millions of small updates. Everything it reports to the
outside world is an immutable snapshot.
"""

from __future__ import annotations

import heapq
from collections.abc import Hashable


class HospitalSim:
    __slots__ = ("bays", "icu_beds", "accepting", "_treating", "_queue", "_icu", "_sequence")

    def __init__(self, bays: int, icu_beds: int) -> None:
        self.bays = bays
        self.icu_beds = icu_beds
        self.accepting = True
        self._treating: list[tuple[int, int, Hashable | None]] = []
        self._queue: list[tuple[int, int, int, int, Hashable | None]] = []
        self._icu: list[tuple[int, int, Hashable | None]] = []
        self._sequence = 0

    @property
    def occupied(self) -> int:
        return len(self._treating)

    @property
    def waiting(self) -> int:
        return len(self._queue)

    @property
    def icu_occupied(self) -> int:
        return len(self._icu)

    @property
    def icu_free(self) -> int:
        return self.icu_beds - len(self._icu)

    def add_patient(
        self, minute: int, acuity: int, treatment_min: int, key: Hashable | None = None
    ) -> None:
        """A patient arrives and joins the queue. Pass a key to learn when they are seen."""
        heapq.heappush(self._queue, (acuity, minute, self._sequence, treatment_min, key))
        self._sequence += 1

    def take_icu_bed(self, minute: int, stay_min: int, key: Hashable | None = None) -> bool:
        """Admit a patient straight to the ICU. Returns False if every bed is taken."""
        if self.icu_free <= 0:
            return False
        heapq.heappush(self._icu, (minute + stay_min, self._sequence, key))
        self._sequence += 1
        return True

    def step(self, minute: int) -> list[Hashable]:
        """Process one minute. Returns the keys of tracked patients whose treatment began."""
        while self._treating and self._treating[0][0] <= minute:
            heapq.heappop(self._treating)
        while self._icu and self._icu[0][0] <= minute:
            heapq.heappop(self._icu)

        started: list[Hashable] = []
        while self._queue and len(self._treating) < self.bays:
            _, _, sequence, treatment_min, key = heapq.heappop(self._queue)
            heapq.heappush(self._treating, (minute + treatment_min, sequence, key))
            if key is not None:
                started.append(key)
        return started

    def cancel(self, keys: set[Hashable]) -> None:
        """Remove simulated patients and bed reservations associated with an incident."""
        self._queue = [entry for entry in self._queue if entry[4] not in keys]
        self._treating = [entry for entry in self._treating if entry[2] not in keys]
        self._icu = [entry for entry in self._icu if entry[2] not in keys]
        heapq.heapify(self._queue)
        heapq.heapify(self._treating)
        heapq.heapify(self._icu)

    def copy(self) -> HospitalSim:
        clone = HospitalSim(self.bays, self.icu_beds)
        clone.accepting = self.accepting
        clone._treating = list(self._treating)
        clone._queue = list(self._queue)
        clone._icu = list(self._icu)
        clone._sequence = self._sequence
        return clone
