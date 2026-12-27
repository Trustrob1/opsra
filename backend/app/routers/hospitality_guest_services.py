"""
HOSP-9b - the hotel's own services (laundry, car wash, other) and the requests guests make from the QR code in their room.

  GET   /hospitality/properties/{id}/services                 manager: every service, switched on or off
  POST  /hospitality/properties/{id}/services                 manager: add one
  PATCH /hospitality/services/{id}                            manager: change it, or switch it off
  GET   /hospitality/properties/{id}/guest-requests?scope=desk|housekeeping    requests waiting for staff (desk: services; housekeeping: towels, clean room)
  GET   /hospitality/properties/{id}/guest-requests/form          SERVICES-1: checked-in guests and services, for the desk
  POST  /hospitality/properties/{id}/guest-requests               SERVICES-1: the desk enters a request for a checked-in guest
  POST  /hospitality/guest-requests/{id}/confirm | decline {reason?} | done {amount_kobo?}

Who: managers and front desk handle service requests; managers, front desk and housekeeping handle housekeeping requests. Plan feature: hospitality.
"""
from __future__ import annotations

from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_housekeeping import can_clean
from app.routers.hospitality_reservations import _org_id, _perms, _user_id, can_front_desk
from app.services import hosp_slip_service as slips
from app.services import hospitality_guest_services as gs
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ItemIn(_Strict):
    name: str = Field(..., max_length=40)
    price_kobo: int = Field(0, ge=0, le=100_000_000)


class ServiceIn(_Strict):
    kind: Literal["laundry", "car_wash", "airport_pickup", "shuttle", "taxi", "other"]
    name: str = Field(..., max_length=60)
    description: Optional[str] = Field(None, max_length=200)
    price_mode: Literal["per_item", "flat", "on_request"]
    flat_price_kobo: int = Field(0, ge=0, le=100_000_000)
    items: list[ItemIn] = Field(default_factory=list, max_length=30)
    options: list[str] = Field(default_factory=list, max_length=8)
    asks_plate: bool = False
    is_active: bool = True
    handled_by: Literal["front_desk", "housekeeping", "guest_services"] = "front_desk"
    provider: Literal["hotel", "outside"] = "hotel"
    pay_timings: list[Literal["before", "after", "deposit"]] = Field(default_factory=lambda: ["after"], max_length=3)
    pay_methods: list[Literal["room_bill", "cash", "card", "bank_transfer", "pos"]] = Field(default_factory=lambda: ["room_bill"], max_length=5)
    deposit_min_pct: int = Field(50, ge=1, le=99)
    provider_name: Optional[str] = Field(None, max_length=60)
    provider_phone: Optional[str] = Field(None, max_length=25)
    provider_account: Optional[str] = Field(None, max_length=100)
    provider_accepts: list[Literal["cash", "bank_transfer", "pos"]] = Field(default_factory=list, max_length=3)


class ServicePatch(_Strict):
    kind: Optional[Literal["laundry", "car_wash", "airport_pickup", "shuttle", "taxi", "other"]] = None
    name: Optional[str] = Field(None, max_length=60)
    description: Optional[str] = Field(None, max_length=200)
    price_mode: Optional[Literal["per_item", "flat", "on_request"]] = None
    flat_price_kobo: Optional[int] = Field(None, ge=0, le=100_000_000)
    items: Optional[list[ItemIn]] = Field(None, max_length=30)
    options: Optional[list[str]] = Field(None, max_length=8)
    asks_plate: Optional[bool] = None
    is_active: Optional[bool] = None
    handled_by: Optional[Literal["front_desk", "housekeeping", "guest_services"]] = None
    provider: Optional[Literal["hotel", "outside"]] = None
    pay_timings: Optional[list[Literal["before", "after", "deposit"]]] = Field(None, max_length=3)
    pay_methods: Optional[list[Literal["room_bill", "cash", "card", "bank_transfer", "pos"]]] = Field(None, max_length=5)
    deposit_min_pct: Optional[int] = Field(None, ge=1, le=99)
    provider_name: Optional[str] = Field(None, max_length=60)
    provider_phone: Optional[str] = Field(None, max_length=25)
    provider_account: Optional[str] = Field(None, max_length=100)
    provider_accepts: Optional[list[Literal["cash", "bank_transfer", "pos"]]] = Field(None, max_length=3)


class LineIn(_Strict):
    name: str = Field(..., max_length=40)
    quantity: int = Field(..., ge=1, le=30)


class DeskRequestIn(_Strict):
    reservation_id: UUID
    service_id: UUID
    lines: list[LineIn] = Field(default_factory=list, max_length=30)
    option: Optional[str] = Field(None, max_length=30)
    plate: Optional[str] = Field(None, max_length=20)
    note: Optional[str] = Field(None, max_length=300)
    pickup: Literal["now", "this_evening", "tomorrow"] = "now"


class DeclineIn(_Strict):
    reason: Optional[str] = Field(None, max_length=200)


class DoneIn(_Strict):
    amount_kobo: Optional[int] = Field(None, ge=0, le=100_000_000)
    pay_method: Optional[Literal["room_bill", "cash", "bank_transfer", "pos"]] = None
    received_kobo: Optional[int] = Field(None, ge=0, le=100_000_000)
    payment_account_id: Optional[UUID] = None


class PayIn(_Strict):
    pay_method: Literal["cash", "bank_transfer", "pos"]
    received_kobo: Optional[int] = Field(None, ge=1, le=100_000_000)
    payment_account_id: Optional[UUID] = None


def _body(m: BaseModel, patch: bool = False) -> dict:
    d = m.model_dump(exclude_unset=patch)
    return d


@router.get("/hospitality/properties/{property_id}/services")
def list_services(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=gs.list_services(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/services")
def create_service(property_id: UUID, body: ServiceIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=gs.create_service(db, _org_id(org), property_id, _body(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/services/{service_id}")
def update_service(service_id: UUID, body: ServicePatch, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=gs.update_service(db, _org_id(org), service_id, _body(body, True)))
    except hosp.HospError as e:
        return _fail(e)


def _can_services(org: dict) -> bool:
    return can_front_desk(org) or _perms(org).get("guest_services") is True


def _can_handle(org: dict, kind: str) -> bool:
    return can_clean(org) if kind == "housekeeping" else _can_services(org)


def _job_of(org: dict) -> Optional[str]:
    """Front desk and managers see every request. Someone with only the guest-services job sees what is handled by that job."""
    return None if can_front_desk(org) else "guest_services"


@router.get("/hospitality/properties/{property_id}/guest-requests")
def guest_requests(property_id: UUID, scope: Literal["desk", "housekeeping", "all"] = Query("desk"), db=Depends(get_supabase), org=Depends(get_current_org)):
    if scope == "housekeeping" and not can_clean(org):
        return _deny()
    if scope != "housekeeping" and not _can_services(org):
        return _deny()
    if scope == "all" and not _can_services(org):
        return _deny()
    try:
        return ok(data=gs.list_requests(db, _org_id(org), property_id, scope, None if scope == "housekeeping" else _job_of(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/guest-requests/form")
def desk_request_form(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not _can_services(org):
        return _deny()
    try:
        return ok(data=gs.desk_form(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/guest-requests")
def add_desk_request(property_id: UUID, body: DeskRequestIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not _can_services(org):
        return _deny()
    try:
        return ok(data=gs.place_at_desk(db, _org_id(org), _user_id(org), property_id, body.model_dump(mode="json")))
    except hosp.HospError as e:
        return _fail(e)


def _act(org: dict, db, request_id: UUID, fn):
    try:
        row = gs._mine(db, _org_id(org), request_id)
    except hosp.HospError as e:
        return _fail(e)
    if not _can_handle(org, "housekeeping" if row["kind"] == "housekeeping" else "desk"):
        return _deny()
    if row["kind"] != "housekeeping" and _job_of(org) and (row.get("handled_job") or "front_desk") != _job_of(org):
        return _deny()
    try:
        return ok(data=fn())
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/guest-requests/{request_id}/confirm")
def request_confirm(request_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _act(org, db, request_id, lambda: gs.confirm(db, _org_id(org), _user_id(org), request_id))


@router.post("/hospitality/guest-requests/{request_id}/decline")
def request_decline(request_id: UUID, body: DeclineIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _act(org, db, request_id, lambda: gs.decline(db, _org_id(org), _user_id(org), request_id, body.reason))


@router.post("/hospitality/guest-requests/{request_id}/done")
def request_done(request_id: UUID, body: DoneIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _act(org, db, request_id, lambda: gs.finish(db, _org_id(org), _user_id(org), request_id, body.amount_kobo, body.pay_method, body.received_kobo,
                                             str(body.payment_account_id) if body.payment_account_id else None))


@router.get("/hospitality/properties/{property_id}/guest-requests/log")
def guest_requests_log(property_id: UUID, status: Literal["all", "new", "accepted", "open", "done", "declined"] = Query("all"),
                       type: Literal["all", "laundry", "car_wash", "transport", "housekeeping", "other"] = Query("all"), q: str = Query("", max_length=80),
                       days: int = Query(30, ge=1, le=366), page: int = Query(1, ge=1, le=10000), per_page: int = Query(12, ge=1, le=50),
                       db=Depends(get_supabase), org=Depends(get_current_org)):
    """Every request, newest first, one page at a time (the All requests tab, as a table or a board)."""
    if not _can_services(org):
        return _deny()
    try:
        return ok(data=gs.all_requests(db, _org_id(org), property_id, status, type, q, days, page, per_page, _job_of(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/guest-requests/{request_id}/bill")
def request_bill(request_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    """SERVICE-BILL-1: one request with what is still to collect for it."""
    return _act(org, db, request_id, lambda: slips.bill(db, _org_id(org), request_id))


@router.get("/hospitality/guest-requests/{request_id}/bill-slip")
def request_bill_slip(request_id: UUID, paper: int = Query(80, ge=58, le=80), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _act(org, db, request_id, lambda: {"html": slips.bill_slip(db, _org_id(org), request_id, paper, printed_by=org.get("full_name"))})


@router.post("/hospitality/guest-requests/{request_id}/pay")
def request_pay(request_id: UUID, body: PayIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _act(org, db, request_id, lambda: slips.pay(db, _org_id(org), _user_id(org), request_id, body.pay_method, body.received_kobo,
                                             str(body.payment_account_id) if body.payment_account_id else None))


@router.post("/hospitality/guest-requests/{request_id}/provider-link")
def request_provider_link(request_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    """Make a no-login link for the outside provider (a driver, a taxi) and the message to send them."""
    return _act(org, db, request_id, lambda: gs.provider_link(db, _org_id(org), _user_id(org), request_id))
