"""
PO-1 - suppliers and purchase orders.

A purchase order is what you ordered from a supplier, for one location:
  draft -> ordered -> part_received -> received      (or cancelled before anything arrived)
Receiving a delivery adds the stock at the order's location through the same door as Receive stock (stock.receive, so
History shows "Received" with the PO number and the cost), and can be done in parts. Each line is claimed first with a
compare-and-set on qty_received, so two people receiving at once can never add the same goods twice.
Closing a part-received order says the rest is not coming. Managers and the Inventory Manager only (the router checks).
"""
from __future__ import annotations

import logging
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Optional

from app.services import stock_branches   # BRANCHES-3b
from app.services import inventory_service as stock

logger = logging.getLogger(__name__)
StockError = stock.StockError
OPEN = ("ordered", "part_received")


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _bad(message: str, field: Optional[str] = None, code: str = "VALIDATION_ERROR", status: int = 422) -> StockError:
    return StockError(code, message, status, field)


def _now() -> str:
    return stock._now()


def _cost(value, field: str) -> Optional[str]:
    if value in (None, ""):
        return None
    try:
        d = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise _bad("Enter the cost as a number.", field)
    if d < 0 or d > Decimal("100000000000"):
        raise _bad("Enter a cost of 0 or more.", field)
    return str(d.quantize(Decimal("0.01")))


def _date(value) -> Optional[str]:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(str(value)[:10]).isoformat()
    except ValueError:
        raise _bad("Enter the expected date as a date.", "expected_date")


# ───────────────────────────── suppliers ─────────────────────────────

def list_suppliers(db, org_id: str) -> list:
    rows = _rows(db.table("suppliers").select("id, name, phone, email, notes, is_active, created_at").eq("org_id", org_id).execute())
    rows.sort(key=lambda r: (not r.get("is_active"), str(r.get("name") or "").lower()))
    return rows


def save_supplier(db, org_id: str, body: dict, supplier_id: Optional[str] = None) -> dict:
    patch = {}
    if "name" in body and body["name"] is not None:
        name = " ".join(str(body["name"]).split())[:120]
        if not name:
            raise _bad("Enter the supplier's name.", "name")
        patch["name"] = name
    for k, n in (("phone", 40), ("email", 254), ("notes", 500)):
        if k in body:
            patch[k] = (str(body[k] or "").strip()[:n]) or None
    if "is_active" in body and body["is_active"] is not None:
        patch["is_active"] = bool(body["is_active"])
    if supplier_id is None and not patch.get("name"):
        raise _bad("Enter the supplier's name.", "name")
    clash = patch.get("name") and [r for r in _rows(db.table("suppliers").select("id, name").eq("org_id", org_id).execute())
                                   if str(r["name"]).lower() == patch["name"].lower() and r["id"] != supplier_id]
    if clash:
        raise _bad("You already have a supplier with that name.", "name", "CONFLICT", 409)
    if supplier_id is None:
        made = _rows(db.table("suppliers").insert({"org_id": org_id, **patch}).execute())
        if not made:
            raise StockError("STOCK_FAILED", "The supplier could not be saved. Please try again.", 503)
        return made[0]
    if not patch:
        raise _bad("Nothing to change.")
    upd = _rows(db.table("suppliers").update(patch).eq("org_id", org_id).eq("id", str(supplier_id)).execute())
    if not upd:
        raise StockError("NOT_FOUND", "Supplier not found.", 404)
    return upd[0]


def _supplier(db, org_id: str, supplier_id) -> dict:
    rows = _rows(db.table("suppliers").select("*").eq("org_id", org_id).eq("id", str(supplier_id)).limit(1).execute())
    if not rows:
        raise StockError("NOT_FOUND", "Supplier not found.", 404, "supplier_id")
    return rows[0]


# ───────────────────────────── reading ─────────────────────────────

def _view(po: dict, items: list, suppliers: dict, locations: dict) -> dict:
    total = sum(float(i.get("unit_cost") or 0) * int(i["qty_ordered"]) for i in items)
    return {"id": po["id"], "number": po["number"], "status": po["status"], "supplier_id": po["supplier_id"],
            "supplier_name": (suppliers.get(po["supplier_id"]) or {}).get("name"),
            "supplier_phone": (suppliers.get(po["supplier_id"]) or {}).get("phone"),
            "supplier_email": (suppliers.get(po["supplier_id"]) or {}).get("email"),
            "location_id": po["location_id"], "location_name": (locations.get(po["location_id"]) or {}).get("name"),
            "expected_date": po.get("expected_date"), "note": po.get("note"), "closed_short": bool(po.get("closed_short")),
            "created_at": po.get("created_at"), "ordered_at": po.get("ordered_at"), "received_at": po.get("received_at"),
            "total": round(total, 2), "units_ordered": sum(int(i["qty_ordered"]) for i in items),
            "units_received": sum(int(i["qty_received"]) for i in items),
            "items": [{"id": i["id"], "product_id": i["product_id"], "variant": i.get("variant") or "", "title": i["title"],
                       "qty_ordered": int(i["qty_ordered"]), "qty_received": int(i["qty_received"]),
                       "unit_cost": float(i["unit_cost"]) if i.get("unit_cost") is not None else None} for i in items]}


def _lookups(db, org_id: str) -> tuple:
    return ({s["id"]: s for s in _rows(db.table("suppliers").select("id, name, phone, email").eq("org_id", org_id).execute())},
            {l["id"]: l for l in stock.list_locations(db, org_id)})


def list_orders(db, org_id: str, status: Optional[str] = None, limit: int = 100) -> list:
    q = db.table("purchase_orders").select("*").eq("org_id", org_id)
    if status:
        q = q.eq("status", status)
    pos = stock_branches.keep(_rows(q.order("created_at", desc=True).limit(max(1, min(int(limit), 200))).execute()))
    if not pos:
        return []
    items: dict = {}
    for i in _rows(db.table("purchase_order_items").select("*").eq("org_id", org_id).in_("po_id", [p["id"] for p in pos]).execute()):
        items.setdefault(i["po_id"], []).append(i)
    sup, loc = _lookups(db, org_id)
    out = []
    for p in pos:
        v = _view(p, sorted(items.get(p["id"], []), key=lambda i: i.get("position") or 0), sup, loc)
        v.pop("items")   # the list shows totals only; one order shows its lines
        out.append(v)
    return out


def get_order(db, org_id: str, po_id: str) -> dict:
    rows = _rows(db.table("purchase_orders").select("*").eq("org_id", org_id).eq("id", str(po_id)).limit(1).execute())
    if not rows:
        raise StockError("NOT_FOUND", "Purchase order not found.", 404)
    items = _rows(db.table("purchase_order_items").select("*").eq("org_id", org_id).eq("po_id", rows[0]["id"]).order("position").execute())
    sup, loc = _lookups(db, org_id)
    return _view(rows[0], items, sup, loc)


# ───────────────────────────── writing ─────────────────────────────

def _lines(db, org_id: str, raw: list) -> list:
    if not raw or len(raw) > 100:
        raise _bad("Add between 1 and 100 lines.", "lines")
    prods = {p["id"]: p for p in stock._products(db, org_id, list({str(l.get("product_id")) for l in raw if l.get("product_id")}))}
    out = []
    for n, l in enumerate(raw):
        prod = prods.get(str(l.get("product_id")))
        if not prod:
            raise StockError("NOT_FOUND", f"Line {n + 1}: product not found.", 404, f"lines.{n}.product_id")
        out.append({"product_id": prod["id"], "variant": stock.clean_variant(prod, l.get("variant")), "title": prod.get("title") or "Product",
                    "qty_ordered": stock._qty(l.get("quantity"), f"lines.{n}.quantity"),
                    "unit_cost": _cost(l.get("unit_cost"), f"lines.{n}.unit_cost"), "position": n})
    seen = set()
    for l in out:
        k = (l["product_id"], l["variant"])
        if k in seen:
            raise _bad(f"{l['title']}{' - ' + l['variant'] if l['variant'] else ''} is on the order twice. Combine them into one line.", "lines")
        seen.add(k)
    return out


def _next_number(db, org_id: str) -> str:
    top = 0
    for r in _rows(db.table("purchase_orders").select("number").eq("org_id", org_id).execute()):
        digits = "".join(c for c in str(r.get("number") or "") if c.isdigit())
        top = max(top, int(digits) if digits else 0)
    return f"PO-{top + 1:04d}"


def _put_lines(db, org_id: str, po_id: str, lines: list) -> None:
    db.table("purchase_order_items").insert([{**l, "po_id": po_id, "org_id": org_id} for l in lines]).execute()


def create(db, org_id: str, user_id: Optional[str], body: dict) -> dict:
    stock._require_on(db, org_id)
    sup = _supplier(db, org_id, body.get("supplier_id"))
    loc = stock._location(db, org_id, body.get("location_id"))
    if not loc.get("is_active"):
        raise _bad("Choose one of your locations that is turned on.", "location_id")
    lines = _lines(db, org_id, body.get("lines") or [])
    place = bool(body.get("place"))
    row = {"org_id": org_id, "supplier_id": sup["id"], "location_id": loc["id"], "status": "ordered" if place else "draft",
           "expected_date": _date(body.get("expected_date")), "note": (str(body.get("note") or "").strip()[:500]) or None,
           "created_by": user_id, **({"ordered_at": _now()} if place else {})}
    made = []
    for _ in range(4):   # two people saving at once can pick the same number: the unique key refuses, take the next
        try:
            made = _rows(db.table("purchase_orders").insert({**row, "number": _next_number(db, org_id)}).execute())
            break
        except Exception as exc:
            if "duplicate" not in str(exc).lower() and "23505" not in str(exc):
                logger.error("po: create failed org=%s: %s", org_id, exc)
                break
    if not made:
        raise StockError("STOCK_FAILED", "The order could not be saved. Please try again.", 503)
    _put_lines(db, org_id, made[0]["id"], lines)
    return get_order(db, org_id, made[0]["id"])


def _editable(db, org_id: str, po_id: str) -> dict:
    rows = _rows(db.table("purchase_orders").select("*").eq("org_id", org_id).eq("id", str(po_id)).limit(1).execute())
    if not rows:
        raise StockError("NOT_FOUND", "Purchase order not found.", 404)
    return rows[0]


def update(db, org_id: str, po_id: str, body: dict) -> dict:
    po = _editable(db, org_id, po_id)
    if po["status"] != "draft":
        raise _bad("Only a draft can be changed. Cancel this order and make a new one.", None, "INVALID_TRANSITION", 409)
    patch = {}
    if body.get("supplier_id"):
        patch["supplier_id"] = _supplier(db, org_id, body["supplier_id"])["id"]
    if body.get("location_id"):
        loc = stock._location(db, org_id, body["location_id"])
        if not loc.get("is_active"):
            raise _bad("Choose one of your locations that is turned on.", "location_id")
        patch["location_id"] = loc["id"]
    if "expected_date" in body:
        patch["expected_date"] = _date(body["expected_date"])
    if "note" in body:
        patch["note"] = (str(body.get("note") or "").strip()[:500]) or None
    lines = _lines(db, org_id, body["lines"]) if body.get("lines") else None
    if patch:
        db.table("purchase_orders").update(patch).eq("org_id", org_id).eq("id", po["id"]).execute()
    if lines is not None:
        db.table("purchase_order_items").delete().eq("org_id", org_id).eq("po_id", po["id"]).execute()
        _put_lines(db, org_id, po["id"], lines)
    return get_order(db, org_id, po["id"])


def _move(db, org_id: str, po: dict, frm: tuple, patch: dict, what: str) -> dict:
    res = _rows(db.table("purchase_orders").update(patch).eq("org_id", org_id).eq("id", po["id"]).in_("status", list(frm)).execute())
    if not res:
        raise _bad(f"This order can't be {what} now. Refresh to see where it is.", None, "INVALID_TRANSITION", 409)
    return get_order(db, org_id, po["id"])


def place(db, org_id: str, po_id: str) -> dict:
    po = _editable(db, org_id, po_id)
    return _move(db, org_id, po, ("draft",), {"status": "ordered", "ordered_at": _now()}, "marked as ordered")


def cancel(db, org_id: str, po_id: str) -> dict:
    po = _editable(db, org_id, po_id)
    got = _rows(db.table("purchase_order_items").select("id").eq("org_id", org_id).eq("po_id", po["id"]).gt("qty_received", 0).limit(1).execute())
    if got:
        raise _bad("Some of this order has already arrived. Use Close order to say the rest is not coming.", None, "INVALID_TRANSITION", 409)
    return _move(db, org_id, po, ("draft", "ordered"), {"status": "cancelled", "cancelled_at": _now()}, "cancelled")


def close(db, org_id: str, po_id: str) -> dict:
    po = _editable(db, org_id, po_id)
    return _move(db, org_id, po, ("part_received",), {"status": "received", "received_at": _now(), "closed_short": True}, "closed")


def receive(db, org_id: str, user_id: Optional[str], po_id: str, body: dict) -> dict:
    stock._require_on(db, org_id)
    po = _editable(db, org_id, po_id)
    if po["status"] not in OPEN:
        raise _bad("Only an order that has been placed can receive a delivery.", None, "INVALID_TRANSITION", 409)
    items = {i["id"]: i for i in _rows(db.table("purchase_order_items").select("*").eq("org_id", org_id).eq("po_id", po["id"]).execute())}
    take = []
    for n, l in enumerate(body.get("lines") or []):
        qty = int(l.get("quantity") or 0)
        if qty <= 0:
            continue
        it = items.get(str(l.get("item_id")))
        if not it:
            raise StockError("NOT_FOUND", f"Line {n + 1}: not on this order.", 404, f"lines.{n}.item_id")
        left = int(it["qty_ordered"]) - int(it["qty_received"])
        if qty > left:
            raise _bad(f"{it['title']}{' - ' + it['variant'] if it.get('variant') else ''}: only {left} still to come.", f"lines.{n}.quantity")
        take.append((it, qty))
    if not take:
        raise _bad("Enter how many of at least one item arrived.", "lines")
    claimed = []
    try:
        for it, qty in take:   # claim first: a second person receiving the same goods finds the number has moved and is refused
            res = _rows(db.table("purchase_order_items").update({"qty_received": int(it["qty_received"]) + qty})
                        .eq("id", it["id"]).eq("qty_received", it["qty_received"]).execute())
            if not res:
                raise _bad("Someone else just received on this order. Refresh and check what is still to come.", None, "CONFLICT", 409)
            claimed.append((it, qty))
        stock.receive(db, org_id, user_id, {
            "po_id": po["id"], "location_id": po["location_id"], "ref": po["number"], "note": (str(body.get("note") or "").strip()[:400]) or f"Purchase order {po['number']}",
            "lines": [{"product_id": it["product_id"], "variant": it.get("variant") or "", "quantity": qty,
                       "unit_cost": it.get("unit_cost")} for it, qty in take]})
    except Exception:
        for it, qty in claimed:   # put the claims back so the order still shows what is really still to come
            try:
                db.table("purchase_order_items").update({"qty_received": int(it["qty_received"])}).eq("id", it["id"]).execute()
            except Exception as exc:  # S14
                logger.error("po: could not release claim item=%s: %s", it["id"], exc)
        raise
    fresh = _rows(db.table("purchase_order_items").select("qty_ordered, qty_received").eq("org_id", org_id).eq("po_id", po["id"]).execute())
    done = all(int(i["qty_received"]) >= int(i["qty_ordered"]) for i in fresh)
    db.table("purchase_orders").update({"status": "received" if done else "part_received", **({"received_at": _now()} if done else {})}) \
        .eq("org_id", org_id).eq("id", po["id"]).in_("status", list(OPEN)).execute()
    return get_order(db, org_id, po["id"])


# ───────────────────────────── PO-2: what to reorder ─────────────────────────────

def reorder_suggestions(db, org_id: str, location_id: str) -> list:
    """Sizes at this location at or below their reorder level, with how many to order: enough to reach twice the
    reorder level, less what is already on order to this location. Sizes with no reorder level (0) are not suggested."""
    stock._location(db, org_id, location_id)
    default = int(stock.get_settings(db, org_id).get("default_reorder_level") or 0)
    items = _rows(db.table("stock_items").select("id, product_id, variant, reorder_level, cost_price").eq("org_id", org_id).execute())
    if not items:
        return []
    avail: dict = {}
    for lv in _rows(db.table("stock_levels").select("item_id, on_hand, held, sold_pending").eq("org_id", org_id)
                    .eq("location_id", str(location_id)).in_("item_id", [i["id"] for i in items]).execute()):
        avail[lv["item_id"]] = int(lv.get("on_hand") or 0) - int(lv.get("held") or 0) - int(lv.get("sold_pending") or 0)
    on_order: dict = {}
    pos = [p["id"] for p in _rows(db.table("purchase_orders").select("id").eq("org_id", org_id).eq("location_id", str(location_id))
                                 .in_("status", list(OPEN)).execute())]
    if pos:
        for l in _rows(db.table("purchase_order_items").select("product_id, variant, qty_ordered, qty_received").eq("org_id", org_id).in_("po_id", pos).execute()):
            k = (l["product_id"], l.get("variant") or "")
            on_order[k] = on_order.get(k, 0) + max(0, int(l["qty_ordered"]) - int(l["qty_received"]))
    pick = []
    for i in items:
        reorder = int(i["reorder_level"]) if i.get("reorder_level") is not None else default
        if reorder <= 0:
            continue
        have = avail.get(i["id"], 0)
        if have > reorder:
            continue
        ordered = on_order.get((i["product_id"], i.get("variant") or ""), 0)
        want = reorder * 2 - have - ordered
        if want > 0:
            pick.append((i, have, reorder, ordered, want))
    if not pick:
        return []
    titles = {p["id"]: p for p in stock._products(db, org_id, list({i["product_id"] for i, *_ in pick}))}
    out = []
    for i, have, reorder, ordered, want in pick:
        p = titles.get(i["product_id"])
        if not p or p.get("is_active") is False:
            continue
        out.append({"product_id": i["product_id"], "title": p.get("title"), "variant": i.get("variant") or "", "available": have,
                    "reorder": reorder, "on_order": ordered, "suggested": want,
                    "unit_cost": float(i["cost_price"]) if i.get("cost_price") is not None else None})
    out.sort(key=lambda r: (str(r["title"]).lower(), r["variant"].lower()))
    return out
