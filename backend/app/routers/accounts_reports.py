"""
app/routers/accounts_reports.py
-------------------------------
REPORTS-4a - Accounts > Reports. Prefix /api/v1. Owners, managers and admins (checked in the services).

  GET /accounts/reports/end-of-day?day=
  GET /accounts/reports/sales?from=&to=&department=&point=&staff=
  GET /accounts/reports/money?from=&to=&department=&method=
  GET /accounts/reports/spending?from=&to=&dept=&paid_from=
  GET /accounts/reports/guest-balances?from=&to=&property=
  GET /accounts/reports/customers?span=&q=&sort=&offset=
  GET /accounts/reports/customer?key=
  GET /accounts/reports/{kind}/export?format=xlsx|pdf&...the same values

S1/S2: org_id only from get_current_org.
"""
from __future__ import annotations

from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from app.database import get_supabase
from app.dependencies import get_current_org
from app.routers.expenses import _run
from app.services import invoice_service as inv
from app.services import report_customer_service as people
from app.services import report_export_service as export
from app.services import report_sheet_service as sheets

from app.services import plan_gate_service as _plan_gate_hotel   # PLAN-HOTEL-1
router = APIRouter(dependencies=[Depends(_plan_gate_hotel.require_hotel())])
Dept = Literal["", "room", "restaurant", "bar", "shop", "games", "services", "extras", "other"]
Method = Literal["", "cash", "bank_transfer", "pos", "ussd", "paystack", "other"]
Sort = Literal["spent", "visits", "recent", "name"]
PaidFrom = Literal["", "till_cash", "petty_cash", "bank_transfer", "card"]
ID = Query("", max_length=60)


@router.get("/accounts/reports/end-of-day")
def get_end_of_day(day: Optional[date] = None, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: sheets.end_of_day(db, org, day))


@router.get("/accounts/reports/sales")
def get_sales(from_: Optional[date] = Query(None, alias="from"), to: Optional[date] = None, department: Dept = "", point: str = ID, staff: str = ID,
              property: str = Query("", max_length=60), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: sheets.sales(db, org, from_, to, department, point, staff, property))


@router.get("/accounts/reports/money")
def get_money(from_: Optional[date] = Query(None, alias="from"), to: Optional[date] = None, department: Dept = "", method: Method = "",
              org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: sheets.money(db, org, from_, to, department, method))


@router.get("/accounts/reports/spending")
def get_spending(from_: Optional[date] = Query(None, alias="from"), to: Optional[date] = None, dept: str = Query("", max_length=60),
                 paid_from: PaidFrom = "", org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: sheets.spending(db, org, from_, to, dept, paid_from))


@router.get("/accounts/reports/guest-balances")
def get_guest_balances(from_: Optional[date] = Query(None, alias="from"), to: Optional[date] = None, property: str = Query("", max_length=60),
                       org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: sheets.guest_balances(db, org, from_, to, property))


@router.get("/accounts/reports/customers")
def get_customers(span: Literal["year", "all"] = "year", q: str = Query("", max_length=80), sort: Sort = "spent", offset: int = Query(0, ge=0),
                  org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: people.customers(db, org, span, q, sort, offset))


@router.get("/accounts/reports/customer")
def get_customer(key: str = Query(..., max_length=120), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: people.one_customer(db, org, key))


@router.get("/accounts/reports/{kind}/export")
def get_export(kind: Literal["end-of-day", "sales", "money", "spending", "guest-balances", "customers", "customer"], format: Literal["xlsx", "pdf"] = "pdf",
               day: Optional[date] = None, from_: Optional[date] = Query(None, alias="from"), to: Optional[date] = None,
               department: Dept = "", method: Method = "", point: str = ID, staff: str = ID, dept: str = Query("", max_length=60),
               paid_from: PaidFrom = "", property: str = Query("", max_length=60), span: Literal["year", "all"] = "year",
               q: str = Query("", max_length=80), sort: Sort = "spent", key: str = Query("", max_length=120),
               org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    def build():
        if kind == "end-of-day":
            return sheets.end_of_day(db, org, day)
        if kind == "sales":
            return sheets.sales(db, org, from_, to, department, point, staff, property)
        if kind == "money":
            return sheets.money(db, org, from_, to, department, method)
        if kind == "spending":
            return sheets.spending(db, org, from_, to, dept, paid_from)
        if kind == "guest-balances":
            return sheets.guest_balances(db, org, from_, to, property)
        if kind == "customers":
            return people.customers(db, org, span, q, sort, 0, 2000)
        return people.one_customer(db, org, key)

    try:
        sheet = build()
    except inv.InvoiceError as exc:
        def again():
            raise exc
        return _run(again)
    name = f"{kind}-{sheet.get('from') or 'all'}"
    if sheet.get("to") and sheet.get("to") != sheet.get("from"):
        name += f"-to-{sheet['to']}"
    if format == "xlsx":
        return Response(export.to_xlsx(sheet), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'})
    data = export.to_pdf(sheet)
    if not data:
        def failed():
            raise inv.InvoiceError("INTEGRATION_ERROR", "The PDF could not be made. Please try again.", 503, None)
        return _run(failed)
    return Response(data, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}.pdf"'})
