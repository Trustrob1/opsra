"""
app/routers/hospitality_reservations.py
---------------------------------------
HOSP-2a - reservations. Staff routes, prefix /api/v1. Plan feature: `hospitality` (whole router).
Reads: any signed-in staff member. Booking, moving, dates, cancel, check-in/out: front desk (permission front_desk) or a
manager. Room blocks and check-in override: managers only. The guest's ID number is hidden unless view_guest_id or manager.

  GET  /hospitality/properties/{id}/availability?check_in=&check_out=
  GET  /hospitality/properties/{id}/calendar?start=&days=7|14|30
  GET  /hospitality/properties/{id}/today                       arrivals, departures, in house, occupancy
  GET  /hospitality/properties/{id}/reservations?start=&end=&status=&q=
  POST /hospitality/properties/{id}/reservations                walk-in, phone or staff booking (check_in_now optional)
  GET  /hospitality/reservations/{id}
  GET  /hospitality/reservations/{id}/room-options?check_in=&check_out=   rooms it can move to, with the new bill
  POST /hospitality/reservations/{id}/move | dates | cancel | check-in | check-out | no-show
  GET  /hospitality/reservations/{id}/next-night                 POST same | /ask | /undo (manager)   JOIN-STAY-1
  GET  /hospitality/properties/{id}/blocks            POST same (manager)        DELETE /hospitality/blocks/{id} (manager)

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

import logging
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.services import guest_list_service as guest_list   # BRANCHES-3c
from app.services import hosp_statement_service as statements
from app.services import hospitality_roompin_service as roompin
from app.services import hospitality_service as hosp
from app.services import join_stay_service as joins       # JOIN-STAY-1
from app.services import plan_gate_service as plan_gate
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CautionPayIn(_Strict):                                           # CAUTION-1
    method: str = Field(..., max_length=20)
    payment_account_id: Optional[UUID] = None
    reference: Optional[str] = Field(None, max_length=200)


class CautionOutIn(_Strict):
    use_for_bill: bool = False
    return_method: Optional[Literal["cash", "refund"]] = None
    refund: Optional[dict] = None


class BookingIn(_Strict):
    unit_type_id: UUID
    unit_id: Optional[UUID] = None
    check_in: str = Field(..., max_length=10)
    check_out: str = Field(..., max_length=10)
    adults: int = Field(1, ge=1, le=50)
    children: int = Field(0, ge=0, le=50)
    guest_name: str = Field(..., max_length=120)
    guest_phone: Optional[str] = Field(None, max_length=40)
    guest_email: Optional[str] = Field(None, max_length=200)
    source: Literal["walk_in", "staff", "phone", "whatsapp"] = "staff"
    notes: Optional[str] = Field(None, max_length=2000)
    check_in_now: bool = False
    id_type: Optional[str] = Field(None, max_length=40)
    id_number: Optional[str] = Field(None, max_length=60)
    override_reason: Optional[str] = Field(None, max_length=300)
    caution: Optional[CautionPayIn] = None


class MoveIn(_Strict):
    unit_id: UUID
    keep_price: bool = False      # another room type: keep the price instead of charging the new rate


class DatesIn(_Strict):
    check_in: Optional[str] = Field(None, max_length=10)
    check_out: Optional[str] = Field(None, max_length=10)
    unit_id: Optional[UUID] = None   # move to this room in the same step
    keep_price: bool = False


class CancelIn(_Strict):
    reason: str = Field(..., min_length=3, max_length=500)          # releasing a room always needs a reason


class NoShowIn(_Strict):
    reason: str = Field(..., min_length=3, max_length=500)


class CheckInIn(_Strict):
    id_type: Optional[str] = Field(None, max_length=40)
    id_number: Optional[str] = Field(None, max_length=60)
    override_reason: Optional[str] = Field(None, max_length=300)


class RefundAskIn(_Strict):                                             # REFUND-1
    method: str = Field(..., max_length=12)
    bank_name: Optional[str] = Field(None, max_length=80)
    account_number: Optional[str] = Field(None, max_length=30)
    account_name: Optional[str] = Field(None, max_length=120)


class CheckOutIn(_Strict):
    refund: Optional[RefundAskIn] = None
    keep_kobo: Optional[int] = None
    keep_reason: Optional[str] = None
    caution: Optional[CautionOutIn] = None
    override_reason: Optional[str] = Field(None, max_length=300)      # CHECKOUT-1: a manager letting a guest leave owing money


class BlockIn(_Strict):
    unit_id: UUID
    start_date: str = Field(..., max_length=10)
    end_date: str = Field(..., max_length=10)
    reason: Literal["maintenance", "owner_use", "other"] = "maintenance"
    note: Optional[str] = Field(None, max_length=500)


def _org_id(org: dict) -> str:
    return org["org_id"]


def _user_id(org: dict) -> Optional[str]:
    return org.get("id")      # Pattern 61: the authenticated user's UUID is org["id"]


def _perms(org: dict) -> dict:
    return ((org or {}).get("roles") or {}).get("permissions") or {}


def can_front_desk(org: dict) -> bool:
    return hosp.can_manage(org) or _perms(org).get("front_desk") is True


def can_view_id(org: dict) -> bool:
    return hosp.can_manage(org) or _perms(org).get("view_guest_id") is True


@router.get("/hospitality/properties/{property_id}/availability")
def availability(property_id: UUID, check_in: str = Query(..., max_length=10), check_out: str = Query(..., max_length=10),
                 db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.availability(db, _org_id(org), property_id, check_in, check_out))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/calendar")
def calendar(property_id: UUID, start: str = Query(..., max_length=10), days: int = Query(14),
             db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.calendar(db, _org_id(org), property_id, start, days))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/today")
def today(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.today_board(db, _org_id(org), property_id, can_view_id=can_view_id(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/guests")
def list_guests(property_id: Optional[UUID] = None, q: Optional[str] = Query(None, max_length=60),
                page: int = Query(1, ge=1, le=10_000), db=Depends(get_supabase), org=Depends(get_current_org)):
    """BRANCHES-3c: one line per guest across branches; limited staff see only their own branches' stays."""
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=guest_list.guests(db, _org_id(org), org.get("branch_ids"),
                                         str(property_id) if property_id else None, q, page))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/reservations")
def list_reservations(property_id: UUID, start: str = Query(..., max_length=10), end: str = Query(..., max_length=10),
                      status: Optional[str] = Query(None, max_length=20), q: Optional[str] = Query(None, max_length=60),
                      by: str = Query("stay", max_length=10), bill: bool = Query(False),
                      db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.list_reservations(db, _org_id(org), property_id, start, end, status, q, can_view_id(org), by, bill))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/reservations")
def create_reservation(property_id: UUID, body: BookingIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    data = body.model_dump(exclude_unset=False)
    data["property_id"] = str(property_id)
    try:
        return ok(data=rs.create_reservation(db, _org_id(org), _user_id(org), data, is_manager=hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/reservations/{reservation_id}")
def get_reservation(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.get_reservation(db, _org_id(org), reservation_id, can_view_id(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/reservations/{reservation_id}/room-options")
def room_options(reservation_id: UUID, check_in: Optional[str] = Query(None, max_length=10), check_out: Optional[str] = Query(None, max_length=10),
                 db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.room_options(db, _org_id(org), reservation_id, check_in, check_out))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/move")
def move(reservation_id: UUID, body: MoveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.move_unit(db, _org_id(org), _user_id(org), reservation_id, body.unit_id,
                                   keep_price=body.keep_price))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/dates")
def dates(reservation_id: UUID, body: DatesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.change_dates(db, _org_id(org), _user_id(org), reservation_id, body.check_in, body.check_out,
                                      unit_id=body.unit_id, keep_price=body.keep_price))
    except hosp.HospError as e:
        return _fail(e)


class NextNightIn(_Strict):                                             # JOIN-STAY-1
    booking_id: UUID
    unit_id: Optional[UUID] = None
    price: Optional[Literal["new", "old"]] = None


@router.get("/hospitality/reservations/{reservation_id}/next-night")
def next_night(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=joins.offer(db, _org_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/next-night")
def add_next_night(reservation_id: UUID, body: NextNightIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=joins.join(db, _org_id(org), _user_id(org), reservation_id, body.booking_id, body.unit_id, body.price,
                                  is_manager=hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/next-night/ask")
def ask_next_night(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=joins.ask(db, _org_id(org), _user_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/next-night/undo")
def undo_next_night(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=joins.undo(db, _org_id(org), _user_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/cancel")
def cancel(reservation_id: UUID, body: CancelIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.cancel(db, _org_id(org), _user_id(org), reservation_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/no-show")
def no_show(reservation_id: UUID, body: NoShowIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.no_show(db, _org_id(org), _user_id(org), reservation_id, reason=body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/check-in")
def check_in(reservation_id: UUID, body: CheckInIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=rs.check_in(db, _org_id(org), _user_id(org), reservation_id, body.model_dump(), is_manager=hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


class PinIssueIn(BaseModel):
    mode: str = Field("email", pattern="^(email|show)$")


class PinApproveIn(BaseModel):
    mode: str = Field("email", pattern="^(email|show)$")
    checks: dict = Field(default_factory=dict)


@router.post("/hospitality/reservations/{reservation_id}/room-pin")
def room_pin_issue(reservation_id: UUID, body: PinIssueIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    """ROOMPIN-1: a new room PIN. 'email' sends it to the booking's email (nobody here sees it); 'show' returns it once for the screen and the slip."""
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=roompin.issue(db, _org_id(org), _user_id(org), reservation_id, body.mode))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/room-pin/unlock")
def room_pin_unlock(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=roompin.unlock(db, _org_id(org), _user_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/room-pin-requests")
def room_pin_requests(property_id: Optional[UUID] = None, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        branches = org.get("branch_ids")                                 # BRANCHES-3a
        if branches is None or property_id:
            return ok(data=roompin.list_requests(db, _org_id(org), property_id))
        return ok(data=[r for p in sorted(branches) for r in roompin.list_requests(db, _org_id(org), p)])
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/room-pin-requests/{request_id}/approve")
def room_pin_request_approve(request_id: UUID, body: PinApproveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=roompin.approve_request(db, _org_id(org), _user_id(org), request_id, body.model_dump()))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/room-pin-requests/{request_id}/decline")
def room_pin_request_decline(request_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=roompin.decline_request(db, _org_id(org), _user_id(org), request_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/check-out")
def check_out(reservation_id: UUID, background: BackgroundTasks, body: Optional[CheckOutIn] = None, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        done = rs.check_out(db, _org_id(org), _user_id(org), reservation_id, is_manager=hosp.can_manage(org),
                            override_reason=body.override_reason if body else None,
                            refund=body.refund.model_dump() if body and body.refund else None,
                            keep_kobo=body.keep_kobo if body else None, keep_reason=body.keep_reason if body else None,
                            caution=body.caution.model_dump() if body and body.caution else None)
        # LEDGER-2: the final statement goes to the guest's email after the reply, and never blocks the check-out
        if done.get("guest_email"):
            background.add_task(statements.check_out_copy, _org_id(org), _user_id(org), reservation_id)
        return ok(data=done)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/undo-check-out")
def undo_check_out(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rs.undo_check_out(db, _org_id(org), _user_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/blocks")
def list_blocks(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=rs.list_blocks(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/blocks")
def create_block(body: BlockIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rs.create_block(db, _org_id(org), _user_id(org), body.unit_id, body.start_date, body.end_date, body.reason, body.note))
    except hosp.HospError as e:
        return _fail(e)


@router.delete("/hospitality/blocks/{block_id}")
def delete_block(block_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        rs.delete_block(db, _org_id(org), block_id)
        return ok(data={"deleted": True})
    except hosp.HospError as e:
        return _fail(e)
