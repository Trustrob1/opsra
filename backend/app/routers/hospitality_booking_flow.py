"""
app/routers/hospitality_booking_flow.py
---------------------------------------
BOOKING-FLOW-1 - the New booking flow: several rooms, payment, discounts and manager approval. Prefix /api/v1.
Plan feature: `hospitality` (whole router). Booking, group payment and asking for a discount: front desk or a manager.
Seeing and answering discount requests: managers only.

  GET  /hospitality/properties/{id}/booking-options               the discount limit for this user
  POST /hospitality/properties/{id}/bookings                      one or more rooms, optional discount and payment
  GET  /hospitality/booking-groups/{id}                           the rooms of a group with each bill and the total
  POST /hospitality/booking-groups/{id}/payments                  one payment shared across the group's rooms
  GET  /hospitality/booking-groups/{id}/payment-requests          each room's guest: what they owe, the message to send, sent or not
  POST /hospitality/reservations/{id}/payment-details-sent        {via}   the front desk sent this guest their payment details
  POST /hospitality/booking-groups/{id}/hold                      {hours?|hold_until?}   give the guests more time
  POST /hospitality/booking-groups/{id}/release-unpaid            {reason?}   cancel the rooms nobody has paid anything for
  POST /hospitality/reservations/{id}/discount-requests           ask a manager for a bigger discount
  POST /hospitality/booking-groups/{id}/discount-requests
  GET  /hospitality/reservations/{id}/discount-requests           what was asked for this booking (front desk)
  GET  /hospitality/properties/{id}/discount-requests?status=     (manager)
  POST /hospitality/discount-requests/{id}/decide                 {approve, note?}   (manager)

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _user_id, can_front_desk, can_view_id
from app.services import booking_flow_service as bf
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])

Method = Literal["cash", "pos", "bank_transfer", "ussd", "other"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RoomIn(_Strict):
    unit_type_id: UUID
    unit_id: Optional[UUID] = None
    guest_name: Optional[str] = Field(None, max_length=120)
    guest_contact: Optional[str] = Field(None, max_length=200)
    adults: int = Field(1, ge=1, le=50)
    children: int = Field(0, ge=0, le=50)


class DiscountIn(_Strict):
    percent: Optional[float] = Field(None, gt=0, le=100)
    amount_kobo: Optional[int] = Field(None, ge=1, le=1_000_000_000_000_000)
    reason: str = Field(..., max_length=200)


class PaymentIn(_Strict):
    kind: Literal["deposit", "full", "other", "later", "guests"] = "later"
    amount_kobo: Optional[int] = Field(None, ge=1, le=1_000_000_000_000_000)
    method: Optional[Method] = None
    reference: Optional[str] = Field(None, max_length=200)
    payment_account_id: Optional[UUID] = None
    guests_account_id: Optional[UUID] = None                         # kind "guests": the bank account the guests are told to pay into
    hold_hours: Optional[int] = Field(None, ge=1, le=720)            # kind "guests": hold the rooms this long (default 24)
    hold_until: Optional[str] = Field(None, max_length=40)           # or until this exact time (ISO)
    send_via: Optional[Literal["whatsapp", "sms", "email"]] = None
    pay_now_room: Optional[int] = Field(None, ge=0, le=bf.MAX_ROOMS - 1)   # the room the booker pays for now (0 = first room)


class CautionPayIn(_Strict):                                        # CAUTION-1
    method: str = Field(..., max_length=20)
    payment_account_id: Optional[UUID] = None
    reference: Optional[str] = Field(None, max_length=200)


class BookingFlowIn(_Strict):
    arrive_by: Optional[str] = Field(None, max_length=40)            # hold the room until this time (ISO), single bookings and groups the booker pays for
    check_in: str = Field(..., max_length=10)
    check_out: str = Field(..., max_length=10)
    rooms: List[RoomIn] = Field(..., min_length=1, max_length=bf.MAX_ROOMS)
    guest_name: str = Field(..., max_length=120)
    guest_phone: Optional[str] = Field(None, max_length=40)
    guest_email: Optional[str] = Field(None, max_length=200)
    company: Optional[str] = Field(None, max_length=120)
    source: Literal["walk_in", "staff", "phone", "whatsapp"] = "staff"
    notes: Optional[str] = Field(None, max_length=2000)
    check_in_now: bool = False
    id_type: Optional[str] = Field(None, max_length=40)
    id_number: Optional[str] = Field(None, max_length=60)
    override_reason: Optional[str] = Field(None, max_length=300)
    caution: Optional[CautionPayIn] = None
    discount: Optional[DiscountIn] = None
    payment: Optional[PaymentIn] = None


class GroupPaymentIn(_Strict):
    amount_kobo: int = Field(..., ge=1, le=1_000_000_000_000_000)
    method: Method
    reference: Optional[str] = Field(None, max_length=200)
    payment_account_id: Optional[UUID] = None


class SentIn(_Strict):
    via: Literal["whatsapp", "sms", "email"]


class HoldIn(_Strict):
    hours: Optional[int] = Field(None, ge=1, le=720)
    hold_until: Optional[str] = Field(None, max_length=40)


class ReleaseIn(_Strict):
    reason: str = Field(..., min_length=3, max_length=300)


class LateReleaseIn(_Strict):
    reservation_ids: List[UUID] = Field(..., min_length=1, max_length=50)
    reason: str = Field(..., min_length=3, max_length=300)


class GroupDatesIn(_Strict):
    check_in: str = Field(..., max_length=20)
    check_out: str = Field(..., max_length=20)


class AddRoomIn(_Strict):
    unit_type_id: UUID
    unit_id: Optional[UUID] = None
    guest_name: Optional[str] = Field(None, max_length=120)
    guest_contact: Optional[str] = Field(None, max_length=200)
    adults: int = Field(1, ge=1, le=50)
    children: int = Field(0, ge=0, le=50)


class AskIn(_Strict):
    percent: Optional[float] = Field(None, gt=0, le=100)
    amount_kobo: Optional[int] = Field(None, ge=1, le=1_000_000_000_000_000)
    reason: str = Field(..., max_length=200)


class DecideIn(_Strict):
    approve: bool
    note: Optional[str] = Field(None, max_length=200)


def _uuids(d):
    """JSON-safe copy: UUIDs and nested models become plain strings and dicts."""
    if isinstance(d, dict):
        return {k: _uuids(v) for k, v in d.items()}
    if isinstance(d, list):
        return [_uuids(v) for v in d]
    return str(d) if isinstance(d, UUID) else d


@router.get("/hospitality/properties/{property_id}/booking-options")
def booking_options(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        manager = hosp.can_manage(org)
        pct = bf.discount_limit_pct(db, _org_id(org), property_id)
        return ok(data={"discount_limit_pct": 100.0 if manager else pct, "is_manager": manager})
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/bookings")
def create_booking(property_id: UUID, body: BookingFlowIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    data = _uuids(body.model_dump(exclude_unset=False))
    data["property_id"] = str(property_id)
    try:
        return ok(data=bf.create_booking(db, _org_id(org), _user_id(org), data, is_manager=hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/booking-groups/{group_id}")
def get_group(group_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.get_group(db, _org_id(org), group_id, can_view_id(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/booking-groups/{group_id}/payments")
def pay_group(group_id: UUID, body: GroupPaymentIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.pay_group(db, _org_id(org), _user_id(org), group_id, body.amount_kobo, body.method, body.reference,
                                    str(body.payment_account_id) if body.payment_account_id else None))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/booking-groups/{group_id}/payment-requests")
def group_payment_requests(group_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.payment_requests(db, _org_id(org), group_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/payment-details-sent")
def payment_details_sent(reservation_id: UUID, body: SentIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.mark_sent(db, _org_id(org), _user_id(org), reservation_id, body.via))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/booking-groups/{group_id}/hold")
def extend_group_hold(group_id: UUID, body: HoldIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.extend_hold(db, _org_id(org), _user_id(org), group_id, body.model_dump()))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/booking-groups/{group_id}/release-unpaid")
def release_group_unpaid(group_id: UUID, body: ReleaseIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.release_unpaid(db, _org_id(org), _user_id(org), group_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/discount-requests")
def ask_for_discount(reservation_id: UUID, body: AskIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.request_discount(db, _org_id(org), _user_id(org), body.model_dump(), reservation_id=reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/booking-groups/{group_id}/discount-requests")
def ask_for_group_discount(group_id: UUID, body: AskIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.request_discount(db, _org_id(org), _user_id(org), body.model_dump(), group_id=group_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/reservations/{reservation_id}/discount-requests")
def requests_for_booking(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.requests_for(db, _org_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/discount-requests")
def list_requests(property_id: UUID, status: Literal["pending", "approved", "declined", "all"] = Query("pending"),
                  db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=bf.list_requests(db, _org_id(org), property_id, status))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/discount-requests/{request_id}/decide")
def decide(request_id: UUID, body: DecideIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=bf.decide(db, _org_id(org), _user_id(org), request_id, body.approve, body.note))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/booking-groups")
def list_groups(property_id: UUID, view: str = "open", db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.list_groups(db, _org_id(org), property_id, view))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/booking-groups/{group_id}/cancel")
def cancel_group(group_id: UUID, body: ReleaseIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.cancel_group(db, _org_id(org), _user_id(org), group_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/booking-groups/{group_id}/dates")
def change_group_dates(group_id: UUID, body: GroupDatesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.change_group_dates(db, _org_id(org), _user_id(org), group_id, body.check_in, body.check_out))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/booking-groups/{group_id}/rooms")
def add_group_room(group_id: UUID, body: AddRoomIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.add_room(db, _org_id(org), _user_id(org), group_id, _uuids(body.model_dump()), is_manager=hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/late-arrivals")
def late_arrivals(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.late_arrivals(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/late-arrivals/release")
def release_late_arrivals(property_id: UUID, body: LateReleaseIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.release_late(db, _org_id(org), _user_id(org), property_id, [str(i) for i in body.reservation_ids], body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/reserved-rooms")
def reserved_rooms(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.reserved_rooms(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/reserved-rooms/release")
def release_reserved_rooms(property_id: UUID, body: LateReleaseIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=bf.release_reserved(db, _org_id(org), _user_id(org), property_id, [str(i) for i in body.reservation_ids], body.reason))
    except hosp.HospError as e:
        return _fail(e)
