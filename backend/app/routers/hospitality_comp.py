"""
app/routers/hospitality_comp.py
-------------------------------
REPORTS-4a - complimentary food, drinks and room nights. Prefix /api/v1. Plan feature `hospitality`.

  POST /hospitality/orders/{id}/complimentary            {line_ids, reason_type, note?}   order takers and cashiers
  GET  /hospitality/orders/{id}/complimentary            the lines waiting for a manager
  GET  /hospitality/reservations/{id}/complimentary      each night: price, free or waiting      front desk
  POST /hospitality/reservations/{id}/complimentary      {dates, reason_type, note?}             front desk
  GET  /hospitality/properties/{id}/complimentary        what is waiting                         manager
  POST /hospitality/complimentary/{id}/decide            {approve, note?}                        manager

A manager's own request is given at once; anyone else's waits for a manager.
S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_orders import _guard, can_money, can_order
from app.routers.hospitality_reservations import _org_id, _user_id, can_front_desk
from app.services import comp_service as comp
from app.services import hospitality_service as hosp
from app.services import order_discount_service as od
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])
Reason = Literal["guest_complaint", "management_guest", "staff_meal", "staff", "promotion", "other"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OrderCompIn(_Strict):
    line_ids: List[UUID] = Field(..., min_length=1, max_length=60)
    reason_type: Reason
    note: Optional[str] = Field(None, max_length=200)


class OrderDiscountIn(_Strict):
    percent: Optional[float] = Field(None, gt=0, lt=100)
    amount_kobo: Optional[int] = Field(None, gt=0, le=100_000_000_000)
    reason: str = Field(..., min_length=3, max_length=200)


class RoomCompIn(_Strict):
    dates: List[str] = Field(..., min_length=1, max_length=92)
    reason_type: Reason
    note: Optional[str] = Field(None, max_length=200)


class DecideIn(_Strict):
    approve: bool
    note: Optional[str] = Field(None, max_length=200)


def _run(fn):
    try:
        return ok(data=fn())
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/orders/{order_id}/complimentary")
def post_order_comp(order_id: UUID, body: OrderCompIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()

    def go():
        _guard(db, org, order_id)
        return comp.request_order(db, _org_id(org), _user_id(org), order_id, [str(i) for i in body.line_ids], body.reason_type,
                                  body.note, hosp.can_manage(org))
    return _run(go)


@router.get("/hospitality/orders/{order_id}/complimentary")
def get_order_comp(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not (can_order(org) or can_money(org)):
        return _deny()

    def go():
        _guard(db, org, order_id)
        return {"waiting": comp.waiting_for_order(db, _org_id(org), order_id), "manager": hosp.can_manage(org)}
    return _run(go)


@router.post("/hospitality/orders/{order_id}/discount")
def post_order_discount(order_id: UUID, body: OrderDiscountIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not (can_order(org) or can_money(org)):
        return _deny()

    def go():
        _guard(db, org, order_id)
        return od.set_discount(db, _org_id(org), _user_id(org), order_id, body.model_dump(), hosp.can_manage(org))
    return _run(go)


@router.delete("/hospitality/orders/{order_id}/discount")
def delete_order_discount(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not (can_order(org) or can_money(org)):
        return _deny()

    def go():
        _guard(db, org, order_id)
        return od.remove_discount(db, _org_id(org), _user_id(org), order_id)
    return _run(go)


@router.get("/hospitality/reservations/{reservation_id}/complimentary")
def get_room_comp(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    return _run(lambda: {**comp.free_nights(db, _org_id(org), reservation_id), "manager": hosp.can_manage(org)})


@router.post("/hospitality/reservations/{reservation_id}/complimentary")
def post_room_comp(reservation_id: UUID, body: RoomCompIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    return _run(lambda: comp.request_room(db, _org_id(org), _user_id(org), reservation_id, body.dates, body.reason_type,
                                          body.note, hosp.can_manage(org)))


@router.get("/hospitality/properties/{property_id}/complimentary")
def get_pending(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    return _run(lambda: comp.list_pending(db, _org_id(org), property_id))


@router.post("/hospitality/complimentary/{request_id}/decide")
def post_decide(request_id: UUID, body: DecideIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    return _run(lambda: comp.decide(db, _org_id(org), _user_id(org), request_id, body.approve, body.note))
