"""
app/services/history_list_service.py
------------------------------------
HISTORY-LIST-1 - the History page: ONE filter (place + dates) and two views over it.

  by_product(...)   one row per product + size: opening, received, sold, adjusted, moved, closing, available, value, status
  activity(...)     every movement of every product, newest first, paged (the old "all movements" feed)

No new table and no SQL. Both read stock_moves / stock_levels / stock_items and only add up. The stored balance after each
move is used for opening and closing, and the moves' own changes are added on top, so "opening + in - out = closing" is a
real check, not a sum of itself.

  opening  the balance just before the first day (the balance after the first move in the period, less that move's change)
  closing  the balance at the end of the last day (after the last move in the period; else just before the next move
           after it; else what is on the shelf now)
  as_of    "stock on a date": opening is not shown, closing is the stock on that day

Days are Nigerian days (WAT). Value is closing on hand x the product's CURRENT cost price, for managers only.
A period with more than MAX_MOVES movements is refused with a clear message: pick a shorter one.
Nothing here writes. org_id comes from the caller's token; location ids are checked against it.
"""
from __future__ import annotations

import csv
import io
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import stock_branches   # BRANCHES-3b
from app.services import inventory_service as stock
from app.services import product_history_service as phist

StockError = stock.StockError
WAT = phist.WAT
PAGE_SIZES = (10, 25, 50)
SORTS = ("name", "most", "drop", "lowest")
MAX_MOVES = 100_000
CHUNK = 100                   # ids per database lookup (keeps the web address short)
CSV_MAX_ROWS = 20_000


def _start_utc(day: date) -> str:
    """The first moment of this Nigerian day, in UTC."""
    return datetime(day.year, day.month, day.day, tzinfo=WAT).astimezone(timezone.utc).isoformat()


def _paged(make_query, step: int = 1000) -> list:
    """Every row of a query (the database hands back 1,000 at a time), refusing a runaway read."""
    out: list = []
    while True:
        rows = stock._rows(make_query().range(len(out), len(out) + step - 1).execute())
        out.extend(rows)
        if len(out) > MAX_MOVES:
            raise StockError("VALIDATION_ERROR", "That period has too many movements to add up. Please pick a shorter one.", 422, "date_from")
        if len(rows) < step:
            return out


def _window(date_from: Any, date_to: Any, as_of: Any) -> tuple:
    """(lo, hi, as_of_day): as_of wins and means 'stock on that day'."""
    t = phist.today()
    d_asof = phist._day(as_of, "as_of")
    if d_asof:
        d_asof = min(d_asof, t)
        return None, d_asof, d_asof
    lo = phist._day(date_from, "date_from") or (t - timedelta(days=29))
    hi = min(phist._day(date_to, "date_to") or t, t)
    if lo > hi:
        raise StockError("VALIDATION_ERROR", "The start date must be on or before the end date.", 422, "date_from")
    return lo, hi, None


def _check_location(db, org_id: str, location_id: Optional[str]) -> dict:
    locs = stock_branches.keep(stock.list_locations(db, org_id), "id")   # BRANCHES-3b
    names = {l["id"]: l["name"] for l in locs}
    if location_id and location_id not in names:
        raise StockError("NOT_FOUND", "Location not found.", 404, "location_id")
    return names


def _in_chunks(db, table: str, cols: str, org_id: str, field: str, ids: list) -> list:
    out: list = []
    for i in range(0, len(ids), CHUNK):
        out.extend(stock._rows(db.table(table).select(cols).eq("org_id", org_id).in_(field, ids[i:i + CHUNK]).execute()))
    return out


def by_product(db, org_id: str, location_id: Optional[str] = None, date_from: Any = None, date_to: Any = None,
               as_of: Any = None, q: Optional[str] = None, sort: str = "name", page: int = 1, page_size: int = 10,
               manager: bool = False, all_rows: bool = False) -> dict:
    if sort not in SORTS:
        raise StockError("VALIDATION_ERROR", "Unknown sort.", 422, "sort")
    if page_size not in PAGE_SIZES and not all_rows:
        raise StockError("VALIDATION_ERROR", "Choose 10, 25 or 50 rows per page.", 422, "page_size")
    names = _check_location(db, org_id, location_id)
    lo, hi, asof_day = _window(date_from, date_to, as_of)

    # what is on the shelf now, per size and place
    def levels_q():
        q_ = db.table("stock_levels").select("item_id, location_id, on_hand, held, sold_pending").eq("org_id", org_id) \
            .order("item_id", desc=False).order("location_id", desc=False)
        return q_.eq("location_id", location_id) if location_id else q_
    levels = stock_branches.keep(_paged(levels_q))
    # every move from the first day of the window to now (older ones are not needed)
    start = lo or hi

    def moves_q():
        q_ = db.table("stock_moves").select("id, item_id, location_id, kind, d_on_hand, d_held, d_sold, on_hand_after, held_after, sold_after, created_at") \
            .eq("org_id", org_id).gte("created_at", _start_utc(start)).order("created_at", desc=False).order("id", desc=False)
        return q_.eq("location_id", location_id) if location_id else q_
    moves = stock_branches.keep(_paged(moves_q))

    now = {(lv["item_id"], lv["location_id"]): (phist._num(lv.get("on_hand")), phist._num(lv.get("held")), phist._num(lv.get("sold_pending")))
           for lv in levels}
    keys: dict = {}
    for m in moves:
        keys.setdefault((m["item_id"], m["location_id"]), []).append(m)
    for k in now:
        keys.setdefault(k, [])

    agg: dict = {}
    for (item_id, loc), mv in keys.items():
        days = [phist._when(m.get("created_at")).date() for m in mv]
        after = [m for m, d in zip(mv, days) if d > hi]
        upto = [m for m, d in zip(mv, days) if d <= hi]
        inside = [] if asof_day is not None else [m for m, d in zip(mv, days) if lo <= d <= hi]
        if after:                      # the balance just before the next move after the window
            f = after[0]
            close = (phist._num(f.get("on_hand_after")) - phist._num(f.get("d_on_hand")),
                     phist._num(f.get("held_after")) - phist._num(f.get("d_held")),
                     phist._num(f.get("sold_after")) - phist._num(f.get("d_sold")))
        elif upto:                     # the balance after the last move in the window
            l = upto[-1]
            close = (phist._num(l.get("on_hand_after")), phist._num(l.get("held_after")), phist._num(l.get("sold_after")))
        else:                          # nothing moved since: what is on the shelf now
            close = now.get((item_id, loc), (0, 0, 0))
        opening = close[0]
        if inside:
            f = inside[0]
            opening = phist._num(f.get("on_hand_after")) - phist._num(f.get("d_on_hand"))
        a = agg.setdefault(item_id, {"opening": 0, "closing": 0, "res": 0, "received": 0, "sold": 0, "adjusted": 0, "moved": 0,
                                     "delta": 0})
        a["opening"] += opening
        a["closing"] += close[0]
        a["res"] += close[1] + close[2]
        for m in inside:
            d = phist._num(m.get("d_on_hand"))
            cat = phist.CATEGORY.get(m.get("kind"))
            a["delta"] += d
            if cat in ("received", "returned"):
                a["received"] += d
            elif cat == "sold":
                a["sold"] += -d
            elif cat == "moved":
                a["moved"] += d
            else:
                a["adjusted"] += d
    # products, sizes, cost, reorder level
    item_rows = _paged(lambda: db.table("stock_items").select("id, product_id, variant, sku, cost_price, reorder_level")
                       .eq("org_id", org_id).order("id", desc=False))
    items = {i["id"]: i for i in item_rows if i["id"] in agg}
    pids = list({i["product_id"] for i in items.values()})
    prods = {p["id"]: p for p in _in_chunks(db, "products", "id, title, is_active", org_id, "id", pids)} if pids else {}

    needle = (q or "").strip().lower()
    rows = []
    for item_id, a in agg.items():
        it = items.get(item_id)
        if not it:
            continue
        pr = prods.get(it["product_id"]) or {}
        title = pr.get("title") or "Product"
        size = it.get("variant") or ""
        if needle and needle not in f"{title} {size} {it.get('sku') or ''}".lower():
            continue
        if not (a["opening"] or a["closing"] or a["received"] or a["sold"] or a["adjusted"] or a["moved"] or a["res"]):
            continue                     # nothing to show for this size in this window
        avail = a["closing"] - a["res"]
        reorder = phist._num(it.get("reorder_level"))
        status = "Out" if avail <= 0 else "Low" if reorder and avail <= reorder else "OK"
        row = {"product_id": it["product_id"], "variant": size, "title": title, "size": size,
               "opening": a["opening"], "received": a["received"], "sold": a["sold"], "adjusted": a["adjusted"],
               "moved": a["moved"], "closing": a["closing"], "available": avail, "status": status,
               "adds_up": asof_day is not None or a["opening"] + a["delta"] == a["closing"]}
        if manager:
            c = it.get("cost_price")
            row["value"] = round(a["closing"] * float(c), 2) if c is not None and a["closing"] > 0 else (0.0 if c is not None else None)
        rows.append(row)

    key = {"name": lambda r: (r["title"].lower(), r["size"].lower()), "most": lambda r: (-r["closing"], r["title"].lower()),
           "drop": lambda r: (r["closing"] - r["opening"], r["title"].lower()), "lowest": lambda r: (r["closing"], r["title"].lower())}[sort]
    rows.sort(key=key)
    totals = {k: sum(r[k] for r in rows) for k in ("opening", "received", "sold", "adjusted", "moved", "closing", "available")}
    totals["products"] = len(rows)
    totals["adds_up"] = all(r["adds_up"] for r in rows)
    if manager:
        totals["value"] = round(sum(r.get("value") or 0 for r in rows), 2)
        totals["missing_cost"] = sum(1 for r in rows if r.get("value") is None and r["closing"] > 0)
    total_rows = len(rows)
    if all_rows:
        page, pages = 1, 1
        rows = rows[:CSV_MAX_ROWS]
    else:
        pages = max(1, -(-total_rows // page_size))
        page = min(max(1, page), pages)
        rows = rows[(page - 1) * page_size: page * page_size]
    return {"rows": rows, "totals": totals, "total_rows": total_rows, "page": page, "pages": pages, "page_size": page_size,
            "period": {"from": lo.isoformat() if lo else None, "to": hi.isoformat(), "as_of": asof_day.isoformat() if asof_day else None},
            "location": names.get(location_id) if location_id else None,
            "locations": [{"id": k, "name": v} for k, v in names.items()],
            "value_note": "At today's cost price." if manager else None}


def activity(db, org_id: str, location_id: Optional[str] = None, date_from: Any = None, date_to: Any = None,
             kind: Optional[str] = None, q: Optional[str] = None, page: int = 1, page_size: int = 10, manager: bool = False,
             hide_customers: bool = False) -> dict:
    """Every movement of every product in the window, newest first."""
    if kind and kind not in phist.GROUPS:
        raise StockError("VALIDATION_ERROR", "Unknown type of movement.", 422, "kind")
    if page_size not in PAGE_SIZES:
        raise StockError("VALIDATION_ERROR", "Choose 10, 25 or 50 rows per page.", 422, "page_size")
    names = _check_location(db, org_id, location_id)
    lo, hi, _ = _window(date_from, date_to, None)
    qy = db.table("stock_moves").select("*", count="exact").eq("org_id", org_id) \
        .gte("created_at", _start_utc(lo)).lt("created_at", _start_utc(hi + timedelta(days=1)))
    qy = stock_branches.without(qy)
    if location_id:
        qy = qy.eq("location_id", location_id)
    if kind:
        qy = qy.in_("kind", list(phist.GROUPS[kind]))
    needle = (q or "").strip().lower()
    item_ids: Optional[list] = None
    if needle:
        # a search names products: find the sizes whose product or size matches, then only their moves
        all_items = _paged(lambda: db.table("stock_items").select("id, product_id, variant, sku").eq("org_id", org_id).order("id", desc=False))
        pr = {p["id"]: p for p in _in_chunks(db, "products", "id, title", org_id, "id", list({i["product_id"] for i in all_items}))} if all_items else {}
        item_ids = [i["id"] for i in all_items
                    if needle in f"{(pr.get(i['product_id']) or {}).get('title') or ''} {i.get('variant') or ''} {i.get('sku') or ''}".lower()]
        if not item_ids:
            return {"rows": [], "total_rows": 0, "page": 1, "pages": 1, "page_size": page_size,
                    "period": {"from": lo.isoformat(), "to": hi.isoformat()}, "locations": [{"id": k, "name": v} for k, v in names.items()]}
        qy = qy.in_("item_id", item_ids[:CHUNK * 5])
    first = (max(1, page) - 1) * page_size
    res = qy.order("created_at", desc=True).order("id", desc=True).range(first, first + page_size - 1).execute()
    moves = stock._rows(res)
    total = getattr(res, "count", None)
    total = int(total) if total is not None else first + len(moves)
    pages = max(1, -(-total // page_size))
    items = {r["id"]: r for r in _in_chunks(db, "stock_items", "id, product_id, variant", org_id, "id", list({m["item_id"] for m in moves}))} if moves else {}
    prods = {p["id"]: p for p in _in_chunks(db, "products", "id, title", org_id, "id", list({i["product_id"] for i in items.values()}))} if items else {}
    events = []
    for m in moves:
        w = phist._when(m.get("created_at"))
        on, res_ = phist._num(m.get("on_hand_after")), phist._num(m.get("held_after")) + phist._num(m.get("sold_after"))
        events.append({"m": m, "when": w, "day": w.date(), "on": on, "res": res_})
    rows = phist._rows(db, org_id, events, names, manager, [{"id": k, "variant": v.get("variant")} for k, v in items.items()], hide_customers)
    for r, m in zip(rows, moves):
        it = items.get(m["item_id"]) or {}
        r["product_id"] = it.get("product_id")
        r["title"] = (prods.get(it.get("product_id")) or {}).get("title")
        r["variant"] = it.get("variant") or ""
    return {"rows": rows, "total_rows": total, "page": min(max(1, page), pages), "pages": pages, "page_size": page_size,
            "period": {"from": lo.isoformat(), "to": hi.isoformat()}, "locations": [{"id": k, "name": v} for k, v in names.items()]}


def to_csv(data: dict, manager: bool) -> str:
    out = io.StringIO()
    w = csv.writer(out)
    head = ["Product", "Size", "Opening", "Received", "Sold", "Adjusted", "Moved", "Closing", "Available", "Status"]
    if manager:
        head.append("Value at cost")
    w.writerow(["History", data["location"] or "All locations", data["period"]["as_of"] or f'{data["period"]["from"]} to {data["period"]["to"]}'])
    w.writerow(head)
    for r in data["rows"]:
        line = [phist._safe(r["title"]), phist._safe(r["size"] or "One size"), r["opening"], r["received"], r["sold"], r["adjusted"],
                r["moved"], r["closing"], r["available"], r["status"]]
        if manager:
            line.append("" if r.get("value") is None else r["value"])
        w.writerow(line)
    return out.getvalue()
