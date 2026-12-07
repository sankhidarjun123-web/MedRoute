"""Rewords new explanations in the background, without ever delaying a dispatch."""

from __future__ import annotations

import asyncio
from collections.abc import Callable

from app.live.state import LiveCase
from app.live.world import LiveWorld
from app.llm.base import ChatModel
from app.llm.reword import reword


class Narrator:
    def __init__(
        self, live: LiveWorld, model: ChatModel | None, on_ready: Callable[[], None]
    ) -> None:
        self._live = live
        self._model = model
        self._on_ready = on_ready
        self._requested: set[tuple[int, str, int]] = set()
        self._tasks: set[asyncio.Task[None]] = set()

    def sync(self) -> None:
        """Start rewording any explanation that is new since the last call."""
        if self._model is None:
            return
        for case in self._live.cases.values():
            if case.recommendation is None or case.explanation is None:
                continue
            # The generation is part of the key because case numbers restart after a reset.
            key = (self._live.generation, case.id, case.narrative_version)
            if case.narrative is None and key not in self._requested:
                self._requested.add(key)
                task = asyncio.create_task(self._reword(case))
                self._tasks.add(task)
                task.add_done_callback(self._tasks.discard)

    async def _reword(self, case: LiveCase) -> None:
        if self._model is None:
            return
        if case.recommendation is None or case.explanation is None:
            return
        generation = self._live.generation
        chosen = self._live.hospitals[case.recommendation.chosen.hospital_id].name
        names = [hospital.name for hospital in self._live.city.hospitals]
        text = await reword(case.explanation, chosen, names, self._model)
        if text and self._live.set_narrative(case.id, case.narrative_version, text, generation):
            self._on_ready()
