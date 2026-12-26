"""LONG-STAY-1 routes. Rules: owner to change. Start and leaving date: front desk. Approve or decline: managers.
org_id only from get_current_org; the service checks every id against it."""
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _user_id, can_front_desk
from app.services import day_close_service
from app.services import hospitality_service as hosp
from app.services import long_stay_service as ls
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RulesIn(_Strict):
    free_every: int
    free_nights: int
    leave_rule: str
    warn_days: int


class StartIn(_Strict):
    property_id: str
    unit_type_id: str
    unit_id: str
    check_in: Optional[str] = None
    guest_name: str
    guest_phone: Optional[str] = None
    guest_email: Optional[str] = None
    adults: int = 1
    children: int = 0
    notes: Optional[str] = None
    pays: str = "any"
    rate_kobo: Optional[int] = None
    amount_kobo: int = 0
    method: Optional[str] = None
    payment_account_id: Optional[str] = None
    id_type: Optional[str] = None
    id_number: Optional[str] = None


class ApproveIn(_Strict):
    free_nights: Optional[int] = None
    rate_kobo: Optional[int] = None


class DeclineIn(_Strict):
    reason: str


class LeavingIn(_Strict):
    date: str


def _run(allowed: bool, fn):
    if not allowed:
        return _deny()
    try:
        return ok(data=fn())
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/long-stay-rules")
def get_rules(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: {**ls.rules(db, _org_id(org), property_id), "can_edit": day_close_service.is_owner(org)})


@router.put("/hospitality/properties/{property_id}/long-stay-rules")
def put_rules(property_id: UUID, body: RulesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(day_close_service.is_owner(org), lambda: ls.save_rules(db, _org_id(org), property_id, body.model_dump()))


@router.get("/hospitality/properties/{property_id}/long-stays")
def long_stays(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ls.listing(db, _org_id(org), property_id))


@router.post("/hospitality/long-stays")
def start(body: StartIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ls.create(db, _org_id(org), _user_id(org), body.model_dump(), is_manager=hosp.can_manage(org)))


@router.get("/hospitality/reservations/{reservation_id}/long-stay")
def summary(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ls.summary(db, _org_id(org), reservation_id))


@router.post("/hospitality/reservations/{reservation_id}/long-stay/approve")
def approve(reservation_id: UUID, body: ApproveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: ls.approve(db, _org_id(org), _user_id(org), reservation_id, body.model_dump()))


@router.post("/hospitality/reservations/{reservation_id}/long-stay/decline")
def decline(reservation_id: UUID, body: DeclineIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(hosp.can_manage(org), lambda: ls.decline(db, _org_id(org), _user_id(org), reservation_id, body.reason))


@router.post("/hospitality/reservations/{reservation_id}/long-stay/leaving-date")
def leaving_date(reservation_id: UUID, body: LeavingIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(can_front_desk(org), lambda: ls.set_leaving(db, _org_id(org), _user_id(org), reservation_id, body.date))
