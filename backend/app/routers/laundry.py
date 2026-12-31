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
  PUT  /laundry/orders/{id}/items     confirm the count, price 'quote' items, add items
  PUT  /laundry/orders/{id}/status    move it one step, undo a step, or cancel
  PUT  /laundry/orders/{id}/payment   mark paid, or undo
"""
from __future__ import annotations

import base64
import io
from typing import Any, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_service as hosp
from app.services import inventory_service as stock
from app.services import laundry_admin_service as board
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


@router.put("/laundry/orders/{order_id}/items")
def put_items(order_id: UUID, body: ItemsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    changes = [x.model_dump(exclude_unset=True) for x in body.lines]
    added = [x.model_dump() for x in body.added]
    return _order(db, org, str(order_id), lambda: board.save_items(db, org["org_id"], str(order_id), changes, added))


@router.put("/laundry/orders/{order_id}/status")
def put_status(order_id: UUID, body: StatusIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _order(db, org, str(order_id), lambda: board.set_status(db, org["org_id"], str(order_id), body.status, org.get("id")))


@router.put("/laundry/orders/{order_id}/payment")
def put_payment(order_id: UUID, body: PaymentIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _order(db, org, str(order_id), lambda: board.set_payment(db, org["org_id"], str(order_id), body.paid, body.method))
