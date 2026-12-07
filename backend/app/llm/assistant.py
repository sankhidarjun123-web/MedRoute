"""The chat assistant.

With a Gemini key it holds a free conversation, answering only from the read-only
tools. Without one (or if Gemini fails) a small built-in responder answers the common
questions from exactly the same tools, so the panel is never dead during a demo.
"""

from __future__ import annotations

import asyncio
import logging

from app.live.world import LiveWorld
from app.llm.base import ChatModel
from app.llm.tools import TOOLS, AssistantTools

log = logging.getLogger(__name__)

GEMINI, BUILT_IN = "gemini", "built-in"

SYSTEM = (
    "You are the assistant inside MedRoute AI, a decision-support prototype that "
    "recommends hospitals for ambulances. Answer the dispatcher's questions using ONLY "
    "what the tools return. Never choose or recommend a hospital yourself: report what "
    "the decision engine computed and why. Never give medical advice. If the tools do "
    "not contain the answer, say so. Keep answers under 80 words, in plain sentences."
)

CASE_SUGGESTIONS = [
    "Why this hospital?",
    "Why not the closest one?",
    "Compare the top two",
    "What changed on the way?",
]
GENERAL_SUGGESTIONS = [
    "Which hospitals are busiest?",
    "Which hospitals have ICU beds?",
    "What cases are active?",
]

HELP = (
    "I can answer: why a hospital was chosen, why not the closest one, how the top two "
    "compare, what changed during a journey, which hospitals are busiest, and which have "
    "ICU beds. Free-form questions need a Gemini API key (see the README)."
)


def suggestions(case_id: str | None) -> list[str]:
    return CASE_SUGGESTIONS if case_id else GENERAL_SUGGESTIONS


def _has(message: str, *words: str) -> bool:
    return any(word in message for word in words)


def built_in_reply(message: str, case_id: str | None, tools: AssistantTools) -> str:
    """Answer the common questions directly from the tools, without a language model."""
    text = message.lower()
    if _has(text, "busiest", "busy", "load", "crowded", "full"):
        hospitals = sorted(
            tools.run("list_hospitals", {})["hospitals"], key=lambda h: -h["load_percent"]
        )
        top = ", ".join(f"{h['name']} ({h['load_percent']}%)" for h in hospitals[:3])
        return f"The busiest emergency departments right now are {top}."
    if _has(text, "icu", "intensive", "bed"):
        hospitals = [
            h for h in tools.run("list_hospitals", {})["hospitals"] if h["icu_beds_free"] > 0
        ]
        if not hospitals:
            return "No hospital has a free ICU bed right now."
        beds = ", ".join(
            f"{h['name']} ({h['icu_beds_free']})"
            for h in sorted(hospitals, key=lambda h: -h["icu_beds_free"])
        )
        return f"Free ICU beds: {beds}."
    if _has(text, "cases", "active", "ambulances"):
        cases = tools.run("list_cases", {})["cases"]
        if not cases:
            return "There are no cases yet. Create one from the New emergency panel."
        return " ".join(
            f"{c['id']}: {c['emergency']}, {c['urgency'].lower()}, "
            f"{c['status'].replace('_', ' ')} to {c['destination']}."
            for c in cases
        )

    if not case_id:
        return "Select a case first and I can explain its recommendation. " + HELP
    case = tools.run("get_case", {"case_id": case_id})
    if "error" in case:
        return f"I could not find that case ({case['error']})."

    if _has(text, "compare", "top two", "second", "next best", "versus", " vs"):
        live_case = tools.find_case(case_id)
        if live_case.recommendation is None:
            return "The ambulance is still responding. Hospital options will be scored at pickup."
        feasible = [c for c in live_case.recommendation.candidates if c.feasible][:2]
        if len(feasible) < 2:
            return (
                "Only one hospital meets this patient's requirements, "
                "so there is nothing to compare."
            )
        a, b = (tools.candidate_summary(c) for c in feasible)
        return (
            f"{a['hospital']}: {a['travel_min']} min drive + {a['expected_wait_min']} min wait + "
            f"{a['transfer_risk_min']} min transfer risk = {a['total_min_to_care']} min. "
            f"{b['hospital']}: {b['travel_min']} + {b['expected_wait_min']} + "
            f"{b['transfer_risk_min']} = {b['total_min_to_care']} min."
        )
    if _has(text, "closest", "nearest", "nearer", "closer"):
        if case["closest_hospital"] == case["destination"]:
            return f"The destination, {case['destination']}, is the closest hospital."
        reason = next((r for r in case["explanation"] if "closest hospital" in r.lower()), None)
        return (
            reason
            or f"The closest hospital is {case['closest_hospital']}; it scored worse overall."
        )
    if _has(text, "changed", "reroute", "happened", "log", "history", "way"):
        return " ".join(case["decision_log"])
    if _has(text, "why", "reason", "explain", "chosen", "chose", "pick"):
        return " ".join(case["explanation"])
    return HELP


class Assistant:
    def __init__(self, live: LiveWorld, model: ChatModel | None, timeout_seconds: float) -> None:
        self._tools = AssistantTools(live)
        self._model = model
        self._timeout = timeout_seconds

    @property
    def source(self) -> str:
        return GEMINI if self._model else BUILT_IN

    async def reply(
        self, message: str, case_id: str | None, history: list[tuple[str, str]]
    ) -> tuple[str, str]:
        """Returns (answer, source). Falls back to the built-in responder on any failure."""
        if self._model is not None:
            context = (
                f"The dispatcher is looking at case {case_id}."
                if case_id
                else "No case is selected."
            )
            turns = [*history, ("user", f"{context}\n\n{message}")]
            try:
                answer = await asyncio.wait_for(
                    self._model.converse(SYSTEM, turns, TOOLS, self._tools.run),
                    timeout=self._timeout * 3,
                )
                if answer:
                    return answer, GEMINI
            except Exception as error:
                log.warning("Assistant fell back to built-in answers (%s).", type(error).__name__)
        return built_in_reply(message, case_id, self._tools), BUILT_IN
