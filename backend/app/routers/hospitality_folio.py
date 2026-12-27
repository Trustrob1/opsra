"""
app/routers/hospitality_folio.py
--------------------------------
HOSP-2b - the guest's bill and payments. Staff routes, prefix /api/v1. Plan feature: `hospitality` (whole router).
Reading the bill, adding extras or discounts, taking a payment and the confirmation message: front desk or a manager.
Voiding an entry or a payment, and refunds: managers only.

  GET  /hospitality/reservations/{id}/folio
  POST /hospitality/reservations/{id}/charges        {kind: extra|discount, description, amount_kobo}
  POST /hospitality/reservations/{id}/payments       {amount_kobo, method, reference?, note?}
  POST /hospitality/reservations/{id}/refunds        {amount_kobo, method, reason}          (manager)
  POST /hospitality/reservations/{id}/keep-money     {reason}   cancelled/no-show only      (manager)
  GET  /hospitality/reservations/{id}/confirmation   message text and a wa.me link
  GET  /hospitality/reservations/{id}/statement.pdf  the guest's statement, for printing
  GET  /hospitality/reservations/{id}/statement-share  contacts, private link and WhatsApp message
  POST /hospitality/reservations/{id}/statement-email  {email?}   email is used only if the booking has none
  POST /hospitality/folio-entries/{id}/void          {reason}                              (manager)
  GET  /hospitality/properties/{id}/payment-accounts            bank accounts and POS terminals (?active=true for the cashier)
  POST /hospitality/properties/{id}/payment-accounts            (manager)
  PATCH /hospitality/payment-accounts/{id}                      (manager; active=false retires one, history keeps its name)
  POST /hospitality/payments/{receipt_id}/void       {reason}                              (manager)

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _user_id, can_front_desk
from app.services import folio_service as folio
from app.services import hosp_slip_service as slips
from app.services import hosp_statement_service as statements
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import refund_request_service as refunds

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])

Method = Literal["cash", "pos", "bank_transfer", "ussd", "other"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ChargeIn(_Strict):
    kind: Literal["extra", "discount"]
    description: str = Field(..., max_length=200)
    amount_kobo: int = Field(..., ge=1, le=1_000_000_000_000_000)


class PaymentIn(_Strict):
    amount_kobo: int = Field(..., ge=1, le=1_000_000_000_000_000)
    method: Method
    reference: Optional[str] = Field(None, max_length=200)
    note: Optional[str] = Field(None, max_length=200)
    payment_account_id: Optional[UUID] = None
    advance: bool = False                       # LEDGER-1: money paid ahead; may be more than the balance


class StatementEmailIn(_Strict):
    email: Optional[str] = Field(None, max_length=200)


class KeepIn(_Strict):
    reason: str = Field(..., max_length=200)


class RefundIn(_Strict):
    amount_kobo: int = Field(..., ge=1, le=1_000_000_000_000_000)
    method: Method
    reason: str = Field(..., max_length=200)
    payment_account_id: Optional[UUID] = None


class VoidIn(_Strict):
    reason: str = Field(..., max_length=300)


@router.get("/hospitality/reservations/{reservation_id}/folio")
def get_folio(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=folio.get_folio(db, _org_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/charges")
def add_charge(reservation_id: UUID, body: ChargeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=folio.add_entry(db, _org_id(org), _user_id(org), reservation_id, body.kind, body.description, body.amount_kobo,
                                        enforce_limit=True, is_manager=hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/payments")
def take_payment(reservation_id: UUID, body: PaymentIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=folio.record_payment(db, _org_id(org), _user_id(org), reservation_id, body.amount_kobo, body.method,
                                            body.reference, body.note, body.payment_account_id, body.advance))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/refunds")
def refund(reservation_id: UUID, body: RefundIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=folio.refund(db, _org_id(org), _user_id(org), reservation_id, body.amount_kobo, body.method, body.reason,
                                  body.payment_account_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/reservations/{reservation_id}/confirmation")
def confirmation(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=folio.confirmation_text(db, _org_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/keep-money")
def keep_money(reservation_id: UUID, body: KeepIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=folio.keep_money(db, _org_id(org), _user_id(org), reservation_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/reservations/{reservation_id}/statement.pdf")
def statement_pdf(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        data, name = statements.render_pdf(statements.build(db, _org_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="{name}"', "Cache-Control": "private, no-store"})


@router.get("/hospitality/reservations/{reservation_id}/statement-slip")
def statement_slip(reservation_id: UUID, paper: int = Query(80, ge=58, le=80), db=Depends(get_supabase), org=Depends(get_current_org)):
    """SERVICE-BILL-1: the statement on till-roll paper."""
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data={"html": slips.ledger_slip(db, _org_id(org), reservation_id, paper, org.get("full_name"))})
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/reservations/{reservation_id}/statement-share")
def statement_share(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=statements.share(db, _org_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/statement-email")
def statement_email(reservation_id: UUID, body: StatementEmailIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=statements.send_email(db, _org_id(org), _user_id(org), reservation_id, body.email))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/folio-entries/{entry_id}/void")
def void_entry(entry_id: UUID, body: VoidIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=folio.void_entry(db, _org_id(org), _user_id(org), entry_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/payments/{receipt_id}/void")
def void_payment(receipt_id: UUID, body: VoidIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=folio.void_payment(db, _org_id(org), _user_id(org), receipt_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


class AccountIn(_Strict):
    kind: Literal["bank", "pos"]
    label: Optional[str] = Field(None, max_length=60)
    bank_name: Optional[str] = Field(None, max_length=100)
    account_name: Optional[str] = Field(None, max_length=200)
    account_number: Optional[str] = Field(None, max_length=40)


class AccountPatch(_Strict):
    kind: Optional[Literal["bank", "pos"]] = None
    label: Optional[str] = Field(None, max_length=60)
    bank_name: Optional[str] = Field(None, max_length=100)
    account_name: Optional[str] = Field(None, max_length=200)
    account_number: Optional[str] = Field(None, max_length=40)
    active: Optional[bool] = None


@router.get("/hospitality/properties/{property_id}/payment-accounts")
def list_accounts(property_id: UUID, active: bool = False, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=folio.list_accounts(db, _org_id(org), property_id, active_only=active))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/payment-accounts")
def create_account(property_id: UUID, body: AccountIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=folio.create_account(db, _org_id(org), _user_id(org), property_id, body.model_dump(exclude_unset=True)))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/payment-accounts/{account_id}")
def update_account(account_id: UUID, body: AccountPatch, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=folio.update_account(db, _org_id(org), _user_id(org), account_id, body.model_dump(exclude_unset=True)))
    except hosp.HospError as e:
        return _fail(e)


# ---------------------------------------------------------------- REFUND-1: money owed to guests

class RefundDetailsIn(_Strict):
    method: Literal["transfer", "cash"]
    bank_name: Optional[str] = Field(None, max_length=80)
    account_number: Optional[str] = Field(None, max_length=30)
    account_name: Optional[str] = Field(None, max_length=120)


class RefundDoneIn(_Strict):
    amount_kobo: int = Field(..., ge=1, le=1_000_000_000_000_000)
    method: Literal["cash", "bank_transfer"]
    payment_account_id: Optional[UUID] = None


@router.get("/hospitality/properties/{property_id}/refunds")
def refunds_overview(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=refunds.overview(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/refunds/waiting")
def refunds_waiting(db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return ok(data={"total": 0, "properties": []})
    ids = [p["id"] for p in (db.table("properties").select("id").eq("org_id", _org_id(org)).execute().data or [])]
    return ok(data=refunds.waiting_count(db, _org_id(org), ids))


@router.get("/hospitality/reservations/{reservation_id}/refund-request")
def refund_detail(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=refunds.detail(db, _org_id(org), reservation_id, hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/refund-request")
def refund_ask(reservation_id: UUID, body: RefundDetailsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=refunds.add_details(db, _org_id(org), _user_id(org), reservation_id, body.model_dump()))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/refund-done")
def refund_done(reservation_id: UUID, body: RefundDoneIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        data = body.model_dump()
        data["payment_account_id"] = str(data["payment_account_id"]) if data["payment_account_id"] else None
        return ok(data=refunds.done(db, _org_id(org), _user_id(org), reservation_id, data))
    except hosp.HospError as e:
        return _fail(e)
