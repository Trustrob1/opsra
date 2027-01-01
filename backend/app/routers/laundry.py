"""
app/routers/laundry.py
----------------------
LAUNDRY-1 - a laundry's own setup screens. Prefix /api/v1. Only for a business of the 'laundry' kind, and only
its owner, operations manager or admin.

  GET  /laundry/setup      settings, services, delivery areas (loads the price list the first time)
  PUT  /laundry/services   save the services and prices table
  PUT  /laundry/fees       save speeds, times, delivery areas and fees, payment timing, contact numbers
  GET  /laundry/page       the booking page's link and QR code, and whether it is switched on
  PUT  /laundry/page       switch the booking page on or off
  GET  /laundry/orders     the board (view=open or done)                                       LAUNDRY-3
  GET  /laundry/orders/{id}           one order, with its items and customer link
  GET  /laundry/customer?phone=       a returning customer's details and last items               LAUNDRY-8
  POST /laundry/orders                an order taken by phone or WhatsApp
  PUT  /laundry/orders/{id}/items     confirm the count, price 'quote' items, add items
  PUT  /laundry/orders/{id}/status    move it one step, undo a step, or cancel
  PUT  /laundry/orders/{id}/payment   mark paid, or undo
  PUT  /laundry/orders/{id}/discount  give or remove a staff discount                           LAUNDRY-4
  GET/PUT /laundry/discounts          promo codes, first order and bulk discounts
  GET/PUT /laundry/payments           bank details for transfers, and which WhatsApp updates to send
  POST /laundry/payments/templates    send the switched-on messages to Meta for approval
  GET  /laundry/reports               period=today|week|month|custom (from, to)
"""
from __future__ import annotations

import base64
import io
from typing import Any, List, Optional
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_service as hosp
from app.services import inventory_service as stock
from app.services import laundry_admin_service as board
from app.services import laundry_discount_service as discounts
from app.services import laundry_message_service as messages
from app.services import laundry_order_service as ordering
from app.services import laundry_report_service as reports
from app.services import laundry_service as svc

router = APIRouter()


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ServiceIn(_Strict):
    id: Optional[str] = None
    category: str = Field(..., max_length=60)
    name: str = Field(..., max_length=200)
    price: Optional[Any] = None
    no_iron_less: Optional[Any] = None
    light_starch: Optional[Any] = None
    heavy_starch: Optional[Any] = None
    for_who: Optional[str] = Field(None, max_length=10)     # men, women; empty is everyone
    at_customer: bool = False
    is_active: bool = True


class ServicesIn(_Strict):
    services: List[ServiceIn] = Field(..., max_length=200)


class SpeedIn(_Strict):
    key: str = Field(..., max_length=20)
    on: bool = False
    percent: Optional[Any] = None
    ready_days: Optional[Any] = None


class AreaIn(_Strict):
    name: str = Field(..., max_length=200)
    fee: Optional[Any] = None


class FeesIn(_Strict):
    delivery_fee_to: str = Field(..., max_length=20)
    pay_when: str = Field(..., max_length=20)
    speeds: List[SpeedIn] = Field(default_factory=list, max_length=3)
    pickup_slots: List[str] = Field(default_factory=list, max_length=30)
    visit_slots: List[str] = Field(default_factory=list, max_length=30)
    visit_fee: Optional[Any] = None
    call_phone: Optional[str] = Field(None, max_length=40)
    whatsapp_phone: Optional[str] = Field(None, max_length=40)
    areas: List[AreaIn] = Field(default_factory=list, max_length=100)


class PageIn(_Strict):
    is_live: bool


def _page(info: dict) -> dict:
    """The page's link and its QR code (PNG, large enough to print)."""
    import segno
    url = f"{str(settings.FRONTEND_URL).rstrip('/')}/wash/{info['slug']}"
    buf = io.BytesIO()
    segno.make(url, error="m").save(buf, kind="png", scale=20, border=2, dark="#0D2422")
    return {**info, "url": url, "qr": "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()}


def _error(status: int, code: str, message: str, field: Optional[str] = None) -> JSONResponse:
    return JSONResponse(status_code=status, content={
        "success": False, "data": None, "error": {"code": code, "message": message, "field": field}})


def _gate(db, org: dict) -> Optional[JSONResponse]:
    if hosp.get_vertical(db, org["org_id"]) != "laundry":
        return _error(403, "FORBIDDEN", "This is for laundry businesses.")
    if not stock.is_manager(org):
        return _error(403, "FORBIDDEN", "Only the owner, an admin or a manager can use the laundry screens.")
    return None


def _run(db, org: dict, fn):
    denied = _gate(db, org)
    if denied:
        return denied
    try:
        return ok(data=fn())
    except svc.LaundryError as e:
        return _error(e.status, e.code, e.message, e.field)


@router.get("/laundry/setup")
def get_setup(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: svc.get_setup(db, org["org_id"]))


@router.put("/laundry/services")
def put_services(body: ServicesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: {"services": svc.save_services(db, org["org_id"], [s.model_dump() for s in body.services])})


@router.put("/laundry/fees")
def put_fees(body: FeesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: svc.save_fees(db, org["org_id"], body.model_dump()))


@router.get("/laundry/page")
def get_page(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: _page(svc.page_info(db, org["org_id"])))


@router.put("/laundry/page")
def put_page(body: PageIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: _page(svc.set_live(db, org["org_id"], body.is_live)))


class LineIn(_Strict):
    id: str = Field(..., max_length=60)
    qty: int = Field(..., ge=0, le=200)
    price: Optional[Any] = None


class AddedIn(_Strict):
    service_id: str = Field(..., max_length=60)
    qty: int = Field(..., ge=1, le=200)
    ironing: bool = True
    starch: str = Field("none", max_length=10)


class ItemsIn(_Strict):
    lines: List[LineIn] = Field(default_factory=list, max_length=200)
    added: List[AddedIn] = Field(default_factory=list, max_length=100)


class StatusIn(_Strict):
    status: str = Field(..., max_length=20)


class PaymentIn(_Strict):
    paid: bool
    method: Optional[str] = Field(None, max_length=20)


def _order(db, org: dict, order_id: str, change=None):
    """Make a change (if any), then answer with the order as it now is."""
    def run():
        if change:
            change()
        return board.detail(db, org["org_id"], order_id, str(settings.FRONTEND_URL))
    return _run(db, org, run)


@router.get("/laundry/orders")
def get_orders(view: str = "open", db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: board.board(db, org["org_id"], "done" if view == "done" else "open"))


@router.get("/laundry/orders/{order_id}")
def get_order(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _order(db, org, str(order_id))


class NewItemIn(_Strict):
    service_id: str = Field(..., max_length=60)
    qty: int = Field(..., ge=1, le=200)
    ironing: bool = True
    starch: str = Field("none", max_length=10)


class NewOrderIn(_Strict):
    client_key: str = Field(..., max_length=64)
    source: str = Field(..., max_length=10)
    name: str = Field(..., max_length=120)
    phone: str = Field(..., max_length=40)
    address: str = Field(..., max_length=300)
    area: Optional[str] = Field(None, max_length=80)
    speed: str = Field("regular", max_length=20)
    pickup_date: str = Field(..., max_length=10)
    pickup_slot: Optional[str] = Field(None, max_length=40)
    items: List[NewItemIn] = Field(default_factory=list, max_length=100)


@router.get("/laundry/customer")
def get_customer(phone: str = Query(..., max_length=40), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: ordering.lookup(db, org["org_id"], phone))


@router.post("/laundry/orders")
def post_order(body: NewOrderIn, background: BackgroundTasks, db=Depends(get_supabase), org=Depends(get_current_org)):
    def create():
        made = ordering.create_by_staff(db, org["org_id"], body.model_dump(), org.get("id"))
        if made["new"]:
            background.add_task(messages.send, db, org["org_id"], made["id"], "received")
        return board.detail(db, org["org_id"], made["id"], str(settings.FRONTEND_URL))
    return _run(db, org, create)


@router.put("/laundry/orders/{order_id}/items")
def put_items(order_id: UUID, body: ItemsIn, background: BackgroundTasks, db=Depends(get_supabase),
              org=Depends(get_current_org)):
    changes = [x.model_dump(exclude_unset=True) for x in body.lines]
    added = [x.model_dump() for x in body.added]

    def change():
        board.save_items(db, org["org_id"], str(order_id), changes, added)
        # counted after "Picked up": the total can go out now (send() goes only once, and only at that step)
        if board.is_picked_up(db, org["org_id"], str(order_id)):
            background.add_task(messages.send, db, org["org_id"], str(order_id), "picked_up")
    return _order(db, org, str(order_id), change)


@router.put("/laundry/orders/{order_id}/status")
def put_status(order_id: UUID, body: StatusIn, background: BackgroundTasks, db=Depends(get_supabase),
               org=Depends(get_current_org)):
    def change():
        board.set_status(db, org["org_id"], str(order_id), body.status, org.get("id"))
        key = messages.BY_STATUS.get(body.status)
        if key:
            background.add_task(messages.send, db, org["org_id"], str(order_id), key)
    return _order(db, org, str(order_id), change)


class DiscountIn(_Strict):
    type: Optional[str] = Field(None, max_length=10)        # empty removes it
    value: Optional[Any] = None
    reason: Optional[str] = Field(None, max_length=200)


class PromoIn(_Strict):
    code: str = Field(..., max_length=30)
    kind: str = Field(..., max_length=10)
    value: Optional[Any] = None
    ends_on: Optional[str] = Field(None, max_length=10)
    is_active: bool = True


class DiscountsIn(_Strict):
    promos: List[PromoIn] = Field(default_factory=list, max_length=60)
    first_order_on: bool = False
    first_order_percent: Optional[Any] = None
    bulk_on: bool = False
    bulk_min: Optional[Any] = None
    bulk_percent: Optional[Any] = None
    reward_on: Optional[bool] = None
    reward_every: Optional[Any] = None
    reward_percent: Optional[Any] = None
    reward_cap: Optional[Any] = None


class PaymentsIn(_Strict):
    bank_name: Optional[str] = Field(None, max_length=80)
    bank_account_name: Optional[str] = Field(None, max_length=100)
    bank_account_number: Optional[str] = Field(None, max_length=20)
    messages: List[str] = Field(default_factory=list, max_length=10)


@router.put("/laundry/orders/{order_id}/discount")
def put_discount(order_id: UUID, body: DiscountIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _order(db, org, str(order_id), lambda: discounts.set_staff(
        db, org["org_id"], str(order_id), body.type, body.value, body.reason, org.get("id")))


@router.get("/laundry/discounts")
def get_discounts(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: discounts.get(db, org["org_id"]))


@router.put("/laundry/discounts")
def put_discounts(body: DiscountsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: discounts.save(db, org["org_id"], body.model_dump()))


@router.get("/laundry/payments")
def get_payments(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: messages.get(db, org["org_id"]))


@router.put("/laundry/payments")
def put_payments(body: PaymentsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: messages.save(db, org["org_id"], body.model_dump()))


@router.post("/laundry/payments/templates")
def post_templates(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: messages.submit(db, org["org_id"], org.get("id")))


@router.get("/laundry/reports")
def get_reports(period: str = "month", start: Optional[str] = Query(None, alias="from"), to: Optional[str] = None,
                db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(db, org, lambda: reports.report(db, org["org_id"], period, start, to))


@router.put("/laundry/orders/{order_id}/payment")
def put_payment(order_id: UUID, body: PaymentIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _order(db, org, str(order_id), lambda: board.set_payment(db, org["org_id"], str(order_id), body.paid, body.method))
