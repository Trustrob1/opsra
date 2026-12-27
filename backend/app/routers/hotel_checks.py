"""
app/routers/hotel_checks.py
---------------------------
HOTEL-CHECKS-1. Owner and managers: GET /hospitality/checks, GET .../checks/practice, GET .../checks/quote,
POST .../checks/practice.
"""
from __future__ import annotations

from typing import Any, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_service as hosp
from app.services import hotel_checks_service as svc
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class PracticeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    done: List[str]


def _run(org: dict, fn) -> Any:
    if not hosp.can_manage(org):
        raise HTTPException(403, detail={"code": "FORBIDDEN", "message": "Only the owner or a manager can do this."})
    try:
        return ok(data=fn())
    except hosp.HospError as exc:
        raise HTTPException(exc.status, detail={"code": exc.code, "message": exc.message, "field": getattr(exc, "field", None)})


@router.get("/hospitality/checks")
def get_checks(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.checks(db, str(org["org_id"])))


@router.get("/hospitality/checks/practice")
def practice_data(property_id: Optional[UUID] = None, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.practice_data(db, str(org["org_id"]), property_id))


@router.get("/hospitality/checks/quote")
def quote(property_id: UUID, unit_type_id: UUID, check_in: str, check_out: str, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.quote(db, str(org["org_id"]), property_id, unit_type_id, check_in, check_out))


@router.post("/hospitality/checks/practice")
def save_practice(body: PracticeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.save_practice(db, str(org["org_id"]), body.done))
