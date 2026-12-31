"""
app/routers/public_laundry.py
-----------------------------
LAUNDRY-2 - a laundry's booking page and the customer's order page. No login. Prefix /api/v1.

  GET  /public/laundry/{slug}               the booking page (contacts only while it is switched off)
  POST /public/laundry/{slug}/orders        place an order
  GET  /public/laundry/order/{token}        the order page (the long token is the only key)
  POST /public/laundry/{slug}/promo         check a promo code (LAUNDRY-4)

Strict request models (extra=forbid), a hidden "website" field catches simple bots, rate limited per IP (hashed).
"""
from __future__ import annotations

import logging
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.models.common import ok
from app.services import laundry_discount_service as discounts
from app.services import laundry_message_service as messages
from app.services import laundry_order_service as orders
from app.services.laundry_service import LaundryError

logger = logging.getLogger(__name__)
router = APIRouter()


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ItemIn(_Strict):
    service_id: str = Field(..., max_length=60)
    qty: int = Field(..., ge=1, le=orders.MAX_QTY)
    ironing: bool = True
    starch: str = Field("none", max_length=10)
    note: Optional[str] = Field(None, max_length=200)


class OrderIn(_Strict):
    client_key: str = Field(..., max_length=64)
    items: List[ItemIn] = Field(..., min_length=1, max_length=100)
    speed: str = Field("regular", max_length=20)
    pickup_date: Optional[str] = Field(None, max_length=10)
    pickup_slot: Optional[str] = Field(None, max_length=40)
    visit_date: Optional[str] = Field(None, max_length=10)
    visit_slot: Optional[str] = Field(None, max_length=40)
    area: Optional[str] = Field(None, max_length=80)
    name: str = Field(..., max_length=120)
    phone: str = Field(..., max_length=40)
    address: str = Field(..., max_length=300)
    promo_code: Optional[str] = Field(None, max_length=30)
    website: Optional[str] = Field(None, max_length=200)      # honeypot


def _client_ip(request: Request) -> Optional[str]:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else None


def _limited(request: Request, bucket: str, limit: int, window: int) -> bool:
    try:
        from app.services import webchat_service as wc
        from app.services.site_capture_service import ip_hash
        return bool(wc.rate_limited(f"wash:{bucket}:{ip_hash(_client_ip(request))}", limit, window))
    except Exception as exc:  # S14 - a broken limiter never blocks the page
        logger.warning("public_laundry: rate limit check failed: %s", exc)
        return False


def _error(status: int, code: str, message: str, field: Optional[str] = None) -> JSONResponse:
    return JSONResponse(status_code=status, content={
        "success": False, "data": None, "error": {"code": code, "message": message, "field": field}})


def _run(fn):
    try:
        return ok(data=fn())
    except LaundryError as e:
        return _error(e.status, e.code, e.message, e.field)


_SLOW = ("RATE_LIMITED", "Too many requests. Please try again in a few minutes.")


@router.get("/public/laundry/order/{token}")
def order_page(token: str, request: Request, db=Depends(get_supabase)):
    if _limited(request, "track", 120, 600):
        return _error(429, *_SLOW)
    if not 32 <= len(token) <= 80:
        return _error(404, "NOT_FOUND", "We could not find that order.")
    return _run(lambda: orders.track(db, token))


@router.get("/public/laundry/{slug}")
def booking_page(slug: str, request: Request, db=Depends(get_supabase)):
    if _limited(request, "page", 200, 600):
        return _error(429, *_SLOW)
    return _run(lambda: orders.page(db, slug[:80]))


@router.post("/public/laundry/{slug}/orders", status_code=201)
def place_order(slug: str, body: OrderIn, request: Request, background: BackgroundTasks, db=Depends(get_supabase)):
    if body.website:                                           # a person never fills the hidden box
        return _error(422, "VALIDATION_ERROR", "Reload the page and try again.")
    if _limited(request, "order", 10, 3600):
        return _error(429, "RATE_LIMITED", "You have placed several orders. Please call us to add another.")

    def received(org_id, order_id):
        background.add_task(messages.send, db, org_id, order_id, "received")
    return _run(lambda: orders.place(db, slug[:80], body.model_dump(), received))


class PromoIn(_Strict):
    code: str = Field(..., max_length=30)


@router.post("/public/laundry/{slug}/promo")
def check_promo(slug: str, body: PromoIn, request: Request, db=Depends(get_supabase)):
    if _limited(request, "promo", 20, 600):
        return _error(429, *_SLOW)

    def check():
        settings, _biz = orders._by_slug(db, slug[:80])
        return discounts.find_promo(db, settings["org_id"], body.code)
    return _run(check)
