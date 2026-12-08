"""Account registration, sign-in, and the authenticated user's role profile."""

from __future__ import annotations

import hmac
import unicodedata
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.auth import AccountRow, Principal, _valid_password, create_account, current_principal, issue_token
from app.api.services import get_services
from app.db.models import HospitalRow

router = APIRouter(prefix="/api/auth", tags=["authentication"])


def _normalize_enrollment_code(value: str) -> str:
    """Normalize UUID formatting and copied Unicode whitespace around DB codes."""
    normalized = unicodedata.normalize("NFKC", value).casefold()
    return "".join(character for character in normalized if character in "0123456789abcdef")


class RegisterIn(BaseModel):
    email: EmailStr
    username: str = Field(min_length=3, max_length=80, pattern=r"^[a-zA-Z0-9_.-]+$")
    password: str = Field(min_length=10, max_length=200)
    role: Literal["patient", "hospital", "doctor", "ambulance"] = "patient"
    resource_id: str | None = Field(default=None, max_length=40)
    ambulance_registration_no: str | None = Field(default=None, max_length=24)
    invite_code: str | None = Field(default=None, max_length=200)
    enrollment_code: str | None = Field(default=None, max_length=64)


class LoginIn(BaseModel):
    # Kept as `username` in the request shape; the field accepts username or email.
    username: str
    password: str


def _account_out(account: AccountRow, token: str) -> dict[str, object]:
    return {
        "token": token,
        "user": {
            "id": account.id,
            "email": account.email,
            "username": account.username,
            "role": account.role,
            "resource_id": account.resource_id,
        },
    }


@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request, services=Depends(get_services)):
    role = body.role
    resource_id = body.resource_id
    if role == "hospital" or role == "doctor":
        hospital_id = resource_id.strip().upper() if resource_id else ""
        enrollment_code = _normalize_enrollment_code(body.enrollment_code) if body.enrollment_code else ""
        if not hospital_id or not enrollment_code:
            raise HTTPException(status_code=403, detail="A valid hospital enrollment code is required.")
        with Session(services.log._engine) as session:
            hospital = session.execute(
                select(HospitalRow.id, HospitalRow.enrollment_code).where(
                    func.upper(HospitalRow.id) == hospital_id
                )
            ).one_or_none()
        if hospital is None:
            raise HTTPException(status_code=422, detail="No hospital was found with that hospital ID.")
        saved_code = hospital.enrollment_code
        normalized_saved_code = _normalize_enrollment_code(saved_code)
        if not hmac.compare_digest(normalized_saved_code, enrollment_code):
            raise HTTPException(status_code=403, detail="The enrollment code does not match this hospital.")
        resource_id = hospital.id
    elif role == "ambulance":
        if body.resource_id is not None or body.invite_code is not None:
            raise HTTPException(status_code=422, detail="Ambulance registration uses its database registration number only.")
        if not body.ambulance_registration_no:
            raise HTTPException(status_code=422, detail="Enter the ambulance registration number.")
        resource_id = None
    elif role == "dispatcher":
        expected = request.app.state.dispatcher_invite_code
        if not expected or not body.invite_code or not hmac.compare_digest(body.invite_code, expected):
            raise HTTPException(status_code=403, detail="A valid operations enrollment code is required.")
        resource_id = None
    elif resource_id is not None or body.invite_code or body.enrollment_code or body.ambulance_registration_no:
        raise HTTPException(status_code=422, detail="Patient accounts do not need a linked resource or enrollment code.")

    engine = services.log._engine
    account = create_account(
        engine,
        str(body.email).lower(),
        body.username,
        body.password,
        role,
        resource_id,
        ambulance_registration_no=body.ambulance_registration_no if role == "ambulance" else None,
    )
    return {"success": True, "data": _account_out(account, issue_token(account, request.app.state.auth_secret)), "error": None}


@router.post("/login")
def login(body: LoginIn, request: Request, services=Depends(get_services)):
    with Session(services.log._engine) as session:
        identifier = body.username.strip()
        account = session.scalar(
            select(AccountRow).where(
                or_(AccountRow.username == identifier, AccountRow.email == identifier.lower())
            )
        )
        if account is None or not _valid_password(body.password, account.password_hash):
            raise HTTPException(status_code=401, detail="Username or password is incorrect.")
        if account.role == "dispatcher":
            raise HTTPException(status_code=403, detail="Dispatcher accounts are no longer supported.")
        return {"success": True, "data": _account_out(account, issue_token(account, request.app.state.auth_secret)), "error": None}


@router.get("/me")
def me(principal: Annotated[Principal, Depends(current_principal)]):
    return {
        "success": True,
        "data": {"user": {"id": principal.id, "email": principal.email, "username": principal.username, "role": principal.role, "resource_id": principal.resource_id}},
        "error": None,
    }
