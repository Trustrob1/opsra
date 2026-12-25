"""
backend/app/services/order_discount_service.py
ORDER-DISC-1 - a discount on a food or drink order.

It reuses the room-discount rules: the front desk may give up to the property's staff_discount_limit_pct; anything bigger
goes to the manager through the same discount_requests list as room discounts. A discount is never 100% (that is what
Complimentary is for). While the order is open the discount is shared over its lines on the fly; when the order is settled
each line keeps its share (pos_order_lines.discount_kobo) so reports and receipts never change afterwards.
"""
from __future__ import annotations

from typing import Any, Optional

from app.services import booking_flow_service as bf
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import reservation_service as rs

CLEARED = {"discount_percent": None, "discount_amount_kobo": None, "discount_reason": None, "discount_by": None,
           "discount_approved_by": None}


def pending(db, org_id: str, order_id: Any) -> list:
    return rs._rows(db.table("discount_requests").select("*").eq("org_id", org_id).eq("order_id", str(order_id))
                    .eq("status", "pending").execute())


def _where(order: dict) -> str:
    return order.get("table_name") or (f"room {order['room_number']}" if order.get("room_number") else f"order #{order['number']}")


def _asked_amount(body: dict, subtotal: int) -> tuple:
    """(percent or None, amount in kobo) from {percent} or {amount_kobo}."""
    pct, amt = body.get("percent"), body.get("amount_kobo")
    if pct not in (None, ""):
        try:
            pct = round(float(pct), 2)
        except (TypeError, ValueError):
            raise rs._bad("Enter the discount as a number, like 5.", "percent")
        if not 0 < pct < 100:
            raise rs._bad("A discount must be more than 0% and less than 100%. To give it free, use Complimentary.", "percent")
        amount = int(round(subtotal * pct / 100))
    else:
        if isinstance(amt, bool) or not isinstance(amt, int) or amt <= 0:
            raise rs._bad("Enter the discount as a whole amount in naira.", "amount")
        pct, amount = None, amt
        if amount >= subtotal:
            raise rs._bad("A discount must be less than the order. To give it free, use Complimentary.", "amount")
    if amount <= 0:
        raise rs._bad("That discount comes to nothing. Enter a bigger one.", "discount")
    return pct, amount


def set_discount(db, org_id: str, user_id: Optional[str], order_id: Any, body: dict, approver: bool = False) -> dict:
    order = orders._order(db, org_id, order_id)
    orders._need_open(order)
    if pending(db, org_id, order["id"]):
        raise hosp.HospError("ALREADY_ASKED", "A manager has not answered the earlier discount request for this order yet.", 409)
    reason = bf._reason(body)
    subtotal = orders.gross(orders._lines(db, org_id, order["id"]))
    if subtotal <= 0:
        raise rs._bad("There is nothing to discount on this order.", "lines")
    pct, amount = _asked_amount(body, subtotal)
    limit = bf.discount_limit_pct(db, org_id, order["property_id"])
    if approver or amount <= bf.allowed_discount_kobo(subtotal, limit):
        orders._patch_order(db, org_id, order["id"], {"discount_percent": pct, "discount_amount_kobo": None if pct else amount,
                                                      "discount_reason": reason, "discount_by": user_id,
                                                      "discount_approved_by": user_id if approver else None})
        return {"status": "applied", "order": orders.get_order(db, org_id, order["id"])}
    row = {"org_id": org_id, "property_id": str(order["property_id"]), "order_id": str(order["id"]),
           "percent": round(amount * 100 / subtotal, 2), "amount_kobo": amount, "reason": reason, "status": "pending",
           "requested_by": user_id, "created_at": rs._now()}
    made = rs._rows(db.table("discount_requests").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save that. Please try again.", 503)
    who = bf._user_name(db, org_id, user_id) or "Front desk"
    bf._notify_managers(db, org_id, "Discount needs your approval",
                        f"{who} asks for {folio._money(amount)} off {_where(order)}: {reason}", str(made[0]["id"]))
    return {"status": "requested", "limit_pct": limit, "order": orders.get_order(db, org_id, order["id"])}


def remove_discount(db, org_id: str, user_id: Optional[str], order_id: Any) -> dict:
    """Take the discount off, or withdraw one that is still waiting."""
    order = orders._order(db, org_id, order_id)
    orders._need_open(order)
    for q in pending(db, org_id, order["id"]):
        db.table("discount_requests").update({"status": "declined", "decided_by": user_id, "decided_at": rs._now(),
                                              "decision_note": "Withdrawn"}).eq("org_id", org_id).eq("id", q["id"]).execute()
    orders._patch_order(db, org_id, order["id"], dict(CLEARED))
    return {"order": orders.get_order(db, org_id, order["id"])}


def approve(db, org_id: str, manager_id: Optional[str], q: dict) -> None:
    """A manager approved a request: put exactly the amount they saw on the order."""
    order = orders._order(db, org_id, q["order_id"])
    if order.get("status") != "open":
        raise hosp.HospError("INVALID_STATE", "That order is already closed, so a discount can't be added.", 409)
    if int(q["amount_kobo"]) >= orders.gross(orders._lines(db, org_id, order["id"])):
        raise hosp.HospError("INVALID_STATE", "The order is now smaller than this discount. Decline it and ask again.", 409)
    orders._patch_order(db, org_id, order["id"], {"discount_percent": None, "discount_amount_kobo": int(q["amount_kobo"]),
                                                  "discount_reason": q["reason"], "discount_by": q.get("requested_by"),
                                                  "discount_approved_by": manager_id})


def describe(db, org_id: str, q: dict) -> dict:
    """The parts of a request that the manager's card shows for an order."""
    rows = rs._rows(db.table("pos_orders").select("*").eq("org_id", org_id).eq("id", str(q["order_id"])).limit(1).execute())
    order = rows[0] if rows else {"number": ""}
    return {"order_number": order.get("number"), "guest_name": order.get("guest_name") or _where(order).capitalize(),
            "rooms": 0, "check_in": None, "order_total_kobo": orders.gross(orders._lines(db, org_id, q["order_id"]))}
