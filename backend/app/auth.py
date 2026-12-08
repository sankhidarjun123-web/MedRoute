"""Small account and role authorization layer for the local MedRoute deployment."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import ForeignKey, Integer, String, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.db.log import Base
from app.db.models import AmbulanceProfileRow, AmbulanceRow


class AccountRow(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(320), unique=True)
    username: Mapped[str] = mapped_column(String(80), unique=True)
    role: Mapped[str] = mapped_column(String(20))
    resource_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    password_hash: Mapped[str] = mapped_column(String(200))


class CaseOwnerRow(Base):
    __tablename__ = "case_owners"

    case_id: Mapped[str] = mapped_column(String(16), primary_key=True)
    account_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id"), index=True)


@dataclass(frozen=True)
class Principal:
    id: int
    email: str
    username: str
    role: str
    resource_id: str | None


bearer = HTTPBearer(auto_error=False)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _password(value: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", value.encode(), salt, 310_000)
    return f"{_b64(salt)}${_b64(digest)}"


def _valid_password(value: str, saved: str) -> bool:
    salt_text, digest_text = saved.split("$", 1)
    salt = base64.urlsafe_b64decode(salt_text + "=" * (-len(salt_text) % 4))
    return hmac.compare_digest(_password(value, salt), saved)


def issue_token(account: AccountRow, secret: str) -> str:
    head = _b64(b'{"alg":"HS256","typ":"JWT"}')
    payload = _b64(json.dumps({"sub": account.id, "exp": int(time.time()) + 43200}).encode())
    body = f"{head}.{payload}"
    signature = _b64(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())
    return f"{body}.{signature}"


def read_token(token: str, secret: str) -> int:
    try:
        head, payload, signature = token.split(".")
        body = f"{head}.{payload}"
        expected = _b64(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected):
            raise ValueError
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if int(claims["exp"]) <= time.time():
            raise ValueError
        return int(claims["sub"])
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        raise HTTPException(status_code=401, detail="Sign in again to continue.") from None


def create_account(
    engine: Engine,
    email: str,
    username: str,
    password: str,
    role: str,
    resource_id: str | None,
    ambulance_registration_no: str | None = None,
) -> AccountRow:
    with Session(engine) as session:
        existing = session.scalar(
            select(AccountRow).where(
                or_(AccountRow.username == username, AccountRow.email == email)
            )
        )
        if existing and existing.email == email:
            raise HTTPException(status_code=409, detail="That email is already registered.")
        if existing:
            raise HTTPException(status_code=409, detail="That username is already registered.")
        ambulance: AmbulanceRow | None = None
        if role == "ambulance":
            registration_no = (ambulance_registration_no or "").strip().upper()
            if not registration_no:
                raise HTTPException(status_code=422, detail="Enter the ambulance registration number.")
            ambulance = session.scalar(
                select(AmbulanceRow).where(func.upper(AmbulanceRow.registration_no) == registration_no)
            )
            if ambulance is None:
                raise HTTPException(status_code=422, detail="No ambulance was found with that registration number.")
            resource_id = ambulance.id
        account = AccountRow(
            email=email,
            username=username,
            password_hash=_password(password),
            role=role,
            resource_id=resource_id,
        )
        session.add(account)
        try:
            session.flush()
            if ambulance is not None:
                session.add(AmbulanceProfileRow(
                    user_id=account.id,
                    ambulance_id=ambulance.id,
                    email=email,
                    username=username,
                    status="available",
                    notes="",
                ))
            session.commit()
            session.refresh(account)
        except IntegrityError as error:
            session.rollback()
            if ambulance is not None:
                claimed = session.scalar(
                    select(AmbulanceProfileRow.user_id).where(
                        AmbulanceProfileRow.ambulance_id == ambulance.id
                    )
                )
                if claimed is not None:
                    raise HTTPException(
                        status_code=409,
                        detail="This ambulance registration number is already linked to another crew account.",
                    ) from error
            raise HTTPException(status_code=409, detail="That account could not be registered because its details are already in use.") from error
        return account


async def current_principal(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> Principal:
    if credentials is None:
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    return principal_from_token(request, credentials.credentials)


def principal_from_token(request: Request, token: str) -> Principal:
    services = request.app.state.services
    account_id = read_token(token, request.app.state.auth_secret)
    with Session(services.log._engine) as session:
        account = session.get(AccountRow, account_id)
        if account is None:
            raise HTTPException(status_code=401, detail="This account is no longer available.")
        return Principal(account.id, account.email, account.username, account.role, account.resource_id)


def require_role(*roles: str):
    async def check(principal: Principal = Depends(current_principal)) -> Principal:
        if principal.role not in roles:
            raise HTTPException(status_code=403, detail="Your account cannot perform this action.")
        return principal

    return check


def owns_case(engine: Engine, principal: Principal, case_id: str) -> bool:
    with Session(engine) as session:
        return session.scalar(
            select(CaseOwnerRow.case_id).where(
                CaseOwnerRow.case_id == case_id, CaseOwnerRow.account_id == principal.id
            )
        ) is not None


def set_case_owner(engine: Engine, account_id: int, case_id: str) -> None:
    with Session(engine) as session:
        session.merge(CaseOwnerRow(case_id=case_id, account_id=account_id))
        session.commit()
