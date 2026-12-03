"""
app/routers/public_hotel.py
HOSP-3 - the public booking page for a hotel or shortlet. No login.

  GET  /public/stay/{slug}                      the property (name, policy, times)
  GET  /public/stay/{slug}/search?check_in=&check_out=&adults=&children=
  POST /public/stay/{slug}/hold                 hold a room and start the Paystack payment
  POST /public/stay/{slug}/waitlist             "tell me if one opens up"
  GET  /public/stay/manage/{token}              the guest's own booking (verifies a payment on return)
  POST /public/stay/manage/{token}/cancel

Staff (login, hospitality plan; managers only for changes), registered in main.py:
  GET/PATCH /hospitality/properties/{id}/online      GET /hospitality/properties/{id}/waitlist

Every response is built from a short list of fields in the service: no room numbers, staff names or internal ids.
Strict request models (extra=forbid); a hidden "website" field catches simple bots.
"""
from __future__ import annotations

import logging
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import webchat_service as wc
from app.services.site_capture_service import ip_hash

logger = logging.getLogger(__name__)
router = APIRouter()                                                        # public
staff = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])  # staff


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class HoldIn(_Strict):
    room_type: str = Field(..., max_length=60)
    check_in: str = Field(..., max_length=10)
    check_out: str = Field(..., max_length=10)
    adults: int = Field(1, ge=1, le=50)
    children: int = Field(0, ge=0, le=50)
    name: str = Field(..., max_length=120)
    phone: str = Field(..., max_length=40)
    email: str = Field(..., max_length=200)
    note: Optional[str] = Field(None, max_length=500)
    pay: str = Field("deposit", pattern="^(deposit|full)$")
    website: Optional[str] = Field(None, max_length=200)      # honeypot


class WaitIn(_Strict):
    room_type: str = Field(..., max_length=60)
    check_in: str = Field(..., max_length=10)
    check_out: str = Field(..., max_length=10)
    guests: int = Field(1, ge=1, le=50)
    name: str = Field(..., max_length=120)
    phone: Optional[str] = Field(None, max_length=40)
    email: Optional[str] = Field(None, max_length=200)
    website: Optional[str] = Field(None, max_length=200)


class OnlineIn(_Strict):
    enabled: Optional[bool] = None
    slug: Optional[str] = Field(None, max_length=40)
    description: Optional[str] = Field(None, max_length=1000)
    hold_minutes: Optional[int] = Field(None, ge=10, le=1440)


def _fail(e: hosp.HospError) -> JSONResponse:
    return JSONResponse(status_code=e.status, content={"success": False, "data": None,
                                                       "error": {"code": e.code, "message": e.message, "field": e.field}},
                        headers={"Cache-Control": "no-store"})


def _ip(request: Request) -> Optional[str]:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else None)


def _limit(request: Request, bucket: str, limit: int, window: int) -> Optional[JSONResponse]:
    if wc.rate_limited(f"stay:{bucket}:{ip_hash(_ip(request))}", limit, window):
        return _fail(hosp.HospError("RATE_LIMITED", "Too many requests. Please try again shortly.", 429))
    return None


def _done(data, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return ok(data=data)


# ---------------------------------------------------------------- public (declared manage-first so "manage" is never read as a slug)
@router.get("/public/stay/manage/{token}")
def manage_view(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "mv", 60, 60)):
        return r
    try:
        return _done(online.verify(db, token), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/manage/{token}/cancel")
def manage_cancel(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "mc", 10, 60)):
        return r
    try:
        return _done(online.cancel(db, token), response)
    except hosp.HospError as e:
        return _fail(e)


@router.get("/public/stay/{slug}")
def property_page(slug: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "p", 120, 60)):
        return r
    try:
        return _done(online.public_property(db, slug), response)
    except hosp.HospError as e:
        return _fail(e)


@router.get("/public/stay/{slug}/search")
def search(slug: str, request: Request, response: Response, check_in: str = Query(..., max_length=10), check_out: str = Query(..., max_length=10),
           adults: int = Query(1, ge=1, le=50), children: int = Query(0, ge=0, le=50), db=Depends(get_supabase)):
    if (r := _limit(request, "s", 60, 60)):
        return r
    try:
        return _done(online.search(db, slug, check_in, check_out, adults, children), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/{slug}/hold")
def hold(slug: str, body: HoldIn, request: Request, response: Response, db=Depends(get_supabase)):
    if body.website:
        return _done({"token": "x" * 32, "pay_url": None, "hold_expires_at": None, "amount_kobo": 0, "total_kobo": 0, "pay": body.pay}, response)
    if (r := _limit(request, "h", 8, 600)):
        return r
    try:
        return _done(online.hold(db, slug, body.model_dump(exclude={"website"})), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/{slug}/waitlist")
def waitlist(slug: str, body: WaitIn, request: Request, response: Response, db=Depends(get_supabase)):
    if body.website:
        return _done({"joined": True}, response)
    if (r := _limit(request, "w", 6, 600)):
        return r
    try:
        return _done(online.join_waitlist(db, slug, body.model_dump(exclude={"website"})), response)
    except hosp.HospError as e:
        return _fail(e)


# ---------------------------------------------------------------- staff
def _manager_only(org: dict) -> Optional[JSONResponse]:
    if hosp.can_manage(org):
        return None
    return JSONResponse(status_code=403, content={"success": False, "data": None, "error": {"code": "FORBIDDEN", "message": "Only the owner, an admin or a manager can change this.", "field": None}})


@staff.get("/hospitality/properties/{property_id}/online")
def get_online(property_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=online.get_online(db, org["org_id"], property_id))
    except hosp.HospError as e:
        return _fail(e)


@staff.patch("/hospitality/properties/{property_id}/online")
def patch_online(property_id: str, body: OnlineIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _manager_only(org)):
        return d
    try:
        return ok(data=online.update_online(db, org["org_id"], property_id, body.model_dump(exclude_unset=True)))
    except hosp.HospError as e:
        return _fail(e)


@staff.get("/hospitality/properties/{property_id}/waitlist")
def get_waitlist(property_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=online.list_waitlist(db, org["org_id"], property_id))
    except hosp.HospError as e:
        return _fail(e)
