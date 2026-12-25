"""
backend/app/routers/hospitality_orders.py
HOSP-6b - orders at a table or the bar, the kitchen / bar ticket screen, paying and charging to a room.

  GET   /hospitality/properties/{id}/orders?which=open|closed      POST .../orders {outlet, table_id?, guest_name?, note?}
  GET   /hospitality/orders/{id}                                    the order with its lines, totals and bill
  POST  /hospitality/orders/{id}/lines {menu_item_id, quantity, note?}
  PATCH /hospitality/order-lines/{id} {quantity}                    only before it is sent
  POST  /hospitality/order-lines/{id}/void {reason?}                a reason is needed once it has been sent (wastage)
  POST  /hospitality/orders/{id}/send                               to the kitchen / bar; stock leaves per the property setting
  POST  /hospitality/orders/{id}/settle {mode: pay|room, method?, payment_account_id?, reference?, reservation_id?}
  POST  /hospitality/orders/{id}/void {reason?}                      only while nothing has been sent
  POST  /hospitality/orders/{id}/correction {lines?, add?, method?, reason, preview?}   cancel sent items / correct a paid order
  GET   /hospitality/properties/{id}/order-corrections               (manager) waiting
  POST  /hospitality/order-corrections/{id}/decide {approve, note?}  (manager)
  GET   /hospitality/properties/{id}/kitchen?place=kitchen|bar     tickets being worked on
  POST  /hospitality/order-lines/{id}/status {status: preparing|ready|served}
  GET   /hospitality/properties/{id}/floor | /my-orders            order takers: tables and rooms; the orders I took
  GET   /hospitality/properties/{id}/in-house                       checked-in guests, for charge to room

Who: managers, front desk and cashiers (permission pos_cashier) take and settle orders. Kitchen staff (permission kitchen) can
see the tickets and move them on. Order takers (permission order_taker: waiters, housekeepers) take, send, serve and deliver,
and never handle money, void or cancel. Nobody else is let in. Costs are never returned.
"""
from __future__ import annotations

from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _perms, _user_id
from app.services import hospitality_roomorder_service as roomorder
from app.services import branch_access
from app.services import hospitality_service as hosp
from app.services import order_correction_service as corrections
from app.services import order_pages_service as pages
from app.services.invoice_service import InvoiceError
from app.services import order_floor_service as floor
from app.services import order_trail_service as trail
from app.services import orders_service as orders
from app.services import sales_points_service as sp
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OrderNewIn(_Strict):
    outlet: Literal["restaurant", "bar", "room_service"] = "restaurant"
    table_id: Optional[UUID] = None
    section_id: Optional[UUID] = None
    guest_name: Optional[str] = Field(None, max_length=80)
    note: Optional[str] = Field(None, max_length=300)
    reservation_id: Optional[UUID] = None        # room service: the checked-in guest it goes to


class LineNewIn(_Strict):
    menu_item_id: UUID
    quantity: int = Field(1, ge=1, le=99)
    note: Optional[str] = Field(None, max_length=200)


class LineQtyIn(_Strict):
    quantity: Optional[int] = Field(None, ge=1, le=99)
    note: Optional[str] = Field(None, max_length=200)          # POS stage 2: "" clears it


class ReasonIn(_Strict):
    reason: Optional[str] = Field(None, max_length=200)


class SettleIn(_Strict):
    mode: Literal["pay", "room"]
    method: Optional[Literal["cash", "pos", "bank_transfer", "ussd", "other"]] = None
    payment_account_id: Optional[UUID] = None
    reference: Optional[str] = Field(None, max_length=200)
    reservation_id: Optional[UUID] = None


class StatusIn(_Strict):
    status: Literal["preparing", "ready", "served"]


def can_money(org: dict) -> bool:
    """Takes payment, charges rooms, voids and cancels."""
    p = _perms(org)
    return hosp.can_manage(org) or p.get("front_desk") is True or p.get("pos_cashier") is True


def can_order(org: dict) -> bool:
    """Takes orders and sends them. An order taker (waiter, housekeeper) does only this and carries them: no money."""
    return can_money(org) or _perms(org).get("order_taker") is True


def can_cook(org: dict) -> bool:
    return can_money(org) or _perms(org).get("kitchen") is True


def can_kitchen(org: dict) -> bool:
    """Anyone who may look at an order."""
    return can_order(org) or _perms(org).get("kitchen") is True


def _only_cashier():
    return JSONResponse(status_code=403, content={"success": False, "data": None, "error": {"code": "FORBIDDEN", "message": "Ask a cashier to do that."}})


def _guard(db, org: dict, order_id=None, line_id=None) -> None:
    """Refuse anything on an order of a sales point this person is not assigned to."""
    org_id = _org_id(org)
    if line_id is not None:
        order_id = orders._line(db, org_id, line_id)["order_id"]
    order = orders._order(db, org_id, order_id)
    sp.need(sp.access(db, org, order["property_id"]), order)


@router.get("/hospitality/properties/{property_id}/orders")
def order_list(property_id: UUID, which: Literal["open", "closed"] = Query("open"), page: Optional[int] = Query(None, ge=1),
               page_size: int = Query(20, ge=1, le=100), point_id: Optional[UUID] = Query(None),
               state: Literal["all", "ready", "pay", "new", "kitchen", "empty"] = Query("all"), q: Optional[str] = Query(None, max_length=60),
               db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_kitchen(org):
        return _deny()
    try:
        if page is not None:                                       # POS-2: open orders a page at a time
            return ok(data=pages.open_page(db, _org_id(org), property_id, sp.access(db, org, property_id), point_id, state, q or "", page, page_size))
        return ok(data=orders.list_orders(db, _org_id(org), property_id, which, sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/orders")
def order_new(property_id: UUID, body: OrderNewIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        data = body.model_dump(mode="json")
        sp.new_order_check(db, _org_id(org), property_id, sp.access(db, org, property_id), data)
        return ok(data=orders.open_order(db, _org_id(org), _user_id(org), property_id, data))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/floor")
def order_floor(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        return ok(data=floor.floor(db, _org_id(org), property_id, sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/my-orders")
def my_orders(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        return ok(data=floor.mine(db, _org_id(org), _user_id(org), property_id, sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/orders/{order_id}")
def order_get(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_kitchen(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        return ok(data=orders.get_order(db, _org_id(org), order_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/orders/{order_id}/trail")
def order_trail(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    """TRAIL-1: where one order went (who did what and when, where it counted, which stock moved). Cashiers, front desk and managers."""
    if not can_money(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        return ok(data=trail.trail(db, _org_id(org), order_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/orders/{order_id}/lines")
def line_new(order_id: UUID, body: LineNewIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        return ok(data=orders.add_line(db, _org_id(org), _user_id(org), order_id, body.model_dump(mode="json")))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/order-lines/{line_id}")
def line_qty(line_id: UUID, body: LineQtyIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        _guard(db, org, line_id=line_id)
        if body.quantity is None and body.note is None:
            raise orders._bad("Enter a quantity or a note.", "quantity")
        data = None
        if body.quantity is not None:
            data = orders.set_quantity(db, _org_id(org), _user_id(org), line_id, body.quantity)
        if body.note is not None:
            data = orders.set_note(db, _org_id(org), line_id, body.note)
        return ok(data=data)
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/order-lines/{line_id}/void")
def line_void(line_id: UUID, body: ReasonIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        _guard(db, org, line_id=line_id)
        status = orders._line(db, _org_id(org), line_id)["status"]
        if not can_money(org) and status != "new":
            return _only_cashier()
        if status != "new":                             # ORDER-CORR-1: say where it went, and a manager approves
            raise orders._state("This item was already sent. Use Cancel item, and say whether it was returned to stock or wasted.")
        return ok(data=orders.void_line(db, _org_id(org), _user_id(org), line_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/order-lines/{line_id}/status")
def line_status(line_id: UUID, body: StatusIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_kitchen(org):
        return _deny()
    try:
        _guard(db, org, line_id=line_id)
        if not can_cook(org) and not (body.status == "served" and orders._line(db, _org_id(org), line_id)["status"] == "ready"):
            return _only_cashier()
        return ok(data=orders.set_line_status(db, _org_id(org), _user_id(org), line_id, body.status))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/orders/{order_id}/send")
def order_send(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        return ok(data=orders.send(db, _org_id(org), _user_id(org), order_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/orders/{order_id}/settle")
def order_settle(order_id: UUID, body: SettleIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_money(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        return ok(data=orders.settle(db, _org_id(org), _user_id(org), order_id, body.model_dump(mode="json")))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/orders/{order_id}/deliver")
def order_deliver(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        return ok(data=orders.deliver(db, _org_id(org), _user_id(org), order_id))
    except hosp.HospError as e:
        return _fail(e)


@router.delete("/hospitality/orders/{order_id}")
def order_delete(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        if not can_money(org) and str(orders._order(db, _org_id(org), order_id).get("opened_by")) != str(_user_id(org)):
            return _only_cashier()
        return ok(data=orders.delete_order(db, _org_id(org), _user_id(org), order_id))
    except hosp.HospError as e:
        return _fail(e)


class CorrectionLineIn(_Strict):
    line_id: UUID
    quantity: int = Field(..., ge=0, le=99)
    returned: Optional[bool] = None


class CorrectionAddIn(_Strict):
    menu_item_id: UUID
    quantity: int = Field(1, ge=1, le=99)


class CorrectionIn(_Strict):
    lines: list[CorrectionLineIn] = Field(default_factory=list, max_length=60)
    add: list[CorrectionAddIn] = Field(default_factory=list, max_length=20)
    method: Optional[str] = Field(None, max_length=20)
    payment_account_id: Optional[UUID] = None
    reason: Optional[str] = Field(None, max_length=200)
    preview: bool = False


class DecideIn(_Strict):
    approve: bool
    note: Optional[str] = Field(None, max_length=200)


@router.post("/hospitality/orders/{order_id}/correction")
def order_correction(order_id: UUID, body: CorrectionIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    """ORDER-CORR-1: cancel sent items, or correct a paid order. The front desk asks; a manager's own change applies at once."""
    if not can_money(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        data = body.model_dump(mode="json")
        manager = hosp.can_manage(org)
        out = corrections.request(db, _org_id(org), _user_id(org), order_id, data, manager=manager)
        return ok(data={**out, "manager": manager})
    except hosp.HospError as e:
        return _fail(e)
    except InvoiceError as e:
        return _fail(hosp.HospError(e.code, e.message, e.status))


@router.get("/hospitality/approval-branch")
def approval_branch(request: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    """APPROVE-OPEN-1: which branch a tapped approval alert belongs to, so the screen opens in the right place."""
    if not hosp.can_manage(org):
        return _deny()
    for table in ("order_corrections", "discount_requests", "comp_requests"):
        rows = db.table(table).select("property_id").eq("org_id", _org_id(org)).eq("id", str(request)).limit(1).execute().data
        if rows:
            pid = str(rows[0]["property_id"])
            allowed = branch_access.allowed(db, org)
            return ok(data={"property_id": pid if allowed is None or pid in allowed else None})
    return ok(data={"property_id": None})


@router.get("/hospitality/properties/{property_id}/order-corrections")
def correction_list(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    return ok(data=corrections.waiting(db, _org_id(org), property_id))


@router.post("/hospitality/order-corrections/{correction_id}/decide")
def correction_decide(correction_id: UUID, body: DecideIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        _guard(db, org, corrections._row(db, _org_id(org), correction_id)["order_id"])
        return ok(data=corrections.decide(db, _org_id(org), _user_id(org), correction_id, body.approve, body.note))
    except hosp.HospError as e:
        return _fail(e)
    except InvoiceError as e:
        return _fail(hosp.HospError(e.code, e.message, e.status))


@router.post("/hospitality/orders/{order_id}/void")
def order_void(order_id: UUID, body: ReasonIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_money(org):
        return _deny()
    try:
        _guard(db, org, order_id)
        if any(ln["status"] not in ("new", "void") for ln in orders._lines(db, _org_id(org), order_id)):     # ORDER-CORR-1
            raise orders._state("Something on this order was already sent. Say for each item whether it was returned to stock or wasted.")
        return ok(data=orders.void_order(db, _org_id(org), _user_id(org), order_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/kitchen")
def kitchen(property_id: UUID, place: Literal["kitchen", "bar"] = Query("kitchen"), point_id: Optional[UUID] = Query(None),
            db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_cook(org):
        return _deny()
    try:
        return ok(data=orders.kitchen(db, _org_id(org), property_id, place, point_id, sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/in-house")
def in_house(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_order(org):
        return _deny()
    try:
        return ok(data=orders.in_house(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


# ---------------------------------------------------------------- HOSP-3k: orders guests place from the QR code in their room
class DeclineIn(_Strict):
    reason: Optional[str] = Field(None, max_length=200)


@router.get("/hospitality/properties/{property_id}/guest-orders")
def guest_orders(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_money(org):
        return _deny()
    try:
        return ok(data=roomorder.waiting(db, _org_id(org), property_id, sp.access(db, org, property_id)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/guest-orders/{order_id}/confirm")
def guest_order_confirm(order_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_money(org):
        return _deny()
    try:
        o = roomorder._mine(db, _org_id(org), order_id)
        roomorder.check_access(db, _org_id(org), order_id, sp.access(db, org, o["property_id"]))
        return ok(data=roomorder.confirm(db, _org_id(org), _user_id(org), order_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/guest-orders/{order_id}/decline")
def guest_order_decline(order_id: UUID, body: DeclineIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_money(org):
        return _deny()
    try:
        o = roomorder._mine(db, _org_id(org), order_id)
        roomorder.check_access(db, _org_id(org), order_id, sp.access(db, org, o["property_id"]))
        return ok(data=roomorder.decline(db, _org_id(org), _user_id(org), order_id, body.reason))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/room-codes")
def room_codes(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=roomorder.room_codes(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/rooms/{unit_id}/room-code/new")
def room_code_new(unit_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=roomorder.rotate_code(db, _org_id(org), unit_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/room-codes/{unit_id}/qr.svg")
def room_code_qr(property_id: UUID, unit_id: UUID, download: bool = False, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        row = next((c for c in roomorder.room_codes(db, _org_id(org), property_id) if str(c["unit_id"]) == str(unit_id)), None)
    except hosp.HospError as e:
        return _fail(e)
    if not row:
        return _fail(hosp._missing("Room"))
    headers = {"Cache-Control": "no-store"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="room-{row["number"]}-qr.svg"'
    return Response(content=roomorder.qr_svg(row["url"]), media_type="image/svg+xml", headers=headers)


# ---------------------------------------------------------------- HOSP-9a: QR codes for restaurant tables
@router.get("/hospitality/properties/{property_id}/table-codes")
def table_codes(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=roomorder.table_codes(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/tables/{table_id}/table-code/new")
def table_code_new(table_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=roomorder.rotate_table_code(db, _org_id(org), table_id))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/table-codes/{table_id}/qr.svg")
def table_code_qr(property_id: UUID, table_id: UUID, download: bool = False, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        row = next((c for c in roomorder.table_codes(db, _org_id(org), property_id) if str(c["table_id"]) == str(table_id)), None)
    except hosp.HospError as e:
        return _fail(e)
    if not row:
        return _fail(hosp._missing("Table"))
    headers = {"Cache-Control": "no-store"}
    if download:
        safe = "".join(ch if ch.isalnum() else "-" for ch in str(row["name"]))[:30] or "table"
        headers["Content-Disposition"] = f'attachment; filename="table-{safe}-qr.svg"'
    return Response(content=roomorder.qr_svg(row["url"]), media_type="image/svg+xml", headers=headers)
