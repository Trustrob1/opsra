"""
app/routers/hospitality_short_stay.py
-------------------------------------
SHORT-STAY-1 - rooms sold by the hour. Staff routes, prefix /api/v1. Plan feature: `hospitality` (whole router).
Setting up (settings, plans, prices): managers. Vacant rooms, selling and adding time: front desk or a manager.
Check-in, check-out, move, cancel and the bill use the ordinary reservation routes.

  GET  /hospitality/properties/{id}/short-stay                     settings, plans and prices
  PUT  /hospitality/properties/{id}/short-stay/settings            (manager)
  POST /hospitality/properties/{id}/short-stay/plans               (manager)
  PATCH|DELETE /hospitality/short-stay/plans/{plan_id}             (manager)
  PUT  /hospitality/short-stay/plans/{plan_id}/prices              (manager) replaces the plan's prices
  GET  /hospitality/properties/{id}/short-stay/availability?plan_id=&hours=&date=&start_time=
  POST /hospitality/properties/{id}/short-stay/bookings
  POST /hospitality/reservations/{id}/add-time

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
from app.routers.hospitality_reservations import can_front_desk
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import short_stay_service as ss

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])
_MAX_KOBO = 100_000_000_000


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SettingsIn(_Strict):
    short_stay_enabled: Optional[bool] = None
    ss_extra_hour_kobo: Optional[int] = Field(None, ge=0, le=_MAX_KOBO)
    ss_rounding: Optional[Literal["hour", "half"]] = None
    ss_grace_minutes: Optional[int] = Field(None, ge=0, le=120)
    ss_gap_minutes: Optional[int] = Field(None, ge=0, le=240)
    ss_open_time: Optional[str] = Field(None, max_length=5)
    ss_close_time: Optional[str] = Field(None, max_length=5)
    ss_days: Optional[List[int]] = Field(None, max_length=7)
    ss_require_id: Optional[bool] = None


class PlanIn(_Strict):
    name: str = Field(..., max_length=60)
    mode: Literal["fixed", "per_hour"] = "fixed"
    hours: Optional[int] = Field(None, ge=1, le=23)
    min_hours: Optional[int] = Field(None, ge=1, le=23)
    max_hours: Optional[int] = Field(None, ge=1, le=23)
    deposit_kobo: int = Field(0, ge=0, le=_MAX_KOBO)


class PlanPatch(_Strict):
    name: Optional[str] = Field(None, max_length=60)
    mode: Optional[Literal["fixed", "per_hour"]] = None
    hours: Optional[int] = Field(None, ge=1, le=23)
    min_hours: Optional[int] = Field(None, ge=1, le=23)
    max_hours: Optional[int] = Field(None, ge=1, le=23)
    deposit_kobo: Optional[int] = Field(None, ge=0, le=_MAX_KOBO)


class PriceRow(_Strict):
    unit_type_id: Optional[UUID] = None
    unit_id: Optional[UUID] = None
    price_kobo: int = Field(..., ge=0, le=_MAX_KOBO)


class PricesIn(_Strict):
    prices: List[PriceRow] = Field(..., max_length=600)


class CautionPayIn(_Strict):                                        # CAUTION-1
    method: str = Field(..., max_length=20)
    payment_account_id: Optional[UUID] = None
    reference: Optional[str] = Field(None, max_length=200)


class SellIn(_Strict):
    plan_id: UUID
    unit_id: Optional[UUID] = None
    hours: Optional[int] = Field(None, ge=1, le=23)
    date: Optional[str] = Field(None, max_length=10)
    start_time: Optional[str] = Field(None, max_length=5)
    guest_name: Optional[str] = Field(None, max_length=120)
    guest_phone: Optional[str] = Field(None, max_length=40)
    guest_email: Optional[str] = Field(None, max_length=200)
    adults: int = Field(1, ge=1, le=50)
    source: Literal["walk_in", "staff", "phone", "whatsapp"] = "walk_in"
    notes: Optional[str] = Field(None, max_length=2000)
    check_in_now: bool = False
    id_type: Optional[str] = Field(None, max_length=40)
    id_number: Optional[str] = Field(None, max_length=60)
    override_reason: Optional[str] = Field(None, max_length=300)
    caution: Optional[CautionPayIn] = None


class CopyIn(_Strict):
    to_property_id: UUID


class AddTimeIn(_Strict):
    hours: int = Field(..., ge=1, le=23)


def _run(allowed: bool, job):
    if not allowed:
        return _deny()
    try:
        return ok(data=job())
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/short-stay")
def overview(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ss.overview(db, org["org_id"], property_id))


@router.put("/hospitality/properties/{property_id}/short-stay/settings")
def save_settings(property_id: UUID, body: SettingsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: ss.save_settings(db, org["org_id"], property_id, body.model_dump(exclude_unset=True)))


@router.post("/hospitality/properties/{property_id}/short-stay/copy")
def copy_to(property_id: UUID, body: CopyIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: ss.copy_to(db, org["org_id"], property_id, body.to_property_id))


@router.post("/hospitality/properties/{property_id}/short-stay/plans")
def create_plan(property_id: UUID, body: PlanIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: ss.create_plan(db, org["org_id"], property_id, body.model_dump()))


@router.patch("/hospitality/short-stay/plans/{plan_id}")
def update_plan(plan_id: UUID, body: PlanPatch, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: ss.update_plan(db, org["org_id"], plan_id, body.model_dump(exclude_unset=True)))


@router.delete("/hospitality/short-stay/plans/{plan_id}")
def remove_plan(plan_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: ss.remove_plan(db, org["org_id"], plan_id))


@router.put("/hospitality/short-stay/plans/{plan_id}/prices")
def set_prices(plan_id: UUID, body: PricesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: ss.set_prices(db, org["org_id"], plan_id, [p.model_dump(mode="json") for p in body.prices]))


@router.get("/hospitality/properties/{property_id}/short-stay/availability")
def availability(property_id: UUID, plan_id: UUID, hours: Optional[int] = Query(None, ge=1, le=23),
                 date: Optional[str] = Query(None, max_length=10), start_time: Optional[str] = Query(None, max_length=5),
                 db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ss.availability(db, org["org_id"], property_id, plan_id, hours, date, start_time))


@router.post("/hospitality/properties/{property_id}/short-stay/bookings")
def sell(property_id: UUID, body: SellIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ss.create(db, org["org_id"], org.get("id"), property_id, body.model_dump(mode="json"),
                                                       is_manager=hosp.can_manage(org)))


@router.post("/hospitality/reservations/{reservation_id}/add-time")
def add_time(reservation_id: UUID, body: AddTimeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ss.add_time(db, org["org_id"], org.get("id"), reservation_id, body.hours))


@router.get("/hospitality/properties/{property_id}/short-stay/today")
def today_view(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ss.today_view(db, org["org_id"], property_id))
