"""
HOSP-9c - the hotel info page and the short list of guest calls (waiter, bill, reception) for staff.

  GET /hospitality/properties/{id}/hotel-info           manager: the info guests see on their room page
  PUT /hospitality/properties/{id}/hotel-info           manager: save it
  GET /hospitality/properties/{id}/guest-calls?scope=restaurant|reception     open calls (restaurant: waiter and bill; reception: from rooms)
  POST /hospitality/guest-calls/{id}/done               mark a call handled

Who: managers and front desk handle reception calls; managers, front desk and the restaurant team (orders permission) handle waiter calls. Plan feature: hospitality.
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
from app.routers.hospitality_orders import can_order
from app.routers.hospitality_reservations import _org_id, _user_id, can_front_desk
from app.services import hospitality_guest_calls as gc
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NoteIn(_Strict):
    title: str = Field(..., max_length=40)
    text: str = Field(..., max_length=300)


class InfoIn(_Strict):
    reception_phone: Optional[str] = Field(None, max_length=20)
    wifi_name: Optional[str] = Field(None, max_length=60)
    wifi_password: Optional[str] = Field(None, max_length=60)
    checkout_time: Optional[str] = Field(None, max_length=40)
    items: list[NoteIn] = Field(default_factory=list, max_length=12)


def _can(org: dict, scope: str) -> bool:
    return (hosp.can_manage(org) or can_front_desk(org)) if scope == "reception" else (hosp.can_manage(org) or can_order(org) or can_front_desk(org))


@router.get("/hospitality/properties/{property_id}/hotel-info")
def get_info(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=gc.get_info(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.put("/hospitality/properties/{property_id}/hotel-info")
def save_info(property_id: UUID, body: InfoIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=gc.save_info(db, _org_id(org), property_id, body.model_dump()))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/guest-calls")
def list_calls(property_id: UUID, scope: Literal["restaurant", "reception"] = Query("restaurant"), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not _can(org, scope):
        return _deny()
    try:
        return ok(data=gc.list_calls(db, _org_id(org), property_id, scope))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/guest-calls/{call_id}/done")
def call_done(call_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        row = gc.mine(db, _org_id(org), call_id)
        if not _can(org, "reception" if row["kind"] == "reception" else "restaurant"):
            return _deny()
        return ok(data=gc.finish(db, _org_id(org), _user_id(org), call_id))
    except hosp.HospError as e:
        return _fail(e)
