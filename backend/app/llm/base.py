"""What the rest of the system needs from a language model, independent of any vendor."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Protocol


@dataclass(frozen=True)
class ToolSpec:
    """A function the model may call. `parameters` is a JSON Schema object."""

    name: str
    description: str
    parameters: dict = field(default_factory=lambda: {"type": "object", "properties": {}})


class ChatModel(Protocol):
    async def text(self, system: str, prompt: str) -> str:
        """One-shot: return the model's reply to `prompt`."""
        ...

    async def converse(
        self,
        system: str,
        turns: Sequence[tuple[str, str]],  # (role, text), role is "user" or "assistant"
        tools: Sequence[ToolSpec],
        run_tool: Callable[[str, dict], dict],
    ) -> str:
        """A conversation in which the model may call tools before answering."""
        ...
