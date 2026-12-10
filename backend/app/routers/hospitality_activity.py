"""
HOSP-9d - tab badges, sound alerts and the Order history list for Restaurant & Bar.

  GET /hospitality/properties/{id}/pending         counts of what is waiting, only for the parts the signed-in person can act on
  GET /hospitality/properties/{id}/order-history?status=all|open|fulfilled|cancelled&days=7&q=    every order in the last days, with who handled it

Who: pending - any hospitality staff (each count is hidden from people who cannot act on it); history - managers, front desk and cashiers (can_order).
"""
from __future__ import annotations

from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_housekeeping import can_clean
from app.routers.hospitality_orders import can_kitchen, can_order
from app.routers.hospitality_reservations import _org_id, can_front_desk
from app.services import hospitality_activity_service as act
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import sales_points_service as sp

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


@router.get("/hospitality/properties/{property_id}/pending")
def pending(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=act.pending(db, _org_id(org), property_id, orders_on=can_order(org), kitchen_on=can_kitchen(org),
                                   desk_on=hosp.can_manage(org) or can_front_desk(org), hk_on=can_clean(org), acc=sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/order-history")
def order_history(property_id: UUID, status: Literal["all", "open", "fulfilled", "cancelled"] = Query("all"), days: int = Query(7, ge=1, le=90),
                  q: Optional[str] = Query(None, max_length=60), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        return ok(data=act.history(db, _org_id(org), property_id, status, days, q or "", sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)
