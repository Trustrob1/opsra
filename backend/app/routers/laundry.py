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
"""
from __future__ import annotations

import base64
import io
from typing import Any, List, Optional

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_service as hosp
from app.services import inventory_service as stock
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
        return _error(403, "FORBIDDEN", "Only the owner, an admin or a manager can see and change prices.")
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
