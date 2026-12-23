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

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_media_service as media
from app.services import hospitality_online_service as online
from app.services import hospitality_online_group_service as ogroup
from app.services import hospitality_online_topup_service as otopup
from app.services import hospitality_topup_panel_service as topanel
from app.services import hospitality_roomgate_service as roomgate
from app.services import hospitality_guest_calls as guestcalls
from app.services import hospitality_guest_services as guestsvc
from app.services import hospitality_roomorder_service as roomorder
from app.services import hospitality_roompin_service as roompin
from app.services import hospitality_share_service as share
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
    pay: Optional[str] = Field(None, pattern="^(deposit|full)$")      # None: the hotel's own choice for transfers, else the deposit
    method: str = Field("paystack", pattern="^(paystack|bank_transfer)$")
    src: Optional[str] = Field(None, max_length=40)           # HOSP-3h: the link or QR tag the guest came by
    website: Optional[str] = Field(None, max_length=200)      # honeypot


class GroupRoomIn(_Strict):
    room_type: str = Field(..., max_length=60)
    adults: int = Field(1, ge=1, le=50)
    children: int = Field(0, ge=0, le=50)
    guest_name: Optional[str] = Field(None, max_length=120)      # blank: the booker
    guest_phone: Optional[str] = Field(None, max_length=40)
    guest_email: Optional[str] = Field(None, max_length=200)


class HoldGroupIn(_Strict):
    """ONLINE-GROUP-1: several rooms in one booking."""
    check_in: str = Field(..., max_length=10)
    check_out: str = Field(..., max_length=10)
    rooms: list[GroupRoomIn] = Field(..., min_length=2, max_length=20)
    who_pays: str = Field("booker", pattern="^(booker|guests)$")
    name: str = Field(..., max_length=120)
    phone: str = Field(..., max_length=40)
    email: str = Field(..., max_length=200)
    note: Optional[str] = Field(None, max_length=500)
    pay: Optional[str] = Field(None, pattern="^(deposit|full)$")
    method: str = Field("paystack", pattern="^(paystack|bank_transfer)$")
    src: Optional[str] = Field(None, max_length=40)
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


class BrandIn(_Strict):
    color: Optional[str] = Field(None, max_length=9)
    hide_opsra: Optional[bool] = None


class MailIn(_Strict):
    to_email: str = Field(..., max_length=200)
    note: Optional[str] = Field(None, max_length=500)


class VideoIn(_Strict):
    url: str = Field(..., max_length=300)
    unit_type_id: Optional[str] = Field(None, max_length=60)


class OrderIn(_Strict):
    ids: list = Field(..., max_length=20)
    unit_type_id: Optional[str] = Field(None, max_length=60)


class OnlineIn(_Strict):
    enabled: Optional[bool] = None
    slug: Optional[str] = Field(None, max_length=40)
    description: Optional[str] = Field(None, max_length=1000)
    hold_minutes: Optional[int] = Field(None, ge=10, le=1440)
    bank_transfer: Optional[bool] = None                                            # HOSP-BANK-1
    bank_hold_minutes: Optional[int] = Field(None, ge=60, le=1440)
    bank_pay_options: Optional[str] = Field(None, pattern="^(deposit|full|both)$")
    bank_account_id: Optional[str] = Field(None, max_length=40)
    multi_room: Optional[bool] = None                                               # ONLINE-GROUP-1
    max_rooms: Optional[int] = Field(None, ge=2, le=20)
    each_guest_pays: Optional[bool] = None
    group_hold_hours: Optional[int] = Field(None, ge=1, le=168)
    guest_remove_room: Optional[bool] = None
    room_link: Optional[bool] = None                                                # ROOM-GATE-1
    topup: Optional[bool] = None                                                    # ONLINE-TOPUP-1
    topup_min_kobo: Optional[int] = Field(None, ge=10000, le=1_000_000_000)
    topup_max_kobo: Optional[int] = Field(None, ge=0, le=100_000_000_000)           # 0 or empty = no limit
    topup_quick: Optional[list[int]] = Field(None, max_length=4)


class TopupIn(_Strict):
    amount_kobo: int = Field(..., ge=1, le=100_000_000_000)
    method: str = Field("paystack", pattern="^(paystack|bank_transfer)$")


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
class RoomLineIn(_Strict):
    menu_item_id: str = Field(..., max_length=60)
    quantity: int = Field(1, ge=1, le=10)
    note: Optional[str] = Field(None, max_length=120)


class RoomOrderIn(_Strict):
    surname: Optional[str] = Field(None, max_length=60)
    phone: Optional[str] = Field(None, max_length=25)                                # no longer used: ROOMPIN-1 asks for the room PIN
    session: Optional[str] = Field(None, max_length=200)
    pin: Optional[str] = Field(None, max_length=12)                                  # ROOMPIN-1
    pay: str = Field(..., pattern="^(room|paystack)$")
    lines: list[RoomLineIn] = Field(..., min_length=1, max_length=20)
    note: Optional[str] = Field(None, max_length=300)
    website: Optional[str] = Field(None, max_length=200)      # honeypot


class RequestLineIn(_Strict):
    name: str = Field(..., max_length=40)
    quantity: int = Field(1, ge=1, le=30)


class GuestRequestIn(_Strict):
    kind: str = Field(..., pattern="^(service|housekeeping|problem)$")
    surname: Optional[str] = Field(None, max_length=60)
    phone: Optional[str] = Field(None, max_length=25)
    session: Optional[str] = Field(None, max_length=200)
    pin: Optional[str] = Field(None, max_length=12)                                  # ROOMPIN-1
    service_id: Optional[str] = Field(None, max_length=60)
    lines: Optional[list[RequestLineIn]] = Field(None, max_length=30)
    option: Optional[str] = Field(None, max_length=30)
    plate: Optional[str] = Field(None, max_length=20)
    pickup: Optional[str] = Field(None, max_length=20)
    hk_type: Optional[str] = Field(None, max_length=20)
    pay_when: Optional[str] = Field(None, pattern="^(before|after|deposit)$")
    pay_method: Optional[str] = Field(None, pattern="^(room_bill|cash|card|bank_transfer|pos)$")
    deposit_kobo: Optional[int] = Field(None, ge=0, le=100_000_000)
    quantity: Optional[int] = Field(None, ge=1, le=5)
    category: Optional[str] = Field(None, max_length=20)
    note: Optional[str] = Field(None, max_length=500)
    website: Optional[str] = Field(None, max_length=200)      # honeypot


class TableOrderIn(_Strict):
    pay: str = Field(..., pattern="^(table|counter|room)$")
    name: Optional[str] = Field(None, max_length=40)
    room: Optional[str] = Field(None, max_length=20)
    surname: Optional[str] = Field(None, max_length=60)                              # no longer used: ROOMPIN-1
    pin: Optional[str] = Field(None, max_length=12)                                  # ROOMPIN-1: the room PIN, or...
    approval: bool = False                                                           # ...ask the room guest to approve
    lines: list[RoomLineIn] = Field(..., min_length=1, max_length=20)
    note: Optional[str] = Field(None, max_length=300)
    website: Optional[str] = Field(None, max_length=200)      # honeypot


# ---------------------------------------------------------------- HOSP-3k: room service from the QR code in the room
@router.post("/public/room/order/{otoken}/cancel")
def room_order_cancel(otoken: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "rc", 12, 600)):
        return r
    try:
        return _done(roomorder.cancel_by_guest(db, otoken), response)
    except hosp.HospError as e:
        return _fail(e)


# ---------------------------------------------------------------- HOSP-9a: the menu from the QR code on a restaurant table (no login)
@router.get("/public/table/{token}")
def table_menu(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "tm", 60, 60)):
        return r
    try:
        return _done(roomorder.table_menu(db, token), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/table/{token}/order")
def table_order(token: str, body: TableOrderIn, request: Request, response: Response, db=Depends(get_supabase)):
    if body.website:                                           # a bot: look like it worked, do nothing
        return _done({"token": "x", "status": "waiting", "total_kobo": 0}, response)
    if (r := _limit(request, "tp", 10, 600)):
        return r
    if wc.rate_limited(f"staytable:{token[:24]}", 30, 600):    # one table cannot flood the team, and room surnames cannot be guessed through it
        return _fail(hosp.HospError("RATE_LIMITED", "Too many orders from this table just now. Please call a waiter.", 429))
    if body.pay == "room" and wc.rate_limited(f"stayroomtry:{ip_hash(_ip(request))}", 8, 600):
        return _fail(hosp.HospError("RATE_LIMITED", "Too many tries. Please ask a waiter for help.", 429))
    try:
        return _done(roomorder.place_table(db, token, {**body.model_dump(), "lines": [ln.model_dump() for ln in body.lines]}), response)
    except hosp.HospError as e:
        return _fail(e)


@router.get("/public/room/request/{rtoken}")
def room_request_status(rtoken: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "rrs", 120, 60)):
        return r
    try:
        return _done(guestsvc.status(db, rtoken), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/request/{rtoken}/paid")
async def room_request_paid(rtoken: str, request: Request, response: Response, file: Optional[UploadFile] = File(None), db=Depends(get_supabase)):
    if (r := _limit(request, "rrp", 10, 60)):
        return r
    data = await file.read(online.PROOF_MAX + 1) if file is not None else None
    try:
        return _done(guestsvc.claim_payment(db, rtoken, data or None, file.content_type if file is not None else None), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/request/{rtoken}/cancel")
def room_request_cancel(rtoken: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "rrc", 12, 600)):
        return r
    try:
        return _done(guestsvc.cancel_by_guest(db, rtoken), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/{token}/request")
def room_request(token: str, body: GuestRequestIn, request: Request, response: Response, db=Depends(get_supabase)):
    if body.website:                                           # a bot: look like it worked, do nothing
        return _done({"token": "x", "status": "waiting", "total_kobo": 0}, response)
    if (r := _limit(request, "rq", 10, 600)):
        return r
    if wc.rate_limited(f"stayroom:{token[:24]}", 12, 600):     # guessing surnames for one room (shared with room service)
        return _fail(hosp.HospError("RATE_LIMITED", "Too many tries. Please ask reception for help.", 429))
    try:
        data = body.model_dump()
        data["lines"] = [ln.model_dump() for ln in body.lines] if body.lines else None
        return _done(guestsvc.place(db, token, data), response)
    except hosp.HospError as e:
        return _fail(e)


class TripActIn(_Strict):
    action: str = Field(..., pattern="^(accept|on_way|picked_up|done|decline)$")
    fare_kobo: Optional[int] = Field(None, ge=0, le=100_000_000)


@router.get("/public/trip/{token}")
def trip_view(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    """ROOM-REQ-1: the page an outside provider (driver, taxi) opens from the link the desk sent. No login."""
    if (r := _limit(request, "tv", 60, 60)):
        return r
    try:
        return _done(guestsvc.trip_view(db, token), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/trip/{token}/status")
def trip_status(token: str, body: TripActIn, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "ta", 40, 600)):
        return r
    try:
        return _done(guestsvc.trip_act(db, token, body.model_dump()), response)
    except hosp.HospError as e:
        return _fail(e)


class WaiterCallIn(_Strict):
    kind: str = Field("waiter", pattern="^(waiter|bill)$")
    name: Optional[str] = Field(None, max_length=40)
    website: Optional[str] = Field(None, max_length=200)      # honeypot


class ReceptionCallIn(_Strict):
    surname: Optional[str] = Field(None, max_length=60)
    phone: Optional[str] = Field(None, max_length=25)
    session: Optional[str] = Field(None, max_length=200)
    pin: Optional[str] = Field(None, max_length=12)                                  # ROOMPIN-1
    message: Optional[str] = Field(None, max_length=200)
    website: Optional[str] = Field(None, max_length=200)      # honeypot


@router.post("/public/table/{token}/call")
def table_call(token: str, body: WaiterCallIn, request: Request, response: Response, db=Depends(get_supabase)):
    if body.website:
        return _done({"called": True}, response)
    if (r := _limit(request, "tc", 6, 600)):
        return r
    if wc.rate_limited(f"staycall:{token[:24]}", 20, 600):     # one table cannot ring the team all evening
        return _fail(hosp.HospError("RATE_LIMITED", "A waiter has been called. Please wait a moment.", 429))
    try:
        return _done(guestcalls.call_waiter(db, token, body.model_dump()), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/{token}/call")
def room_call(token: str, body: ReceptionCallIn, request: Request, response: Response, db=Depends(get_supabase)):
    if body.website:
        return _done({"called": True}, response)
    if (r := _limit(request, "rcl", 6, 600)):
        return r
    if wc.rate_limited(f"stayroom:{token[:24]}", 12, 600):     # shared surname-guess limit for this room
        return _fail(hosp.HospError("RATE_LIMITED", "Too many tries. Please call reception.", 429))
    try:
        return _done(guestcalls.call_reception(db, token, body.model_dump()), response)
    except hosp.HospError as e:
        return _fail(e)


@router.get("/public/room/order/{otoken}")
def room_order_status(otoken: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "ro", 120, 60)):
        return r
    try:
        return _done(roomorder.status(db, otoken), response)
    except hosp.HospError as e:
        return _fail(e)


class RoomEnterIn(_Strict):
    pin: Optional[str] = Field(None, max_length=12)                                  # ROOMPIN-1
    surname: Optional[str] = Field(None, max_length=60)
    phone: Optional[str] = Field(None, max_length=25)
    session: Optional[str] = Field(None, max_length=200)
    website: Optional[str] = Field(None, max_length=200)      # honeypot


class RoomTopupIn(_Strict):
    session: str = Field(..., max_length=200)
    amount_kobo: int = Field(..., ge=1, le=100_000_000_000)
    method: str = Field("paystack", pattern="^(paystack|bank_transfer)$")


class RoomSessionIn(_Strict):
    session: str = Field(..., max_length=200)


def _gate_limited(request: Request, token: str, bucket: str):
    if (r := _limit(request, bucket, 20, 600)):
        return r
    if wc.rate_limited(f"stayroom:{token[:24]}", 12, 600):     # guessing surname + phone for one room
        return _fail(hosp.HospError("RATE_LIMITED", "Too many tries. Please ask reception for help.", 429))
    return None


@router.post("/public/room/{token}/enter")
def room_enter(token: str, body: RoomEnterIn, request: Request, response: Response, db=Depends(get_supabase)):
    """ROOMPIN-1: the room PIN of the checked-in booking, or a still-valid session, opens the room page."""
    if body.website:
        return _fail(hosp.HospError("NOT_VERIFIED", "That PIN is not right.", 403, "pin"))
    if body.session and not body.pin:
        if (r := _limit(request, "rer", 60, 60)):                 # reopening with a session guesses nothing
            return r
    elif (r := _gate_limited(request, token, "re")):
        return r
    try:
        return _done(roomgate.enter(db, token, body.model_dump()), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/{token}/pin-request")
def room_pin_request(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    """ROOMPIN-1: "I forgot my PIN". Reception is told; it answers the same whoever asks."""
    if (r := _limit(request, "rpq", 6, 600)):
        return r
    if wc.rate_limited(f"roompinreq:{token[:24]}", 3, 600):
        return _fail(hosp.HospError("RATE_LIMITED", "Please ask reception for help.", 429))
    try:
        unit, org_id, _prop = roomorder._room(db, token)
        return _done(roompin.ask_for_new(db, org_id, unit), response)
    except hosp.HospError as e:
        return _fail(e)


class ApprovalIn(_Strict):
    approve: bool


@router.get("/public/room/approve/{atoken}")
def room_approval_view(atoken: str, request: Request, response: Response, db=Depends(get_supabase)):
    """ROOMPIN-1: the room guest sees what a visitor wants to charge to their room."""
    if (r := _limit(request, "rav", 60, 60)):
        return r
    try:
        return _done(roomorder.approval_view(db, atoken), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/approve/{atoken}")
def room_approval_decide(atoken: str, body: ApprovalIn, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "rad", 20, 60)):
        return r
    try:
        return _done(roomorder.approval_decide(db, atoken, body.approve), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/{token}/stay")
def room_stay(token: str, body: RoomSessionIn, request: Request, response: Response, db=Depends(get_supabase)):
    """The page after returning from Paystack: check a waiting card top-up and show the stay again."""
    if (r := _limit(request, "rs", 60, 60)):
        return r
    try:
        return _done(roomgate.settle_returning(db, token, body.session), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/{token}/topup")
def room_topup(token: str, body: RoomTopupIn, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "rtu", 10, 60)):
        return r
    try:
        return _done(roomgate.add_money(db, token, body.model_dump()), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/{token}/topup/{reference}/paid")
async def room_topup_paid(token: str, reference: str, request: Request, response: Response, session: str = Form(...), file: Optional[UploadFile] = File(None), db=Depends(get_supabase)):
    if (r := _limit(request, "rtp", 10, 60)):
        return r
    data = await file.read(online.PROOF_MAX + 1) if file is not None else None
    try:
        return _done(roomgate.claim_topup(db, token, session, reference, data or None, file.content_type if file is not None else None), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/{token}/topup/{reference}/cancel")
def room_topup_cancel(token: str, reference: str, body: RoomSessionIn, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "rtc", 10, 60)):
        return r
    try:
        return _done(roomgate.cancel_topup(db, token, body.session, reference), response)
    except hosp.HospError as e:
        return _fail(e)


@router.get("/public/room/{token}")
def room_menu(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "rm", 60, 60)):
        return r
    try:
        return _done(roomgate.front(db, token), response)                   # ROOMPIN-1: the hotel and the menu; nothing about the guest until the room PIN
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/room/{token}/order")
def room_order(token: str, body: RoomOrderIn, request: Request, response: Response, db=Depends(get_supabase)):
    if body.website:                                           # a bot: look like it worked, do nothing
        return _done({"token": "x", "status": "waiting", "total_kobo": 0}, response)
    if (r := _limit(request, "rp", 8, 600)):
        return r
    if wc.rate_limited(f"stayroom:{token[:24]}", 12, 600):     # guessing surnames for one room
        return _fail(hosp.HospError("RATE_LIMITED", "Too many tries. Please ask reception for help.", 429))
    try:
        return _done(roomorder.place(db, token, {**body.model_dump(), "lines": [ln.model_dump() for ln in body.lines]}), response)
    except hosp.HospError as e:
        return _fail(e)


@router.get("/public/stay/manage/{token}")
def manage_view(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "mv", 60, 60)):
        return r
    try:
        return _done(online.verify(db, token), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/manage/{token}/paid")
async def manage_paid(token: str, request: Request, response: Response, file: Optional[UploadFile] = File(None), db=Depends(get_supabase)):
    """HOSP-BANK-1: the guest says they have sent the transfer. The receipt photo is optional."""
    if (r := _limit(request, "mp", 10, 60)):
        return r
    data = await file.read(online.PROOF_MAX + 1) if file is not None else None
    try:
        return _done(online.claim_paid(db, token, data or None, file.content_type if file is not None else None), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/manage/{token}/topup")
def manage_topup(token: str, body: TopupIn, request: Request, response: Response, db=Depends(get_supabase)):
    """ONLINE-TOPUP-1: the guest adds spending money to their stay (card, or a bank transfer the desk confirms)."""
    if (r := _limit(request, "tu", 10, 60)):
        return r
    try:
        return _done(otopup.add_money(db, token, body.model_dump()), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/manage/{token}/topup/{reference}/paid")
async def manage_topup_paid(token: str, reference: str, request: Request, response: Response, file: Optional[UploadFile] = File(None), db=Depends(get_supabase)):
    if (r := _limit(request, "tp", 10, 60)):
        return r
    data = await file.read(online.PROOF_MAX + 1) if file is not None else None
    try:
        return _done(otopup.claim_topup(db, token, reference, data or None, file.content_type if file is not None else None), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/manage/{token}/topup/{reference}/cancel")
def manage_topup_cancel(token: str, reference: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "tc", 10, 60)):
        return r
    try:
        return _done(otopup.cancel_topup(db, token, reference), response)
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


@router.get("/public/stay/group/{token}")
def group_view(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    """ONLINE-GROUP-1: the booker's page for a several-room booking (verifies a payment on return)."""
    if (r := _limit(request, "gv", 60, 60)):
        return r
    try:
        return _done(ogroup.verify(db, token), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/group/{token}/paid")
async def group_paid(token: str, request: Request, response: Response, file: Optional[UploadFile] = File(None), db=Depends(get_supabase)):
    if (r := _limit(request, "gp", 10, 60)):
        return r
    data = await file.read(online.PROOF_MAX + 1) if file is not None else None
    try:
        return _done(ogroup.claim_paid(db, token, data or None, file.content_type if file is not None else None), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/group/{token}/cancel")
def group_cancel(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "gc", 10, 60)):
        return r
    try:
        return _done(ogroup.cancel_group(db, token), response)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/public/stay/group/{token}/rooms/{n}/cancel")
def group_room_cancel(token: str, n: int, request: Request, response: Response, db=Depends(get_supabase)):
    if (r := _limit(request, "gr", 10, 60)):
        return r
    try:
        return _done(ogroup.remove_room(db, token, n), response)
    except hosp.HospError as e:
        return _fail(e)


@router.get("/public/stay/{slug}/widget")
def widget(slug: str, request: Request, response: Response, db=Depends(get_supabase)):
    """HOSP-3h: what stay-widget.js needs on the hotel's own website (name, colour, page address). Open to every website."""
    if (r := _limit(request, "w", 240, 60)):
        return r
    open_cors = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow"}
    try:
        return JSONResponse(content={"success": True, "data": share.widget_config(db, slug, request.headers.get("origin")), "message": None, "error": None}, headers=open_cors)
    except hosp.HospError as e:
        return JSONResponse(status_code=e.status, content={"success": False, "data": None, "error": {"code": e.code, "message": e.message, "field": e.field}}, headers=open_cors)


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


@router.post("/public/stay/{slug}/hold-group")
def hold_group(slug: str, body: HoldGroupIn, request: Request, response: Response, db=Depends(get_supabase)):
    if body.website:
        return _done({"token": "x" * 32, "group": True, "pay_url": None, "hold_expires_at": None, "amount_kobo": 0, "total_kobo": 0, "pay": body.pay, "rooms": []}, response)
    if (r := _limit(request, "hg", 6, 600)):
        return r
    try:
        return _done(ogroup.hold_group(db, slug, body.model_dump(exclude={"website"})), response)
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


# ---------------------------------------------------------------- HOSP-BANK-1: transfers to confirm (front desk and managers)
class RejectIn(_Strict):
    reason: str = Field(..., min_length=3, max_length=300)


def _desk_only(org: dict) -> Optional[JSONResponse]:
    perms = ((org or {}).get("roles") or {}).get("permissions") or {}
    if hosp.can_manage(org) or perms.get("front_desk") is True:
        return None
    return JSONResponse(status_code=403, content={"success": False, "data": None, "error": {"code": "FORBIDDEN", "message": "Only the front desk or a manager can do this.", "field": None}})


@staff.get("/hospitality/properties/{property_id}/online/bank-payments")
def get_bank_payments(property_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _desk_only(org)):
        return d
    try:
        return ok(data=online.list_transfers(db, org["org_id"], property_id))
    except hosp.HospError as e:
        return _fail(e)


@staff.get("/hospitality/properties/{property_id}/online/topups")
def get_topups(property_id: str, tab: str = Query("waiting"), days: int = Query(30, ge=1, le=92), db=Depends(get_supabase), org=Depends(get_current_org)):
    """TOPUP-PANEL-1: the Top-ups tab. Same people as the bank-transfer list: the front desk and managers."""
    if (d := _desk_only(org)):
        return d
    try:
        return ok(data=topanel.panel(db, org["org_id"], property_id, tab, days))
    except hosp.HospError as e:
        return _fail(e)


@staff.post("/hospitality/online/bank-payments/{payment_id}/confirm")
def confirm_bank_payment(payment_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _desk_only(org)):
        return d
    try:
        return ok(data=online.confirm_transfer(db, org["org_id"], org.get("id"), payment_id))
    except hosp.HospError as e:
        return _fail(e)


@staff.post("/hospitality/online/bank-payments/{payment_id}/reject")
def reject_bank_payment(payment_id: str, body: RejectIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _desk_only(org)):
        return d
    try:
        return ok(data=online.reject_transfer(db, org["org_id"], org.get("id"), payment_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@staff.get("/hospitality/online/bank-payments/{payment_id}/proof")
def bank_payment_proof(payment_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _desk_only(org)):
        return d
    try:
        return ok(data=online.transfer_proof_url(db, org["org_id"], payment_id))
    except hosp.HospError as e:
        return _fail(e)


@staff.get("/hospitality/properties/{property_id}/waitlist")
def get_waitlist(property_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=online.list_waitlist(db, org["org_id"], property_id))
    except hosp.HospError as e:
        return _fail(e)


# ---------------------------------------------------------------- HOSP-3f: photos and video (managers change; everyone on the hotel plan can see)
@staff.get("/hospitality/properties/{property_id}/media")
def get_media(property_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=media.list_media(db, org["org_id"], property_id))
    except hosp.HospError as e:
        return _fail(e)


@staff.post("/hospitality/properties/{property_id}/media/photo")
async def add_photo(property_id: str, file: UploadFile = File(...), unit_type_id: Optional[str] = Form(None),
                    db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _manager_only(org)):
        return d
    data = await file.read(media.MAX_BYTES + 1)
    try:
        return ok(data=media.add_photo(db, org["org_id"], property_id, unit_type_id or None, data))
    except hosp.HospError as e:
        return _fail(e)


@staff.put("/hospitality/properties/{property_id}/media/video")
def put_video(property_id: str, body: VideoIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _manager_only(org)):
        return d
    try:
        return ok(data=media.set_video(db, org["org_id"], property_id, body.unit_type_id, body.url))
    except hosp.HospError as e:
        return _fail(e)


@staff.put("/hospitality/properties/{property_id}/media/order")
def put_order(property_id: str, body: OrderIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _manager_only(org)):
        return d
    try:
        return ok(data=media.reorder(db, org["org_id"], property_id, body.unit_type_id, body.ids))
    except hosp.HospError as e:
        return _fail(e)


@staff.delete("/hospitality/media/{media_id}")
def delete_media(media_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _manager_only(org)):
        return d
    try:
        media.delete(db, org["org_id"], media_id)
        return ok(data={"deleted": True})
    except hosp.HospError as e:
        return _fail(e)


# ---------------------------------------------------------------- HOSP-3h: branding, share link, QR, website button
@staff.get("/hospitality/properties/{property_id}/branding")
def get_branding(property_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=share.get_branding(db, org["org_id"], property_id))
    except hosp.HospError as e:
        return _fail(e)


@staff.patch("/hospitality/properties/{property_id}/branding")
def patch_branding(property_id: str, body: BrandIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _manager_only(org)):
        return d
    try:
        return ok(data=share.update_branding(db, org["org_id"], property_id, body.model_dump(exclude_unset=True)))
    except hosp.HospError as e:
        return _fail(e)


@staff.post("/hospitality/properties/{property_id}/branding/logo")
async def post_logo(property_id: str, file: UploadFile = File(...), db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _manager_only(org)):
        return d
    data = await file.read(share.LOGO_MAX_BYTES + 1)
    try:
        return ok(data=share.set_logo(db, org["org_id"], property_id, data))
    except hosp.HospError as e:
        return _fail(e)


@staff.delete("/hospitality/properties/{property_id}/branding/logo")
def delete_logo(property_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    if (d := _manager_only(org)):
        return d
    try:
        return ok(data=share.remove_logo(db, org["org_id"], property_id))
    except hosp.HospError as e:
        return _fail(e)


@staff.get("/hospitality/properties/{property_id}/share")
def get_share(property_id: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=share.share_view(db, org["org_id"], property_id))
    except hosp.HospError as e:
        return _fail(e)


@staff.get("/hospitality/properties/{property_id}/share/qr.svg")
def share_qr(property_id: str, s: str = Query(default="qr", max_length=30), download: bool = False, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        v = share.share_view(db, org["org_id"], property_id)
    except hosp.HospError as e:
        return _fail(e)
    if not v["ready"]:
        return _fail(hosp._bad("Turn online booking on first, then your QR code is ready.", "enabled"))
    tag = share.clean_ref_source(s) or "qr"
    headers = {"Cache-Control": "no-store"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="booking-qr-{tag}.svg"'
    return Response(content=share.qr_svg(v["url"], tag), media_type="image/svg+xml", headers=headers)


@staff.post("/hospitality/properties/{property_id}/share/email")
def share_email(property_id: str, body: MailIn, request: Request, db=Depends(get_supabase), org=Depends(get_current_org)):
    """Email the website instructions and code to the person who looks after the hotel's website."""
    if (d := _manager_only(org)):
        return d
    to = (body.to_email or "").strip().lower()
    if not wc._EMAIL_RE.match(to):
        return _fail(hosp._bad("That email address does not look right.", "to_email"))
    if wc.rate_limited(f"stayemail:{org['org_id']}", 5, 3600):
        return JSONResponse(status_code=429, content={"success": False, "data": None, "error": {"code": "RATE_LIMITED", "message": "Too many emails. Try again in an hour.", "field": None}})
    try:
        v = share.share_view(db, org["org_id"], property_id)
        prop = hosp._property(db, org["org_id"], property_id)
    except hosp.HospError as e:
        return _fail(e)
    if not v["ready"]:
        return _fail(hosp._bad("Turn online booking on first.", "enabled"))
    subject, text = share.install_email(prop.get("name") or "our hotel", body.note or "", v["bar_code"], v["url"])
    from app.services.site_addon_billing_service import _send_email
    if not _send_email(to, subject, text):
        return JSONResponse(status_code=503, content={"success": False, "data": None, "error": {"code": "EMAIL_FAILED", "message": "The email could not be sent right now. Copy the code and send it yourself.", "field": None}})
    return ok(data={"sent": True})
