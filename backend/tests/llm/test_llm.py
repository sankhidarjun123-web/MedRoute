"""The language-model layer, tested with a stand-in model: no network, no API key."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence

import pytest

from app.core.city import City
from app.core.params import WorldParams
from app.domain.explain import Explanation
from app.domain.requirements import RequirementTable
from app.live.demo import DEMO_PATIENT
from app.live.world import LiveWorld
from app.llm.assistant import BUILT_IN, GEMINI, HELP, Assistant, built_in_reply, suggestions
from app.llm.base import ToolSpec
from app.llm.narrator import Narrator
from app.llm.reword import is_faithful, numbers_in, reword
from app.llm.tools import TOOLS, AssistantTools
from app.ml.forecast import PersistenceForecaster
from app.ml.severity import RuleSeverity
from app.routing.travel import TravelTimes


class FakeModel:
    """Returns canned replies, or raises, and records what it was asked."""

    def __init__(
        self,
        reply: str = "",
        error: Exception | None = None,
        tool_call: tuple[str, dict] | None = None,
    ) -> None:
        self.reply, self.error, self.tool_call = reply, error, tool_call
        self.prompts: list[str] = []
        self.tool_results: list[dict] = []

    async def text(self, system: str, prompt: str) -> str:
        self.prompts.append(prompt)
        if self.error:
            raise self.error
        return self.reply

    async def converse(
        self,
        system: str,
        turns: Sequence[tuple[str, str]],
        tools: Sequence[ToolSpec],
        run_tool: Callable[[str, dict], dict],
    ) -> str:
        self.prompts.append(turns[-1][1])
        if self.error:
            raise self.error
        if self.tool_call:
            self.tool_results.append(run_tool(*self.tool_call))
        return self.reply


@pytest.fixture
def live(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> LiveWorld:
    return LiveWorld(city, params, table, travel, PersistenceForecaster(), RuleSeverity())


@pytest.fixture
def case_id(live: LiveWorld, city: City) -> str:
    node = city.graph.node_count - 1
    return live.create_case(
        DEMO_PATIENT, float(city.graph.lat[node]), float(city.graph.lon[node])
    ).id


EXPLANATION = Explanation(
    headline="North General: about 14 min to the right care.",
    reasons=(
        "The closest hospital, South Community (4 min away), was ruled out: no cardiac cath lab.",
    ),
    cautions=(),
)
HOSPITALS = ["North General", "South Community", "East General"]

# ---------------------------------------------------------------- rewording


def test_numbers_are_extracted() -> None:
    assert numbers_in("about 14 min, 4 min away, load 119.5%") == {"14", "4", "119.5"}


@pytest.mark.parametrize(
    ("rewrite", "faithful"),
    [
        (
            "North General is about 14 min from the right care; South Community, 4 min away, has no cath lab.",
            True,
        ),
        ("North General is the best choice.", True),
        ("North General is about 12 min away.", False),  # a number that was never given
        ("Go to East General, about 14 min.", False),  # a hospital that was never mentioned
        ("The recommended hospital is about 14 min away.", False),  # does not name the hospital
        ("", False),
        ("North General " + "very " * 200 + "good.", False),  # far too long
    ],
)
def test_faithfulness_check(rewrite: str, faithful: bool) -> None:
    assert is_faithful(rewrite, EXPLANATION.as_text(), "North General", HOSPITALS) is faithful


def test_a_faithful_rewrite_is_used() -> None:
    model = FakeModel("North General  is about 14 min\nfrom the right care.")
    result = asyncio.run(reword(EXPLANATION, "North General", HOSPITALS, model))
    assert result == "North General is about 14 min from the right care."
    assert model.prompts == [EXPLANATION.as_text()]


def test_a_rewrite_that_changes_the_facts_is_discarded() -> None:
    model = FakeModel("North General is only 3 min away.")
    assert asyncio.run(reword(EXPLANATION, "North General", HOSPITALS, model)) is None


def test_a_failing_model_falls_back_silently() -> None:
    model = FakeModel(error=TimeoutError())
    assert asyncio.run(reword(EXPLANATION, "North General", HOSPITALS, model)) is None


# -------------------------------------------------------------------- tools


def test_tools_describe_the_world(live: LiveWorld, case_id: str) -> None:
    tools = AssistantTools(live)
    hospitals = tools.run("list_hospitals", {})["hospitals"]
    assert len(hospitals) == 5 and {"name", "load_percent", "icu_beds_free"} <= set(hospitals[0])

    one = tools.run("get_hospital", {"hospital": "central"})
    assert one["name"] == "Central Teaching" and "Cardiac cath lab" in one["capabilities"]
    assert tools.run("get_hospital", {"hospital": "T02"})["name"] == "North General"

    assert tools.run("list_cases", {})["cases"][0]["id"] == case_id
    case = tools.run("get_case", {"case_id": case_id.lower()})
    assert case["urgency"] == "1 (Immediate)" and case["explanation"]

    compared = tools.run(
        "compare_hospitals", {"case_id": case_id, "hospital_a": "T01", "hospital_b": "T02"}
    )
    assert compared["a"]["hospital"] == "Central Teaching"
    assert compared["a"]["total_min_to_care"] >= compared["a"]["travel_min"]


def test_tools_never_raise(live: LiveWorld, case_id: str) -> None:
    tools = AssistantTools(live)
    assert "unknown tool" in tools.run("delete_everything", {})["error"]
    assert "error" in tools.run("_live", {})
    assert (
        "no single hospital" in tools.run("get_hospital", {"hospital": "general"})["error"]
    )  # two match
    assert "no case" in tools.run("get_case", {"case_id": "C-999"})["error"]
    assert "error" in tools.run("get_case", {})  # missing argument
    assert "error" in tools.run(
        "compare_hospitals", {"case_id": case_id, "hospital_a": "zzz", "hospital_b": "T01"}
    )


def test_every_tool_is_read_only_and_documented() -> None:
    assert {tool.name for tool in TOOLS} == {
        "list_hospitals",
        "get_hospital",
        "list_cases",
        "get_case",
        "compare_hospitals",
    }
    assert all(tool.description and tool.parameters["type"] == "object" for tool in TOOLS)


# ---------------------------------------------------------------- assistant


def test_built_in_answers(live: LiveWorld, case_id: str, city: City) -> None:
    tools = AssistantTools(live)
    destination = city.hospitals[live.cases[case_id].trip.hospital_index].name

    assert destination in built_in_reply("Why this hospital?", case_id, tools)
    assert "closest" in built_in_reply("Why not the closest one?", case_id, tools).lower()
    assert " = " in built_in_reply("Compare the top two", case_id, tools)
    assert "about" in built_in_reply("What changed on the way?", case_id, tools)
    assert "%" in built_in_reply("Which hospitals are busiest?", None, tools)
    assert "ICU" in built_in_reply("Which have ICU beds?", None, tools)
    assert case_id in built_in_reply("What cases are active?", None, tools)
    assert "Select a case first" in built_in_reply("Why this hospital?", None, tools)
    assert built_in_reply("Tell me a joke", case_id, tools) == HELP
    assert "could not find" in built_in_reply("Why this hospital?", "C-999", tools)


def test_built_in_answers_with_no_cases_or_beds(live: LiveWorld, city: City) -> None:
    tools = AssistantTools(live)
    assert "no cases yet" in built_in_reply("What cases are active?", None, tools)
    for index in range(len(city.hospitals)):
        live.world.fill_icu(index, 600)
    assert (
        built_in_reply("Any ICU beds?", None, tools) == "No hospital has a free ICU bed right now."
    )


def test_suggestions_depend_on_whether_a_case_is_selected() -> None:
    assert "Why this hospital?" in suggestions("C-001")
    assert "Which hospitals are busiest?" in suggestions(None)


def test_assistant_without_a_model_uses_built_in_answers(live: LiveWorld, case_id: str) -> None:
    assistant = Assistant(live, None, timeout_seconds=1)
    reply, source = asyncio.run(assistant.reply("Why this hospital?", case_id, []))
    assert source == BUILT_IN and assistant.source == BUILT_IN and reply


def test_assistant_with_a_model_lets_it_call_tools(live: LiveWorld, case_id: str) -> None:
    model = FakeModel(
        "It was chosen for its cath lab.", tool_call=("get_case", {"case_id": case_id})
    )
    assistant = Assistant(live, model, timeout_seconds=1)
    reply, source = asyncio.run(
        assistant.reply("Why?", case_id, [("user", "hello"), ("assistant", "hi")])
    )
    assert (reply, source) == ("It was chosen for its cath lab.", GEMINI)
    assert assistant.source == GEMINI
    assert model.tool_results[0]["id"] == case_id
    assert case_id in model.prompts[0]


@pytest.mark.parametrize("model", [FakeModel(error=RuntimeError("quota")), FakeModel(reply="")])
def test_assistant_falls_back_when_the_model_fails_or_says_nothing(
    live: LiveWorld, case_id: str, model: FakeModel
) -> None:
    reply, source = asyncio.run(Assistant(live, model, 1).reply("Why this hospital?", case_id, []))
    assert source == BUILT_IN and reply


# ----------------------------------------------------------------- narrator


def test_narrator_attaches_a_faithful_rewording(live: LiveWorld, case_id: str, city: City) -> None:
    case = live.cases[case_id]
    name = city.hospitals[case.trip.hospital_index].name
    notified = []
    narrator = Narrator(
        live, FakeModel(f"{name} is the right place for this patient."), lambda: notified.append(1)
    )

    async def scenario() -> None:
        narrator.sync()
        narrator.sync()  # a second call must not ask the model twice
        await asyncio.sleep(0.05)

    asyncio.run(scenario())
    assert live.cases[case_id].narrative == f"{name} is the right place for this patient."
    assert notified == [1]


def test_narrator_without_a_model_does_nothing(live: LiveWorld, case_id: str) -> None:
    Narrator(live, None, lambda: None).sync()
    assert live.cases[case_id].narrative is None
