"""CAUTION-1 routes. Rules: owner to change. Taking, asking, answering: front desk (answering also housekeeping).
Approving damage and recording a return: managers. org_id only from get_current_org."""
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_housekeeping import can_clean
from app.routers.hospitality_reservations import _org_id, _user_id, can_front_desk
from app.services import branch_access
from app.services import hosp_slip_service as slips
from app.services import hospitality_caution_service as caution
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TypeAmounts(_Strict):
    night_kobo: int = Field(0, ge=0)
    hours_kobo: int = Field(0, ge=0)


class RulesIn(_Strict):
    enabled: bool
    mode: str = Field("flat", max_length=10)
    night_kobo: int = Field(0, ge=0)
    hours_kobo: int = Field(0, ge=0)
    long_stays: bool = True
    by_type: dict[str, TypeAmounts] = Field(default_factory=dict)


class PayIn(_Strict):
    method: str = Field(..., max_length=20)
    payment_account_id: Optional[UUID] = None
    reference: Optional[str] = Field(None, max_length=200)


class Item(_Strict):
    item: str = Field(..., max_length=120)
    amount_kobo: int = Field(..., ge=0)


class ItemsIn(_Strict):
    items: List[Item] = Field(default_factory=list, max_length=30)


class ReturnedIn(_Strict):
    amount_kobo: int
    method: str = Field(..., max_length=20)


def _run(allowed: bool, job):
    if not allowed:
        return _deny()
    try:
        return ok(data=job())
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/caution-rules")
def get_rules(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: {**caution.rules(db, _org_id(org), property_id), "can_edit": branch_access.is_owner(org)})


@router.put("/hospitality/properties/{property_id}/caution-rules")
def put_rules(property_id: UUID, body: RulesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(branch_access.is_owner(org), lambda: caution.save_rules(db, _org_id(org), property_id, body.model_dump()))


@router.get("/hospitality/reservations/{reservation_id}/caution")
def get_state(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: caution.state(db, _org_id(org), reservation_id))


@router.post("/hospitality/reservations/{reservation_id}/caution")
def take(reservation_id: UUID, body: PayIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: caution.receive(db, _org_id(org), _user_id(org), reservation_id, body.model_dump(mode="json")))


@router.post("/hospitality/reservations/{reservation_id}/room-check")
def ask(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: caution.ask_check(db, _org_id(org), _user_id(org), reservation_id))


@router.post("/hospitality/reservations/{reservation_id}/room-check/answer")
def answer(reservation_id: UUID, body: ItemsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    def job():
        out = caution.answer(db, _org_id(org), _user_id(org), reservation_id, [x.model_dump() for x in body.items])
        return {"reservation_id": out["reservation_id"], "check_status": out["deposit"]["check_status"]}
    return _run(can_clean(org), job)


@router.post("/hospitality/reservations/{reservation_id}/room-check/approve")
def approve(reservation_id: UUID, body: ItemsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: caution.approve(db, _org_id(org), _user_id(org), reservation_id, [x.model_dump() for x in body.items]))


@router.get("/hospitality/properties/{property_id}/room-checks")
def room_checks(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_clean(org), lambda: {"rows": caution.checks(db, _org_id(org), property_id), "can_approve": hosp.can_manage(org)})


@router.get("/hospitality/properties/{property_id}/caution-returns")
def returns(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: caution.returns(db, _org_id(org), property_id))


@router.post("/hospitality/reservations/{reservation_id}/caution-returned")
def returned(reservation_id: UUID, body: ReturnedIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: caution.mark_returned(db, _org_id(org), _user_id(org), reservation_id, body.model_dump()))


@router.get("/hospitality/reservations/{reservation_id}/caution-slip")
def slip(reservation_id: UUID, paper: int = Query(80), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data={"html": slips.caution_slip(db, _org_id(org), reservation_id, 58 if paper == 58 else 80)})
    except hosp.HospError as e:
        return _fail(e)
