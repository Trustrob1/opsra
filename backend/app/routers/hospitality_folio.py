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
  GET  /hospitality/reservations/{id}/confirmation   message text and a wa.me link
  POST /hospitality/folio-entries/{id}/void          {reason}                              (manager)
  POST /hospitality/payments/{receipt_id}/void       {reason}                              (manager)

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _user_id, can_front_desk
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])

Method = Literal["cash", "pos", "bank_transfer", "ussd", "other"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ChargeIn(_Strict):
    kind: Literal["extra", "discount"]
    description: str = Field(..., max_length=200)
    amount_kobo: int = Field(..., ge=1, le=1_000_000_000)


class PaymentIn(_Strict):
    amount_kobo: int = Field(..., ge=1, le=1_000_000_000)
    method: Method
    reference: Optional[str] = Field(None, max_length=200)
    note: Optional[str] = Field(None, max_length=200)


class RefundIn(_Strict):
    amount_kobo: int = Field(..., ge=1, le=1_000_000_000)
    method: Method
    reason: str = Field(..., max_length=200)


class VoidIn(_Strict):
    reason: str = Field(..., max_length=300)


@router.get("/hospitality/reservations/{reservation_id}/folio")
def get_folio(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=folio.get_folio(db, _org_id(org), reservation_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/charges")
def add_charge(reservation_id: UUID, body: ChargeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=folio.add_entry(db, _org_id(org), _user_id(org), reservation_id, body.kind, body.description, body.amount_kobo))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/payments")
def take_payment(reservation_id: UUID, body: PaymentIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_front_desk(org):
        return _deny()
    try:
        return ok(data=folio.record_payment(db, _org_id(org), _user_id(org), reservation_id, body.amount_kobo, body.method,
                                            body.reference, body.note))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/reservations/{reservation_id}/refunds")
def refund(reservation_id: UUID, body: RefundIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=folio.refund(db, _org_id(org), _user_id(org), reservation_id, body.amount_kobo, body.method, body.reason))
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
