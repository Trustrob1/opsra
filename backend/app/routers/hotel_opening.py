"""
app/routers/hotel_opening.py
----------------------------
HOTEL-OPENING-1. Owner only (checked in the service):
GET /hospitality/opening, POST .../opening/guests, DELETE .../opening/guests/{id}, POST .../opening/close.
HOTEL-OPENING-STOCK-1 / 2: GET and POST .../opening/stock, PUT .../opening/stock/draft, POST .../opening/stock/close.
"""
from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_service as hosp
from app.services import hotel_opening_service as svc
from app.services import hotel_opening_stock_service as stock_svc
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class GuestsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    property_id: UUID
    guests: list


def _run(fn) -> Any:
    try:
        return ok(data=fn())
    except hosp.HospError as exc:
        raise HTTPException(exc.status, detail={"code": exc.code, "message": exc.message, "field": getattr(exc, "field", None)})


@router.get("/hospitality/opening")
def opening(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: svc.status(db, str(org["org_id"]), org))


@router.post("/hospitality/opening/guests")
def add_guests(body: GuestsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: svc.add_guests(db, str(org["org_id"]), org, body.property_id, body.guests))


@router.delete("/hospitality/opening/guests/{reservation_id}")
def remove_guest(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: svc.remove_guest(db, str(org["org_id"]), org, reservation_id))


@router.post("/hospitality/opening/close")
def close(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: svc.close(db, str(org["org_id"]), org))


class StockIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lines: list
    sales: list = []


@router.get("/hospitality/opening/stock")
def opening_stock(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.status(db, str(org["org_id"]), org))


@router.post("/hospitality/opening/stock")
def add_stock(body: StockIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.save(db, str(org["org_id"]), org, body.lines, body.sales))


class DraftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    draft: dict


@router.put("/hospitality/opening/stock/draft")
def keep_stock_draft(body: DraftIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.keep_draft(db, str(org["org_id"]), org, body.draft))


@router.post("/hospitality/opening/stock/close")
def close_stock(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.close(db, str(org["org_id"]), org))
