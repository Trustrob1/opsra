"""
app/services/product_history_service.py
---------------------------------------
PRODUCT-HISTORY-1 - one product's full stock history, read straight from stock_moves (no new table, no SQL).
PRODUCT-HISTORY-2 - adds Sales (what was delivered, at what price and cost) and Price & cost (how the selling price and
the average cost changed over time), plus the purchase order / stock count behind a move. These use the columns added by
the PRODUCT-HISTORY-2 SQL (unit_price, avg_cost_after, po_id, count_id); moves made before it show "not recorded".
PRODUCT-HISTORY-3 - adds Edits: who changed the product's price, cost, name, reorder level, SKU, barcode or archived it
(product_audit_service, from the audit_logs table that already exists).

Every stock change already stores the balances after it (on hand, held, to deliver) for its product size + location, so
this module only reads and adds up:

  opening / closing      the balance just before the first day and at the end of the last day of the period
  received / sold ...    what moved in the period, by kind, so opening + in - out = closing can be checked
  series                 the on-hand balance at the end of each day (the chart)
  as_of                  the stock on any date: on hand, reserved, available, per location, and its value
  rows                   the movements, newest first, each with the running balance, filtered and paged

Days are Nigerian days (WAT, UTC+1, no daylight saving). Value is on hand x the product's CURRENT cost price (the cost
at the time of each movement is not stored yet) and is given to people who may see cost prices only.
SCOPE-1: a sales rep sees the movements but not other people's customer names.
Nothing here writes. org_id comes from the caller's token; the product, location and every id are checked against it.
"""
from __future__ import annotations

import csv
import io
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import stock_branches   # BRANCHES-3b
from app.services import inventory_service as stock
from app.services import product_audit_service as audit

StockError = stock.StockError
WAT = timezone(timedelta(hours=1))
PAGE_SIZES = (10, 25, 50, 100)
GROUPS = {
    "recv": ("import", "receive", "return"),
    "sales": ("hold", "release", "paid", "deliver"),
    "adj": ("adjust",),
    "move": ("transfer_out", "transfer_in", "transfer_cancel"),
}
CATEGORY = {"import": "received", "receive": "received", "return": "returned", "deliver": "sold", "adjust": "adjusted",
            "transfer_out": "moved", "transfer_in": "moved", "transfer_cancel": "moved"}
MAX_MOVES = 20000          # one product + size will not get near this; stops a runaway read
MAX_POINTS = 400           # chart points
CSV_MAX_ROWS = 20000


def _num(v: Any) -> int:
    return stock._num(v)


def _day(value: Any, field: str) -> Optional[date]:
    if value in (None, ""):
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        raise StockError("VALIDATION_ERROR", "Enter a date like 2026-12-17.", 422, field)


def _when(ts: Any) -> datetime:
    s = str(ts or "").replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        dt = datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(WAT)


def today() -> date:
    return datetime.now(WAT).date()


def _all_moves(db, org_id: str, item_ids: list) -> list:
    """Every move of these items, oldest first (the database hands back 1,000 rows at a time)."""
    out: list = []
    step = 1000
    while len(out) < MAX_MOVES:
        rows = stock._rows(db.table("stock_moves").select("*").eq("org_id", org_id).in_("item_id", item_ids)
                           .order("created_at", desc=False).order("id", desc=False)
                           .range(len(out), len(out) + step - 1).execute())
        out.extend(rows)
        if len(rows) < step:
            break
    return out


def _events(moves: list, loc_id: Optional[str]) -> list:
    """Moves in time order with the product's balance after each: the sum over its sizes and locations (or one location)."""
    state: dict = {}
    out = []
    for m in moves:
        if loc_id and m.get("location_id") != loc_id:
            continue
        key = (m["item_id"], m["location_id"])
        state[key] = (_num(m.get("on_hand_after")), _num(m.get("held_after")), _num(m.get("sold_after")))
        on = sum(v[0] for v in state.values())
        res = sum(v[1] + v[2] for v in state.values())
        when = _when(m.get("created_at"))
        out.append({"m": m, "when": when, "day": when.date(), "key": key, "state": state[key], "on": on, "res": res})
    return out


def _state_upto(events: list, day: Optional[date]) -> dict:
    """{(item, location): (on_hand, held, to_deliver)} at the end of `day` (None = the very start: nothing)."""
    state: dict = {}
    if day is None:
        return state
    for e in events:
        if e["day"] > day:
            break
        state[e["key"]] = e["state"]
    return state


def _totals(state: dict) -> tuple:
    on = sum(v[0] for v in state.values())
    res = sum(v[1] + v[2] for v in state.values())
    return on, res


def _value(state: dict, costs: dict) -> tuple:
    """(value, units without a cost price) at the current cost prices."""
    total, missing = 0.0, 0
    for (item_id, _loc), (on, _h, _s) in state.items():
        if on <= 0:
            continue
        c = costs.get(item_id)
        if c is None:
            missing += on
        else:
            total += on * c
    return round(total, 2), missing


def product_history(db, org_id: str, product_id: str, variant: Optional[str] = None, location_id: Optional[str] = None,
                    date_from: Any = None, date_to: Any = None, as_of: Any = None, kind: Optional[str] = None,
                    page: int = 1, page_size: int = 10, manager: bool = False, all_rows: bool = False,
                    hide_customers: bool = False) -> dict:
    prod = stock._product(db, org_id, product_id)
    if kind and kind not in GROUPS:
        raise StockError("VALIDATION_ERROR", "Unknown type of movement.", 422, "kind")
    if page_size not in PAGE_SIZES and not all_rows:
        raise StockError("VALIDATION_ERROR", "Choose 10, 25, 50 or 100 rows per page.", 422, "page_size")
    d_from, d_to, d_asof = _day(date_from, "date_from"), _day(date_to, "date_to"), _day(as_of, "as_of")

    iq = db.table("stock_items").select("*").eq("org_id", org_id).eq("product_id", str(product_id))
    if variant is not None:
        iq = iq.eq("variant", variant)
    items = stock._rows(iq.execute())
    locations = stock_branches.keep(stock.list_locations(db, org_id), "id")   # BRANCHES-3b
    loc_names = {l["id"]: l["name"] for l in locations}
    if location_id and location_id not in loc_names:
        raise StockError("NOT_FOUND", "Location not found.", 404, "location_id")

    moves = stock_branches.keep(_all_moves(db, org_id, [i["id"] for i in items])) if items else []
    ev = _events(moves, location_id)
    t = today()
    first_day = ev[0]["day"] if ev else t
    lo = d_from or first_day
    hi = min(d_to or t, t)
    if lo > hi:
        raise StockError("VALIDATION_ERROR", "The start date must be on or before the end date.", 422, "date_from")

    costs = {i["id"]: (float(i["cost_price"]) if i.get("cost_price") is not None else None) for i in items}
    in_range = [e for e in ev if lo <= e["day"] <= hi]

    # opening, what moved, closing
    st_open, st_close = _state_upto(ev, lo - timedelta(days=1)), _state_upto(ev, hi)
    opening, closing = _totals(st_open)[0], _totals(st_close)[0]
    sums = {"received": 0, "sold": 0, "returned": 0, "adjusted": 0, "moved": 0, "other": 0}
    counts = {"received": 0, "sold": 0, "adjusted": 0}
    for e in in_range:
        m = e["m"]
        d = _num(m.get("d_on_hand"))
        cat = CATEGORY.get(m.get("kind"))
        if cat is None:
            if d:
                sums["other"] += d
            continue
        if cat == "sold":
            sums["sold"] += -d
        else:
            sums[cat] += d
        if cat in counts:
            counts[cat] += 1
    adds_up = opening + sums["received"] - sums["sold"] + sums["returned"] + sums["adjusted"] + sums["moved"] + sums["other"] == closing
    summary = {"opening": opening, "closing": closing, **sums, "counts": counts, "adds_up": adds_up}

    # the chart: on hand at the end of each day
    days = (hi - lo).days + 1
    step = max(1, -(-days // MAX_POINTS))
    series, idx, cur = [], 0, _totals(_state_upto(ev, lo - timedelta(days=1)))[0]
    pending = [e for e in ev if e["day"] >= lo]
    for n in range(days):
        d = lo + timedelta(days=n)
        while idx < len(pending) and pending[idx]["day"] <= d:
            cur = pending[idx]["on"]
            idx += 1
        if n % step == 0 or n == days - 1:
            series.append({"date": d.isoformat(), "on_hand": cur})

    # the stock on one date
    asof_day = min(max(d_asof or hi, first_day if ev else t), t)
    st_as = _state_upto(ev, asof_day)
    on_a, res_a = _totals(st_as)
    by_loc = []
    for l in locations:
        if location_id and l["id"] != location_id:
            continue
        s_l = {k: v for k, v in st_as.items() if k[1] == l["id"]}
        o, r = _totals(s_l)
        if o or r or l.get("is_active"):
            by_loc.append({"location_id": l["id"], "name": l["name"], "on_hand": o, "reserved": r, "available": o - r})
    st_now = _state_upto(ev, t)
    on_n, res_n = _totals(st_now)
    as_of_out = {"date": asof_day.isoformat(), "on_hand": on_a, "reserved": res_a, "available": on_a - res_a,
                 "today_on_hand": on_n, "today_available": on_n - res_n, "locations": by_loc}

    product = {"product_id": str(product_id), "title": prod.get("title"), "variant": variant,
               "sizes": sorted({i.get("variant") or "" for i in items}),
               "sku": items[0].get("sku") if len(items) == 1 else None,
               "barcode": items[0].get("barcode") if len(items) == 1 else None,
               "reorder_level": items[0].get("reorder_level") if len(items) == 1 else None,
               "is_active": prod.get("is_active") is not False}
    if manager:
        product["cost_price"] = costs.get(items[0]["id"]) if len(items) == 1 else None
        v_open, m_open = _value(st_open, costs)
        v_close, m_close = _value(st_close, costs)
        v_as, m_as = _value(st_as, costs)
        summary.update({"opening_value": v_open, "closing_value": v_close, "missing_cost_units": m_close})
        as_of_out.update({"value": v_as, "missing_cost_units": m_as})

    # the movements table
    want = GROUPS.get(kind) if kind else None
    rows_ev = [e for e in in_range if not want or e["m"].get("kind") in want]
    rows_ev.reverse()
    total_rows = len(rows_ev)
    if all_rows:
        rows_ev = rows_ev[:CSV_MAX_ROWS]
        page, pages = 1, 1
    else:
        pages = max(1, -(-total_rows // page_size))
        page = min(max(1, page), pages)
        rows_ev = rows_ev[(page - 1) * page_size: page * page_size]
    rows = _rows(db, org_id, rows_ev, loc_names, manager, items, hide_customers)

    sizes = {i["id"]: i.get("variant") or "" for i in items}
    sales = None if hide_customers else _sales(db, org_id, in_range, loc_names, sizes, manager)      # SCOPE-1: reps see no sales
    price_cost = None if hide_customers else _price_cost(ev, manager)
    edits = None if hide_customers else audit.history(db, org_id, product_id, variant, manager)      # PRODUCT-HISTORY-3

    return {"sales": sales, "price_cost": price_cost, "edits": edits, "product": product, "locations": [{"id": l["id"], "name": l["name"], "is_active": l.get("is_active")} for l in locations],
            "period": {"from": lo.isoformat(), "to": hi.isoformat(), "first_move": first_day.isoformat() if ev else None},
            "summary": summary, "series": series, "as_of": as_of_out,
            "rows": rows, "total_rows": total_rows, "page": page, "pages": pages, "page_size": page_size,
            "value_note": "At today's cost price." if manager else None}


SALES_ROWS = 50


def _f(v: Any) -> Optional[float]:
    return float(v) if v is not None else None


def _sales(db, org_id: str, in_range: list, loc_names: dict, sizes: dict, manager: bool) -> dict:
    """Deliveries in the period: units, revenue at the invoice price, and (managers) cost and profit.
    Only deliveries whose price is known count towards revenue; the rest are reported as 'unpriced'."""
    sold = [e for e in in_range if e["m"].get("kind") == "deliver"]
    units = revenue = cost = profit_units = 0
    priced = costed = 0
    for e in sold:
        m = e["m"]
        q = -_num(m.get("d_on_hand"))
        units += q
        if m.get("unit_price") is not None:
            priced += q
            revenue += q * float(m["unit_price"])
        if manager and m.get("unit_price") is not None and m.get("unit_cost") is not None:
            costed += q
            cost += q * float(m["unit_cost"])
            profit_units += q * (float(m["unit_price"]) - float(m["unit_cost"]))
    summary = {"deliveries": len(sold), "units": units, "priced_units": priced, "unpriced_units": units - priced,
               "revenue": round(revenue, 2)}
    if manager:
        summary.update({"cost": round(cost, 2), "profit": round(profit_units, 2), "unknown_cost_units": priced - costed})
    latest = list(reversed(sold))[:SALES_ROWS]
    inv_ids = list({e["m"]["invoice_id"] for e in latest if e["m"].get("invoice_id")})
    invs = {d["id"]: d for d in stock._rows(db.table("invoices").select("id, number, customer_name")
                                            .eq("org_id", org_id).in_("id", inv_ids).execute())} if inv_ids else {}
    rows = []
    for e in latest:
        m = e["m"]
        iv = invs.get(m.get("invoice_id")) or {}
        q = -_num(m.get("d_on_hand"))
        row = {"id": m["id"], "date": e["day"].isoformat(), "time": e["when"].strftime("%H:%M"), "size": sizes.get(m.get("item_id"), ""),
               "location": loc_names.get(m.get("location_id")), "quantity": q, "unit_price": _f(m.get("unit_price")),
               "total": round(q * float(m["unit_price"]), 2) if m.get("unit_price") is not None else None,
               "invoice_id": m.get("invoice_id"), "invoice_number": iv.get("number"), "customer": iv.get("customer_name")}
        if manager:
            row["unit_cost"] = _f(m.get("unit_cost"))
            row["profit"] = (round(q * (float(m["unit_price"]) - float(m["unit_cost"])), 2)
                             if m.get("unit_price") is not None and m.get("unit_cost") is not None else None)
        rows.append(row)
    return {"summary": summary, "rows": rows, "shown": len(rows), "total": len(sold)}


def _price_cost(ev: list, manager: bool) -> dict:
    """When the selling price changed (from deliveries) and when the average cost changed (managers), whole life of the
    product, oldest first. Only changes are listed."""
    price, cost = [], []
    last_p = last_c = None
    for e in ev:
        m = e["m"]
        if m.get("kind") == "deliver" and m.get("unit_price") is not None:
            p = float(m["unit_price"])
            if p != last_p:
                price.append({"date": e["day"].isoformat(), "unit_price": p})
                last_p = p
        if manager and m.get("avg_cost_after") is not None:
            c = float(m["avg_cost_after"])
            if c != last_c:
                cost.append({"date": e["day"].isoformat(), "avg_cost": c, "why": m.get("kind"), "ref": m.get("ref")})
                last_c = c
    out = {"price": price}
    if manager:
        out["cost"] = cost
    return out


def _rows(db, org_id: str, events: list, loc_names: dict, manager: bool, items: list, hide_customers: bool = False) -> list:
    moves = [e["m"] for e in events]
    sizes = {i["id"]: i.get("variant") or "" for i in items}
    uids = list({m["created_by"] for m in moves if m.get("created_by")})
    users = {u["id"]: (u.get("full_name") or u.get("email")) for u in
             stock._rows(db.table("users").select("id, full_name, email").eq("org_id", org_id).in_("id", uids).execute())} if uids else {}
    inv_ids = list({m["invoice_id"] for m in moves if m.get("invoice_id")})
    invs = {d["id"]: d for d in
            stock._rows(db.table("invoices").select("id, number, customer_name").eq("org_id", org_id).in_("id", inv_ids).execute())} if inv_ids else {}
    po_ids = list({m["po_id"] for m in moves if m.get("po_id")})
    pos = {d["id"]: d.get("number") for d in
           stock._rows(db.table("purchase_orders").select("id, number").eq("org_id", org_id).in_("id", po_ids).execute())} if po_ids else {}
    out = []
    for e in events:
        m = e["m"]
        iv = invs.get(m.get("invoice_id")) or {}
        row = {"id": m["id"], "created_at": m.get("created_at"), "date": e["day"].isoformat(), "time": e["when"].strftime("%H:%M"),
               "kind": m.get("kind"), "kind_label": stock.KIND_LABEL.get(m.get("kind"), m.get("kind")),
               "size": sizes.get(m.get("item_id"), ""), "location_id": m.get("location_id"), "location": loc_names.get(m.get("location_id")),
               "change": _num(m.get("d_on_hand")), "held_change": _num(m.get("d_held")), "sold_change": _num(m.get("d_sold")),
               "on_hand_after": e["on"], "reserved_after": e["res"], "available_after": e["on"] - e["res"],
               "reason": m.get("reason"), "ref": m.get("ref"), "invoice_id": m.get("invoice_id"),
               "invoice_number": iv.get("number"), "customer": None if hide_customers else iv.get("customer_name"), "by": users.get(m.get("created_by")),
               "po_id": m.get("po_id"), "po_number": pos.get(m.get("po_id")), "count_id": m.get("count_id"),
               "transfer_id": m.get("transfer_id")}
        if m.get("kind") == "deliver" and not hide_customers:
            row["unit_price"] = _f(m.get("unit_price"))
        if manager:
            row["unit_cost"] = float(m["unit_cost"]) if m.get("unit_cost") is not None else None
        out.append(row)
    return out


def _safe(v: Any) -> Any:
    """A cell that starts with = + - @ would be run as a formula by Excel: put a quote in front of it."""
    s = "" if v is None else str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s


def to_csv(data: dict, manager: bool) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    head = ["Date", "Time", "Product", "Size", "Location", "What happened", "Change", "Reserved change", "On hand after",
            "Reserved after", "Available after", "Invoice", "Customer", "Reference", "Reason", "By"]
    if manager:
        head.append("Unit cost")
    w.writerow(head)
    title = data["product"]["title"]
    for r in data["rows"]:
        line = [r["date"], r["time"], _safe(title), _safe(r["size"]), _safe(r["location"]), r["kind_label"], r["change"],
                r["held_change"] + r["sold_change"], r["on_hand_after"], r["reserved_after"], r["available_after"],
                _safe(r["invoice_number"]), _safe(r["customer"]), _safe(r["ref"]), _safe(r["reason"]), _safe(r["by"])]
        if manager:
            line.append("" if r.get("unit_cost") is None else r["unit_cost"])
        w.writerow(line)
    return buf.getvalue()
