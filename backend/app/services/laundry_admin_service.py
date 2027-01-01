"""
app/services/laundry_admin_service.py
-------------------------------------
LAUNDRY-3 - the laundry's side of an order: the board, confirming the count, pricing what had to be seen first,
moving it along, and marking it paid.

Every query is limited to the caller's organisation. An order keeps its own copies of prices: a corrected count uses
the price the customer saw, and the speed fee keeps the same percentage. A rider's delivery fee is never in the total.
"""
from __future__ import annotations

import logging
from typing import Any, Optional

from app.services import laundry_discount_service as discounts
from app.services import laundry_service as base
from app.services import laundry_order_service as orders
from app.services.laundry_service import LaundryError, _bad, _money, _now, _rows

logger = logging.getLogger(__name__)

CLOSED = ("delivered", "cancelled")
FLOW = ("new", "picked_up", "washing", "ready", "out", "delivered")
VISIT_FLOW = ("new", "washing", "delivered")          # furniture cleaned at the customer's place
METHODS = ("Cash", "Transfer", "POS", "Card")
OPEN_LIMIT, DONE_LIMIT = 500, 100


def _get(db, org_id: str, order_id: str) -> dict:
    rows = _rows(db.table("laundry_orders").select("*").eq("org_id", org_id).eq("id", order_id).limit(1).execute())
    if not rows:
        raise LaundryError("NOT_FOUND", "That order was not found.", 404)
    return rows[0]


def _lines(db, org_id: str, order_id: str) -> list:
    rows = _rows(db.table("laundry_order_lines").select("*").eq("org_id", org_id).eq("order_id", order_id).execute())
    return sorted(rows, key=lambda x: x.get("sort") or 0)


def is_picked_up(db, org_id: str, order_id: str) -> bool:
    return _get(db, org_id, order_id)["status"] == "picked_up"


def _flow(order: dict) -> tuple:
    return FLOW if order.get("pickup_date") else VISIT_FLOW


def _summary(order: dict, pieces: int) -> dict:
    keys = ("id", "number", "status", "customer_name", "area_name", "speed", "pickup_date", "pickup_slot", "visit_date",
            "visit_slot", "ready_by", "total", "has_quote", "payment_status", "created_at")
    return {**{k: order.get(k) for k in keys}, "pieces": pieces, "visit_only": not order.get("pickup_date"),
            "source": order.get("source") or "online"}


def board(db, org_id: str, view: str = "open") -> dict:
    """Open orders (anything not finished, plus delivered but unpaid), or the latest finished ones."""
    def query(statuses, limit):
        return _rows(db.table("laundry_orders").select("*").eq("org_id", org_id).in_("status", list(statuses))
                     .order("number", desc=True).limit(limit).execute())
    if view == "done":
        rows = query(CLOSED, DONE_LIMIT)
    else:
        unpaid = _rows(db.table("laundry_orders").select("*").eq("org_id", org_id).eq("status", "delivered")
                       .eq("payment_status", "unpaid").order("number", desc=True).limit(DONE_LIMIT).execute())
        rows = query(FLOW[:-1], OPEN_LIMIT) + unpaid
        rank = {"emergency": 0, "urgent": 1}
        rows.sort(key=lambda o: (o["status"] == "delivered", rank.get(o.get("speed"), 2),
                                 str(o.get("pickup_date") or o.get("visit_date") or ""), o["number"]))
    pieces: dict = {}
    ids = [o["id"] for o in rows]
    for i in range(0, len(ids), 100):
        for x in _rows(db.table("laundry_order_lines").select("order_id, qty").eq("org_id", org_id)
                       .in_("order_id", ids[i:i + 100]).execute()):
            pieces[x["order_id"]] = pieces.get(x["order_id"], 0) + x["qty"]
    return {"orders": [_summary(o, pieces.get(o["id"], 0)) for o in rows]}


def detail(db, org_id: str, order_id: str, site: str) -> dict:
    order = _get(db, org_id, order_id)
    lines = _lines(db, org_id, order_id)
    events = _rows(db.table("laundry_order_events").select("status, created_at").eq("org_id", org_id)
                   .eq("order_id", order_id).execute())
    biz = orders._business(db, org_id) or {}
    services = [{k: s.get(k) for k in ("id", "category", "name", "price", "no_iron_less", "light_starch", "heavy_starch")}
                for s in base.list_services(db, org_id) if s.get("is_active")]
    fields = ("address", "customer_phone", "items_total", "speed_fee", "visit_fee", "delivery_fee", "delivery_fee_to",
              "pay_when", "payment_method", "amount_paid", "paid_at", "discount", "discount_label", "staff_discount",
              "staff_discount_type", "staff_discount_value", "staff_discount_reason", "wa_sent")
    flow = _flow(order)
    here = flow.index(order["status"]) if order["status"] in flow else -1
    return {**_summary(order, sum(x["qty"] for x in lines)), **{k: order.get(k) for k in fields},
            "business": biz.get("name") or "Laundry",
            "link": f"{site.rstrip('/')}/wash/order/{order['public_token']}",
            "next_status": flow[here + 1] if 0 <= here < len(flow) - 1 else None,
            "previous_status": flow[here - 1] if here > 0 else None,
            "lines": [{k: x.get(k) for k in ("id", "service_id", "name", "at_customer", "qty", "price", "ironing",
                                             "starch", "unit_total", "line_total", "note")} for x in lines],
            "events": [{"status": e["status"], "at": e.get("created_at")} for e in events],
            "services": services, "methods": list(METHODS)}


# ---------------------------------------------------------------- count and prices
def _speed_percent(db, org_id: str, order: dict, lines: list) -> float:
    """The percentage this order was charged; if nothing had a price yet, the current one."""
    taken = sum(float(x["line_total"] or 0) for x in lines if not x.get("at_customer"))
    if taken > 0:
        return float(order.get("speed_fee") or 0) * 100 / taken
    speeds = base.ensure_setup(db, org_id).get("speeds") or []
    return float(next((s.get("percent") or 0 for s in speeds if s.get("key") == order.get("speed")), 0))


def save_items(db, org_id: str, order_id: str, changes: list, added: list) -> None:
    """Change quantities (0 takes a line off), give prices to 'quote' lines, and add items found at pickup."""
    order = _get(db, org_id, order_id)
    if order["status"] in CLOSED:
        raise _bad("This order is closed. Its items cannot be changed.")
    if order["payment_status"] == "paid":
        raise _bad("This order is marked paid. Undo the payment before changing items.")
    lines = _lines(db, org_id, order_id)
    by_id = {x["id"]: x for x in lines}
    updates, removed = {}, []
    for c in changes or []:
        line = by_id.get(str(c.get("id") or ""))
        if not line:
            raise LaundryError("CHANGED", "This order has changed. Close it and open it again.", 409)
        qty = c.get("qty")
        if not isinstance(qty, int) or isinstance(qty, bool) or not 0 <= qty <= orders.MAX_QTY:
            raise _bad(f"Enter from 0 to {orders.MAX_QTY} for {line['name']}.", "items")
        if qty == 0:
            removed.append(line["id"])
            continue
        unit = line.get("unit_total")
        if line.get("price") is None and "price" in c:          # only items priced after seeing them
            typed = c.get("price")
            if isinstance(typed, str):
                typed = typed.replace(",", "").strip()
            unit = _money(typed, "items", f"the price of {line['name']}")
        updates[line["id"]] = {"qty": qty, "unit_total": unit,
                               "line_total": None if unit is None else round(float(unit) * qty, 2)}
    new_rows = []
    if added:
        services = {s["id"]: s for s in base.list_services(db, org_id) if s.get("is_active")}
        new_rows = orders._lines(services, added)
        top = max((x.get("sort") or 0 for x in lines), default=0)
        for i, row in enumerate(new_rows):
            row["sort"] = top + i + 1
            if not order.get("pickup_date") and not row["at_customer"]:
                raise _bad(f"This is a furniture visit, so {row['name']} cannot be added. Place a separate order for it.", "items")
            if not order.get("visit_date") and row["at_customer"]:
                raise _bad(f"This order has no visit booked, so {row['name']} cannot be added. Place a separate order for it.", "items")

    after = [{**x, **updates.get(x["id"], {})} for x in lines if x["id"] not in removed] + new_rows
    if not after:
        raise _bad("An order needs at least one item. Cancel the order instead.", "items")
    take = [x for x in after if not x.get("at_customer")]
    visit = [x for x in after if x.get("at_customer")]
    percent = _speed_percent(db, org_id, order, lines)
    items_total = round(sum(float(x["line_total"] or 0) for x in after), 2)
    speed_fee = round(sum(float(x["line_total"] or 0) for x in take) * percent / 100, 2)
    visit_fee = float(order.get("visit_fee") or 0) if visit else 0
    delivery = float(order.get("delivery_fee") or 0) if take else 0
    worked = discounts.money({**order, "items_total": items_total, "speed_fee": speed_fee, "visit_fee": visit_fee,
                              "delivery_fee": delivery})

    for line_id in removed:
        db.table("laundry_order_lines").delete().eq("org_id", org_id).eq("id", line_id).execute()
    for line_id, row in updates.items():
        db.table("laundry_order_lines").update(row).eq("org_id", org_id).eq("id", line_id).execute()
    if new_rows:
        db.table("laundry_order_lines").insert([{"org_id": org_id, "order_id": order_id, **x} for x in new_rows]).execute()
    db.table("laundry_orders").update({
        "items_total": items_total, "speed_fee": speed_fee, "visit_fee": visit_fee, "delivery_fee": delivery,
        **worked,
        "has_quote": any(x["line_total"] is None for x in after), "updated_at": _now(),
    }).eq("org_id", org_id).eq("id", order_id).execute()


# ---------------------------------------------------------------- status and payment
def set_status(db, org_id: str, order_id: str, to: str, user_id: Optional[str]) -> None:
    """One step forward, one step back (to undo a mistake), or cancel."""
    order = _get(db, org_id, order_id)
    now, flow = order["status"], _flow(order)
    if to == now:
        return
    if to == "cancelled":
        if now == "delivered":
            raise _bad("A delivered order cannot be cancelled.", "status")
        if order["payment_status"] == "paid":
            raise _bad("This order is marked paid. Undo the payment before cancelling.", "status")
        back = False
    elif now == "cancelled":
        raise _bad("This order was cancelled.", "status")
    else:
        allowed = {flow.index(now) + 1, flow.index(now) - 1} if now in flow else set()
        if now == "ready":
            allowed.add(flow.index("delivered"))                # the customer collects it
        if to not in flow or flow.index(to) not in allowed:
            raise LaundryError("CHANGED", "This order has moved on. Refresh and try again.", 409, "status")
        back = flow.index(to) < flow.index(now)
        if not back and to != "picked_up" and not _lines(db, org_id, order_id):
            raise _bad("Count the items and save them first.", "status")
    done = _rows(db.table("laundry_orders").update({"status": to, "updated_at": _now()})
                 .eq("org_id", org_id).eq("id", order_id).eq("status", now).execute())
    if not done:
        raise LaundryError("CHANGED", "This order has moved on. Refresh and try again.", 409, "status")
    try:
        if back:   # the customer's page should not keep the time of a step that was undone
            db.table("laundry_order_events").delete().eq("org_id", org_id).eq("order_id", order_id).eq("status", now).execute()
        else:
            db.table("laundry_order_events").insert({"org_id": org_id, "order_id": order_id, "status": to, "by_user": user_id}).execute()
    except Exception as exc:  # S14 - the history line never blocks the order
        logger.warning("laundry order event failed: %s", exc)


def set_payment(db, org_id: str, order_id: str, paid: bool, method: Any) -> None:
    order = _get(db, org_id, order_id)
    if paid:
        if order["status"] == "cancelled":
            raise _bad("This order was cancelled.", "paid")
        if not _lines(db, org_id, order_id):
            raise _bad("Count the items and save them first.", "paid")
        if order.get("has_quote"):
            raise _bad("Give every item a price before marking the order paid.", "paid")
        if method not in METHODS:
            raise _bad("Choose how the customer paid.", "method")
        if order["payment_status"] == "paid":
            return
        row = {"payment_status": "paid", "payment_method": method, "amount_paid": order.get("total") or 0, "paid_at": _now()}
    else:
        row = {"payment_status": "unpaid", "payment_method": None, "amount_paid": 0, "paid_at": None}
    db.table("laundry_orders").update({**row, "updated_at": _now()}).eq("org_id", org_id).eq("id", order_id).execute()
