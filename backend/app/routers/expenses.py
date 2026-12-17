"""
app/routers/expenses.py
-----------------------
ACCOUNTS-1 - expenses for every business. Staff routes, prefix /api/v1. Not tied to a plan yet.

  GET   /expenses/setup                      what I may do, settings, categories, departments (roles for settings people)
  PUT   /expenses/settings                   save settings and which roles may record
  POST  /expenses/categories                 add a category
  PATCH /expenses/categories/{id}            change or switch off a category
  GET   /expenses?view=&q=&month=&category_id=&department=&paid_from=&limit=&offset=
  POST  /expenses/receipts                   upload a receipt photo -> {path}
  POST  /expenses                            record one
  GET   /expenses/{id}                       one, with its history and a short-lived photo link
  POST  /expenses/{id}/approve | /reject {reason} | /pay {paid_from, paid_on?} | /cancel {reason}

S1/S2: org_id only from get_current_org. Who may do what is decided in expense_service.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import expense_service as exp
from app.services import recurring_expense_service as recurring
from app.services import invoice_service as inv

from app.services import plan_gate_service as _plan_gate_hotel   # PLAN-HOTEL-1
router = APIRouter(dependencies=[Depends(_plan_gate_hotel.require_hotel())])

PaidFrom = Literal["till_cash", "petty_cash", "bank_transfer", "card"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SettingsIn(_Strict):
    approval_on: Optional[bool] = None
    approval_above: Optional[Decimal] = Field(None, ge=0)
    approver: Optional[Literal["owner", "owner_manager"]] = None
    till_cash_on: Optional[bool] = None
    petty_cash_on: Optional[bool] = None
    receipt_required_on: Optional[bool] = None
    receipt_above: Optional[Decimal] = Field(None, ge=0)
    record_role_ids: Optional[List[UUID]] = Field(None, max_length=200)
    petty_float: Optional[Decimal] = Field(None, ge=0)
    petty_warn_below: Optional[Decimal] = Field(None, ge=0)
    petty_keeper_id: Optional[UUID] = None
    bank_accounts: Optional[List[str]] = Field(None, max_length=20)
    bill_approval_on: Optional[bool] = None
    bill_remind_days: Optional[int] = Field(None, ge=0, le=30)
    bill_remind_to: Optional[Literal["owner", "owner_manager"]] = None
    day_ends_hour: Optional[int] = Field(None, ge=0, le=12)


class CategoryIn(_Strict):
    name: Optional[str] = Field(None, max_length=60)
    department: Optional[str] = Field(None, max_length=60)
    code: Optional[str] = Field(None, max_length=20)
    is_active: Optional[bool] = None


class ExpenseIn(_Strict):
    amount: Decimal = Field(..., gt=0)
    description: str = Field(..., max_length=200)
    category_id: UUID
    department: Optional[str] = Field(None, max_length=60)
    paid_to: Optional[str] = Field(None, max_length=120)
    spent_on: Optional[date] = None
    paid_from: Optional[PaidFrom] = None
    note: Optional[str] = Field(None, max_length=500)
    receipt_path: Optional[str] = Field(None, max_length=200)
    region: Optional[str] = Field(None, max_length=255)
    confirm_duplicate: bool = False


class ReasonIn(_Strict):
    reason: str = Field("", max_length=300)


class PayIn(_Strict):
    paid_from: PaidFrom
    paid_on: Optional[date] = None


def _run(fn):
    try:
        return ok(fn())
    except inv.InvoiceError as e:
        return JSONResponse(status_code=e.status, content={
            "success": False, "data": None, "error": {"code": e.code, "message": e.message, "field": e.field}})


@router.get("/expenses/setup")
def get_setup(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.setup(db, org))


@router.put("/expenses/settings")
def put_settings(body: SettingsIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.save_settings(db, org, body.model_dump(mode="json", exclude_unset=True)))


@router.post("/expenses/categories")
def post_category(body: CategoryIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.save_category(db, org, body.model_dump(exclude_unset=True)))


@router.patch("/expenses/categories/{category_id}")
def patch_category(category_id: UUID, body: CategoryIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.save_category(db, org, body.model_dump(exclude_unset=True), str(category_id)))


@router.post("/expenses/receipts")
def post_receipt(file: UploadFile = File(...), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    data = file.file.read(exp.PHOTO_MAX + 1)
    return _run(lambda: exp.upload_receipt(db, org, data))


@router.get("/expenses")
def get_expenses(view: str = Query("all", max_length=20), q: str = Query("", max_length=80),
                 month: Literal["this", "last", "all"] = "this", category_id: str = Query("", max_length=40),
                 department: str = Query("", max_length=60), paid_from: str = Query("", max_length=20),
                 limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0),
                 source: Literal["all", "expenses", "bills"] = "all",
                 org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.list_expenses(db, org, view, q, month, category_id, department, paid_from, limit, offset, source))


@router.post("/expenses")
def post_expense(body: ExpenseIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.create_expense(db, org, body.model_dump(mode="json")))


class RecurringIn(_Strict):
    description: str = Field(..., max_length=200)
    paid_to: Optional[str] = Field(None, max_length=120)
    amount: Decimal = Field(..., gt=0)
    category_id: UUID
    department: Optional[str] = Field(None, max_length=60)
    paid_from: Optional[PaidFrom] = None
    region: Optional[str] = Field(None, max_length=255)
    repeats: Literal["weekly", "monthly", "yearly"]
    day_of_week: Optional[int] = Field(None, ge=0, le=6)
    day_of_month: Optional[int] = Field(None, ge=1, le=31)
    month_of_year: Optional[int] = Field(None, ge=1, le=12)
    starts_on: Optional[date] = None
    ends_on: Optional[date] = None


@router.get("/expenses/recurring")
def get_recurring(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: recurring.list_rules(db, org))


@router.post("/expenses/recurring")
def post_recurring(body: RecurringIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: recurring.create_rule(db, org, body.model_dump(mode="json")))


@router.put("/expenses/recurring/{rule_id}")
def put_recurring(rule_id: UUID, body: RecurringIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: recurring.update_rule(db, org, str(rule_id), body.model_dump(mode="json")))


@router.post("/expenses/recurring/{rule_id}/{action}")
def post_recurring_action(rule_id: UUID, action: Literal["pause", "resume", "stop"], org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: recurring.set_state(db, org, str(rule_id), action))


@router.get("/expenses/export")
def get_expenses_export(view: str = Query("all", max_length=20), q: str = Query("", max_length=80),
                        month: Literal["this", "last", "all"] = "this", category_id: str = Query("", max_length=40),
                        department: str = Query("", max_length=60), paid_from: str = Query("", max_length=20),
                        source: Literal["all", "expenses", "bills"] = "all",
                        org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    try:
        data = exp.export_xlsx(db, org, view, q, month, category_id, department, paid_from, source)
    except inv.InvoiceError as e:
        return JSONResponse(status_code=e.status, content={"success": False, "data": None,
                                                            "error": {"code": e.code, "message": e.message, "field": e.field}})
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="expenses-{month}.xlsx"'})


@router.get("/expenses/{expense_id}")
def get_expense(expense_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.get_expense(db, org, str(expense_id)))


@router.post("/expenses/{expense_id}/approve")
def approve_expense(expense_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.decide(db, org, str(expense_id), True))


@router.post("/expenses/{expense_id}/reject")
def reject_expense(expense_id: UUID, body: ReasonIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.decide(db, org, str(expense_id), False, body.reason))


@router.post("/expenses/{expense_id}/pay")
def pay_expense(expense_id: UUID, body: PayIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.mark_paid(db, org, str(expense_id), body.paid_from, body.paid_on))


@router.post("/expenses/{expense_id}/cancel")
def cancel_expense(expense_id: UUID, body: ReasonIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: exp.cancel(db, org, str(expense_id), body.reason))
