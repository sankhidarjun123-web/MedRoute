"""Account registration, sign-in, and the authenticated user's role profile."""

from __future__ import annotations

import hmac
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import AccountRow, Principal, _valid_password, create_account, current_principal, issue_token
from app.api.services import get_services

router = APIRouter(prefix="/api/auth", tags=["authentication"])


class RegisterIn(BaseModel):
    username: str = Field(min_length=3, max_length=80, pattern=r"^[a-zA-Z0-9_.-]+$")
    password: str = Field(min_length=10, max_length=200)
    role: Literal["patient", "hospital", "doctor", "ambulance"] = "patient"
    resource_id: str | None = Field(default=None, max_length=40)
    invite_code: str | None = Field(default=None, max_length=200)


class LoginIn(BaseModel):
    username: str
    password: str


def _account_out(account: AccountRow, token: str) -> dict[str, object]:
    return {
        "token": token,
        "user": {
            "id": account.id,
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
        expected = request.app.state.hospital_invite_code
        if not expected or not body.invite_code or not hmac.compare_digest(body.invite_code, expected):
            raise HTTPException(status_code=403, detail="A valid hospital enrollment code is required.")
        if resource_id not in services.live.hospitals:
            raise HTTPException(status_code=422, detail="Choose a hospital from the network.")
    elif role == "ambulance":
        expected = request.app.state.ambulance_invite_code
        if not expected or not body.invite_code or not hmac.compare_digest(body.invite_code, expected):
            raise HTTPException(status_code=403, detail="A valid ambulance enrollment code is required.")
        # Ambulance records can be enrolled before a trip is active; the invitation
        # code authorizes creating the resource link. IDs are validated as non-empty
        # by the form and are scoped to the resulting account for later updates.
        if not resource_id:
            raise HTTPException(status_code=422, detail="Enter the ambulance ID to link this account to.")
    elif role == "dispatcher":
        expected = request.app.state.dispatcher_invite_code
        if not expected or not body.invite_code or not hmac.compare_digest(body.invite_code, expected):
            raise HTTPException(status_code=403, detail="A valid operations enrollment code is required.")
        resource_id = None
    elif resource_id is not None or body.invite_code:
        raise HTTPException(status_code=422, detail="Patient accounts do not need a linked resource or enrollment code.")

    engine = services.log._engine
    account = create_account(engine, body.username, body.password, role, resource_id)
    return {"success": True, "data": _account_out(account, issue_token(account, request.app.state.auth_secret)), "error": None}


@router.post("/login")
def login(body: LoginIn, request: Request, services=Depends(get_services)):
    with Session(services.log._engine) as session:
        account = session.scalar(select(AccountRow).where(AccountRow.username == body.username))
        if account is None or not _valid_password(body.password, account.password_hash):
            raise HTTPException(status_code=401, detail="Username or password is incorrect.")
        if account.role == "dispatcher":
            raise HTTPException(status_code=403, detail="Dispatcher accounts are no longer supported.")
        return {"success": True, "data": _account_out(account, issue_token(account, request.app.state.auth_secret)), "error": None}


@router.get("/me")
def me(principal: Annotated[Principal, Depends(current_principal)]):
    return {
        "success": True,
        "data": {"user": {"id": principal.id, "username": principal.username, "role": principal.role, "resource_id": principal.resource_id}},
        "error": None,
    }
