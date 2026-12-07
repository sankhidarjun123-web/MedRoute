"""Keeps the live world moving in real time and tells every connected dashboard.

A few times a second it advances the simulation a little and sends a small "frame"
(clock and ambulance positions). Whenever a whole simulated minute passes, or someone
changes something, it sends the full "state".
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable

from app.live.world import LiveWorld

log = logging.getLogger(__name__)

FRAME_SECONDS = 0.25
MAX_CATCH_UP_SECONDS = 1.0  # after a stall, do not leap forward by more than this
QUEUE_SIZE = 64
SPEEDS = (0.1, 0.25, 0.5, 1.0, 4.0)  # simulated minutes per real second


class LiveRunner:
    def __init__(self, live: LiveWorld, speed: float) -> None:
        self.live = live
        self.speed = speed
        self.running = True
        self._subscribers: set[asyncio.Queue[tuple[str, str]]] = set()
        self._frame: Callable[[], str] = lambda: "{}"
        self._state: Callable[[], str] = lambda: "{}"
        self._after_minute: list[Callable[[], None]] = []

    def set_serializers(self, frame: Callable[[], str], state: Callable[[], str]) -> None:
        self._frame, self._state = frame, state

    def after_each_minute(self, hook: Callable[[], None]) -> None:
        self._after_minute.append(hook)

    # ------------------------------------------------------------ listeners

    def subscribe(self) -> asyncio.Queue[tuple[str, str]]:
        queue: asyncio.Queue[tuple[str, str]] = asyncio.Queue(maxsize=QUEUE_SIZE)
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue[tuple[str, str]]) -> None:
        self._subscribers.discard(queue)

    def _broadcast(self, event: str, payload: str) -> None:
        for queue in self._subscribers:
            if queue.full():  # a slow listener loses its oldest update, not the newest
                queue.get_nowait()
            queue.put_nowait((event, payload))

    def push_state(self) -> None:
        """Send the full state now (called after any change made through the API)."""
        if self._subscribers:
            self._broadcast("state", self._state())

    def current_state(self) -> str:
        return self._state()

    # ---------------------------------------------------------------- clock

    def step(self, real_seconds: float) -> bool:
        """Advance by a slice of real time. Returns True if a simulated minute passed."""
        if not self.running:
            return False
        ticked = self.live.advance(real_seconds * self.speed)
        if ticked:
            for hook in self._after_minute:
                hook()
        return ticked

    async def run(self) -> None:
        last = time.monotonic()
        while True:
            await asyncio.sleep(FRAME_SECONDS)
            now = time.monotonic()
            elapsed, last = min(now - last, MAX_CATCH_UP_SECONDS), now
            try:
                ticked = self.step(elapsed)
                if not self._subscribers:
                    continue
                if ticked:
                    self._broadcast("state", self._state())
                elif self.running:
                    self._broadcast("frame", self._frame())
            except Exception:  # one bad frame must not stop the clock
                log.exception("The live loop hit an error and is carrying on.")
