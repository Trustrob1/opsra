"""
backend/app/services/hospitality_stock_report_service.py
HOSP-5b - what the hotel's stock is worth, what was wasted, where an item went, and stocktakes (bar count, kitchen count).

Read-only over the stock engine's own records (stock_levels, stock_moves). Nothing here moves stock except a finished
stocktake, which goes through the existing count service (the same checks and the same "Stock count" history line).

Costs: value = quantity x cost each (cost is per smallest unit, as set when stock is received). Callers pass with_cost=False
for staff who may not see money; every value field is then left out.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import sales_points_service as sp
from app.services import inventory_service as stock
from app.services import invoice_service as inv
from app.services import reservation_service as rs
from app.services import stock_count_service as counts

logger = logging.getLogger(__name__)
MAX_DAYS = 366
BUCKET_LABEL = {
    "received": "Received", "used_orders": "Used in food and drink orders", "used_housekeeping": "Used by housekeeping",
    "wasted": "Wasted or damaged", "lost": "Lost or stolen", "count": "Corrected by a stock count", "moved": "Moved between places", "minibar": "Put in room mini-bars",
    "made": "Made in the kitchen", "used_prep": "Used to prepare food",
    "other_out": "Taken out (other)", "other_in": "Put in (other)", "start": "Starting stock",
}


def _rows(res) -> list:
    return rs._rows(res)


def _num(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def _money(v: Any) -> Decimal:
    try:
        return Decimal(str(v)) if v not in (None, "") else Decimal(0)
    except (InvalidOperation, ValueError):
        return Decimal(0)


def bucket(m: dict) -> str:
    """Plain-words group for a stock move, from its kind and the reason text the hotel screens write."""
    kind, why, d = m.get("kind"), str(m.get("reason") or ""), _num(m.get("d_on_hand"))
    if kind == "import":
        return "start"
    if why.startswith("Made in prep"):
        return "made"
    if why.startswith("Used in prep"):
        return "used_prep"
    if kind == "receive":
        return "received"
    if kind in ("transfer_out", "transfer_in", "transfer_cancel"):
        return "moved"
    if why.startswith("Damaged"):
        return "wasted"
    if why.startswith("Lost or stolen"):
        return "lost"
    if why.startswith("Stock count"):
        return "count"
    if "Mini-bar restock" in why:
        return "minibar"
    if "Restaurant order" in why:
        return "used_orders"
    if "Housekeeping" in why:
        return "used_housekeeping"
    return "other_in" if d > 0 else "other_out"


def _clean_why(m: dict) -> str:
    """The note without the 'Other:' / 'Damaged:' prefix."""
    why = str(m.get("reason") or "")
    for p in ("Damaged: ", "Other: ", "Lost or stolen: ", "Stock count: "):
        if why.startswith(p):
            return why[len(p):]
    return why


def _scope(db, org_id: str, property_id: Any) -> dict:
    """The hotel's stock items (active and archived), their stock rows and where each kind is kept."""
    s = hosp.get_settings(db, org_id, property_id)
    products = {}
    for arch in (False, True):
        for r in hs._rows_all(db, org_id, arch):
            products[str(r["id"])] = r
    sitems = _rows(db.table("stock_items").select("id, product_id, cost_price").eq("org_id", org_id).in_("product_id", list(products)).execute()) if products else []
    by_item = {str(i["id"]): i for i in sitems}
    places = {k: s.get(col) for k, col in hs.KIND_SETTING.items()}
    # every place stock is kept: the three main ones, then each sales point's own bar or kitchen
    all_places = [(k, str(loc), None) for k, loc in places.items() if loc]
    for kind, loc, name, _point in sp.own_places(db, org_id, property_id):
        if (kind, loc) not in {(x[0], x[1]) for x in all_places}:      # SHOP-1: drinks and shop goods share a place
            all_places.append((kind, loc, name))
    return {"settings": s, "products": products, "items": by_item, "places": places, "all_places": all_places}


def _unit(sc: dict, pid: Any) -> str:
    return hs.meta(sc["products"][str(pid)])["unit"]


def _kind(sc: dict, pid: Any) -> str:
    return hs.meta(sc["products"][str(pid)])["kind"]


def _qty(n: int, unit: str) -> str:
    return hs.label_qty(n, unit) + (" pcs" if unit == "pcs" else "")


def _signed(n: int, unit: str) -> str:
    return ("+" if n > 0 else "-" if n < 0 else "") + _qty(abs(n), unit)


def _round(v: Decimal) -> float:
    return float(v.quantize(Decimal("0.01")))


# ── stock value ─────────────────────────────────────────────────────────────────────────────────
def stock_value(db, org_id: str, property_id: Any, with_cost: bool = True) -> dict:
    sc = _scope(db, org_id, property_id)
    by_pid = {str(i["product_id"]): i for i in sc["items"].values()}
    rows, places = [], {}
    for kind, loc, place_name in sc["all_places"]:
        ids = [i["id"] for i in sc["items"].values() if _kind(sc, i["product_id"]) == kind]
        levels = _rows(db.table("stock_levels").select("item_id, on_hand").eq("org_id", org_id).eq("location_id", str(loc)).in_("item_id", ids).execute()) if ids else []
        for lv in levels:
            it = sc["items"].get(str(lv["item_id"]))
            on_hand = _num(lv.get("on_hand"))
            if not it or not on_hand:
                continue
            pid = str(it["product_id"])
            unit = _unit(sc, pid)
            cost = it.get("cost_price")
            row = {"product_id": pid, "label": sc["products"][pid].get("title"), "kind": kind, "unit": unit, "on_hand": on_hand,
                   "on_hand_label": _qty(on_hand, unit), "place": place_name}
            if with_cost:
                row["cost_each"] = None if cost is None else float(_money(cost))
                row["value"] = None if cost is None else _round(_money(cost) * on_hand)
            rows.append(row)
            p = places.setdefault(kind, {"kind": kind, "items": 0, "value": Decimal(0), "missing_cost": 0})
            p["items"] += 1
            if cost is None:
                p["missing_cost"] += 1
            else:
                p["value"] += _money(cost) * on_hand
    rows.sort(key=lambda r: (r["kind"], str(r["label"] or "").lower()))
    out_places = [{"kind": p["kind"], "items": p["items"], **({"value": _round(p["value"]), "missing_cost": p["missing_cost"]} if with_cost else {})}
                  for p in places.values()]
    out = {"items": rows, "places": out_places}
    if with_cost:
        out["total"] = _round(sum((p["value"] for p in places.values()), Decimal(0)))
        out["missing_cost"] = sum(p["missing_cost"] for p in places.values())
    return out


# ── wastage ─────────────────────────────────────────────────────────────────────────────────────
def _since(days: Any) -> datetime:
    try:
        d = max(1, min(int(days), MAX_DAYS))
    except (TypeError, ValueError):
        d = 30
    return datetime.now(timezone.utc) - timedelta(days=d)


def _when(v: Any) -> Optional[datetime]:
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    try:
        t = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def _moves(db, org_id: str, item_ids: list, since: Optional[datetime], limit: int = 5000) -> list:
    if not item_ids:
        return []
    rows = _rows(db.table("stock_moves").select("*").eq("org_id", org_id).in_("item_id", item_ids).order("created_at", desc=True).limit(limit).execute())
    rows.sort(key=lambda m: str(m.get("created_at") or ""), reverse=True)    # newest first, whatever order the database gave
    if since is None:
        return rows
    out = []
    for m in rows:
        t = _when(m.get("created_at"))
        if t is None or t >= since:
            out.append(m)
    return out


def wastage(db, org_id: str, property_id: Any, days: Any = 30, with_cost: bool = True) -> dict:
    """Stock written off as wasted, damaged, expired, lost or stolen in the last N days."""
    sc = _scope(db, org_id, property_id)
    moves = [m for m in _moves(db, org_id, list(sc["items"]), _since(days)) if bucket(m) in ("wasted", "lost") and _num(m.get("d_on_hand")) < 0]
    by_item: dict = {}
    reasons = {"wasted": {"count": 0, "value": Decimal(0)}, "lost": {"count": 0, "value": Decimal(0)}}
    total = Decimal(0)
    for m in moves:
        it = sc["items"][str(m["item_id"])]
        pid = str(it["product_id"])
        qty = -_num(m.get("d_on_hand"))
        cost = m.get("unit_cost") if m.get("unit_cost") is not None else it.get("cost_price")
        v = _money(cost) * qty
        b = bucket(m)
        reasons[b]["count"] += 1
        reasons[b]["value"] += v
        total += v
        r = by_item.setdefault(pid, {"product_id": pid, "label": sc["products"][pid].get("title"), "unit": _unit(sc, pid), "quantity": 0, "times": 0, "value": Decimal(0)})
        r["quantity"] += qty
        r["times"] += 1
        r["value"] += v
    names = inv.staff_names(db, org_id, [m.get("created_by") for m in moves[:40]]) if moves else {}
    recent = []
    for m in moves[:40]:
        pid = str(sc["items"][str(m["item_id"])]["product_id"])
        unit = _unit(sc, pid)
        row = {"when": m.get("created_at"), "label": sc["products"][pid].get("title"), "quantity_label": _qty(-_num(m.get("d_on_hand")), unit),
               "kind": bucket(m), "why": _clean_why(m), "by": names.get(m.get("created_by"))}
        if with_cost:
            c = m.get("unit_cost") if m.get("unit_cost") is not None else sc["items"][str(m["item_id"])].get("cost_price")
            row["value"] = _round(_money(c) * -_num(m.get("d_on_hand")))
        recent.append(row)
    items = sorted(by_item.values(), key=lambda r: (-r["value"], -r["quantity"], str(r["label"]).lower()))
    out = {"days": max(1, min(_num(days) or 30, MAX_DAYS)), "events": len(moves),
           "reasons": [{"kind": k, "label": BUCKET_LABEL[k], "events": v["count"], **({"value": _round(v["value"])} if with_cost else {})} for k, v in reasons.items()],
           "items": [{"product_id": r["product_id"], "label": r["label"], "quantity": r["quantity"], "quantity_label": _qty(r["quantity"], r["unit"]), "times": r["times"],
                      **({"value": _round(r["value"])} if with_cost else {})} for r in items],
           "recent": recent}
    if with_cost:
        out["total"] = _round(total)
    return out


# ── where it went ───────────────────────────────────────────────────────────────────────────────
def _all_moves(db, org_id: str, item_ids: list, since: datetime) -> list:
    """Every move of these items from `since` on, newest first, read 1,000 at a time."""
    out: list = []
    start = 0
    while item_ids:
        part = _rows(db.table("stock_moves").select("*").eq("org_id", org_id).in_("item_id", item_ids)
                     .gte("created_at", since.astimezone(timezone.utc).isoformat()).order("created_at", desc=True).order("id").range(start, start + 999).execute())
        out.extend(part)
        if len(part) < 1000:
            break
        start += 1000
    out.sort(key=lambda m: _when(m.get("created_at")) or since, reverse=True)
    return out


def trail(db, org_id: str, property_id: Any, product_id: Any, days: Any = 90, date_from: Any = None, date_to: Any = None, location_id: Any = None) -> dict:
    """For one item: what came in, what went out and why, and how much was left (the '120 bottles' view).
    HISTORY-FIND-2: for the last `days`, or the Lagos dates date_from to date_to; for one place or all of them. Every move carries the
    balance after it, worked back from what is in stock now, so the lines always agree with the totals."""
    sc = _scope(db, org_id, property_id)
    pid = str(product_id)
    if pid not in sc["products"]:
        raise hosp.HospError("NOT_FOUND", "That stock item was not found.", 404)
    ids = [i for i, it in sc["items"].items() if str(it["product_id"]) == pid]
    unit = _unit(sc, pid)
    wat = timezone(timedelta(hours=1))
    today = datetime.now(wat).date()
    end = None
    if date_from or date_to:
        first = min(date_from or date_to, date_to or today)
        last = max(date_from or date_to, date_to or today)
        if last > today or (today - first).days > MAX_DAYS:
            raise hosp._bad("Choose dates in the last 12 months, up to today.", "date_from")
        since = datetime(first.year, first.month, first.day, tzinfo=wat)
        end = datetime(last.year, last.month, last.day, tzinfo=wat) + timedelta(days=1)
    else:
        since = _since(days)
        first, last = since.astimezone(wat).date(), today
    levels = _rows(db.table("stock_levels").select("on_hand, location_id").eq("org_id", org_id).in_("item_id", ids).execute()) if ids else []
    every = [m for m in _all_moves(db, org_id, ids, since) if _num(m.get("d_on_hand"))]
    names_of = {str(r["id"]): r.get("name") for r in _rows(db.table("stock_locations").select("id, name").eq("org_id", org_id).execute())}
    known = {str(x.get("location_id")) for x in levels} | {str(m.get("location_id")) for m in every}
    if location_id:
        here = str(location_id)
        if here not in names_of:
            raise hosp.HospError("NOT_FOUND", "That stock place was not found.", 404)
        levels = [x for x in levels if str(x.get("location_id")) == here]
        every = [m for m in every if str(m.get("location_id")) == here]
    now = sum(_num(x.get("on_hand")) for x in levels)
    later = [m for m in every if end is not None and (_when(m.get("created_at")) or since) >= end]
    moves = [m for m in every if m not in later] if later else every
    closing = now - sum(_num(m.get("d_on_hand")) for m in later)
    sums: dict = {}
    for m in moves:
        b = bucket(m)
        sums[b] = sums.get(b, 0) + _num(m.get("d_on_hand"))
    opening = closing - sum(sums.values())
    shown = moves[:500]
    names = inv.staff_names(db, org_id, [m.get("created_by") for m in shown]) if shown else {}
    steps = [{"kind": k, "label": BUCKET_LABEL[k], "quantity": v, "quantity_label": _signed(v, unit)} for k, v in sums.items() if v]
    ins = sorted([s for s in steps if s["quantity"] > 0], key=lambda s: -s["quantity"])
    outs = sorted([s for s in steps if s["quantity"] < 0], key=lambda s: s["quantity"])
    lines, balance = [], closing
    for m in shown:
        change = _num(m.get("d_on_hand"))
        lines.append({"when": m.get("created_at"), "kind": bucket(m), "label": BUCKET_LABEL[bucket(m)], "change": change,
                      "change_label": _signed(change, unit), "after": balance, "after_label": _qty(balance, unit),
                      "place": names_of.get(str(m.get("location_id"))), "why": _clean_why(m), "by": names.get(m.get("created_by"))})
        balance -= change
    return {"product_id": pid, "label": sc["products"][pid].get("title"), "unit": unit, "days": max(1, min(_num(days) or 90, MAX_DAYS)),
            "date_from": first.isoformat(), "date_to": last.isoformat(), "today": today.isoformat(), "location_id": str(location_id) if location_id else None,
            "places": sorted(({"id": i, "name": names_of[i]} for i in known if i in names_of), key=lambda p: str(p["name"] or "").lower()),
            "opening": opening, "opening_label": _qty(opening, unit), "now": now, "now_label": _qty(now, unit),
            "closing": closing, "closing_label": _qty(closing, unit), "came_in": ins, "went_out": outs, "total_moves": len(moves), "moves": lines}


# ── stocktakes ──────────────────────────────────────────────────────────────────────────────────
def _count_place(db, org_id: str, property_id: Any, count_id: Any) -> tuple:
    """The count must be at one of this property's stock places."""
    sc = _scope(db, org_id, property_id)
    c = counts._get(db, org_id, str(count_id))
    for kind, loc, _name in sc["all_places"]:
        if loc == str(c["location_id"]):
            return sc, kind, c
    raise hosp.HospError("NOT_FOUND", "That count is not at one of this property's stock places.", 404)


def _shape(db, org_id: str, sc: dict, kind: str, view: dict, with_cost: bool) -> dict:
    by_item = {}
    for i in sc["items"].values():
        by_item[str(i["product_id"])] = i
    lines, gain, loss = [], Decimal(0), Decimal(0)
    for l in view["lines"]:
        pid = str(l["product_id"])
        if pid not in sc["products"]:
            continue
        unit = _unit(sc, pid)
        counted = l.get("counted")
        if view["status"] == "finished":
            var = l.get("variance")
            var = None if counted is None else (_num(var) if var is not None else _num(counted) - _num(l.get("system_qty")))
            base = _num(l.get("system_qty")) if l.get("variance") is None else _num(counted) - _num(var)
        else:
            var = l.get("difference")
            base = _num(l.get("on_hand_now"))
        row = {"line_id": l["id"], "product_id": pid, "label": sc["products"][pid].get("title"), "unit": unit,
               "expected": base, "expected_label": _qty(base, unit), "counted": counted,
               "counted_label": None if counted is None else _qty(_num(counted), unit),
               "variance": var, "variance_label": None if var is None else _signed(var, unit)}
        if with_cost and var:
            cost = _money((by_item.get(pid) or {}).get("cost_price"))
            row["variance_value"] = _round(cost * var)
            if var > 0:
                gain += cost * var
            else:
                loss += cost * -var
        lines.append(row)
    lines.sort(key=lambda r: (r["variance"] in (None, 0), -abs(r["variance"] or 0), str(r["label"]).lower()))
    out = {"id": view["id"], "kind": kind, "status": view["status"], "location_name": view.get("location_name"), "started_at": view.get("started_at"),
           "finished_at": view.get("finished_at"), "started_by_name": view.get("started_by_name"), "finished_by_name": view.get("finished_by_name"),
           "total_lines": len(lines), "counted_lines": sum(1 for r in lines if r["counted"] is not None),
           "off": sum(1 for r in lines if r["variance"]), "lines": lines}
    if with_cost:
        out["short_value"] = _round(loss)
        out["over_value"] = _round(gain)
    return out


def stocktake_start(db, org_id: str, user_id: Optional[str], property_id: Any, kind: str, point_id: Any = None) -> dict:
    if kind not in hs.KINDS:
        raise hosp._bad("Choose ingredients, drinks or room supplies.", "kind")
    if point_id:
        loc = next((x for k, x, _n, p in sp.own_places(db, org_id, property_id) if k == kind and p == str(point_id)), None)
        if not loc:
            raise hosp._bad("That sales point does not keep this stock itself.", "point_id")
    else:
        loc = hs.require_place(db, org_id, property_id, kind)
    view = hs._stock_call(counts.start, db, org_id, user_id, loc)
    sc = _scope(db, org_id, property_id)
    return _shape(db, org_id, sc, kind, view, True)


def stocktake_list(db, org_id: str, property_id: Any) -> dict:
    sc = _scope(db, org_id, property_id)
    place_kind = {loc: k for k, loc, _n in reversed(sc["all_places"])}      # SHOP-1: a shared place is named after its first kind
    place_name = {loc: n for _k, loc, n in sc["all_places"]}
    rows = [r for r in counts.list_counts(db, org_id, 50)["items"] if str(r.get("location_id")) in place_kind]
    return {"items": [{"id": r["id"], "kind": place_kind[str(r["location_id"])], "place": place_name[str(r["location_id"])], "status": r.get("status"), "started_at": r.get("started_at"),
                       "finished_at": r.get("finished_at"), "started_by_name": r.get("started_by_name"), "total_lines": r.get("total_lines"),
                       "counted_lines": r.get("counted_lines"), "adjusted": r.get("adjusted")} for r in rows]}


def stocktake_get(db, org_id: str, property_id: Any, count_id: Any, with_cost: bool = True) -> dict:
    sc, kind, c = _count_place(db, org_id, property_id, count_id)
    return _shape(db, org_id, sc, kind, counts.get_count(db, org_id, c["id"]), with_cost)


def _typed(value: Any, unit: Any, base: str) -> Optional[int]:
    """What staff typed (blank = not counted yet; 0 is allowed) in kg, L or the base unit -> whole base units."""
    if value in (None, ""):
        return None
    u = str(unit or base).lower()
    if u not in hs._FACTOR or hs._BASE_OF[u] != base:
        raise hosp._bad("Use " + ("pieces" if base == "pcs" else "g or kg" if base == "g" else "ml or L") + " for this item.", "counts")
    try:
        n = Decimal(str(value).strip().replace(",", "")) * hs._FACTOR[u]
    except (InvalidOperation, ValueError):
        raise hosp._bad("Enter a number.", "counts")
    if n < 0 or n != n.to_integral_value() or n > hs.MAX_BASE:
        raise hosp._bad("Enter a whole amount of 0 or more (in the smallest unit).", "counts")
    return int(n)


def stocktake_save(db, org_id: str, property_id: Any, count_id: Any, entries: list, with_cost: bool = True) -> dict:
    sc, kind, c = _count_place(db, org_id, property_id, count_id)
    lines = {str(l["id"]): l for l in _rows(db.table("stock_count_lines").select("id, product_id").eq("org_id", org_id).eq("count_id", c["id"]).execute())}
    clean = []
    for e in entries or []:
        ln = lines.get(str(e.get("line_id")))
        if not ln or str(ln["product_id"]) not in sc["products"]:
            raise hosp._bad("One of those lines is not on this count.", "counts")
        clean.append({"line_id": ln["id"], "counted": _typed(e.get("counted"), e.get("unit"), _unit(sc, ln["product_id"]))})
    view = hs._stock_call(counts.save_counts, db, org_id, c["id"], clean)
    return _shape(db, org_id, sc, kind, view, with_cost)


def stocktake_finish(db, org_id: str, user_id: Optional[str], property_id: Any, count_id: Any, with_cost: bool = True) -> dict:
    sc, kind, c = _count_place(db, org_id, property_id, count_id)
    view = hs._stock_call(counts.finish, db, org_id, user_id, c["id"])
    return _shape(db, org_id, sc, kind, view, with_cost)


def stocktake_cancel(db, org_id: str, property_id: Any, count_id: Any, with_cost: bool = True) -> dict:
    sc, kind, c = _count_place(db, org_id, property_id, count_id)
    view = hs._stock_call(counts.cancel, db, org_id, c["id"])
    return _shape(db, org_id, sc, kind, view, with_cost)
