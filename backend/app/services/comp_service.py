"""
backend/app/services/comp_service.py
REPORTS-4a - complimentary food, drinks and room nights.

A manager gives them directly. Anyone else asks, and a manager approves. Once given:
  an order line is marked `comp`: it stays on the order (and its stock leaves as usual) but costs the guest nothing;
  a room night becomes a discount line on the bill marked `is_comp`, so every bill, statement and balance already agrees.
The menu or room price is kept as the "value given away"; the ingredient cost of a free dish or drink is kept as its cost.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any, Optional

from app.services import booking_flow_service as bf
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import restaurant_service as rest

logger = logging.getLogger(__name__)

REASONS = {"guest_complaint": "Guest complaint", "management_guest": "Management guest", "staff_meal": "Staff meal", "staff": "Staff",
           "promotion": "Promotion", "other": "Other"}


def _reason(reason_type: Any, note: Any) -> tuple:
    if reason_type not in REASONS:
        raise rs._bad("Choose why it is free.", "reason_type")
    text = hosp._text(note, "note", 200, required=False) or None
    if reason_type == "other" and not text:
        raise rs._bad("Add a short note saying why.", "note")
    return reason_type, text


def _costs(db, org_id: str, lines: list) -> dict:
    """{line id: ingredient cost in kobo, or None when a cost price is missing}."""
    ids = sorted({str(ln["menu_item_id"]) for ln in lines if ln.get("menu_item_id")})
    if not ids:
        return {}
    recipe = rs._rows(db.table("recipe_lines").select("menu_item_id, product_id, quantity").eq("org_id", org_id)
                      .in_("menu_item_id", ids).execute())
    costing = rest._costing(db, org_id, recipe)
    out: dict = {}
    for ln in lines:
        mine = [x for x in recipe if str(x["menu_item_id"]) == str(ln.get("menu_item_id"))]
        total, known = 0.0, bool(mine)
        for x in mine:
            cost = costing.get(str(x["product_id"]))
            if cost is None:
                known = False
                break
            total += float(cost) * float(x.get("quantity") or 0)
        out[ln["id"]] = int(round(total * 100 * int(ln.get("quantity") or 0))) if known else None
    return out


def _save(db, row: dict) -> dict:
    made = rs._rows(db.table("comp_requests").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save that. Please try again.", 503)
    return made[0]


def _pending(db, org_id: str, column: str, value: Any) -> list:
    return rs._rows(db.table("comp_requests").select("*").eq("org_id", org_id).eq(column, str(value)).eq("status", "pending").execute())


def _tell_managers(db, org_id: str, user_id: Optional[str], what: str, request_id: str) -> None:
    who = bf._user_name(db, org_id, user_id) or "A staff member"
    bf._notify_managers(db, org_id, "Complimentary needs your approval", f"{who} asks to give {what} free.", request_id)


# ---------------------------------------------------------------- food and drinks

def _free_lines(db, org_id: str, order: dict, line_ids: list) -> list:
    wanted = {str(i) for i in line_ids or []}
    if not wanted:
        raise rs._bad("Tick what is free.", "line_ids")
    lines = [ln for ln in orders._lines(db, org_id, order["id"]) if str(ln["id"]) in wanted]
    if len(lines) != len(wanted) or any(ln["status"] == "void" for ln in lines):
        raise rs._bad("Choose items that are still on this order.", "line_ids")
    if any(ln.get("comp") for ln in lines):
        raise rs._bad("One of those is already complimentary.", "line_ids")
    return lines


def _apply_order(db, org_id: str, request: dict) -> None:
    for it in request.get("items") or []:
        db.table("pos_order_lines").update({"comp": True, "comp_at": rs._now(), "comp_cost_kobo": it.get("cost_kobo")}) \
            .eq("org_id", org_id).eq("id", str(it["line_id"])).execute()


def request_order(db, org_id: str, user_id: Optional[str], order_id: Any, line_ids: list, reason_type: Any, note: Any,
                  approver: bool = False) -> dict:
    order = orders._order(db, org_id, order_id)
    orders._need_open(order)
    reason_type, note = _reason(reason_type, note)
    lines = _free_lines(db, org_id, order, line_ids)
    asked = {str(i.get("line_id")) for q in _pending(db, org_id, "order_id", order["id"]) for i in q.get("items") or []}
    if asked & {str(ln["id"]) for ln in lines}:
        raise hosp.HospError("ALREADY_ASKED", "A manager has not answered the earlier request for this yet.", 409)
    value = sum(int(ln["price_kobo"]) * int(ln["quantity"]) for ln in lines)
    if value <= 0:
        raise rs._bad("Those items cost nothing already.", "line_ids")
    costs = _costs(db, org_id, lines)
    items = [{"line_id": str(ln["id"]), "label": f"{ln['quantity']} × {ln['name']}", "value_kobo": int(ln["price_kobo"]) * int(ln["quantity"]),
              "cost_kobo": costs.get(ln["id"])} for ln in lines]
    row = {"org_id": org_id, "property_id": str(order["property_id"]), "kind": "order", "order_id": str(order["id"]), "items": items,
           "value_kobo": value, "reason_type": reason_type, "note": note, "status": "approved" if approver else "pending",
           "requested_by": user_id, "decided_by": user_id if approver else None, "decided_at": rs._now() if approver else None,
           "created_at": rs._now()}
    made = _save(db, row)
    if approver:
        _apply_order(db, org_id, made)
    else:
        where = order.get("table_name") or (f"room {order['room_number']}" if order.get("room_number") else f"order #{order['number']}")
        _tell_managers(db, org_id, user_id, f"{folio._money(value)} on {where}", str(made["id"]))
    return {"request": made, "order": orders.get_order(db, org_id, order["id"])}


# ---------------------------------------------------------------- room nights

def free_nights(db, org_id: str, reservation_id: Any) -> dict:
    """Each night of a booking: its price, and whether it is free already or waiting for a manager."""
    r = rs._reservation(db, org_id, reservation_id)
    given = {str(e.get("comp_night"))[:10] for e in rs._rows(db.table("folio_entries").select("comp_night, is_comp, voided_at")
             .eq("org_id", org_id).eq("reservation_id", str(r["id"])).execute()) if e.get("is_comp") and not e.get("voided_at")}
    asked = {str(i.get("date")) for q in _pending(db, org_id, "reservation_id", r["id"]) for i in q.get("items") or []}
    return {"nights": [{"date": str(n.get("date"))[:10], "rate_kobo": int(n.get("rate_kobo") or 0),
                        "state": "free" if str(n.get("date"))[:10] in given else "waiting" if str(n.get("date"))[:10] in asked else "paid"}
                       for n in r.get("nightly_rates") or []]}


def _night_label(iso: str) -> str:
    return date.fromisoformat(iso).strftime("%a %d %b").replace(" 0", " ")


def _apply_room(db, org_id: str, user_id: Optional[str], request: dict) -> None:
    r = rs._reservation(db, org_id, request["reservation_id"])
    folio._need_open(r, "Making a night free")
    if int(request["value_kobo"]) > folio._view(db, org_id, r)["charges_kobo"]:
        raise rs._bad("That is more than what is left on the bill.", "dates")
    who = bf._user_name(db, org_id, user_id) or "a manager"
    why = REASONS.get(request["reason_type"], "Other")
    for it in request.get("items") or []:
        db.table("folio_entries").insert({"org_id": org_id, "reservation_id": r["id"], "kind": "discount",
            "description": f"Complimentary night {_night_label(it['date'])}: {why} (approved by {who})"[:200],
            "amount_kobo": int(it["value_kobo"]), "is_comp": True, "comp_night": it["date"], "created_by": user_id,
            "created_at": rs._now()}).execute()
    rs._event(db, org_id, r["id"], "discount_given", user_id, {"amount_kobo": int(request["value_kobo"]), "complimentary": True})


def request_room(db, org_id: str, user_id: Optional[str], reservation_id: Any, dates: list, reason_type: Any, note: Any,
                 approver: bool = False) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    folio._need_open(r, "Making a night free")
    reason_type, note = _reason(reason_type, note)
    nights = {n["date"]: n for n in free_nights(db, org_id, r["id"])["nights"]}
    wanted = sorted({str(d)[:10] for d in dates or []})
    if not wanted:
        raise rs._bad("Tick the nights that are free.", "dates")
    if any(d not in nights for d in wanted):
        raise rs._bad("Choose nights of this booking.", "dates")
    if any(nights[d]["state"] != "paid" for d in wanted):
        raise hosp.HospError("ALREADY_ASKED", "One of those nights is already free or waiting for a manager.", 409)
    items = [{"date": d, "label": _night_label(d), "value_kobo": nights[d]["rate_kobo"]} for d in wanted if nights[d]["rate_kobo"] > 0]
    value = sum(i["value_kobo"] for i in items)
    if value <= 0:
        raise rs._bad("Those nights cost nothing already.", "dates")
    if value > folio._view(db, org_id, r)["charges_kobo"]:
        raise rs._bad("That is more than what is left on the bill. Remove a discount first.", "dates")
    row = {"org_id": org_id, "property_id": str(r["property_id"]), "kind": "room", "reservation_id": str(r["id"]), "items": items,
           "value_kobo": value, "reason_type": reason_type, "note": note, "status": "approved" if approver else "pending",
           "requested_by": user_id, "decided_by": user_id if approver else None, "decided_at": rs._now() if approver else None,
           "created_at": rs._now()}
    made = _save(db, row)
    if approver:
        _apply_room(db, org_id, user_id, made)
    else:
        _tell_managers(db, org_id, user_id, f"{len(items)} night(s) ({folio._money(value)}) to {r.get('guest_name') or 'a guest'}", str(made["id"]))
    return {"request": made}


# ---------------------------------------------------------------- manager

def _describe(db, org_id: str, q: dict, names: dict) -> dict:
    title, guest = "Booking", None
    if q["kind"] == "order":
        o = rs._rows(db.table("pos_orders").select("number, table_name, room_number, guest_name").eq("org_id", org_id)
                     .eq("id", str(q["order_id"])).limit(1).execute())
        o = o[0] if o else {}
        title = o.get("table_name") or (f"Room {o['room_number']}" if o.get("room_number") else f"Order #{o.get('number', '')}")
        guest = o.get("guest_name")
    else:
        r = rs._reservation(db, org_id, q["reservation_id"])
        guest, title = r.get("guest_name"), r.get("guest_name") or "Booking"
    costs = [i.get("cost_kobo") for i in q.get("items") or []]
    return {**q, "title": title, "guest_name": guest, "reason": REASONS.get(q.get("reason_type"), "Other"),
            "cost_kobo": sum(costs) if q["kind"] == "order" and all(c is not None for c in costs) else (0 if q["kind"] == "room" else None),
            "requested_by_name": names.get(str(q.get("requested_by")))}


def list_pending(db, org_id: str, property_id: Any) -> list:
    prop = hosp._property(db, org_id, property_id)
    rows = rs._rows(db.table("comp_requests").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                    .eq("status", "pending").order("created_at").execute())[:50]
    names = {str(i): bf._user_name(db, org_id, i) for i in {r.get("requested_by") for r in rows if r.get("requested_by")}}
    return [_describe(db, org_id, r, names) for r in rows]


def decide(db, org_id: str, manager_id: Optional[str], request_id: Any, approve: bool, note: Any = None) -> dict:
    rows = rs._rows(db.table("comp_requests").select("*").eq("org_id", org_id).eq("id", str(request_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Request")
    q = rows[0]
    if q["status"] != "pending":
        raise hosp.HospError("INVALID_STATE", f"This request was already {q['status']}.", 409)
    why = hosp._text(note, "note", 200, required=False) or None
    if approve:
        if q["kind"] == "order":
            order = orders._order(db, org_id, q["order_id"])
            if order.get("status") != "open":
                raise hosp.HospError("INVALID_STATE", "That order has already been closed, so it can't be made free. Decline this request.", 409)
            _free_lines(db, org_id, order, [i["line_id"] for i in q.get("items") or []])
            _apply_order(db, org_id, q)
        else:
            _apply_room(db, org_id, manager_id, q)
    patch = {"status": "approved" if approve else "declined", "decided_by": manager_id, "decided_at": rs._now(), "decision_note": why}
    db.table("comp_requests").update(patch).eq("org_id", org_id).eq("id", q["id"]).execute()
    return {**q, **patch}


def waiting_for_order(db, org_id: str, order_id: Any) -> list:
    """Line ids of an order that are waiting for a manager."""
    return [str(i.get("line_id")) for q in _pending(db, org_id, "order_id", order_id) for i in q.get("items") or []]
