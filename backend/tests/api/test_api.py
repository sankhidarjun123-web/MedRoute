from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.api.services import RateLimiter, Services
from app.core.city import City
from tests.api.conftest import HEART_ATTACK, MINOR, new_case

# ------------------------------------------------------------------- info


def test_health(client: TestClient) -> None:
    body = client.get("/api/health").json()
    assert body["success"] is True and body["error"] is None
    assert body["data"]["status"] == "ok"
    assert body["data"]["hospitals"] == 5


def test_meta_describes_the_city_and_the_form(client: TestClient) -> None:
    meta = client.get("/api/meta").json()["data"]
    assert meta["city"] == "Grid City"
    assert len(meta["categories"]) == 8
    assert {p["key"] for p in meta["presets"]} >= {"heart_attack", "stroke", "minor_injury"}
    assert meta["acuity_labels"]["1"] == "Immediate"
    assert meta["assistant"] == "built-in"
    assert "simulated" in meta["disclaimer"].lower()


def test_every_preset_is_a_valid_patient(client: TestClient) -> None:
    for preset in client.get("/api/meta").json()["data"]["presets"]:
        response = client.post("/api/preview", json=preset["patient"])
        assert response.status_code == 200, preset["key"]


def test_roads_are_lines_of_coordinates(client: TestClient) -> None:
    lines = client.get("/api/roads").json()["data"]["major"]
    assert lines and all(len(line) >= 2 for line in lines)
    assert all(len(point) == 2 for line in lines for point in line)


def test_evidence_reports_missing_parts_as_null(client: TestClient) -> None:
    document = client.get("/api/evidence").json()["data"]
    assert set(document) == {"experiments", "forecast", "severity"}


def test_evidence_with_missing_numbers_is_still_valid_json(
    client: TestClient, tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A results file containing NaN (which Python writes but browsers reject) must not
    break the response."""
    from app.api.routes import info

    broken = tmp_path / "experiments.json"
    broken.write_text('{"main": {"mean": NaN, "values": [1, NaN]}}', encoding="utf-8")
    corrupt = tmp_path / "forecast.json"
    corrupt.write_text("{ this is not json", encoding="utf-8")
    monkeypatch.setattr(
        info,
        "EVIDENCE_FILES",
        {"experiments": broken, "forecast": corrupt, "severity": tmp_path / "missing.json"},
    )
    response = client.get("/api/evidence")
    assert response.status_code == 200
    assert response.json()["data"] == {
        "experiments": {"main": {"mean": None, "values": [1, None]}},
        "forecast": None,
        "severity": None,
    }


def test_unknown_api_route_uses_the_error_envelope(client: TestClient) -> None:
    response = client.get("/api/does-not-exist")
    assert response.status_code == 404
    assert response.json() == {
        "success": False,
        "data": None,
        "error": "There is no API route /api/does-not-exist.",
    }


# ------------------------------------------------------------------ state


def test_state_lists_hospitals_with_live_numbers(client: TestClient) -> None:
    state = client.get("/api/state").json()["data"]
    assert state["clock"]["label"] == "Tue 17:30"
    assert len(state["hospitals"]) == 5
    for hospital in state["hospitals"]:
        assert hospital["load"] >= 0 and len(hospital["trend"]) == 13
        assert hospital["occupied"] <= hospital["er_bays"]
        assert 0 <= hospital["icu_free"] <= hospital["icu_beds"]
        assert all(c["key"] != "emergency" for c in hospital["capabilities"])


def test_states_are_numbered_so_stale_ones_can_be_dropped(client: TestClient) -> None:
    first = client.get("/api/state").json()["data"]
    second = client.get("/api/state").json()["data"]
    assert second["revision"] > first["revision"]
    assert second["generation"] == first["generation"]

    after_reset = client.post("/api/sim/reset").json()["data"]
    assert after_reset["generation"] == first["generation"] + 1
    assert after_reset["revision"] > second["revision"]


def test_stream_starts_with_the_full_state(services: Services) -> None:
    # Reading an endless event stream through the test client would never return, so
    # check the two things the endpoint does: hand out the state, and deliver updates.
    queue = services.runner.subscribe()
    assert json.loads(services.runner.current_state())["hospitals"]
    services.runner.push_state()
    event, payload = queue.get_nowait()
    assert event == "state" and json.loads(payload)["clock"]["label"] == "Tue 17:30"
    services.runner.unsubscribe(queue)
    services.runner.push_state()
    assert queue.empty()


# --------------------------------------------------------------- preview


def test_preview_assesses_without_creating_a_case(client: TestClient) -> None:
    preview = client.post("/api/preview", json=HEART_ATTACK).json()["data"]
    assert preview["assessment"]["acuity"] == 1
    assert preview["assessment"]["news2"] == 9
    assert preview["category_label"] == "Suspected heart attack"
    assert {"key": "cath_lab", "label": "Cardiac cath lab", "chance": 1.0} in preview["needs"]
    assert client.get("/api/state").json()["data"]["cases"] == []


@pytest.mark.parametrize(
    ("field", "value", "fragment"),
    [
        ("spo2", 140, "less than or equal to 100"),
        ("heart_rate", 5, "greater than or equal to 20"),
        ("temperature_c", 50, "less than or equal to 43"),
        ("pain", 11, "less than or equal to 10"),
    ],
)
def test_implausible_vitals_are_rejected_with_a_clear_message(
    client: TestClient, field: str, value: float, fragment: str
) -> None:
    patient = {**HEART_ATTACK, "vitals": {**HEART_ATTACK["vitals"], field: value}}
    response = client.post("/api/preview", json=patient)
    assert response.status_code == 422
    body = response.json()
    assert body["success"] is False
    assert f"vitals.{field}" in body["error"] and fragment in body["error"]


def test_unknown_fields_are_rejected(client: TestClient) -> None:
    response = client.post("/api/preview", json={**HEART_ATTACK, "blood_type": "O"})
    assert response.status_code == 422


# ------------------------------------------------------------------ cases


def test_creating_a_case_recommends_a_suitable_hospital(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    assert case["id"] == "C-001" and case["status"] == "en_route"
    assert case["assessment"]["acuity_label"] == "Immediate"
    destination = next(c for c in case["candidates"] if c["is_destination"])
    assert destination["feasible"] and destination["rank"] == 1 and destination["is_best"]
    assert destination["total_min"] == pytest.approx(
        destination["travel_min"] + destination["wait_min"] + destination["risk_min"], abs=0.2
    )
    # A heart attack must go somewhere with a cath lab; hospitals without one are ruled out.
    ruled_out = [c for c in case["candidates"] if not c["feasible"]]
    assert ruled_out and all("No cardiac cath lab" in c["excluded_because"] for c in ruled_out)
    assert (
        case["route"][-1]
        == pytest.approx(
            [h for h in city.hospitals if h.id == case["destination_id"]][0].lat, abs=1e-6
        )
        or len(case["route"]) > 1
    )
    assert case["explanation"]["headline"].startswith(case["destination_name"])
    assert case["decisions"][0]["kind"] == "dispatch"


def test_case_appears_in_state_and_can_be_fetched(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    state = client.get("/api/state").json()["data"]
    assert [c["id"] for c in state["cases"]] == [case["id"]]
    assert [a["id"] for a in state["ambulances"] if a["kind"] == "case"] == [case["id"]]
    assert client.get(f"/api/cases/{case['id']}").json()["data"]["id"] == case["id"]


def test_unknown_case_is_a_404(client: TestClient) -> None:
    response = client.get("/api/cases/C-999")
    assert response.status_code == 404
    assert response.json()["error"] == "No case called C-999."


def test_location_outside_the_city_is_rejected(client: TestClient) -> None:
    response = client.post("/api/cases", json={"patient": HEART_ATTACK, "lat": 12.0, "lon": 77.2})
    assert response.status_code == 422
    assert response.json()["error"] == "That location is outside Grid City."


def test_crew_can_override_the_destination(client: TestClient, city: City) -> None:
    case = new_case(client, city, MINOR)
    other = next(c for c in case["candidates"] if not c["is_destination"] and c["feasible"])
    updated = client.post(
        f"/api/cases/{case['id']}/override", json={"hospital_id": other["hospital_id"]}
    ).json()["data"]
    assert updated["destination_id"] == other["hospital_id"]
    assert updated["overridden"] is True
    assert updated["decisions"][-1]["kind"] == "override"


def test_override_errors(client: TestClient, city: City) -> None:
    case = new_case(client, city, MINOR)
    same = client.post(
        f"/api/cases/{case['id']}/override", json={"hospital_id": case["destination_id"]}
    )
    assert same.status_code == 409 and "already heading" in same.json()["error"]
    missing = client.post(f"/api/cases/{case['id']}/override", json={"hospital_id": "NOPE"})
    assert missing.status_code == 404
    nobody = client.post("/api/cases/C-999/override", json={"hospital_id": "T01"})
    assert nobody.status_code == 404


# ------------------------------------------------------------- simulation


def test_closing_the_destination_reroutes_at_once(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    state = client.post(
        "/api/sim/incidents", json={"kind": "closure", "hospital_id": case["destination_id"]}
    ).json()["data"]
    after = next(c for c in state["cases"] if c["id"] == case["id"])
    assert after["destination_id"] != case["destination_id"]
    assert after["reroutes"] == 1
    assert "can no longer take this patient" in after["decisions"][-1]["text"]
    closed = next(h for h in state["hospitals"] if h["id"] == case["destination_id"])
    assert closed["accepting"] is False
    assert [i["kind"] for i in state["incidents"]] == ["closure"]

    # Lifting the closure removes the incident and reopens the hospital.
    reopened = client.delete(f"/api/sim/incidents/{state['incidents'][0]['id']}").json()["data"]
    assert reopened["incidents"] == []
    assert next(h for h in reopened["hospitals"] if h["id"] == case["destination_id"])["accepting"]


def test_rush_and_full_icu_change_the_hospital(client: TestClient, city: City) -> None:
    before = client.get("/api/state").json()["data"]["hospitals"][0]
    client.post("/api/sim/incidents", json={"kind": "er_surge", "hospital_id": before["id"]})
    state = client.post(
        "/api/sim/incidents", json={"kind": "icu_full", "hospital_id": before["id"]}
    ).json()["data"]
    after = state["hospitals"][0]
    assert after["waiting"] > before["waiting"]
    assert after["icu_free"] == 0
    assert state["events"][0]["tone"] == "warn"


def test_traffic_jam_ahead_of_an_ambulance(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    state = client.post(
        "/api/sim/incidents", json={"kind": "traffic_jam", "case_id": case["id"]}
    ).json()["data"]
    jam = state["incidents"][0]
    assert jam["kind"] == "traffic_jam" and jam["radius_m"] > 0 and jam["minutes_left"] > 0
    cleared = client.delete(f"/api/sim/incidents/{jam['id']}").json()["data"]
    assert cleared["incidents"] == []


def test_incident_input_errors(client: TestClient, city: City) -> None:
    assert client.post("/api/sim/incidents", json={"kind": "er_surge"}).status_code == 422
    assert client.post("/api/sim/incidents", json={"kind": "traffic_jam"}).status_code == 422
    assert (
        client.post(
            "/api/sim/incidents", json={"kind": "er_surge", "hospital_id": "NOPE"}
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/sim/incidents", json={"kind": "traffic_jam", "case_id": "C-999"}
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/sim/incidents", json={"kind": "earthquake", "hospital_id": "T01"}
        ).status_code
        == 422
    )
    assert client.delete("/api/sim/incidents/I-999").status_code == 404
    off_map = client.post(
        "/api/sim/incidents", json={"kind": "traffic_jam", "lat": 0.0, "lon": 0.0}
    )
    assert off_map.status_code == 422


def test_clock_controls(client: TestClient) -> None:
    paused = client.post("/api/sim/clock", json={"running": False, "speed": 1.0}).json()["data"]
    assert paused["clock"]["running"] is False and paused["clock"]["speed"] == 1.0
    assert client.post("/api/sim/clock", json={"speed": 3.3}).status_code == 422
    assert (
        client.post("/api/sim/clock", json={"running": True}).json()["data"]["clock"]["running"]
        is True
    )


def test_status_delay_can_be_changed(client: TestClient) -> None:
    state = client.post("/api/sim/delay", json={"minutes": 0}).json()["data"]
    assert state["info_delay_min"] == 0
    assert all(h["load"] == h["reported_load"] for h in state["hospitals"])
    assert client.post("/api/sim/delay", json={"minutes": 500}).status_code == 422


def test_reset_clears_cases_and_restores_the_starting_moment(
    client: TestClient, city: City, services: Services
) -> None:
    new_case(client, city)
    services.live.advance(7.0)
    state = client.post("/api/sim/reset").json()["data"]
    assert state["cases"] == [] and state["incidents"] == []
    assert state["clock"]["label"] == "Tue 17:30"


def test_guided_demo_creates_the_scripted_case(client: TestClient) -> None:
    response = client.post("/api/sim/demo")
    assert response.status_code == 201
    case = response.json()["data"]
    assert case["patient"]["category"] == "cardiac" and case["assessment"]["acuity"] == 1
    state = client.get("/api/state").json()["data"]
    assert state["demo_active"] is True
    assert any(e["kind"] == "demo" for e in state["events"])


# ------------------------------------------------------- log and assistant


def test_decisions_are_written_to_the_log(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    client.post(
        "/api/sim/incidents", json={"kind": "closure", "hospital_id": case["destination_id"]}
    )
    log = client.get("/api/log").json()["data"]
    assert log["total"] == 2
    assert [entry["kind"] for entry in log["entries"]] == ["reroute", "dispatch"]
    assert log["entries"][0]["case_id"] == case["id"]
    assert client.get("/api/log?limit=0").status_code == 422


def test_assistant_answers_from_the_decision_data(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    answer = client.post(
        "/api/assistant", json={"message": "Why this hospital?", "case_id": case["id"]}
    ).json()["data"]
    assert answer["source"] == "built-in"
    assert case["destination_name"] in answer["reply"]
    assert "Why this hospital?" in answer["suggestions"]

    busiest = client.post(
        "/api/assistant", json={"message": "Which hospitals are busiest?"}
    ).json()["data"]
    assert "busiest" in busiest["reply"] and "%" in busiest["reply"]
    assert client.post("/api/assistant", json={"message": ""}).status_code == 422


def test_rate_limiter_blocks_after_the_limit() -> None:
    from fastapi import HTTPException

    limiter = RateLimiter(limit=3)
    for _ in range(3):
        limiter.check("someone")
    with pytest.raises(HTTPException) as blocked:
        limiter.check("someone")
    assert blocked.value.status_code == 429
    limiter.check("someone-else")  # other clients are unaffected


def test_assistant_is_rate_limited(client: TestClient, services: Services) -> None:
    services.chat = RateLimiter(limit=1)
    assert client.post("/api/assistant", json={"message": "hello"}).status_code == 200
    blocked = client.post("/api/assistant", json={"message": "hello"})
    assert blocked.status_code == 429 and blocked.json()["success"] is False


# ------------------------------------------------- compared with the nearest hospital


def test_roads_come_in_three_tiers_for_the_base_map(client: TestClient) -> None:
    roads = client.get("/api/roads").json()["data"]
    assert set(roads) == {"major", "medium", "minor"}
    for tier in roads.values():
        assert all(len(line) >= 2 and all(len(point) == 2 for point in line) for line in tier)
    assert any(roads.values())


def test_a_case_reports_what_the_nearest_hospital_would_have_cost(
    client: TestClient, city: City
) -> None:
    case = new_case(client, city)
    baseline = case["baseline"]
    nearest = next(c for c in case["candidates"] if c["is_nearest"])
    destination = next(c for c in case["candidates"] if c["is_destination"])

    assert baseline["nearest_id"] == nearest["hospital_id"]
    assert baseline["nearest_name"] == nearest["name"]
    assert baseline["nearest_is_choice"] == (nearest["hospital_id"] == destination["hospital_id"])
    assert baseline["planned_care_min"] == pytest.approx(destination["total_min"], abs=0.2)
    assert baseline["saved_min"] == pytest.approx(
        max(0.0, baseline["nearest_care_min"] - baseline["planned_care_min"]), abs=0.11
    )
    if baseline["nearest_is_choice"]:
        assert baseline["saved_min"] == 0 and baseline["why_not"] == [] and baseline["route"] == []
    else:
        # The reason the nearest was passed over is given in words, and its route is drawn.
        assert baseline["why_not"] and all(
            isinstance(reason, str) for reason in baseline["why_not"]
        )
        assert len(baseline["route"]) >= 2
        assert baseline["nearest_care_min"] >= baseline["planned_care_min"]


def test_the_comparison_is_fixed_at_dispatch_and_survives_a_reroute(
    client: TestClient, city: City
) -> None:
    case = new_case(client, city)
    before = case["baseline"]
    closed = client.post(
        "/api/sim/incidents", json={"kind": "closure", "hospital_id": case["destination_id"]}
    )
    assert closed.status_code == 201
    after = client.get(f"/api/cases/{case['id']}").json()["data"]
    assert after["destination_id"] != case["destination_id"]
    for key in ("nearest_id", "nearest_care_min", "planned_care_min", "saved_min"):
        assert after["baseline"][key] == before[key]


def test_the_guided_demo_shows_a_saving_over_the_nearest_hospital(client: TestClient) -> None:
    """The scripted case exists to make the point: the closest hospital has no cath lab."""
    case = client.post("/api/sim/demo").json()["data"]
    baseline = case["baseline"]
    assert not baseline["nearest_is_choice"]
    assert baseline["saved_min"] > 5
    assert any("cath lab" in reason.lower() for reason in baseline["why_not"])


# ---------------------------------------------------------- the hospital desk


def required_service(case: dict) -> str:
    return next(n["key"] for n in case["needs"] if n["chance"] >= 1 and n["key"] != "icu_bed")


def test_a_hospital_can_say_it_is_ready(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    assert case["hospital_ready"] is False
    answer = {"hospital_id": case["destination_id"], "answer": "ready"}
    ready = client.post(f"/api/cases/{case['id']}/handover", json=answer)
    assert ready.status_code == 200
    body = ready.json()["data"]
    assert body["hospital_ready"] is True
    assert body["decisions"][-1]["kind"] == "ready"


def test_a_hospital_can_turn_a_patient_away(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    answer = {"hospital_id": case["destination_id"], "answer": "cannot_take"}
    body = client.post(f"/api/cases/{case['id']}/handover", json=answer).json()["data"]
    assert body["destination_id"] != case["destination_id"]
    assert body["declined_by"] == [case["destination_name"]]
    assert body["hospital_ready"] is False
    turned_away = next(c for c in body["candidates"] if c["hospital_id"] == case["destination_id"])
    assert turned_away["feasible"] is False

    back = {"hospital_id": case["destination_id"]}
    assert client.post(f"/api/cases/{case['id']}/override", json=back).status_code == 409


def test_handover_rejects_bad_requests(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    url = f"/api/cases/{case['id']}/handover"
    other = next(
        h["id"] for h in state_of(client)["hospitals"] if h["id"] != case["destination_id"]
    )
    assert client.post(url, json={"hospital_id": other, "answer": "ready"}).status_code == 409
    assert client.post(url, json={"hospital_id": "NOPE", "answer": "ready"}).status_code == 404
    assert client.post(url, json={"hospital_id": other, "answer": "maybe"}).status_code == 422
    missing = client.post(
        "/api/cases/C-999/handover", json={"hospital_id": other, "answer": "cannot_take"}
    )
    assert missing.status_code == 404


def test_a_service_outage_is_shown_and_can_be_cleared(client: TestClient, city: City) -> None:
    case = new_case(client, city)
    service = required_service(case)
    outage = {"kind": "outage", "hospital_id": case["destination_id"], "capability": service}
    state = client.post("/api/sim/incidents", json=outage).json()["data"]

    hospital = next(h for h in state["hospitals"] if h["id"] == case["destination_id"])
    assert hospital["accepting"] is True
    assert {c["key"]: c["available"] for c in hospital["capabilities"]}[service] is False
    assert state["incidents"][0]["kind"] == "outage"
    assert state["incidents"][0]["capability"] == service
    moved = next(c for c in state["cases"] if c["id"] == case["id"])
    assert moved["destination_id"] != case["destination_id"]

    cleared = client.delete(f"/api/sim/incidents/{state['incidents'][0]['id']}").json()["data"]
    hospital = next(h for h in cleared["hospitals"] if h["id"] == case["destination_id"])
    assert all(c["available"] for c in hospital["capabilities"])


def test_an_outage_must_name_a_service_the_hospital_has(client: TestClient, city: City) -> None:
    hospital = state_of(client)["hospitals"][0]["id"]
    no_service = client.post("/api/sim/incidents", json={"kind": "outage", "hospital_id": hospital})
    assert no_service.status_code == 422
    unknown = client.post(
        "/api/sim/incidents",
        json={"kind": "outage", "hospital_id": hospital, "capability": "teleporter"},
    )
    assert unknown.status_code == 409


def test_the_comparison_comes_with_its_phases(client: TestClient) -> None:
    case = client.post("/api/sim/demo").json()["data"]
    baseline = case["baseline"]
    assert baseline["nearest_transfer"] is True
    assert baseline["transfer_delay_min"] > 0
    assert 0 < baseline["nearest_drive_min"] < baseline["nearest_care_min"]


def state_of(client: TestClient) -> dict:
    return client.get("/api/state").json()["data"]
