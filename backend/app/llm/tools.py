"""Read-only views of the live world for the assistant.

The assistant can look, but it cannot touch: none of these tools changes anything, and
none of them chooses a hospital. They report what the decision engine already computed.
A tool never raises: bad input comes back as {"error": "..."} so the model can recover.
"""

from __future__ import annotations

from app.api.presets import ACUITY_LABELS
from app.api.serialize import clock_label, hospitals_out, ruled_out_labels
from app.domain.scoring import Candidate
from app.live.state import LiveCase
from app.live.world import LiveWorld
from app.llm.base import ToolSpec

_NO_ARGS = {"type": "object", "properties": {}}


def _object(**properties: str) -> dict:
    return {
        "type": "object",
        "properties": {
            name: {"type": "string", "description": text} for name, text in properties.items()
        },
        "required": list(properties),
    }


TOOLS = (
    ToolSpec("list_hospitals", "Current load, ICU beds and status of every hospital.", _NO_ARGS),
    ToolSpec("get_hospital", "Details of one hospital.", _object(hospital="Hospital id or name")),
    ToolSpec("list_cases", "Every emergency case and where its ambulance is heading.", _NO_ARGS),
    ToolSpec(
        "get_case",
        "One case: patient, urgency, destination, the reasons for it and the decision log.",
        _object(case_id="Case id, for example C-001"),
    ),
    ToolSpec(
        "compare_hospitals",
        "Score breakdown of two hospitals for one case, in minutes.",
        _object(
            case_id="Case id", hospital_a="Hospital id or name", hospital_b="Hospital id or name"
        ),
    ),
)


class AssistantTools:
    def __init__(self, live: LiveWorld) -> None:
        self._live = live

    def run(self, name: str, args: dict) -> dict:
        handler = getattr(self, f"_{name}", None)
        if handler is None or name not in {tool.name for tool in TOOLS}:
            return {"error": f"unknown tool: {name}"}
        try:
            return handler(**{key: str(value) for key, value in args.items()})
        except (KeyError, TypeError, ValueError) as error:
            return {"error": str(error).strip("'\"")}

    # ------------------------------------------------------------ look-ups

    def find_hospital_id(self, text: str) -> str:
        wanted = text.strip().lower()
        for hospital in self._live.city.hospitals:
            if wanted in (hospital.id.lower(), hospital.name.lower()):
                return hospital.id
        matches = [h.id for h in self._live.city.hospitals if wanted and wanted in h.name.lower()]
        if len(matches) == 1:
            return matches[0]
        raise KeyError(f"no single hospital matches '{text}'")

    def find_case(self, case_id: str) -> LiveCase:
        case = self._live.cases.get(case_id.strip().upper())
        if case is None:
            raise KeyError(f"no case called '{case_id}'")
        return case

    def candidate_summary(self, candidate: Candidate) -> dict:
        return {
            "hospital": self._live.hospitals[candidate.hospital_id].name,
            "suitable": candidate.feasible,
            "ruled_out_because": ruled_out_labels(candidate, self._live.table),
            "travel_min": round(candidate.travel_min),
            "expected_wait_min": round(candidate.wait_min),
            "transfer_risk_min": round(candidate.risk_min),
            "total_min_to_care": round(candidate.total_min),
            "forecast_load_percent": round(candidate.load_at_arrival * 100),
            "icu_beds_free": candidate.icu_free,
        }

    # ---------------------------------------------------------------- tools

    def _list_hospitals(self) -> dict:
        return {
            "time": clock_label(self._live.minute),
            "hospitals": [
                {
                    "id": h.id,
                    "name": h.name,
                    "load_percent": round(h.load * 100),
                    "waiting": h.waiting,
                    "icu_beds_free": h.icu_free,
                    "accepting_ambulances": h.accepting,
                    "ambulances_inbound": h.inbound,
                }
                for h in hospitals_out(self._live)
            ],
        }

    def _get_hospital(self, hospital: str) -> dict:
        hospital_id = self.find_hospital_id(hospital)
        found = next(h for h in hospitals_out(self._live) if h.id == hospital_id)
        return {
            "id": found.id,
            "name": found.name,
            "type": found.kind,
            "load_percent": round(found.load * 100),
            "forecast_load_percent_in_30_min": round(found.forecast_load * 100),
            "treatment_bays": found.er_bays,
            "waiting": found.waiting,
            "icu_beds_free": found.icu_free,
            "icu_beds_total": found.icu_beds,
            "accepting_ambulances": found.accepting,
            "capabilities": [c.label for c in found.capabilities],
        }

    def _list_cases(self) -> dict:
        live = self._live
        return {
            "cases": [
                {
                    "id": case.id,
                    "status": case.status,
                    "emergency": live.table.category_label(case.patient.category),
                    "urgency": ACUITY_LABELS[case.assessment.acuity],
                    "destination": live.city.hospitals[case.trip.hospital_index].name,
                }
                for case in live.cases.values()
            ]
        }

    def _get_case(self, case_id: str) -> dict:
        live, case = self._live, self.find_case(case_id)
        patient = case.patient
        if case.recommendation is None or case.explanation is None:
            source = live.city.hospitals[case.trip.hospital_index]
            return {
                "id": case.id,
                "status": case.status,
                "patient": f"{patient.age}-year-old {'man' if patient.sex == 'M' else 'woman'}",
                "emergency": live.table.category_label(patient.category),
                "urgency": f"{case.assessment.acuity} ({ACUITY_LABELS[case.assessment.acuity]})",
                "destination": f"patient scene (ambulance responding from {source.name})",
                "minutes_to_arrival": round(case.trip.remaining_min),
                "closest_hospital": source.name,
                "explanation": ["Hospital selection will happen when the ambulance reaches the patient."],
                "decision_log": [f"{clock_label(d.minute)}: {d.text}" for d in case.decisions],
                "reroutes": case.reroutes,
            }
        return {
            "id": case.id,
            "status": case.status,
            "patient": f"{patient.age}-year-old {'man' if patient.sex == 'M' else 'woman'}",
            "emergency": live.table.category_label(patient.category),
            "urgency": f"{case.assessment.acuity} ({ACUITY_LABELS[case.assessment.acuity]})",
            "destination": live.city.hospitals[case.trip.hospital_index].name,
            "minutes_to_arrival": round(case.trip.remaining_min),
            "closest_hospital": live.hospitals[case.recommendation.nearest_id].name,
            "explanation": [
                case.explanation.headline,
                *case.explanation.reasons,
                *case.explanation.cautions,
            ],
            "decision_log": [f"{clock_label(d.minute)}: {d.text}" for d in case.decisions],
            "reroutes": case.reroutes,
        }

    def _compare_hospitals(self, case_id: str, hospital_a: str, hospital_b: str) -> dict:
        case = self.find_case(case_id)
        if case.recommendation is None:
            raise ValueError("Hospital comparison is available after the ambulance reaches the patient.")
        result = {}
        for label, text in (("a", hospital_a), ("b", hospital_b)):
            candidate = case.recommendation.candidate(self.find_hospital_id(text))
            if candidate is None:
                raise KeyError(f"'{text}' was not scored for this case")
            result[label] = self.candidate_summary(candidate)
        return result
