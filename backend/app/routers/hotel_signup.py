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

import logging

from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.chat_signup import _ip, _limited
from app.routers.superadmin_health import require_superadmin
from app.services import hotel_checks_service as hotel_checks
from app.services import hotel_consultant_service as consultants
from app.services import hotel_partner_service as partners
from app.services import hotel_signup_service as svc

logger = logging.getLogger(__name__)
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
    partner_code: str = Field("", max_length=20)          # PARTNER-SIGNUP-1
    setup_choice: str = Field("", max_length=12)
    setup_mode: str = Field("", max_length=10)
    area: str = Field("", max_length=80)
    share_consent: bool = False


class PayoutIn(_Strict):                                  # PARTNER-SIGNUP-3
    order_ids: list[UUID] = Field(..., min_length=1, max_length=200)
    paid_on: str = Field(..., max_length=10)
    method: str = Field(..., max_length=60)
    note: str = Field("", max_length=200)


class PartnerIn(_Strict):
    name: str = Field("", max_length=80)
    code: str = Field("", max_length=20)
    kind: str = Field("", max_length=40)
    phone: str = Field("", max_length=30)
    email: str = Field("", max_length=255)


class PartnerActiveIn(_Strict):
    active: bool


class ConsultantIn(_Strict):
    name: str = Field("", max_length=80)
    phone: str = Field("", max_length=30)
    areas: str = Field("", max_length=120)
    works: str = Field("either", max_length=10)


class ConsultantPatchIn(_Strict):
    available: Optional[bool] = None
    active: Optional[bool] = None


class IntroduceIn(_Strict):
    consultant_id: UUID


class SetupStatusIn(_Strict):
    status: str = Field("", max_length=20)


class TermsIn(_Strict):
    partner_discount_pct: Optional[int] = None
    partner_first_pct: Optional[int] = None
    partner_later_pct: Optional[int] = None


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


@router.get("/hotel-signup/partner/{code}")
def partner_offer(code: str, request: Request, db=Depends(get_supabase)):
    if _limited(f"partner-code:{_ip(request)}", 60, 3600.0):
        raise HTTPException(429, detail={"code": "RATE_LIMITED", "message": "Too many attempts. Please try again in an hour."})
    try:
        return ok(data=partners.public(db, code))
    except svc.SignupError as exc:
        raise _http(exc)


@router.get("/superadmin/hotel-consultants")
def list_consultants(_: None = Depends(require_superadmin), db=Depends(get_supabase)):
    return ok(data=consultants.listing(db))


@router.post("/superadmin/hotel-consultants")
def add_consultant(payload: ConsultantIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=consultants.add(db, payload.model_dump()), message="Consultant added.")
    except svc.SignupError as exc:
        raise _http(exc)


@router.patch("/superadmin/hotel-consultants/{consultant_id}")
def patch_consultant(consultant_id: UUID, payload: ConsultantPatchIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=consultants.change(db, str(consultant_id), payload.model_dump(exclude_none=True)))
    except svc.SignupError as exc:
        raise _http(exc)


@router.get("/superadmin/hotel-setups")
def list_setups(_: None = Depends(require_superadmin), db=Depends(get_supabase)):
    return ok(data=consultants.setups(db))


@router.post("/superadmin/hotel-setups/{org_id}/introduce")
def introduce_consultant(org_id: UUID, payload: IntroduceIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=consultants.introduce(db, str(org_id), str(payload.consultant_id), svc._send_email))
    except svc.SignupError as exc:
        raise _http(exc)


@router.post("/superadmin/hotel-setups/{org_id}/status")
def setup_status(org_id: UUID, payload: SetupStatusIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=consultants.set_status(db, str(org_id), payload.status, svc.get_settings(db)["trial_days"]))
    except svc.SignupError as exc:
        raise _http(exc)


@router.get("/superadmin/hotel-partners")
def list_partners(_: None = Depends(require_superadmin), db=Depends(get_supabase)):
    return ok(data=partners.listing(db))


@router.post("/superadmin/hotel-partners")
def add_partner(payload: PartnerIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=partners.add(db, payload.model_dump()), message="Partner added.")
    except svc.SignupError as exc:
        raise _http(exc)


@router.put("/superadmin/hotel-partners/terms")
def put_partner_terms(payload: TermsIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=partners.save_terms(db, payload.model_dump(exclude_none=True)))
    except svc.SignupError as exc:
        raise _http(exc)


@router.get("/superadmin/hotel-partners/{partner_id}/qr")
def partner_qr(partner_id: UUID, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=partners.qr(db, str(partner_id)))
    except svc.SignupError as exc:
        raise _http(exc)


@router.post("/superadmin/hotel-partners/{partner_id}/payouts")
def pay_partner(partner_id: UUID, payload: PayoutIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=partners.mark_paid(db, str(partner_id), payload.model_dump(mode="json")), message="Payment recorded.")
    except svc.SignupError as exc:
        raise _http(exc)


@router.patch("/superadmin/hotel-partners/{partner_id}")
def patch_partner(partner_id: UUID, payload: PartnerActiveIn, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    try:
        return ok(data=partners.set_active(db, str(partner_id), payload.active))
    except svc.SignupError as exc:
        raise _http(exc)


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
    return ok(data=[{**h, "checks": _checks(db, h["org_id"])} for h in svc.waiting(db)])


def _checks(db, org_id: str):
    """HOTEL-CHECKS-1: None when the checks could not be run."""
    try:
        return hotel_checks.checks(db, str(org_id))
    except Exception:
        logger.warning("hotel checks failed org=%s", org_id, exc_info=True)
        return None


@router.post("/superadmin/hotel-signup/{org_id}/approve")
def approve_hotel(org_id: UUID, _: None = Depends(require_superadmin), db=Depends(get_supabase)):
    found = _checks(db, str(org_id))          # HOTEL-CHECKS-1: the required checks must pass first
    if found is None:
        raise HTTPException(503, detail={"code": "SERVICE_UNAVAILABLE", "message": "The hotel checks couldn't run. Please try again."})
    if not found["ok"]:
        wrong = "; ".join(f"{c['title']} ({c['detail']})" for c in found["required"] if not c["ok"])
        raise HTTPException(409, detail={"code": "CHECKS_FAILED", "message": f"Not approved yet. {wrong}"})
    try:
        return ok(data=svc.approve(db, str(org_id)), message="Approved. The free trial has started.")
    except svc.SignupError as exc:
        raise _http(exc)
