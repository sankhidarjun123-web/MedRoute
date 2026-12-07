from __future__ import annotations

from app.core.params import WorldParams
from app.domain.explain import explain, explain_reroute, join_words, minutes, percent, why_ruled_out
from app.domain.models import Category
from app.domain.requirements import Needs, RequirementTable
from app.domain.rerouting import decide_reroute
from app.domain.scoring import recommend
from tests.conftest import make_hospital, make_view

NOTHING = Needs(required=frozenset(), possible=())


def between(a: str, b: str) -> float:
    return 12.0


def test_small_formatters() -> None:
    assert minutes(0.2) == "under 1 min" and minutes(7.4) == "7 min" and minutes(7.6) == "8 min"
    assert percent(1.195) == "120%"
    assert join_words([]) == "" and join_words(["a"]) == "a"
    assert join_words(["a", "b"]) == "a and b" and join_words(["a", "b", "c"]) == "a, b and c"


def test_closest_hospital_chosen(params: WorldParams, table: RequirementTable) -> None:
    a, b = make_hospital("A"), make_hospital("B")
    result = recommend(NOTHING, 3, [make_view(a, 6), make_view(b, 14)], between, params, 0)
    text = explain(result, {"A": a, "B": b}, NOTHING, table)

    assert text.headline == "Hospital A: about 6 min to the right care."
    assert "It is also the closest hospital, 6 min away." in text.reasons
    assert "No queue expected on arrival (forecast load 50%)." in text.reasons
    assert "Next best: Hospital B, about 8 min slower overall." in text.reasons
    assert text.cautions == ()


def test_closest_hospital_ruled_out(params: WorldParams, table: RequirementTable) -> None:
    near, capable = make_hospital("A"), make_hospital("B", {"cath_lab"})
    needs = table.needs_for(Category.CARDIAC, 1)
    result = recommend(needs, 1, [make_view(near, 4), make_view(capable, 11)], between, params, 0)
    text = explain(result, {"A": near, "B": capable}, needs, table)

    assert text.headline.startswith("Hospital B: about")
    assert "Has what this patient must have: cardiac cath lab." in text.reasons
    assert (
        "The closest hospital, Hospital A (4 min away), was ruled out: no cardiac cath lab."
        in text.reasons
    )


def test_further_hospital_chosen_for_a_shorter_wait(
    params: WorldParams, table: RequirementTable
) -> None:
    packed, calm = make_hospital("A"), make_hospital("B")
    views = [make_view(packed, 6, load=3.0), make_view(calm, 10, load=0.48)]
    result = recommend(NOTHING, 4, views, between, params, 0)
    text = explain(result, {"A": packed, "B": calm}, NOTHING, table)

    comparison = next(r for r in text.reasons if "further than the closest hospital" in r)
    assert comparison.startswith("4 min further than the closest hospital, Hospital A,")
    assert "less waiting" in comparison and "sooner to care overall" in comparison


def test_expected_wait_is_stated(params: WorldParams, table: RequirementTable) -> None:
    only = make_hospital("A")
    result = recommend(NOTHING, 5, [make_view(only, 5, load=1.5)], between, params, 0)
    text = explain(result, {"A": only}, NOTHING, table)
    assert any(
        r.startswith("Expected wait on arrival: about") and "150%" in r for r in text.reasons
    )
    assert not any(r.startswith("Next best") for r in text.reasons)  # there is no other hospital


def test_icu_bed_requirement_and_caution(params: WorldParams, table: RequirementTable) -> None:
    needs = table.needs_for(Category.RESPIRATORY, 1)
    hospital = make_hospital("A", icu_beds=10)
    other = make_hospital("B", icu_beds=10)
    views = [make_view(hospital, 25, icu_occupied=9), make_view(other, 60, icu_occupied=0)]
    result = recommend(needs, 1, views, between, params, 0)
    text = explain(result, {"A": hospital, "B": other}, needs, table)

    assert "Has what this patient must have: a free ICU bed (1 bed free)." in text.reasons
    assert len(text.cautions) == 1
    assert text.cautions[0].startswith("1 ICU bed free at the last report; about")
    assert "chance none is left on arrival" in text.cautions[0]


def test_missing_optional_capability_is_a_caution(
    params: WorldParams, table: RequirementTable
) -> None:
    needs = Needs(required=frozenset(), possible=(("neurosurgery", 0.25),))
    plain, equipped = make_hospital("A"), make_hospital("B", {"neurosurgery"})
    result = recommend(needs, 3, [make_view(plain, 5), make_view(equipped, 40)], between, params, 0)
    text = explain(result, {"A": plain, "B": equipped}, needs, table)
    assert text.cautions == (
        "Neurosurgery is not available here. It is needed in about 25% of cases like this; "
        "a transfer would cost about 42 min.",
    )


def test_fallback_when_no_hospital_qualifies(params: WorldParams, table: RequirementTable) -> None:
    needs = table.needs_for(Category.BURN, 1)
    a, b = make_hospital("A"), make_hospital("B")
    result = recommend(needs, 1, [make_view(a, 9), make_view(b, 4)], between, params, 0)
    text = explain(result, {"A": a, "B": b}, needs, table)

    assert text.headline == "Hospital B: the closest emergency department, 4 min away."
    assert "no burn unit here" in text.reasons[0]
    assert text.cautions == ("A transfer after stabilising the patient is likely.",)
    assert "Hospital B" in text.as_text()


def test_why_ruled_out_combines_reasons(params: WorldParams, table: RequirementTable) -> None:
    needs = Needs(required=frozenset({"cath_lab", "icu_bed"}), possible=())
    closed = make_view(make_hospital("A", icu_beds=2), 5, icu_occupied=2, accepting=False)
    result = recommend(
        needs, 1, [closed, make_view(make_hospital("B", {"cath_lab"}), 9)], between, params, 0
    )
    candidate = result.candidate("A")
    assert candidate is not None
    assert (
        why_ruled_out(candidate, table)
        == "not accepting ambulances, no cardiac cath lab and no free ICU bed"
    )


def test_reroute_sentences(params: WorldParams, table: RequirementTable) -> None:
    a, b = make_hospital("A"), make_hospital("B")
    hospitals = {"A": a, "B": b}

    closed = recommend(
        NOTHING, 3, [make_view(a, 8, accepting=False), make_view(b, 12)], between, params, 0
    )
    current, best = closed.candidate("A"), closed.chosen
    assert current is not None
    sentence = explain_reroute(
        current, best, decide_reroute(current, best, params.decision), hospitals, table
    )
    assert sentence == (
        "Rerouted to Hospital B: Hospital A can no longer take this patient (not accepting ambulances)."
    )

    busy = recommend(NOTHING, 4, [make_view(a, 8, load=3.0), make_view(b, 12)], between, params, 0)
    current, best = busy.candidate("A"), busy.chosen
    assert current is not None
    decision = decide_reroute(current, best, params.decision)
    assert decision.switch
    sentence = explain_reroute(current, best, decision, hospitals, table)
    assert sentence.startswith("Rerouted to Hospital B: about ")
    assert sentence.endswith("sooner to care than continuing to Hospital A.")
