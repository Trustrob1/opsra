"""
app/routers/accounts.py
-----------------------
ACCOUNTS-2 - petty cash, bank deposits and supplier bills. Staff routes, prefix /api/v1. Not tied to a plan yet.

  GET  /accounts/cash/box?month=&kind=&q=&limit=&offset=          the petty cash box and its history
  GET  /accounts/cash/deposits?month=&account=&q=&limit=&offset=  cash taken to the bank
  POST /accounts/cash/topup | /count | /deposit
  POST /accounts/cash/{id}/cancel {reason}                        a wrong top-up or deposit
  GET  /accounts/bills?view=&q=&supplier_id=&what=&department=&po_id=&limit=&offset=
  GET  /accounts/bills/options                                    suppliers and purchase orders for the form
  POST /accounts/bills
  GET  /accounts/bills/{id}
  POST /accounts/bills/{id}/approve | /reject {reason} | /pay | /cancel {reason}
  POST /accounts/bills/payments/{id}/cancel {reason}

S1/S2: org_id only from get_current_org. Who may do what is decided in cash_service and supplier_bill_service.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.routers.expenses import PaidFrom, ReasonIn, _run, _Strict
from app.services import cash_service as cash
from app.services import supplier_bill_service as bills

from app.services import plan_gate_service as _plan_gate_hotel   # PLAN-HOTEL-1
router = APIRouter(dependencies=[Depends(_plan_gate_hotel.require_hotel())])
Month = Literal["this", "last", "all"]


class TopUpIn(_Strict):
    amount: Decimal = Field(..., gt=0)
    source: Literal["till_cash", "bank", "owner"]
    entry_on: Optional[date] = None
    note: Optional[str] = Field(None, max_length=300)


class CountIn(_Strict):
    counted: Decimal = Field(..., ge=0)
    expected: Optional[Decimal] = None      # what the screen showed; refused if it has moved since
    reason: Optional[str] = Field(None, max_length=300)


class DepositIn(_Strict):
    amount: Decimal = Field(..., gt=0)
    source: Literal["till_cash", "petty_cash"]
    account_name: str = Field(..., max_length=60)
    entry_on: Optional[date] = None
    taken_by: Optional[UUID] = None
    note: Optional[str] = Field(None, max_length=300)
    slip_path: Optional[str] = Field(None, max_length=200)


class BillIn(_Strict):
    supplier_id: Optional[UUID] = None
    new_supplier_name: Optional[str] = Field(None, max_length=120)
    po_id: Optional[UUID] = None
    bill_number: Optional[str] = Field(None, max_length=60)
    amount: Decimal = Field(..., gt=0)
    bill_date: Optional[date] = None
    due_date: Optional[date] = None
    is_stock: bool = False
    category_id: Optional[UUID] = None
    department: Optional[str] = Field(None, max_length=60)
    note: Optional[str] = Field(None, max_length=500)
    photo_path: Optional[str] = Field(None, max_length=200)
    confirm_duplicate: bool = False


class BillPayIn(_Strict):
    amount: Decimal = Field(..., gt=0)
    paid_from: PaidFrom
    paid_on: Optional[date] = None
    note: Optional[str] = Field(None, max_length=300)
    region: Optional[str] = Field(None, max_length=255)       # ACCOUNTS-3: the till's region, so branch end of day counts it


@router.get("/accounts/cash/box")
def get_box(month: Month = "this", kind: str = Query("", max_length=10), q: str = Query("", max_length=80),
            limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0),
            org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: cash.list_box(db, org, month, kind, q, limit, offset))


@router.get("/accounts/cash/deposits")
def get_deposits(month: Month = "this", account: str = Query("", max_length=60), q: str = Query("", max_length=80),
                 limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0),
                 org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: cash.list_deposits(db, org, month, account, q, limit, offset))


@router.post("/accounts/cash/topup")
def post_topup(body: TopUpIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: cash.top_up(db, org, body.model_dump(mode="json")))


@router.post("/accounts/cash/count")
def post_count(body: CountIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: cash.count_box(db, org, body.model_dump(mode="json")))


@router.post("/accounts/cash/deposit")
def post_deposit(body: DepositIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: cash.deposit(db, org, body.model_dump(mode="json")))


@router.post("/accounts/cash/{move_id}/cancel")
def post_cash_cancel(move_id: UUID, body: ReasonIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: cash.cancel(db, org, str(move_id), body.reason))


@router.get("/accounts/bills")
def get_bills(view: str = Query("all", max_length=20), q: str = Query("", max_length=80),
              supplier_id: str = Query("", max_length=40), what: str = Query("", max_length=40),
              department: str = Query("", max_length=60), po_id: str = Query("", max_length=40),
              limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0),
              org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.list_bills(db, org, view, q, supplier_id, what, department, po_id, limit, offset))


@router.get("/accounts/bills/options")
def get_bill_options(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.options(db, org))


@router.post("/accounts/bills")
def post_bill(body: BillIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.create(db, org, body.model_dump(mode="json")))


@router.get("/accounts/bills/{bill_id}")
def get_bill(bill_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.get_bill(db, org, str(bill_id)))


@router.post("/accounts/bills/{bill_id}/approve")
def post_bill_approve(bill_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.decide(db, org, str(bill_id), True))


@router.post("/accounts/bills/{bill_id}/reject")
def post_bill_reject(bill_id: UUID, body: ReasonIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.decide(db, org, str(bill_id), False, body.reason))


@router.post("/accounts/bills/{bill_id}/pay")
def post_bill_pay(bill_id: UUID, body: BillPayIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.pay(db, org, str(bill_id), body.model_dump(mode="json")))


@router.post("/accounts/bills/{bill_id}/cancel")
def post_bill_cancel(bill_id: UUID, body: ReasonIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.cancel(db, org, str(bill_id), body.reason))


@router.post("/accounts/bills/payments/{payment_id}/cancel")
def post_payment_cancel(payment_id: UUID, body: ReasonIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: bills.cancel_payment(db, org, str(payment_id), body.reason))
