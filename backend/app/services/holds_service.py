"""
app/services/holds_service.py
-----------------------------
HOLDS-1 - why stock is on the count but can't be sold. One row per thing holding units, read from the records:

  to_deliver   paid invoice, goods not delivered yet       (stock_levels.sold_pending)  + its delivery, if booked
  unpaid       issued / part-paid invoice holding goods    (stock_levels.held)
  move         move out of a warehouse waiting for the owner (approved but not sent too)  (stock_levels.held)
  on_the_way   sent between locations, not received yet    (stock_levels.in_transit_in; not on either count)

check() compares the records with the stock totals so a count that has drifted shows up at once.
Read only; never changes anything.
"""
from __future__ import annotations

import logging
from datetime import date, datetime
from typing import Optional

from app.services import stock_branches   # BRANCHES-3b
from app.services import inventory_service as stock

logger = logging.getLogger(__name__)

STALE_UNPAID_DAYS = 7      # an unpaid invoice holding stock this long is flagged
STALE_DELIVER_DAYS = 3     # paid, not delivered and no delivery booked
REASONS = ("to_deliver", "unpaid", "move", "on_the_way")
OPEN_TRIPS = ("scheduled", "out", "failed")


def _rows(res) -> list:
    data = getattr(res, "data", None) if res is not None else None
    return data if isinstance(data, list) else []


def _int(v) -> int:
    try:
        return int(float(v or 0))
    except (TypeError, ValueError):
        return 0


def _days(v) -> int:
    try:
        from zoneinfo import ZoneInfo
        today = datetime.now(ZoneInfo("Africa/Lagos")).date()
        return max((today - date.fromisoformat(str(v)[:10])).days, 0)
    except Exception:
        return 0


def _users(db, org_id: str, ids) -> dict:
    ids = [i for i in set(ids) if i]
    if not ids:
        return {}
    return {u["id"]: u.get("full_name") for u in _rows(db.table("users").select("id, full_name").eq("org_id", org_id)
                                                        .in_("id", ids[:500]).execute())}


def _invoice_rows(db, org_id: str, pod_trips: dict) -> list:
    items = _rows(db.table("invoice_items").select("id, invoice_id, product_id, variant, description, stock_held, stock_sold, "
                                                   "stock_location_id").eq("org_id", org_id).gt("stock_held", 0).execute())
    seen = {i["id"] for i in items}
    items += [i for i in _rows(db.table("invoice_items").select("id, invoice_id, product_id, variant, description, stock_held, "
                                                                "stock_sold, stock_location_id").eq("org_id", org_id)
                                .gt("stock_sold", 0).execute()) if i["id"] not in seen]
    items = [i for i in items if i.get("product_id")]
    if not items:
        return []
    docs = {d["id"]: d for d in _rows(db.table("invoices").select("id, number, status, customer_name, location_id, created_by, "
                                                                 "issue_date, total, amount_paid, stock_tracked")
                                       .eq("org_id", org_id).in_("id", list({i["invoice_id"] for i in items})[:500]).execute())}
    reps = _users(db, org_id, [d.get("created_by") for d in docs.values()])
    out = []
    for i in items:
        d = docs.get(i["invoice_id"])
        if not d or not d.get("stock_tracked"):
            continue
        base = {"product_id": i["product_id"], "variant": i.get("variant") or "", "description": i.get("description"),
                "location_id": i.get("stock_location_id") or d.get("location_id"), "ref_type": "invoice", "ref_id": d["id"],
                "ref": d.get("number") or "Website order", "customer": d.get("customer_name"),
                "by": reps.get(d.get("created_by")), "rep_id": d.get("created_by"), "since": d.get("issue_date"), "days": _days(d.get("issue_date"))}
        if _int(i.get("stock_sold")) > 0:
            trip = pod_trips.get(i["id"])
            out.append({**base, "reason": "to_deliver", "units": _int(i["stock_sold"]), "delivery": trip,
                        "stale": not trip and base["days"] >= STALE_DELIVER_DAYS})
        if _int(i.get("stock_held")) > 0:
            bal = round(float(d.get("total") or 0) - float(d.get("amount_paid") or 0), 2)
            out.append({**base, "reason": "unpaid", "units": _int(i["stock_held"]), "balance": bal,
                        "invoice_status": d.get("status"), "delivery": pod_trips.get(i["id"]),
                        "stale": base["days"] >= STALE_UNPAID_DAYS})
    return out


def _trips(db, org_id: str) -> dict:
    """{invoice_item_id: earliest open delivery {date, driver, status}}."""
    try:
        rows = _rows(db.table("deliveries").select("status, scheduled_date, time_window, driver_user_id, driver_name, lines")
                     .eq("org_id", org_id).in_("status", list(OPEN_TRIPS)).execute())
    except Exception as exc:   # table missing before DELIVERY-1's migration
        logger.warning("holds: deliveries read failed org=%s: %s", org_id, exc)
        return {}
    names = _users(db, org_id, [r.get("driver_user_id") for r in rows])
    out: dict = {}
    for r in sorted(rows, key=lambda x: str(x.get("scheduled_date") or "")):
        for l in r.get("lines") or []:
            out.setdefault(str(l.get("item_id")), {"date": r.get("scheduled_date"), "window": r.get("time_window"),
                                                   "status": r.get("status"),
                                                   "driver": names.get(r.get("driver_user_id")) or r.get("driver_name")})
    return out


def _move_rows(db, org_id: str, locs: dict) -> list:
    reqs = _rows(db.table("stock_move_requests").select("id, status, from_location_id, to_location_id, lines, requested_by, "
                                                        "requested_at, created_at").eq("org_id", org_id).eq("kind", "transfer")
                 .in_("status", ["pending", "approved"]).execute())
    who = _users(db, org_id, [r.get("requested_by") for r in reqs])
    out = []
    for r in reqs:
        since = r.get("requested_at") or r.get("created_at")
        for l in r.get("lines") or []:
            q = _int(l.get("quantity"))
            if q > 0 and l.get("product_id"):
                out.append({"reason": "move", "product_id": l["product_id"], "variant": l.get("variant") or "",
                            "description": l.get("title"), "location_id": r.get("from_location_id"), "units": q,
                            "ref_type": "move", "ref_id": r["id"],
                            "ref": f"Move to {(locs.get(r.get('to_location_id')) or {}).get('name') or 'another location'}",
                            "by": who.get(r.get("requested_by")), "rep_id": r.get("requested_by"), "since": since, "days": _days(since),
                            "move_status": r["status"], "stale": False})
    return out


def _transit_rows(db, org_id: str, locs: dict) -> list:
    ts = {t["id"]: t for t in _rows(db.table("stock_transfers").select("id, from_location_id, to_location_id, sent_by, sent_at")
                                    .eq("org_id", org_id).eq("status", "in_transit").execute())}
    if not ts:
        return []
    who = _users(db, org_id, [t.get("sent_by") for t in ts.values()])
    out = []
    for l in _rows(db.table("stock_transfer_lines").select("transfer_id, product_id, variant, quantity, received, cancelled")
                   .eq("org_id", org_id).in_("transfer_id", list(ts)[:500]).execute()):
        t = ts.get(l["transfer_id"])
        q = _int(l.get("quantity")) - _int(l.get("received")) - _int(l.get("cancelled"))
        if t and q > 0:
            out.append({"reason": "on_the_way", "product_id": l["product_id"], "variant": l.get("variant") or "",
                        "location_id": t.get("to_location_id"), "units": q, "ref_type": "transfer", "ref_id": t["id"],
                        "ref": f"From {(locs.get(t.get('from_location_id')) or {}).get('name') or 'another location'}",
                        "by": who.get(t.get("sent_by")), "since": t.get("sent_at"), "days": _days(t.get("sent_at")),
                        "stale": False})
    return out


def holds(db, org_id: str, location_id: Optional[str] = None, product_id: Optional[str] = None,
          variant: Optional[str] = None, reason: Optional[str] = None, own: Optional[str] = None) -> dict:
    """own: a rep's id - only their invoices and the moves they asked for, nothing on the way, no check (SCOPE-1)."""
    locs = {l["id"]: l for l in stock.list_locations(db, org_id)}
    rows = _invoice_rows(db, org_id, _trips(db, org_id)) + _move_rows(db, org_id, locs) + _transit_rows(db, org_id, locs)
    titles = {p["id"]: p.get("title") for p in _rows(db.table("products").select("id, title").eq("org_id", org_id)
                                                      .in_("id", list({r["product_id"] for r in rows})[:500]).execute())} if rows else {}
    check = None if own else _check(db, org_id, rows, location_id)
    if own:
        rows = [r for r in rows if r.get("rep_id") == own]
    rows = stock_branches.keep(rows)   # BRANCHES-3b
    out = []
    for r in rows:
        if location_id and r["location_id"] != str(location_id):
            continue
        if product_id and r["product_id"] != str(product_id):
            continue
        if variant is not None and r["variant"] != (variant or ""):
            continue
        if reason and r["reason"] != reason:
            continue
        r["product"] = titles.get(r["product_id"]) or r.pop("description", None) or "Product"
        r.pop("description", None)
        r["location"] = (locs.get(r["location_id"]) or {}).get("name")
        out.append(r)
    order = {k: n for n, k in enumerate(REASONS)}
    out.sort(key=lambda r: (order[r["reason"]], -r["days"], str(r["product"]).lower()))
    totals = {k: sum(r["units"] for r in out if r["reason"] == k) for k in REASONS}
    return {"items": out, "totals": totals, "scope": "own" if own else "all", "stale": sum(1 for r in out if r.get("stale")), "check": check,
            "stale_unpaid_days": STALE_UNPAID_DAYS, "stale_deliver_days": STALE_DELIVER_DAYS}


def _check(db, org_id: str, rows: list, location_id: Optional[str]) -> dict:
    """Stock totals vs the records behind them. mismatches: product sizes where they disagree."""
    items = {i["id"]: (i["product_id"], i["variant"] or "") for i in _rows(db.table("stock_items").select("id, product_id, variant")
                                                                          .eq("org_id", org_id).execute())}
    tot = {"on_hand": 0, "held": 0, "sold_pending": 0, "in_transit_in": 0}
    level: dict = {}
    for lv in _rows(db.table("stock_levels").select("item_id, location_id, on_hand, held, sold_pending, in_transit_in")
                    .eq("org_id", org_id).execute()):
        if location_id and lv["location_id"] != str(location_id):
            continue
        key = (*items.get(lv["item_id"], ("?", "")), lv["location_id"])
        for k in tot:
            tot[k] += _int(lv.get(k))
        level[key] = {k: _int(lv.get(k)) for k in ("held", "sold_pending", "in_transit_in")}
    rec: dict = {}
    for r in rows:
        if location_id and r["location_id"] != str(location_id):
            continue
        key = (r["product_id"], r["variant"], r["location_id"])
        k = {"to_deliver": "sold_pending", "unpaid": "held", "move": "held", "on_the_way": "in_transit_in"}[r["reason"]]
        rec.setdefault(key, {"held": 0, "sold_pending": 0, "in_transit_in": 0})[k] += r["units"]
    mism = []
    for key in set(level) | set(rec):
        a = level.get(key, {"held": 0, "sold_pending": 0, "in_transit_in": 0})
        b = rec.get(key, {"held": 0, "sold_pending": 0, "in_transit_in": 0})
        for k in ("held", "sold_pending", "in_transit_in"):
            if a[k] != b[k]:
                mism.append({"product_id": key[0], "variant": key[1], "location_id": key[2], "field": k,
                             "count": a[k], "records": b[k]})
    available = tot["on_hand"] - tot["held"] - tot["sold_pending"]
    return {**tot, "available": available, "ok": not mism, "mismatches": mism[:50]}
