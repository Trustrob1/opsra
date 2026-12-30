"""
HOSP-9d - tab badges, sound alerts and the Order history list for Restaurant & Bar.

  GET /hospitality/properties/{id}/pending         counts of what is waiting, only for the parts the signed-in person can act on
  GET /hospitality/properties/{id}/live-orders?place=all|kitchen|bar&point_id=   LIVE-1 / KITCHEN-MERGE-1: the Kitchen & bar board, orders not served yet with stage, wait and items (point_id: one own station, or "main")
  GET /hospitality/properties/{id}/order-history?status=all|open|fulfilled|cancelled&days=7&q=    every order in the last days, with who handled it

Who: pending - any hospitality staff (each count is hidden from people who cannot act on it); history - managers, front desk and cashiers (can_order).
"""
from __future__ import annotations

from datetime import date
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_housekeeping import can_clean
from app.routers.hospitality_orders import can_cook, can_kitchen, can_money, can_order
from app.routers.hospitality_reservations import _org_id, can_front_desk
from app.services import hospitality_activity_service as act
from app.services import hospitality_service as hosp
from app.services import live_orders_service as live
from app.services import order_pages_service as pages
from app.services import plan_gate_service as plan_gate
from app.services import sales_points_service as sp

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


@router.get("/hospitality/properties/{property_id}/pending")
def pending(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=act.pending(db, _org_id(org), property_id, orders_on=can_money(org), calls_on=can_order(org), kitchen_on=can_cook(org),
                                   desk_on=hosp.can_manage(org) or can_front_desk(org), hk_on=can_clean(org), acc=sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/order-history")
def order_history(property_id: UUID, status: Literal["all", "open", "fulfilled", "paid", "room", "cancelled"] = Query("all"), days: int = Query(7, ge=0, le=3650),
                  page: Optional[int] = Query(None, ge=1), page_size: int = Query(25, ge=1, le=100), point_id: Optional[UUID] = Query(None), export: bool = Query(False),
                  q: Optional[str] = Query(None, max_length=60), via: Optional[Literal["elsewhere"]] = Query(None),
                  date_from: Optional[date] = Query(None), date_to: Optional[date] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_money(org):
        return _deny()
    try:
        if page is not None or export:                             # POS-2: a page at a time, with totals over everything that matches
            return ok(data=pages.history_page(db, _org_id(org), property_id, sp.access(db, org, property_id), status, days, point_id, q or "", page or 1, page_size, export, via, date_from, date_to))
        if not 1 <= days <= 90:                                    # the whole list at once only covers up to 90 days
            return _fail(hosp.HospError("VALIDATION_ERROR", "Choose 1 to 90 days.", 422))
        return ok(data=act.history(db, _org_id(org), property_id, status, days, q or "", sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/live-orders")
def live_orders(property_id: UUID, place: Literal["all", "kitchen", "bar"] = Query("all"), point_id: Optional[str] = Query(None, max_length=40), db=Depends(get_supabase), org=Depends(get_current_org)):
    """LIVE-1: every order not served yet, with its stage and wait. Anyone who may look at an order (kitchen, bar, cashiers, front desk, waiters, managers)."""
    if not can_kitchen(org):
        return _deny()
    try:
        return ok(data=live.live(db, _org_id(org), property_id, place, sp.access(db, org, property_id), None, point_id))
    except hosp.HospError as e:
        return _fail(e)
