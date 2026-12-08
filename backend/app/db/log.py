"""Shared SQLAlchemy metadata and the permanent decision log."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import DateTime, Integer, String, Text, create_engine, func, select
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column
from sqlalchemy.pool import StaticPool

from app.live.state import Decision, LiveCase

log = logging.getLogger(__name__)

SQLITE_PREFIX = "sqlite:///"


class Base(DeclarativeBase):
    pass


class DecisionRow(Base):
    __tablename__ = "decisions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    case_id: Mapped[str] = mapped_column(String(16), index=True)
    sim_minute: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(16))
    hospital_id: Mapped[str] = mapped_column(String(16))
    category: Mapped[str] = mapped_column(String(16))
    acuity: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)


def make_engine(database_url: str) -> Engine:
    if ":memory:" in database_url:
        # An in-memory SQLite database exists per connection, so share one connection.
        return create_engine(
            database_url, connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
    if database_url.startswith(SQLITE_PREFIX):
        Path(database_url.removeprefix(SQLITE_PREFIX)).parent.mkdir(parents=True, exist_ok=True)
    if database_url.startswith("postgres://"):
        database_url = database_url.replace("postgres://", "postgresql+psycopg://", 1)
    elif database_url.startswith("postgresql://"):
        database_url = database_url.replace("postgresql://", "postgresql+psycopg://", 1)
    return create_engine(database_url, pool_pre_ping=True)


class DecisionLog:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine
        self._failed_before = False
        try:
            Base.metadata.create_all(engine)
        except SQLAlchemyError:
            self._complain("Could not set up the decision log; carrying on without it.")

    def _complain(self, message: str) -> None:
        """Log the full error the first time, then one line each time after."""
        if self._failed_before:
            log.warning(message)
        else:
            log.exception(message)
            self._failed_before = True

    def record(self, case: LiveCase, decision: Decision) -> None:
        row = DecisionRow(
            recorded_at=datetime.now(UTC),
            case_id=case.id,
            sim_minute=decision.minute,
            kind=decision.kind,
            hospital_id=decision.hospital_id,
            category=case.patient.category.value,
            acuity=case.assessment.acuity,
            text=decision.text,
        )
        try:
            with Session(self._engine) as session:
                session.add(row)
                session.commit()
        except SQLAlchemyError:
            self._complain("Could not write to the decision log; carrying on without it.")

    def recent(self, limit: int = 50) -> list[DecisionRow]:
        try:
            with Session(self._engine) as session:
                query = select(DecisionRow).order_by(DecisionRow.id.desc()).limit(limit)
                return list(session.scalars(query))
        except SQLAlchemyError:
            self._complain("Could not read the decision log.")
            return []

    def count(self) -> int:
        try:
            with Session(self._engine) as session:
                return int(session.scalar(select(func.count()).select_from(DecisionRow)) or 0)
        except SQLAlchemyError:
            self._complain("Could not count the decision log.")
            return 0
