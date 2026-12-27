"""
app/routers/hotel_signup.py
---------------------------
HOTEL-SIGNUP-1.
Public (no login): GET /hotel-signup/info, POST /hotel-signup/start, POST /hotel-signup/verify.
Signed in:         GET /hotel-signup/status (approval and free trial, for the banner).
Superadmin:        GET/PUT /superadmin/hotel-signup/settings, GET /superadmin/hotel-signup/waiting,
                   POST /superadmin/hotel-signup/{org_id}/approve.
"""
from __future__ import annotations

from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.chat_signup import _ip, _limited
from app.routers.superadmin_health import require_superadmin
from app.services import hotel_signup_service as svc

router = APIRouter()


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class StartIn(_Strict):
    business_name: str = Field("", max_length=80)
    full_name: str = Field("", max_length=80)
    email: str = Field("", max_length=255)
    phone: str = Field("", max_length=30)
    plan: str = Field("", max_length=30)
    accept_terms: bool = False
    website: str = Field("", max_length=200)      # honeypot


class VerifyIn(_Strict):
    request_id: str = Field("", max_length=40)
    code: str = Field("", max_length=12)
    password: str = Field("", max_length=200)


class SettingsIn(_Strict):
    is_open: Optional[bool] = None
    trial_days: Optional[int] = None
    daily_cap: Optional[int] = None


def _http(exc: svc.SignupError) -> HTTPException:
    return HTTPException(exc.status_code, detail={"code": exc.code, "message": str(exc)})


@router.get("/hotel-signup/info")
def signup_info(db=Depends(get_supabase)):
    return ok(data=svc.info(db))


@router.post("/hotel-signup/start")
def signup_start(payload: StartIn, request: Request, db=Depends(get_supabase)):
    try:
        data = svc.start(db, payload.model_dump(), _ip(request))
    except svc.SignupError as exc:
        raise _http(exc)
    return ok(data=data, message="If those details are new, a code is on its way to your email.")


@router.post("/hotel-signup/verify")
def signup_verify(payload: VerifyIn, request: Request, db=Depends(get_supabase)):
    if _limited(f"hotel:{_ip(request)}", 30, 3600.0):
        raise HTTPException(429, detail={"code": "RATE_LIMITED", "message": "Too many attempts. Please try again in an hour."})
    try:
        data = svc.verify(db, payload.request_id, payload.code, payload.password)
    except svc.SignupError as exc:
        raise _http(exc)
    return ok(data=data, message="Your account is ready. Sign in to set up your hotel.")


@router.get("/hotel-signup/status")
def signup_status(db=Depends(get_supabase), org=Depends(get_current_org)):
    return ok(data=svc.status(db, str(org["org_id"])))


@router.get("/superadmin/hotel-signup/settings")
def get_signup_settings(_: None = Depends(require_superadmin), db=Depends(get_supabase)):
    return ok(data=svc.get_settings(db))


@router.put("/superadmin/hotel-signup/settings")
def put_signup_settings(payload: SettingsIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=svc.save_settings(db, payload.model_dump(exclude_none=True)))
    except svc.SignupError as exc:
        raise _http(exc)


@router.get("/superadmin/hotel-signup/waiting")
def waiting_hotels(_: None = Depends(require_superadmin), db=Depends(get_supabase)):
    return ok(data=svc.waiting(db))


@router.post("/superadmin/hotel-signup/{org_id}/approve")
def approve_hotel(org_id: UUID, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=svc.approve(db, str(org_id)), message="Approved. The free trial has started.")
    except svc.SignupError as exc:
        raise _http(exc)
