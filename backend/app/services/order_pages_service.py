"""
backend/app/services/order_pages_service.py
POS-2: the Orders and All orders lists, a page at a time. Filtering, counting and totals are done over EVERY matching order, not
just the page shown, so nothing is silently cut off.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable, Optional

from app.services import hospitality_activity_service as act
from app.services import hospitality_service as hosp
from app.services import invoice_service as inv
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import sales_points_service as sp

CHUNK = 1000          # the most rows one database read returns
IDS = 150             # ids per "in" filter, so the request address stays short
MAX_PAGE_SIZE = 100
STATES = ("ready", "pay", "new", "kitchen", "empty")          # the order they are listed in: what needs someone first
HISTORY = ("all", "open", "paid", "room", "cancelled")
SEARCH_COLS = ("table_name", "room_number", "guest_name", "section_name")


def fetch_all(build: Callable[[], Any]) -> list:
    """Every row of a query, read CHUNK at a time. build() makes a fresh, ordered query each time."""
    out: list = []
    start = 0
    while True:
        rows = rs._rows(build().range(start, start + CHUNK - 1).execute())
        out.extend(rows)
        if len(rows) < CHUNK:
            return out
        start += CHUNK


def _lines_by_order(db, org_id: str, ids: list) -> dict:
    by: dict = {}
    for i in range(0, len(ids), IDS):
        part = ids[i:i + IDS]
        for ln in fetch_all(lambda: db.table("pos_order_lines").select("*").eq("org_id", org_id).in_("order_id", part).order("id")):
            by.setdefault(str(ln["order_id"]), []).append(ln)
    return by


def _page_args(page: Any, page_size: Any, total: int) -> tuple:
    size = max(1, min(int(page_size or 20), MAX_PAGE_SIZE))
    last = max(1, (total + size - 1) // size)
    p = max(1, min(int(page or 1), last))
    return p, size, (p - 1) * size


def state_of(lines: list) -> str:
    """Where an open order stands, from its lines."""
    live = [ln.get("status") for ln in lines if ln.get("status") != "void"]
    if not live:
        return "empty"
    if "ready" in live:
        return "ready"
    if "new" in live:
        return "new"
    if all(s == "served" for s in live):
        return "pay"
    return "kitchen"


def _matches(row: dict, needle: str, extra: str = "") -> bool:
    if not needle:
        return True
    room = row.get("room_number")
    text = " ".join([f"#{row.get('number')}", f"room {room}" if room else "", *(str(row.get(k) or "") for k in SEARCH_COLS), extra])
    return needle in text.lower()


def _label(row: dict) -> dict:
    return {k: row.get(k) for k in ("id", "number", "outlet", "table_name", "room_number", "section_id", "section_name", "guest_name", "status", "opened_at", "settled_at")}


def open_page(db, org_id: str, property_id: Any, acc: sp.Access = sp.ALL, point_id: Any = None, state: str = "all",
              q: str = "", page: Any = 1, page_size: Any = 20) -> dict:
    prop = hosp._property(db, org_id, property_id)
    if state != "all" and state not in STATES:
        raise orders._bad("Choose all, ready, new, pay or kitchen.", "state")
    pid = str(prop["id"])
    rows = fetch_all(lambda: db.table("pos_orders").select("*").eq("org_id", org_id).eq("property_id", pid).eq("status", "open").order("opened_at").order("id"))
    rows = [r for r in rows if sp.order_allowed(acc, r)]
    in_use = sorted({str(r["table_id"]) for r in rows if r.get("table_id")})
    if point_id:
        rows = [r for r in rows if str(r.get("section_id") or "") == str(point_id)]
    needle = (q or "").strip().lower()
    rows = [r for r in rows if _matches(r, needle)]
    by = _lines_by_order(db, org_id, [str(r["id"]) for r in rows]) if rows else {}
    states = {str(r["id"]): state_of(by.get(str(r["id"]), [])) for r in rows}
    counts = {"all": len(rows), **{s: sum(1 for v in states.values() if v == s) for s in STATES}}
    if state != "all":
        rows = [r for r in rows if states[str(r["id"])] == state]
    rows.sort(key=lambda r: (STATES.index(states[str(r["id"])]), str(r.get("opened_at"))))
    p, size, start = _page_args(page, page_size, len(rows))
    s = hosp.get_settings(db, org_id, prop["id"])
    items = []
    for r in rows[start:start + size]:
        lines = by.get(str(r["id"]), [])
        v = orders._view(db, org_id, r, lines, s)
        items.append({**_label(r), "state": states[str(r["id"])], "total_kobo": v["total_kobo"], "unsent": v["unsent"], "in_kitchen": v["in_kitchen"],
                      "item_count": sum(x["quantity"] for x in lines if x.get("status") != "void")})
    return {"items": items, "total": len(rows), "counts": counts, "page": p, "page_size": size, "tables_in_use": in_use}


def _lagos_day(value: Any) -> str:
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).astimezone(inv.LAGOS).date().isoformat()
    except ValueError:
        return str(value or "")[:10]


def _receipt_numbers(db, org_id: str, rows: list) -> dict:
    """HISTORY-FIND-1: receipt id -> receipt number, for the orders given."""
    ids = sorted({str(r["receipt_id"]) for r in rows if r.get("receipt_id")})
    out: dict = {}
    for i in range(0, len(ids), IDS):
        part = ids[i:i + IDS]
        for x in fetch_all(lambda: db.table("receipts").select("id,number").eq("org_id", org_id).in_("id", part).order("id")):
            out[str(x["id"])] = x.get("number")
    return out


def _date(value: Any, field: str) -> Optional[str]:
    if not value:
        return None
    try:
        return date.fromisoformat(str(value)).isoformat()
    except ValueError:
        raise orders._bad("Choose a valid date.", field)


def _sold(rows: list, lines_by: dict, needle: str) -> list:
    """HISTORY-FIND-1: for each item whose name matches the search, how many are on these orders and for how much.
    Cancelled orders and lines are left out; a complimentary line counts but costs nothing."""
    out: dict = {}
    for r in rows:
        if r.get("status") == "void":
            continue
        for ln in lines_by.get(str(r["id"]), []):
            name = str(ln.get("name") or "")
            if ln.get("status") == "void" or needle not in name.lower():
                continue
            row = out.setdefault(name, {"name": name, "quantity": 0, "amount_kobo": 0})
            qty = int(ln.get("quantity") or 0)
            row["quantity"] += qty
            if not ln.get("comp"):
                row["amount_kobo"] += max(0, qty * int(ln.get("price_kobo") or 0) - int(ln.get("discount_kobo") or 0))
    return sorted(out.values(), key=lambda x: (-x["quantity"], x["name"]))[:5]


def history_page(db, org_id: str, property_id: Any, acc: sp.Access = sp.ALL, status: str = "all", days: Any = 7, point_id: Any = None,
                 q: str = "", page: Any = 1, page_size: Any = 25, export: bool = False, via: Any = None,
                 date_from: Any = None, date_to: Any = None) -> dict:
    """days = 0 means every order ever taken. via='elsewhere' keeps only orders rung up from another sales point (TRAIL-2).
    HISTORY-FIND-1: date_from / date_to (Lagos dates, both included) replace days; q also matches receipt numbers and item names."""
    prop = hosp._property(db, org_id, property_id)
    if status not in HISTORY:
        raise orders._bad("Choose all, open, paid, room or cancelled.", "status")
    pid = str(prop["id"])
    days = max(0, min(int(days if days is not None else 7), 3650))
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat() if days else None
    date_from, date_to = _date(date_from, "date_from"), _date(date_to, "date_to")
    if date_from and date_to and date_from > date_to:
        date_from, date_to = date_to, date_from
    if date_from or date_to:
        since = (date.fromisoformat(date_from) - timedelta(days=2)).isoformat() if date_from else None

    def build():
        query = db.table("pos_orders").select("*").eq("org_id", org_id).eq("property_id", pid)
        if since:
            query = query.gt("opened_at", since)
        return query.order("opened_at", desc=True).order("id")

    rows = [r for r in fetch_all(build) if sp.order_allowed(acc, r)]
    if date_from:
        rows = [r for r in rows if _lagos_day(r.get("opened_at")) >= date_from]
    if date_to:
        rows = [r for r in rows if _lagos_day(r.get("opened_at")) <= date_to]
    wanted = {"open": "open", "paid": "paid", "room": "charged", "cancelled": "void"}.get(status)
    if wanted:
        rows = [r for r in rows if r.get("status") == wanted]
    base = rows                                       # TRAIL-2: the by-point cards ignore the point, search and 'rung up from elsewhere' filters
    pts = sp.rows(db, org_id, pid)
    from_of = {str(r["id"]): sp.opened_from_in(pts, r) for r in base} if pts else {}
    if point_id:
        rows = [r for r in rows if str(r.get("section_id") or "") == str(point_id)]
    if via == "elsewhere":
        rows = [r for r in rows if from_of.get(str(r["id"]))]
    names = act._names(db, org_id, {r.get("opened_by") for r in rows} | {r.get("settled_by") for r in rows})
    needle = (q or "").strip().lower()
    found_lines: dict = {}
    if needle:
        found_lines = _lines_by_order(db, org_id, sorted(str(r["id"]) for r in rows)) if rows else {}
        numbers = _receipt_numbers(db, org_id, rows)
        rows = [r for r in rows
                if _matches(r, needle, " ".join([*(names.get(str(r.get(k)), "") for k in ("opened_by", "settled_by")), str(numbers.get(str(r.get("receipt_id"))) or "")]))
                or any(needle in str(ln.get("name") or "").lower() for ln in found_lines.get(str(r["id"]), []) if ln.get("status") != "void")]
    rows.sort(key=lambda r: str(r.get("opened_at")), reverse=True)
    p, size, start = _page_args(page, page_size, len(rows))
    shown = rows if export else rows[start:start + size]
    # an open order's total comes from its lines; a closed one keeps the figure it was closed with
    need = {str(r["id"]) for r in base if r.get("status") == "open"} | {str(r["id"]) for r in shown}
    by = _lines_by_order(db, org_id, sorted(need)) if need else {}
    receipt_no = _receipt_numbers(db, org_id, shown)
    s = hosp.get_settings(db, org_id, prop["id"])
    totals = {}
    for r in base:
        key = str(r["id"])
        if r.get("status") == "open":
            totals[key] = orders._view(db, org_id, r, by.get(key, []), s)["total_kobo"]
        else:
            totals[key] = int(r.get("total_kobo") or 0)
    day_sums: dict = {}
    for r in rows:
        d = day_sums.setdefault(_lagos_day(r.get("opened_at")), {"count": 0, "total_kobo": 0})
        d["count"] += 1
        if r.get("status") != "void":
            d["total_kobo"] += totals[str(r["id"])]
    items = []
    for r in shown:
        key = str(r["id"])
        lines = by.get(key, [])
        live = [ln for ln in lines if ln.get("status") != "void"]
        listed = live or (lines if r.get("status") == "void" else [])
        if needle:                                                      # the items searched for come first, so they are seen
            listed = sorted(listed, key=lambda x: needle not in str(x.get("name") or "").lower())
        items.append({**_label(r), "total_kobo": totals[key], "state": state_of(lines) if r.get("status") == "open" else r.get("status"),
                      "items": [f"{x['quantity']} × {x['name']}" for x in listed][:None if export else 6], "line_count": len(listed),
                      "taken_by": names.get(str(r.get("opened_by"))), "closed_by": names.get(str(r.get("settled_by"))) if r.get("status") != "open" else None,
                      "receipt_number": receipt_no.get(str(r.get("receipt_id"))),
                      "void_reason": r.get("void_reason"), "day": _lagos_day(r.get("opened_at")), "rung_up_from": from_of.get(key)})
    return {"items": items, "total": len(rows), "total_kobo": sum(totals[str(r["id"])] for r in rows if r.get("status") != "void"),
            "days": {d: day_sums[d] for d in {i["day"] for i in items}}, "page": p, "page_size": size,
            "sold": _sold(rows, found_lines, needle) if needle else [],
            "by_point": by_point(pts, base, totals, from_of)}


def by_point(pts: list, base: list, totals: dict, from_of: dict) -> list:
    """TRAIL-2: one card per sales point (none when the hotel has no sales points): what was rung up for it, and how much of that was
    rung up from another point's till. Cancelled orders are left out, as in the list's total."""
    if not pts:
        return []
    cards: dict = {str(p["id"]): {"id": str(p["id"]), "name": p.get("name"), "total_kobo": 0, "orders": 0, "elsewhere_kobo": 0, "elsewhere_orders": 0, "_from": set()}
                   for p in pts if p.get("is_active", True)}
    for r in base:
        if r.get("status") == "void":
            continue
        key = str(r.get("section_id") or "")
        c = cards.get(key)
        if c is None:
            c = cards.setdefault(key, {"id": key, "name": r.get("section_name") or "No sales point", "total_kobo": 0, "orders": 0, "elsewhere_kobo": 0, "elsewhere_orders": 0, "_from": set()})
        amount = totals.get(str(r["id"]), 0)
        c["total_kobo"] += amount
        c["orders"] += 1
        src = from_of.get(str(r["id"]))
        if src:
            c["elsewhere_kobo"] += amount
            c["elsewhere_orders"] += 1
            c["_from"].add(src)
    out = []
    for c in cards.values():
        if not c["id"] and not c["orders"]:
            continue
        out.append({**{k: v for k, v in c.items() if k != "_from"}, "elsewhere_from": sorted(c["_from"])})
    return out
