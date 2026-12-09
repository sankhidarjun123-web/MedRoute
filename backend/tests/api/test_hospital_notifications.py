from __future__ import annotations

import json

from sqlalchemy.orm import Session
from fastapi.testclient import TestClient

from app.auth import AccountRow, issue_token
from app.api.routes.live import to_patient
from app.api.schemas import PatientIn
from app.db.models import (
    AmbulanceCrewRow,
    AmbulanceInventoryRow,
    AmbulanceRow,
    HospitalNotificationRow,
    HospitalRow,
)
from tests.api.conftest import HEART_ATTACK, corner


def test_picked_up_patient_is_persisted_for_destination_hospital(
    client: TestClient, services, city
) -> None:
    patient = {**HEART_ATTACK, "name": "Alex Patient"}
    location = corner(city)
    case = services.live.create_case(
        to_patient(PatientIn.model_validate(patient)), location["lat"], location["lon"]
    )

    with Session(services.log._engine) as session:
        for hospital in city.hospitals:
            session.add(HospitalRow(
                id=hospital.id,
                name=hospital.name,
                kind=hospital.kind,
                latitude=hospital.lat,
                longitude=hospital.lon,
                node=hospital.node,
                er_bays=hospital.er_bays,
                icu_beds=hospital.icu_beds,
                icu_beds_available=hospital.icu_beds,
                daily_walkins=hospital.daily_walkins,
                icu_target_occupancy=hospital.icu_target_occupancy,
            ))
        session.add(AmbulanceRow(
            id=case.ambulance_id,
            registration_no=case.ambulance_registration_no,
            hospital_id=case.ambulance_base_id,
            ambulance_type=case.ambulance_type,
            status="available",
            spo2_monitor_available=True,
            spo2_monitor_count=2,
            onboard_oxygen_cylinders=3,
            notes="",
        ))
        session.flush()
        session.add(AmbulanceCrewRow(
            ambulance_id=case.ambulance_id,
            crew_position=1,
            full_name="Ravi Kumar",
            role="paramedic",
            phone=None,
            license_no=None,
            shift_status="on_shift",
        ))
        session.add(AmbulanceInventoryRow(
            ambulance_id=case.ambulance_id,
            item_name="Trauma kit",
            quantity=1,
            unit="kit",
            available=True,
        ))
        session.commit()

    services.live._pick_up(case)
    destination = services.live.city.hospitals[
        services.live.case(case.id).trip.hospital_index
    ].id
    with Session(services.log._engine) as session:
        notice = session.query(HospitalNotificationRow).filter_by(
            case_id=case.id, hospital_id=destination
        ).one()
        assert notice.status == "incoming"
        assert notice.patient["name"] == "Alex Patient"
        assert notice.ambulance["registration_no"] == case.ambulance_registration_no
        assert notice.ambulance["crew"] == [{"name": "Ravi Kumar", "role": "paramedic"}]
        assert {item["name"] for item in notice.ambulance["equipment"]} >= {
            "SpO₂ monitor", "Oxygen cylinder", "Trauma kit"
        }

        doctor = AccountRow(
            email="doctor@example.test",
            username="doctor",
            role="doctor",
            resource_id=destination,
            password_hash="unused-in-this-test",
        )
        session.add(doctor)
        session.commit()
        session.refresh(doctor)
        token = issue_token(doctor, client.app.state.auth_secret)

    stream = services.runner.subscribe()
    services.changed()
    event, state = stream.get_nowait()
    services.runner.unsubscribe(stream)
    assert event == "state"
    assert any(item["id"] == case.id for item in json.loads(state)["cases"])

    headers = {"Authorization": f"Bearer {token}"}
    scoped_state = client.get("/api/state", headers=headers)
    assert scoped_state.status_code == 200
    assert any(item["id"] == case.id for item in scoped_state.json()["data"]["cases"])

    result = client.get(
        "/api/portal/hospital/notifications",
        headers=headers,
    )
    assert result.status_code == 200
    saved = result.json()["data"][0]
    assert saved["case_id"] == case.id
    assert saved["patient"]["name"] == "Alex Patient"
    assert saved["ambulance"]["crew"][0]["name"] == "Ravi Kumar"
