"""
app/routers/hr_advances.py
--------------------------
HR-4 - salary advances. Prefix /api/v1.

  GET  /hr/my/advances · POST /hr/advances · POST /hr/advances/{id}/cancel          (staff)
  GET  /hr/advances?view=&q=&department_id=&limit=&offset= · GET /hr/advances/export
  POST /hr/advances/{id}/decide | pay | unpay | repay | undo                        (owner and managers)

S1/S2: org_id only from get_current_org. Who may do what is decided in hr_advance_service.
"""
from __future__ import annotations

from datetime import date as Date
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import JSONResponse
from pydantic import Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.routers.hr import _Strict, _run
from app.services import hr_advance_service as svc
from app.services import invoice_service as inv

from app.services import plan_gate_service as _plan_gate_hotel   # PLAN-HOTEL-1
router = APIRouter(dependencies=[Depends(_plan_gate_hotel.require_hotel())])
MONTH = r"^20\d\d-(0[1-9]|1[0-2])$"


class AskIn(_Strict):
    staff_id: Optional[UUID] = None
    amount: float = Field(gt=0, le=100_000_000)
    months: int = Field(ge=1, le=6)
    first_month: Optional[str] = Field(None, pattern=MONTH)
    reason: str = Field(max_length=300)


class DecideIn(_Strict):
    approve: bool
    amount: Optional[float] = Field(None, gt=0, le=100_000_000)
    months: Optional[int] = Field(None, ge=1, le=6)
    first_month: Optional[str] = Field(None, pattern=MONTH)
    note: Optional[str] = Field(None, max_length=300)


class PayIn(_Strict):
    paid_from: Literal["till_cash", "petty_cash", "bank"]
    on: Optional[Date] = None


class RepayIn(_Strict):
    how: Literal["salary", "cash", "skip"]
    amount: Optional[float] = Field(None, gt=0, le=100_000_000)
    into: Optional[Literal["till_cash", "petty_cash", "bank"]] = None
    on: Optional[Date] = None
    note: Optional[str] = Field(None, max_length=200)


@router.get("/hr/my/advances")
def mine(org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.mine(db, org))


@router.get("/hr/advances/export")
def export(org=Depends(get_current_org), db=Depends(get_supabase)):
    try:
        content, name = svc.export(db, org)
    except inv.InvoiceError as e:
        return JSONResponse(status_code=e.status, content={"success": False, "data": None, "error": {"code": e.code, "message": e.message}})
    return Response(content=content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/hr/advances")
def listing(view: Literal["owing", "waiting", "to_pay", "finished", "declined"] = "owing", q: str = Query("", max_length=60),
            department_id: str = Query("", max_length=40), limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0),
            org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.listing(db, org, view, q, department_id, limit, offset))


@router.post("/hr/advances")
def ask(body: AskIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.ask(db, org, body.model_dump(mode="json")))


@router.post("/hr/advances/{advance_id}/cancel")
def cancel(advance_id: UUID, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.cancel(db, org, str(advance_id)))


@router.post("/hr/advances/{advance_id}/decide")
def decide(advance_id: UUID, body: DecideIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.decide(db, org, str(advance_id), body.model_dump()))


@router.post("/hr/advances/{advance_id}/pay")
def pay(advance_id: UUID, body: PayIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.pay(db, org, str(advance_id), body.model_dump(mode="json")))


@router.post("/hr/advances/{advance_id}/unpay")
def unpay(advance_id: UUID, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.unpay(db, org, str(advance_id)))


@router.post("/hr/advances/{advance_id}/repay")
def repay(advance_id: UUID, body: RepayIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.repay(db, org, str(advance_id), body.model_dump(mode="json")))


@router.post("/hr/advances/{advance_id}/undo")
def undo(advance_id: UUID, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.undo(db, org, str(advance_id)))
