"""
app/routers/hospitality_housekeeping.py
---------------------------------------
HOSP-4a - housekeeping board, cleaning jobs and room problem reports. Staff routes, prefix /api/v1.
Plan feature: `hospitality` (whole router).

  Housekeeping staff (permission housekeeping), front desk (permission front_desk) and managers: see the board and
  problem reports, start / tick / finish a clean, report a problem.
  Front desk and managers: mark a room dirty.
  Supervisors (permission hk_supervisor) and managers: approve or send back an inspection, mark a room clean, take a
  room out of sale with a report, resolve a report.

  GET  /hospitality/properties/{id}/housekeeping           the board
  GET  /hospitality/properties/{id}/issues?status=
  POST /hospitality/units/{id}/dirty | start | finish | approve | reject | mark-clean
  POST /hospitality/units/{id}/checklist                   {index, done}
  POST /hospitality/units/{id}/issues                      {kind, title, details?, blocks_room?, back_on?}
  POST /hospitality/issues/{id}/resolve                    {note?}
  POST /hospitality/units/{id}/declined                    STAYOVER-1: the guest declined today's stay-over clean {note?}
  POST /hospitality/housekeeping/assign-many               {items: [{unit_id, user_id?}]}
  GET  /hospitality/reservations/{id}/minibar-check        where the mini-bar count for this stay stands
  POST /hospitality/reservations/{id}/minibar-check        front desk asks for a count before check-out
  POST /hospitality/minibar-checks/{id}/followed-up           a manager has dealt with a not-billed loss
  GET  /hospitality/properties/{id}/minibar/asked          rooms waiting to be counted

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

from typing import List, Literal, Optional, Union
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _perms, _user_id, can_front_desk
from app.services import hospitality_service as hosp
from app.services import hospitality_minibar_service as mb
from app.services import housekeeping_service as hk
from app.services import housekeeping_stayover_service as stayover
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SupplyIn(_Strict):
    product_id: UUID
    variant: Optional[str] = Field(None, max_length=60)
    quantity: int = Field(..., ge=0, le=1000)


class FinishIn(_Strict):
    note: Optional[str] = Field(None, max_length=300)
    supplies: Optional[List[SupplyIn]] = Field(None, max_length=30)


class SupplyNewIn(_Strict):
    name: str = Field(..., max_length=80)
    quantity: Optional[int] = Field(None, ge=0, le=100000)
    unit_cost: Optional[Union[int, float, str]] = None


class SupplyReceiveIn(_Strict):
    product_id: UUID
    quantity: int = Field(..., ge=1, le=100000)
    unit_cost: Optional[Union[int, float, str]] = None
    note: Optional[str] = Field(None, max_length=200)


class AssignIn(_Strict):
    user_id: Optional[UUID] = None


class AssignItem(_Strict):
    unit_id: UUID
    user_id: Optional[UUID] = None


class AssignManyIn(_Strict):
    items: List[AssignItem] = Field(..., min_length=1, max_length=300)


class RejectIn(_Strict):
    reason: str = Field(..., max_length=300)


class MarkCleanIn(_Strict):
    reason: Optional[str] = Field(None, max_length=300)


class TickIn(_Strict):
    index: int = Field(..., ge=0, le=50)
    done: bool


class IssueIn(_Strict):
    kind: Literal["damaged", "missing", "maintenance"]
    title: str = Field(..., max_length=120)
    details: Optional[str] = Field(None, max_length=1000)
    blocks_room: bool = False
    back_on: Optional[str] = Field(None, max_length=10)


class ResolveIn(_Strict):
    note: Optional[str] = Field(None, max_length=500)


def can_clean(org: dict) -> bool:
    return can_front_desk(org) or _perms(org).get("housekeeping") is True or _perms(org).get("hk_supervisor") is True


def can_sign_off(org: dict) -> bool:
    return hosp.can_manage(org) or _perms(org).get("hk_supervisor") is True


def _desk_marks_clean(db, org: dict) -> bool:
    """PLAN-HOTEL-2: a hotel whose plan has no housekeeping has nobody to sign a room off, so the front desk marks it clean."""
    if not can_front_desk(org):
        return False
    from app.services import hotel_plan_service as hotel_plan
    st = hotel_plan.state(db, _org_id(org))
    return st is not None and "hotel_housekeeping" not in st["features"]


@router.get("/hospitality/properties/{property_id}/housekeeping")
def board(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_clean(org):
        return _deny()
    try:
        return ok(data=hk.board(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/issues")
def issues(property_id: UUID, status: Optional[Literal["open", "resolved"]] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_clean(org):
        return _deny()
    try:
        return ok(data=hk.list_issues(db, _org_id(org), property_id, status))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/dirty")
def dirty(unit_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=hk.mark_dirty(db, _org_id(org), _user_id(org), unit_id))
    except hosp.HospError as e:
        return _fail(e)


class DeclinedIn(_Strict):
    note: Optional[str] = Field(None, max_length=200)


@router.post("/hospitality/units/{unit_id}/declined")
def declined(unit_id: UUID, body: DeclinedIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    """STAYOVER-1: the guest does not want the room cleaned today. The stay-over job is cancelled and the room goes back to clean."""
    if not can_clean(org):
        return _deny()
    try:
        return ok(data=stayover.declined(db, _org_id(org), _user_id(org), unit_id, body.note))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/start")
def start(unit_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_clean(org):
        return _deny()
    try:
        return ok(data=hk.start(db, _org_id(org), _user_id(org), unit_id, can_sign_off(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/checklist")
def checklist(unit_id: UUID, body: TickIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_clean(org):
        return _deny()
    try:
        return ok(data=hk.tick(db, _org_id(org), _user_id(org), unit_id, body.index, body.done))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/finish")
def finish(unit_id: UUID, body: FinishIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_clean(org):
        return _deny()
    try:
        return ok(data=hk.finish(db, _org_id(org), _user_id(org), unit_id, body.note,
                                  [s.model_dump(mode="json") for s in body.supplies] if body.supplies else None))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/approve")
def approve(unit_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_sign_off(org):
        return _deny()
    try:
        return ok(data=hk.approve(db, _org_id(org), _user_id(org), unit_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/reject")
def reject(unit_id: UUID, body: RejectIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_sign_off(org):
        return _deny()
    try:
        return ok(data=hk.reject(db, _org_id(org), _user_id(org), unit_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/mark-clean")
def mark_clean(unit_id: UUID, body: MarkCleanIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not (can_sign_off(org) or _desk_marks_clean(db, org)):
        return _deny()
    try:
        return ok(data=hk.mark_clean(db, _org_id(org), _user_id(org), unit_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/issues")
def report_issue(unit_id: UUID, body: IssueIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_clean(org):
        return _deny()
    try:
        return ok(data=hk.report_issue(db, _org_id(org), _user_id(org), unit_id, body.model_dump(), can_block=can_sign_off(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/housekeeping/staff")
def staff_list(db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_clean(org):
        return _deny()
    return ok(data=hk.staff(db, _org_id(org)))


@router.get("/hospitality/properties/{property_id}/supplies")
def supplies(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_clean(org):
        return _deny()
    try:
        return ok(data=hk.supplies_setup(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/supplies")
def supply_new(property_id: UUID, body: SupplyNewIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_sign_off(org):
        return _deny()
    try:
        return ok(data=hk.create_supply(db, _org_id(org), _user_id(org), property_id, body.model_dump()))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/supplies/receive")
def supply_receive(property_id: UUID, body: SupplyReceiveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_sign_off(org):
        return _deny()
    try:
        return ok(data=hk.receive_supply(db, _org_id(org), _user_id(org), property_id, body.model_dump(mode="json")))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/assign")
def assign(unit_id: UUID, body: AssignIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_sign_off(org):
        return _deny()
    try:
        return ok(data=hk.assign(db, _org_id(org), _user_id(org), unit_id, str(body.user_id) if body.user_id else None))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/housekeeping/assign-many")
def assign_many(body: AssignManyIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_sign_off(org):
        return _deny()
    try:
        return ok(data=hk.assign_many(db, _org_id(org), _user_id(org), body.model_dump(mode="json")["items"]))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/units/{unit_id}/return-to-service")
def return_to_service(unit_id: UUID, body: ResolveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_sign_off(org):
        return _deny()
    try:
        return ok(data=hk.return_to_service(db, _org_id(org), _user_id(org), unit_id, body.note))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/issues/{issue_id}/resolve")
def resolve(issue_id: UUID, body: ResolveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_sign_off(org):
        return _deny()
    try:
        return ok(data=hk.resolve_issue(db, _org_id(org), _user_id(org), issue_id, body.note))
    except hosp.HospError as e:
        return _fail(e)


# ── HOSP-7a: mini-bars ───────────────────────────────────────────────────────────────────────────
class MinibarItemIn(_Strict):
    product_id: UUID
    par: int = Field(..., ge=1, le=100)
    price_kobo: int = Field(..., ge=1, le=100_000_000)


class MinibarCountIn(_Strict):
    product_id: UUID
    present: int = Field(..., ge=0, le=100)


class MinibarCheckIn(_Strict):
    counts: List[MinibarCountIn] = Field(..., min_length=1, max_length=30)


def _mb(org, fn, *a, manage=False):
    if not (hosp.can_manage(org) if manage else can_clean(org)):
        return _deny()
    try:
        return ok(data=fn(*a))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/minibar")
def minibar_setup(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.list_setup, db, _org_id(org), property_id)


@router.put("/hospitality/properties/{property_id}/minibar/items")
def minibar_item(property_id: UUID, body: MinibarItemIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.save_item, db, _org_id(org), property_id, body.model_dump(mode="json"), manage=True)


@router.delete("/hospitality/properties/{property_id}/minibar/items/{product_id}")
def minibar_item_remove(property_id: UUID, product_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.remove_item, db, _org_id(org), property_id, product_id, manage=True)


@router.get("/hospitality/properties/{property_id}/minibar/rooms")
def minibar_rooms(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.rooms, db, _org_id(org), property_id)


@router.get("/hospitality/properties/{property_id}/minibar/not-billed")
def minibar_not_billed(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.not_billed, db, _org_id(org), property_id, manage=True)


@router.post("/hospitality/minibar-checks/{check_id}/followed-up")
def minibar_followed_up(check_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.mark_followed_up, db, _org_id(org), _user_id(org), check_id, manage=True)


@router.post("/hospitality/units/{unit_id}/minibar/restock")
def minibar_restock(unit_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.restock, db, _org_id(org), _user_id(org), unit_id)


@router.post("/hospitality/units/{unit_id}/minibar/check")
def minibar_check(unit_id: UUID, body: MinibarCheckIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.check, db, _org_id(org), _user_id(org), unit_id, body.model_dump(mode="json")["counts"])


@router.get("/hospitality/reservations/{reservation_id}/minibar-check")
def minibar_check_state(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.check_state, db, _org_id(org), reservation_id)


@router.post("/hospitality/reservations/{reservation_id}/minibar-check")
def minibar_check_ask(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    return _mb(org, mb.ask_check, db, _org_id(org), _user_id(org), reservation_id)


@router.get("/hospitality/properties/{property_id}/minibar/asked")
def minibar_asked(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _mb(org, mb.asked_checks, db, _org_id(org), property_id)
