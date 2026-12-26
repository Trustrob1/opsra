"""MY-DAY-1 route. Front desk and cashiers see their own day; managers can open anyone's. org_id only from get_current_org."""
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _perms, can_front_desk
from app.services import hospitality_service as hosp
from app.services import my_day_service as my_day
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


@router.get("/hospitality/my-day")
def get_my_day(property_id: Optional[UUID] = None, day: Optional[str] = None, user_id: Optional[UUID] = None,
               db=Depends(get_supabase), org=Depends(get_current_org)):
    if not (can_front_desk(org) or _perms(org).get("pos_cashier") is True):
        return _deny()
    try:
        return ok(data=my_day.my_day(db, org, property_id, day, user_id))
    except hosp.HospError as e:
        return _fail(e)
