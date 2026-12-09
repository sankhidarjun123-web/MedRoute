"""Persists a scoped snapshot whenever a patient is sent to a hospital."""

from __future__ import annotations

import logging
from dataclasses import asdict
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.db.models import (
    AmbulanceCrewRow,
    AmbulanceInventoryRow,
    AmbulanceRow,
    HospitalNotificationRow,
    HospitalRow,
)
from app.live.state import Decision, LiveCase
from app.live.world import LiveWorld

log = logging.getLogger(__name__)


class HospitalNotificationLog:
    """Store a snapshot at handoff time so a hospital can recover missed notices."""

    def __init__(self, engine: Engine, live: LiveWorld) -> None:
        self._engine = engine
        self._live = live
        # Cases live only in the simulation process. After a restart, an in-flight
        # notice cannot still be actionable, so close it instead of showing stale ETAs.
        with Session(self._engine) as session:
            session.execute(
                update(HospitalNotificationRow)
                .where(HospitalNotificationRow.status.in_(("incoming", "ready")))
                .values(status="expired", updated_at=datetime.now(UTC))
            )
            session.commit()

    def _ambulance_snapshot(self, session: Session, case: LiveCase) -> dict[str, object]:
        vehicle = session.get(AmbulanceRow, case.ambulance_id)
        if vehicle is None:
            return {
                "id": case.ambulance_id,
                "registration_no": case.ambulance_registration_no,
                "type": case.ambulance_type,
                "base_name": self._live.hospitals[case.ambulance_base_id].name,
                "crew": [],
                "equipment": [],
                "match": list(case.ambulance_match),
            }

        crew = [
            {"name": row.full_name, "role": row.role}
            for row in session.scalars(
                select(AmbulanceCrewRow)
                .where(
                    AmbulanceCrewRow.ambulance_id == vehicle.id,
                    AmbulanceCrewRow.shift_status == "on_shift",
                )
                .order_by(AmbulanceCrewRow.crew_position)
            )
        ]
        equipment: list[dict[str, object]] = []
        if vehicle.spo2_monitor_available and vehicle.spo2_monitor_count:
            equipment.append({"name": "SpO₂ monitor", "quantity": vehicle.spo2_monitor_count})
        if vehicle.onboard_oxygen_cylinders:
            equipment.append({"name": "Oxygen cylinder", "quantity": vehicle.onboard_oxygen_cylinders})
        equipment.extend(
            {"name": row.item_name, "quantity": row.quantity, "unit": row.unit}
            for row in session.scalars(
                select(AmbulanceInventoryRow)
                .where(AmbulanceInventoryRow.ambulance_id == vehicle.id, AmbulanceInventoryRow.available.is_(True))
                .order_by(AmbulanceInventoryRow.item_name)
            )
            if row.quantity > 0
        )
        base = session.get(HospitalRow, vehicle.hospital_id)
        return {
            "id": vehicle.id,
            "registration_no": vehicle.registration_no,
            "type": vehicle.ambulance_type,
            "base_name": base.name if base else case.ambulance_base_id,
            "crew": crew,
            "equipment": equipment,
            "match": list(case.ambulance_match),
        }

    def record(self, case: LiveCase, decision: Decision) -> None:
        """Create/update a notice for each selected hospital and advance its status."""
        if decision.kind not in {"pickup", "override", "reroute", "declined", "ready", "arrival", "care"}:
            return
        hospital_id = decision.hospital_id
        if hospital_id not in self._live.hospitals:
            return

        try:
            with Session(self._engine) as session:
                row = session.scalar(
                    select(HospitalNotificationRow).where(
                        HospitalNotificationRow.case_id == case.id,
                        HospitalNotificationRow.hospital_id == hospital_id,
                    )
                )
                now = datetime.now(UTC)

                if decision.kind in {"pickup", "override", "reroute"}:
                    for previous in session.scalars(
                        select(HospitalNotificationRow).where(
                            HospitalNotificationRow.case_id == case.id,
                            HospitalNotificationRow.status.in_(("incoming", "ready")),
                            HospitalNotificationRow.hospital_id != hospital_id,
                        )
                    ):
                        previous.status = "rerouted"
                        previous.updated_at = now

                    snapshot = {
                        "patient": asdict(case.patient),
                        "ambulance": self._ambulance_snapshot(session, case),
                    }
                    if row is None:
                        row = HospitalNotificationRow(
                            case_id=case.id,
                            hospital_id=hospital_id,
                            status="incoming",
                            patient=snapshot["patient"],
                            ambulance=snapshot["ambulance"],
                            acuity=case.assessment.acuity,
                            eta_min=round(case.trip.remaining_min, 1),
                            created_at=now,
                            updated_at=now,
                        )
                        session.add(row)
                    else:
                        row.status = "incoming"
                        row.patient = snapshot["patient"]
                        row.ambulance = snapshot["ambulance"]
                        row.acuity = case.assessment.acuity
                        row.eta_min = round(case.trip.remaining_min, 1)
                        row.updated_at = now
                elif row is not None:
                    row.status = {
                        "declined": "declined",
                        "ready": "ready",
                        "arrival": "arrived",
                        "care": "in_care",
                    }[decision.kind]
                    row.eta_min = round(case.trip.remaining_min, 1)
                    row.updated_at = now

                session.commit()
        except SQLAlchemyError:
            log.exception("Could not persist the hospital notification for %s.", case.id)
