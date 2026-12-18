"""
TRAIL-1 - where one order went: who did what and when, where it counted, and which stock moved.

trail(order_id) -> {
  order:   number, table, sales point, guest, status, total
  events:  [{at, title, detail, by, kind}]   oldest first: opened, sent, ready, served, voided, paid / charged / cancelled
  counted: {sale_for, prices_from, stock_from [places], cash_with, method, rung_up_from}
  stock_used: [{item, place, quantity}]
}

Everything is read from what an order already records (its lines' times and people, the receipt, the stock history). Nothing is stored for
the trail. Stock is found by the order number written in the stock history note ("Restaurant order #1042"), looked at only from the time the
order was opened.
"""
from __future__ import annotations

import logging
import re
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import sales_points_service as sp

logger = logging.getLogger(__name__)


def _names(db, org_id: str, ids: set) -> dict:
    ids = {str(i) for i in ids if i}
    if not ids:
        return {}
    got = rs._rows(db.table("users").select("id, full_name, email").eq("org_id", org_id).in_("id", sorted(ids)).execute())
    return {str(u["id"]): (u.get("full_name") or u.get("email") or "Staff") for u in got}


def _minute(iso: Any) -> str:
    return str(iso or "")[:16]


def _items(lines: list) -> str:
    return ", ".join(f"{ln['name']} × {ln['quantity']}" for ln in lines)


def _stock_used(db, org_id: str, order: dict) -> list:
    """[{item, place, quantity}] taken out of stock for this order, summed. Empty when the history cannot be read."""
    try:
        pat = re.compile(rf"order #{int(order['number'])}(?!\d)")
        moves = rs._rows(db.table("stock_moves").select("item_id, location_id, d_on_hand, reason, created_at").eq("org_id", org_id)
                         .gte("created_at", str(order.get("opened_at") or "")).limit(2000).execute())
        moves = [m for m in moves if pat.search(str(m.get("reason") or "")) and int(m.get("d_on_hand") or 0) < 0]
        if not moves:
            return []
        items = {str(r["id"]): r for r in rs._rows(db.table("stock_items").select("id, product_id").eq("org_id", org_id)
                                                  .in_("id", sorted({str(m["item_id"]) for m in moves})).execute())}
        prods = {str(r["id"]): r.get("title") for r in rs._rows(db.table("products").select("id, title").eq("org_id", org_id)
                                                              .in_("id", sorted({str(i["product_id"]) for i in items.values()})).execute())}
        places = {str(r["id"]): r.get("name") for r in rs._rows(db.table("stock_locations").select("id, name").eq("org_id", org_id)
                                                              .in_("id", sorted({str(m["location_id"]) for m in moves})).execute())}
        total: dict = {}
        for m in moves:
            key = (prods.get(str(items.get(str(m["item_id"]), {}).get("product_id"))) or "Item", places.get(str(m["location_id"])) or "Stock place")
            total[key] = total.get(key, 0) + abs(int(m["d_on_hand"]))
        return [{"item": k[0], "place": k[1], "quantity": q} for k, q in sorted(total.items(), key=lambda kv: (kv[0][1], kv[0][0]))]
    except Exception:
        logger.warning("order trail: stock history could not be read", exc_info=True)
        return []


def trail(db, org_id: str, order_id: Any) -> dict:
    order = orders._order(db, org_id, order_id)
    lines = orders._lines(db, org_id, order_id)
    where = orders.made_at(db, org_id, order["property_id"], lines)
    live = [ln for ln in lines if ln.get("status") != "void"]
    point = order.get("section_name") or None
    names = _names(db, org_id, {order.get("opened_by"), order.get("settled_by"), order.get("delivered_by")}
                   | {ln.get("ready_by") for ln in lines} | {ln.get("served_by") for ln in lines} | {ln.get("voided_by") for ln in lines})
    who = lambda uid: names.get(str(uid)) if uid else None
    from_point = None
    try:
        from_point = sp.opened_from(db, org_id, order["property_id"], order)
    except Exception:
        logger.warning("order trail: sales point lookup failed", exc_info=True)
    ev: list = []
    where_txt = order.get("table_name") or (f"room {order['room_number']}" if order.get("room_number") else None)
    ev.append({"at": order.get("opened_at"), "kind": "opened", "title": f"Opened for the {point}" if point else "Opened",
               "detail": " · ".join(x for x in [where_txt, order.get("guest_name"), f"from the {from_point} till" if from_point else None] if x), "by": who(order.get("opened_by"))})

    def group(field: str, by_field: Optional[str], kind: str, title, pick=lambda ln: True):
        batches: dict = {}
        for ln in lines:
            if ln.get(field) and pick(ln):
                batches.setdefault((_minute(ln[field]), where.get(ln["id"]), ln.get(by_field) if by_field else None), []).append(ln)
        for (_m, place, uid), group_lines in sorted(batches.items(), key=lambda kv: kv[0][0]):
            ev.append({"at": min(str(ln[field]) for ln in group_lines), "kind": kind, "title": title(place), "detail": _items(group_lines),
                       "by": who(uid) if uid else None, "place": place})

    group("sent_at", None, "sent", lambda place: f"Sent to the {place}" if place else "Sent")
    group("ready_at", "ready_by", "ready", lambda place: "Ready")
    group("served_at", "served_by", "served", lambda place: "Served")
    for ln in lines:
        if ln.get("status") == "void" and ln.get("voided_at"):
            ev.append({"at": ln["voided_at"], "kind": "void", "title": f"Voided {ln['name']} × {ln['quantity']}",
                       "detail": (ln.get("void_reason") or "") + (" (made, recorded as wastage)" if ln.get("wasted") else ""), "by": who(ln.get("voided_by"))})
    method = account = None
    if order.get("receipt_id"):
        rc = rs._rows(db.table("receipts").select("number, method, payment_account_label").eq("org_id", org_id).eq("id", str(order["receipt_id"])).limit(1).execute())
        if rc:
            method, account = rc[0].get("method"), rc[0].get("payment_account_label")
    total = orders._view(db, org_id, order, lines)["total_kobo"]
    if order.get("status") == "paid":
        ev.append({"at": order.get("settled_at"), "kind": "paid", "title": "Paid", "detail": " · ".join(x for x in [(method or "").replace("_", " "), account] if x),
                   "by": who(order.get("settled_by")), "amount_kobo": total})
    elif order.get("status") == "charged":
        ev.append({"at": order.get("settled_at"), "kind": "charged", "title": "Charged to a room", "detail": f"Room {order.get('room_number') or ''}".strip(),
                   "by": who(order.get("settled_by")), "amount_kobo": total})
    elif order.get("status") == "void":
        ev.append({"at": order.get("settled_at") or order.get("updated_at"), "kind": "cancelled", "title": "Cancelled", "detail": order.get("void_reason") or "",
                   "by": who(order.get("settled_by"))})
    ev.sort(key=lambda e: str(e.get("at") or ""))
    used = _stock_used(db, org_id, order)
    return {"order": {"id": order["id"], "number": order["number"], "table_name": order.get("table_name"), "room_number": order.get("room_number"),
                      "section_name": point, "guest_name": order.get("guest_name"), "status": order["status"], "total_kobo": total,
                      "opened_at": order.get("opened_at"), "settled_at": order.get("settled_at"), "line_count": sum(ln["quantity"] for ln in live)},
            "events": ev,
            "counted": {"sale_for": point or order.get("outlet"), "prices_from": point or "Main menu",
                        "stock_from": sorted({u["place"] for u in used}) or sorted({p for p in where.values() if p}),
                        "stock_from_recorded": bool(used),
                        "cash_with": who(order.get("settled_by")) if order.get("status") == "paid" else None,
                        "method": method, "rung_up_from": from_point},
            "stock_used": used}
