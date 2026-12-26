"""
app/routers/hospitality.py
--------------------------
HOSP-1 - hospitality foundation. Staff routes, prefix /api/v1. Plan feature: `hospitality` (whole router).
Reads: any signed-in staff member. Writes: owner, operations manager, admin, or a role with manage_property_settings.

  GET    /hospitality/overview                      vertical, whether you can manage, property count, onboarding state
  GET    /hospitality/properties                    PROPERTIES
  POST   /hospitality/properties                    (manage)
  PATCH  /hospitality/properties/{id}               (manage)
  GET    /hospitality/properties/{id}/settings
  PUT    /hospitality/properties/{id}/settings      (manage)
  GET    /hospitality/properties/{id}/unit-types
  POST   /hospitality/properties/{id}/unit-types    (manage)
  PATCH  /hospitality/unit-types/{id}               (manage)
  GET    /hospitality/unit-types/{id}/rates         special rates
  POST   /hospitality/unit-types/{id}/rates         (manage)
  DELETE /hospitality/rates/{id}                    (manage)
  GET    /hospitality/properties/{id}/units
  POST   /hospitality/properties/{id}/units         (manage) add rooms of one type, by run or by floor
  PATCH  /hospitality/units/{id}                    (manage)
  GET    /hospitality/onboarding
  PUT    /hospitality/onboarding                    (manage) save progress
  POST   /hospitality/onboarding/apply              (manage) create what the answers describe; safe to repeat

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_board_service as board
from app.services import hospitality_dashboard_service as dash
from app.services import hospitality_report_service as hreport
from app.services import branch_access
from app.services import branch_overview_service as branch_overview
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate

logger = logging.getLogger(__name__)
router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PropertyIn(_Strict):
    name: Optional[str] = Field(None, max_length=120)
    kind: Optional[Literal["hotel", "shortlet"]] = None
    address: Optional[str] = Field(None, max_length=300)
    city: Optional[str] = Field(None, max_length=80)
    phone: Optional[str] = Field(None, max_length=40)
    email: Optional[str] = Field(None, max_length=200)
    timezone: Optional[str] = Field(None, max_length=60)
    is_active: Optional[bool] = None
    total_rooms: Optional[int] = Field(None, ge=0, le=hosp.MAX_TOTAL_ROOMS)   # ROOMS-FLOW-1
    floors: Optional[List[str]] = Field(None, max_length=hosp.MAX_FLOORS)


class SupplyLine(_Strict):
    product_id: UUID
    variant: Optional[str] = Field(None, max_length=60)
    quantity: int = Field(..., ge=1, le=1000)


class ChargeLine(_Strict):
    name: str = Field(..., max_length=40)
    percent: float = Field(..., ge=0, le=100)
    applies_to: Literal["room", "food", "drinks", "all"] = "all"
    inclusive: bool = False


class SettingsIn(_Strict):
    check_in_time: Optional[str] = Field(None, max_length=5)
    check_out_time: Optional[str] = Field(None, max_length=5)
    currency: Optional[str] = Field(None, max_length=3)
    charge_lines: Optional[List[ChargeLine]] = Field(None, max_length=10)
    deposit_required: Optional[bool] = None
    deposit_type: Optional[Literal["percent", "fixed", "first_night"]] = None
    deposit_value: Optional[int] = Field(None, ge=0, le=100_000_000_000)
    cancel_cutoff_hours: Optional[int] = Field(None, ge=0, le=720)
    refund_rule: Optional[Literal["full_before_cutoff", "deposit_kept", "no_refund"]] = None
    same_day_online: Optional[Literal["off", "ready_by_arrival", "always"]] = None
    stock_deduct_on: Optional[Dict[str, Literal["sent", "paid"]]] = None
    id_details_enabled: Optional[bool] = None
    hk_requires_inspection: Optional[bool] = None
    hk_stock_location_id: Optional[UUID] = None
    kitchen_stock_location_id: Optional[UUID] = None
    bar_stock_location_id: Optional[UUID] = None
    store_stock_location_id: Optional[UUID] = None
    stayover_enabled: Optional[bool] = None                          # STAYOVER-1
    stayover_every_days: Optional[int] = Field(None, ge=1, le=7)
    stayover_time: Optional[str] = Field(None, pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    late_minutes_kitchen: Optional[int] = Field(None, ge=1, le=240)   # LIVE-1
    late_minutes_bar: Optional[int] = Field(None, ge=1, le=240)
    hk_default_supplies: Optional[List[SupplyLine]] = Field(None, max_length=30)
    id_photo_enabled: Optional[bool] = None
    id_photo_retention_days: Optional[int] = Field(None, ge=1, le=3650)
    staff_discount_limit_pct: Optional[float] = Field(None, ge=0, le=100)
    kitchen_screen: Optional[bool] = None
    hk_block_checkin: Optional[bool] = None
    payment_message_template: Optional[str] = Field(None, max_length=1000)


class UnitTypeIn(_Strict):
    name: Optional[str] = Field(None, max_length=80)
    description: Optional[str] = Field(None, max_length=2000)
    max_guests: Optional[int] = Field(None, ge=1, le=50)
    base_rate_kobo: Optional[int] = Field(None, ge=0, le=100_000_000_000)
    is_active: Optional[bool] = None


class RateIn(_Strict):
    label: Optional[str] = Field(None, max_length=80)
    start_date: str = Field(..., max_length=10)
    end_date: str = Field(..., max_length=10)
    rate_kobo: int = Field(..., ge=0, le=100_000_000_000)


class UnitsIn(_Strict):
    unit_type_id: UUID
    prefix: Optional[str] = Field(None, max_length=10)
    start: int = Field(1, ge=0, le=99999)
    count: int = Field(0, ge=0, le=hosp.MAX_UNITS_PER_CALL)
    floors: int = Field(0, ge=0, le=99)
    per_floor: int = Field(0, ge=0, le=99)
    floor: Optional[str] = Field(None, max_length=20)
    names: Optional[List[str]] = Field(None, max_length=hosp.MAX_UNITS_PER_CALL)   # ROOMS-FLOW-1: typed room names instead of numbering


class UnitPatch(_Strict):
    number: Optional[str] = Field(None, max_length=hosp.MAX_ROOM_NAME)
    unit_type_id: Optional[UUID] = None
    floor: Optional[str] = Field(None, max_length=20)
    is_active: Optional[bool] = None


class OnboardingIn(_Strict):
    step: int = Field(..., ge=1, le=hosp.STEPS)
    answers: Dict[str, Any] = Field(default_factory=dict)


def _fail(e: hosp.HospError) -> JSONResponse:
    return JSONResponse(status_code=e.status, content={
        "success": False, "data": None, "error": {"code": e.code, "message": e.message, "field": e.field}})


def _deny() -> JSONResponse:
    return JSONResponse(status_code=403, content={
        "success": False, "data": None,
        "error": {"code": "FORBIDDEN", "message": "Only the owner, an admin or a manager can change this.", "field": None}})


def _org_id(org: dict) -> str:
    return org["org_id"]


def _dump(model: BaseModel) -> dict:
    return model.model_dump(exclude_unset=True)


def _point_only(db, org) -> bool:
    """SALES-LOGIN-1: a cashier limited to one sales point's screens. Never fails the overview."""
    try:
        from app.services import sales_points_service as _sp
        return bool(_sp.is_point_only(db, org))
    except Exception:
        return False


@router.get("/hospitality/overview")
def overview(db=Depends(get_supabase), org=Depends(get_current_org)):
    org_id = _org_id(org)
    try:
        props = branch_access.only(org, hosp.list_properties(db, org_id))
        return ok(data={"vertical": hosp.get_vertical(db, org_id), "can_manage": hosp.can_manage(org),
                        "properties": len(props), "onboarding": hosp.get_onboarding(db, org_id), "point_only": _point_only(db, org),
                        "limited": bool(org.get("branch_ids"))})
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/branches/overview")
def branches_overview(db=Depends(get_supabase), org=Depends(get_current_org)):
    """BRANCHES-4a: today at every branch this manager works at, side by side."""
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=branch_overview.overview(db, _org_id(org), branch_access.only(org, hosp.list_properties(db, _org_id(org)))))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties")
def list_properties(db=Depends(get_supabase), org=Depends(get_current_org)):
    return ok(data=branch_access.only(org, hosp.list_properties(db, _org_id(org))))


@router.post("/hospitality/properties")
def create_property(body: PropertyIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.create_property(db, _org_id(org), _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/properties/{property_id}")
def update_property(property_id: UUID, body: PropertyIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.update_property(db, _org_id(org), property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/settings")
def get_settings(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.hotel_staff(org):
        return _deny()
    try:
        return ok(data=hosp.get_settings(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.put("/hospitality/properties/{property_id}/settings")
def put_settings(property_id: UUID, body: SettingsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.update_settings(db, _org_id(org), property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/unit-types")
def list_unit_types(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=hosp.list_unit_types(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/unit-types")
def create_unit_type(property_id: UUID, body: UnitTypeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.create_unit_type(db, _org_id(org), property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/unit-types/{type_id}")
def update_unit_type(type_id: UUID, body: UnitTypeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.update_unit_type(db, _org_id(org), type_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/unit-types/{type_id}/rates")
def list_rates(type_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=hosp.list_rate_overrides(db, _org_id(org), type_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/unit-types/{type_id}/rates")
def add_rate(type_id: UUID, body: RateIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.add_rate_override(db, _org_id(org), type_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.delete("/hospitality/rates/{rate_id}")
def delete_rate(rate_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        hosp.delete_rate_override(db, _org_id(org), rate_id)
        return ok(data={"deleted": True})
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/units")
def list_units(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.hotel_staff(org):
        return _deny()
    try:
        return ok(data=hosp.list_units(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/units")
def create_units(property_id: UUID, body: UnitsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    data = _dump(body)
    type_id = data.pop("unit_type_id")
    try:
        return ok(data=hosp.create_units(db, _org_id(org), property_id, type_id, data))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/units/{unit_id}")
def update_unit(unit_id: UUID, body: UnitPatch, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.update_unit(db, _org_id(org), unit_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/onboarding")
def get_onboarding(db=Depends(get_supabase), org=Depends(get_current_org)):
    return ok(data=hosp.get_onboarding(db, _org_id(org)))


@router.put("/hospitality/onboarding")
def save_onboarding(body: OnboardingIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.save_onboarding(db, _org_id(org), body.step, body.answers))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/onboarding/apply")
def apply_onboarding(db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=hosp.apply_onboarding(db, _org_id(org)))
    except hosp.HospError as e:
        return _fail(e)


# ── HOSP-7b: the dashboard (money only for managers) ─────────────────────────────────────────────
@router.get("/hospitality/properties/{property_id}/dashboard")
def property_dashboard(property_id: UUID, day: Optional[date] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.hotel_staff(org):
        return _deny()
    try:
        return ok(data=dash.dashboard(db, _org_id(org), property_id, day, hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


# ── HOSP-8a: the room board and in-house list ────────────────────────────────────────────────────
@router.get("/hospitality/properties/{property_id}/board")
def property_board(property_id: UUID, day: Optional[date] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.hotel_staff(org):
        return _deny()
    try:
        return ok(data=board.board(db, _org_id(org), property_id, day))
    except hosp.HospError as e:
        return _fail(e)


# ── HOSP-7c: the hotel report (managers only): JSON for the screen, PDF to download, and "email me this report" ──
class ReportEmailIn(_Strict):
    start: Optional[date] = None
    end: Optional[date] = None


@router.get("/hospitality/properties/{property_id}/report")
def property_report(property_id: UUID, start: Optional[date] = Query(None), end: Optional[date] = Query(None),
                    format: Literal["json", "pdf"] = Query("json"), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        data = hreport.report(db, _org_id(org), property_id, start, end)
        if format == "pdf":
            from app.services import invoice_service as inv
            body, name = hreport.hotel_pdf(data, inv.get_settings(db, _org_id(org)))
            if not body:
                return _fail(hosp.HospError("INTEGRATION_ERROR", "The PDF could not be made. Please try again.", 503))
            return Response(content=body, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})
        return ok(data=data)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/report/email")
def property_report_email(property_id: UUID, body: ReportEmailIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data={"sent_to": hreport.email(db, _org_id(org), property_id, body.start, body.end)})
    except hosp.HospError as e:
        return _fail(e)
