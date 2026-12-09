"""Database records for city and hospital master data."""

from __future__ import annotations

import secrets
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, JSON, SmallInteger, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.log import Base


class CitySettingsRow(Base):
    __tablename__ = "city_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    radius_m: Mapped[float] = mapped_column(Float)


class HospitalRow(Base):
    __tablename__ = "hospitals"

    id: Mapped[str] = mapped_column(String(16), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(24))
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    node: Mapped[int] = mapped_column(Integer)
    er_bays: Mapped[int] = mapped_column(Integer)
    icu_beds: Mapped[int] = mapped_column(Integer)
    icu_beds_available: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    enrollment_code: Mapped[str] = mapped_column(
        String(64), unique=True, nullable=False, default=lambda: secrets.token_hex(32)
    )
    daily_walkins: Mapped[float] = mapped_column(Float)
    icu_target_occupancy: Mapped[float] = mapped_column(Float)
    accepting: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class HospitalCapabilityRow(Base):
    __tablename__ = "hospital_capabilities"

    hospital_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("hospitals.id", ondelete="CASCADE"), primary_key=True
    )
    capability: Mapped[str] = mapped_column(String(32), primary_key=True)
    available: Mapped[bool] = mapped_column(Boolean, default=True)


class HospitalStaffRow(Base):
    __tablename__ = "hospital_staff"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True)
    hospital_id: Mapped[str] = mapped_column(ForeignKey("hospitals.id", ondelete="CASCADE"))
    email: Mapped[str] = mapped_column(String(320))
    username: Mapped[str] = mapped_column(String(80))
    role: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AmbulanceRow(Base):
    __tablename__ = "ambulances"

    id: Mapped[str] = mapped_column(String(16), primary_key=True)
    registration_no: Mapped[str] = mapped_column(String(24), unique=True)
    hospital_id: Mapped[str] = mapped_column(ForeignKey("hospitals.id", ondelete="CASCADE"))
    ambulance_type: Mapped[str] = mapped_column(String(12))
    status: Mapped[str] = mapped_column(String(20))
    spo2_monitor_available: Mapped[bool] = mapped_column(Boolean)
    spo2_monitor_count: Mapped[int] = mapped_column(Integer)
    onboard_oxygen_cylinders: Mapped[int] = mapped_column(Integer)
    notes: Mapped[str] = mapped_column(String(500))


class AmbulanceCrewRow(Base):
    __tablename__ = "ambulance_crew"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ambulance_id: Mapped[str] = mapped_column(ForeignKey("ambulances.id", ondelete="CASCADE"))
    crew_position: Mapped[int] = mapped_column(SmallInteger)
    full_name: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str | None] = mapped_column(String(32))
    license_no: Mapped[str | None] = mapped_column(String(64))
    shift_status: Mapped[str] = mapped_column(String(20))


class AmbulanceInventoryRow(Base):
    __tablename__ = "ambulance_inventory"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ambulance_id: Mapped[str] = mapped_column(ForeignKey("ambulances.id", ondelete="CASCADE"))
    item_name: Mapped[str] = mapped_column(String(100))
    quantity: Mapped[int] = mapped_column(Integer)
    unit: Mapped[str] = mapped_column(String(24))
    available: Mapped[bool] = mapped_column(Boolean)
    expires_on: Mapped[date | None] = mapped_column(Date, nullable=True)


class AmbulanceProfileRow(Base):
    __tablename__ = "ambulance_profiles"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    ambulance_id: Mapped[str] = mapped_column(ForeignKey("ambulances.id", ondelete="CASCADE"), unique=True)
    email: Mapped[str] = mapped_column(String(320))
    username: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(20), default="available")
    notes: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class HospitalNotificationRow(Base):
    """Durable snapshot of a patient and ambulance sent to a hospital."""

    __tablename__ = "hospital_notifications"
    __table_args__ = (UniqueConstraint("case_id", "hospital_id", name="uq_hospital_notification_case"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_id: Mapped[str] = mapped_column(String(16), index=True)
    hospital_id: Mapped[str] = mapped_column(ForeignKey("hospitals.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(16), default="incoming")
    patient: Mapped[dict] = mapped_column(JSON)
    ambulance: Mapped[dict] = mapped_column(JSON)
    acuity: Mapped[int] = mapped_column(Integer)
    eta_min: Mapped[float] = mapped_column(Float)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
