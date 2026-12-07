"""Plain-language reasons for a recommendation.

Everything here is computed directly from the score breakdown, so every statement is
true by construction. A language model may later reword these sentences, but it is
never the source of a reason or a number.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

from app.domain.models import Hospital
from app.domain.requirements import ICU_BED, Needs, RequirementTable
from app.domain.rerouting import SWITCH_INFEASIBLE, RerouteDecision
from app.domain.scoring import NOT_ACCEPTING, Candidate, Recommendation

WORTH_MENTIONING_MIN = 1.0


@dataclass(frozen=True)
class Explanation:
    headline: str
    reasons: tuple[str, ...]
    cautions: tuple[str, ...]

    def as_text(self) -> str:
        return " ".join((self.headline, *self.reasons, *self.cautions))


def minutes(value: float) -> str:
    whole = round(value)
    return "under 1 min" if whole < 1 else f"{whole} min"


def percent(share: float) -> str:
    return f"{round(share * 100)}%"


def join_words(items: list[str]) -> str:
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def why_ruled_out(candidate: Candidate, table: RequirementTable) -> str:
    """For example: 'no cardiac cath lab and no free ICU bed'."""
    parts = []
    for key in candidate.excluded_because:
        if key == NOT_ACCEPTING:
            parts.append("not accepting ambulances")
        elif key == ICU_BED:
            parts.append("no free ICU bed")
        else:
            parts.append(f"no {table.capability_label(key).lower()}")
    return join_words(parts)


def _requirement_reason(chosen: Candidate, needs: Needs, table: RequirementTable) -> str | None:
    if not needs.required:
        return None
    have = []
    for capability in sorted(needs.required):
        if capability == ICU_BED:
            beds = "bed" if chosen.icu_free == 1 else "beds"
            have.append(f"a free ICU bed ({chosen.icu_free} {beds} free)")
        else:
            have.append(table.capability_label(capability).lower())
    return f"Has what this patient must have: {join_words(have)}."


def _nearest_reason(
    recommendation: Recommendation, names: Mapping[str, str], table: RequirementTable
) -> str | None:
    chosen = recommendation.chosen
    nearest = recommendation.candidate(recommendation.nearest_id)
    if nearest is None:
        return None
    if nearest.hospital_id == chosen.hospital_id:
        return f"It is also the closest hospital, {minutes(chosen.travel_min)} away."
    name = names[nearest.hospital_id]
    if not nearest.feasible:
        return (
            f"The closest hospital, {name} ({minutes(nearest.travel_min)} away), "
            f"was ruled out: {why_ruled_out(nearest, table)}."
        )
    further = chosen.travel_min - nearest.travel_min
    saved = nearest.total_min - chosen.total_min
    gains = []
    if nearest.wait_min - chosen.wait_min >= WORTH_MENTIONING_MIN:
        gains.append(f"about {minutes(nearest.wait_min - chosen.wait_min)} less waiting")
    if nearest.risk_min - chosen.risk_min >= WORTH_MENTIONING_MIN:
        gains.append("a lower risk of needing a transfer")
    because = f": {join_words(gains)}" if gains else ""
    return (
        f"{minutes(further).capitalize()} further than the closest hospital, {name}, "
        f"but about {minutes(saved)} sooner to care overall{because}."
    )


def _wait_reason(chosen: Candidate) -> str:
    load = percent(chosen.load_at_arrival)
    if chosen.wait_min < WORTH_MENTIONING_MIN:
        return f"No queue expected on arrival (forecast load {load})."
    return f"Expected wait on arrival: about {minutes(chosen.wait_min)} (forecast load {load})."


def _runner_up_reason(recommendation: Recommendation, names: Mapping[str, str]) -> str | None:
    others = [
        c
        for c in recommendation.candidates
        if c.feasible and c.hospital_id != recommendation.chosen.hospital_id
    ]
    if not others:
        return None
    gap = others[0].total_min - recommendation.chosen.total_min
    return f"Next best: {names[others[0].hospital_id]}, about {minutes(gap)} slower overall."


def _cautions(chosen: Candidate, table: RequirementTable) -> list[str]:
    notes = []
    for risk in chosen.risks:
        if risk.expected_min < WORTH_MENTIONING_MIN:
            continue
        if risk.capability == ICU_BED:
            beds = "bed" if chosen.icu_free == 1 else "beds"
            notes.append(
                f"{chosen.icu_free} ICU {beds} free at the last report; about "
                f"{percent(risk.unavailable_chance)} chance none is left on arrival."
            )
        else:
            notes.append(
                f"{table.capability_label(risk.capability)} is not available here. It is needed in "
                f"about {percent(risk.need_chance)} of cases like this; a transfer would cost "
                f"about {minutes(risk.transfer_min)}."
            )
    return notes


def explain(
    recommendation: Recommendation,
    hospitals: Mapping[str, Hospital],
    needs: Needs,
    table: RequirementTable,
) -> Explanation:
    names = {hospital_id: hospital.name for hospital_id, hospital in hospitals.items()}
    chosen = recommendation.chosen
    name = names[chosen.hospital_id]

    if recommendation.fallback:
        return Explanation(
            headline=(
                f"{name}: the closest emergency department, {minutes(chosen.travel_min)} away."
            ),
            reasons=(
                "No hospital that is accepting ambulances has everything this patient needs "
                f"({why_ruled_out(chosen, table)} here).",
            ),
            cautions=("A transfer after stabilising the patient is likely.",),
        )

    reasons = [
        _requirement_reason(chosen, needs, table),
        _nearest_reason(recommendation, names, table),
        _wait_reason(chosen),
        _runner_up_reason(recommendation, names),
    ]
    return Explanation(
        headline=f"{name}: about {minutes(chosen.total_min)} to the right care.",
        reasons=tuple(reason for reason in reasons if reason),
        cautions=tuple(_cautions(chosen, table)),
    )


def explain_reroute(
    previous: Candidate,
    chosen: Candidate,
    decision: RerouteDecision,
    hospitals: Mapping[str, Hospital],
    table: RequirementTable,
) -> str:
    """One sentence saying why the destination changed mid-journey."""
    old, new = hospitals[previous.hospital_id].name, hospitals[chosen.hospital_id].name
    if decision.reason == SWITCH_INFEASIBLE:
        why = why_ruled_out(previous, table)
        return f"Rerouted to {new}: {old} can no longer take this patient ({why})."
    return (
        f"Rerouted to {new}: about {minutes(decision.gain_min)} sooner to care than "
        f"continuing to {old}."
    )
