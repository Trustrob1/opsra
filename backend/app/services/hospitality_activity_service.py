"""
HOSP-9d - what needs attention right now (for tab badges and sound alerts) and the Order history list.

pending(): small counts, cheap to ask every 10 seconds.
  guest_orders    guest QR orders waiting for staff to confirm
  table_calls     tables calling a waiter or asking for the bill
  kitchen / bar   tickets with something not started or still being cooked
  desk_requests   laundry, car wash ... requests waiting
  reception_calls guests asking reception to get in touch
  hk_requests     towels, clean room ... waiting for housekeeping
  minibar_asks    mini-bars the front desk wants counted before a guest checks out
  discount_approvals  discounts a manager has been asked to approve

history(): every order taken in the last N days (open, fulfilled, cancelled) with who took it, who closed or paid it and who served or delivered it.
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import sales_points_service as sp
from app.services import hospitality_roomorder_service as roomorder

logger = logging.getLogger(__name__)
MAX_HISTORY = 300
CACHE_SECONDS = 5            # ten screens at one hotel share one calculation
_CACHE: dict = {}
RANK = {"sent": 1, "preparing": 2, "ready": 3, "served": 4}
STAGE = {1: "in_kitchen", 2: "preparing", 3: "ready", 4: "served"}


def _count(db, table: str, org_id: str, prop_id: str, **eq) -> int:
    q = db.table(table).select("id").eq("org_id", org_id).eq("property_id", prop_id)
    for k, v in eq.items():
        q = q.eq(k, v)
    return len(rs._rows(q.execute()))


def _kitchen_counts(db, org_id: str, pid: str, acc: sp.Access = sp.ALL) -> dict:
    """Tickets with something not started or still being cooked, per kitchen and bar. Two light queries, no ticket building."""
    lines = rs._rows(db.table("pos_order_lines").select("order_id, outlet, status").eq("org_id", org_id).in_("status", ["sent", "preparing"]).execute())
    if not lines:
        return {"kitchen": 0, "bar": 0}
    mine = {str(o["id"]) for o in rs._rows(db.table("pos_orders").select("id, status, outlet, section_id").eq("org_id", org_id).eq("property_id", pid)
                                          .in_("id", sorted({str(ln["order_id"]) for ln in lines})).execute()) if o.get("status") != "void" and sp.order_allowed(acc, o)}
    out = {"kitchen": set(), "bar": set()}
    for ln in lines:
        if str(ln["order_id"]) in mine:
            out[orders._place_of(ln["outlet"])].add(str(ln["order_id"]))
    return {k: len(v) for k, v in out.items()}


def _compute(db, org_id: str, pid: str, orders_on: bool, kitchen_on: bool, desk_on: bool, hk_on: bool, acc: sp.Access = sp.ALL, calls_on: bool = False) -> dict:
    out = {"guest_orders": 0, "table_calls": 0, "kitchen": 0, "bar": 0, "desk_requests": 0, "reception_calls": 0, "hk_requests": 0, "minibar_asks": 0,
           "discount_approvals": 0, "group_holds_ended": 0, "late_arrivals": 0, "topups_waiting": 0, "order_changes": 0}
    calls = None
    if orders_on or calls_on or desk_on:                                  # one read of the open calls serves both counts
        calls = rs._rows(db.table("hotel_guest_calls").select("kind").eq("org_id", org_id).eq("property_id", pid).eq("status", "open").execute())
    if orders_on or calls_on:                                  # waiters answer table calls too
        out["table_calls"] = len([c for c in calls if c["kind"] in ("waiter", "bill")])
    if orders_on:
        out["guest_orders"] = (_count(db, "hotel_guest_orders", org_id, pid, status="waiting") if acc.points is None
                               else len(roomorder.waiting(db, org_id, pid, acc)))
    if kitchen_on:
        out.update(_kitchen_counts(db, org_id, pid, acc))
    if desk_on:
        out["reception_calls"] = len([c for c in calls if c["kind"] == "reception"])
    if desk_on or hk_on:                                      # one read of the open requests serves both counts
        reqs = rs._rows(db.table("hotel_guest_requests").select("kind, status").eq("org_id", org_id).eq("property_id", pid).in_("status", ["waiting", "confirmed"]).execute())
        if desk_on:
            out["desk_requests"] = len([r for r in reqs if r["kind"] == "service"])
        if hk_on:
            out["hk_requests"] = len([r for r in reqs if r["kind"] == "housekeeping"])
    if hk_on:
        from app.services import hospitality_minibar_service as mb
        try:
            out["minibar_asks"] = len(mb.asked_checks(db, org_id, pid))
        except Exception:                                      # one count failing must not silence the others
            logger.warning("pending: mini-bar requests could not be read", exc_info=True)
    from app.services import booking_flow_service as bf       # discounts waiting for a manager (shown to managers only)
    out["discount_approvals"] = bf.pending_count(db, org_id, pid)
    try:                                                       # ORDER-CORR-1: order changes waiting for a manager
        out["order_changes"] = len(rs._rows(db.table("order_corrections").select("id").eq("org_id", org_id).eq("property_id", pid)
                                            .eq("status", "pending").limit(200).execute()))
    except Exception:
        logger.warning("pending: order changes could not be counted", exc_info=True)
    if desk_on:                                                # group holds that ended with rooms still unpaid (front desk and managers)
        out["group_holds_ended"] = bf.holds_ended_count(db, org_id, pid)
        out["late_arrivals"] = bf.late_count(db, org_id, pid)               # booked guests who have not come, still holding a room
        try:                                                           # TOPUP-PANEL-1: spending-money transfers waiting for the desk to confirm
            out["topups_waiting"] = len(rs._rows(db.table("hotel_online_payments").select("id").eq("org_id", org_id).eq("property_id", pid).eq("kind", "topup")
                                                 .eq("method", "bank_transfer").eq("status", "pending").limit(200).execute()))
        except Exception:
            logger.warning("pending: top-ups waiting could not be counted", exc_info=True)
    return out


def pending(db, org_id: str, property_id: Any, *, orders_on: bool, kitchen_on: bool, desk_on: bool, hk_on: bool, acc: sp.Access = sp.ALL, calls_on: bool = False) -> dict:
    prop = hosp._property(db, org_id, property_id)
    pid = str(prop["id"])
    key = (org_id, pid, orders_on, kitchen_on, desk_on, hk_on, acc, calls_on)
    hit = _CACHE.get(key)
    now = time.monotonic()
    if hit and now - hit[0] < CACHE_SECONDS:
        return dict(hit[1])
    out = _compute(db, org_id, pid, orders_on, kitchen_on, desk_on, hk_on, acc, calls_on)
    if len(_CACHE) > 500:                                      # never grows without limit
        _CACHE.clear()
    _CACHE[key] = (now, out)
    return dict(out)


def _names(db, org_id: str, ids: set) -> dict:
    ids = {str(i) for i in ids if i}
    if not ids:
        return {}
    rows = rs._rows(db.table("users").select("id, full_name, email").eq("org_id", org_id).in_("id", sorted(ids)).execute())
    return {str(u["id"]): (u.get("full_name") or u.get("email") or "Staff") for u in rows}


def _stage(order: dict, lines: list) -> str:
    live = [ln for ln in lines if ln.get("status") != "void"]
    if order["status"] == "void":
        return "cancelled"
    if not live:
        return "empty"
    sent = [RANK[ln["status"]] for ln in live if ln["status"] in RANK]
    if len(sent) < len(live):
        return "not_sent" if not sent else "partly_sent"
    return STAGE[min(sent)]


def history(db, org_id: str, property_id: Any, status: str = "all", days: int = 7, q: str = "", acc: sp.Access = sp.ALL) -> list:
    prop = hosp._property(db, org_id, property_id)
    if status not in ("all", "open", "fulfilled", "cancelled"):
        raise orders._bad("Choose all, open, fulfilled or cancelled.", "status")
    days = max(1, min(int(days or 7), 90))
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    rows = rs._rows(db.table("pos_orders").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).gt("opened_at", since).order("opened_at", desc=True).limit(MAX_HISTORY).execute())
    rows = [r for r in rows if sp.order_allowed(acc, r)]
    rows.sort(key=lambda r: str(r.get("opened_at")), reverse=True)
    needle = (q or "").strip().lower()
    if needle:
        rows = [r for r in rows if needle in " ".join(str(r.get(k) or "") for k in ("number", "table_name", "room_number", "guest_name", "section_name")).lower()]
    if not rows:
        return []
    ids = [str(r["id"]) for r in rows]
    by: dict = {}
    for ln in rs._rows(db.table("pos_order_lines").select("*").eq("org_id", org_id).in_("order_id", ids).execute()):
        by.setdefault(str(ln["order_id"]), []).append(ln)
    qr = {str(g["pos_order_id"]): g for g in rs._rows(db.table("hotel_guest_orders").select("pos_order_id, source, confirmed_by, guest_name").eq("org_id", org_id).in_("pos_order_id", ids).execute())}
    s = hosp.get_settings(db, org_id, prop["id"])
    out = []
    for r in rows:
        lines = by.get(str(r["id"]), [])
        v = orders._view(db, org_id, r, lines, s)
        stage = _stage(r, lines)
        live = [ln for ln in lines if ln.get("status") != "void"]
        all_served = bool(live) and all(ln["status"] == "served" for ln in live)
        fulfilled = r["status"] in ("paid", "charged") or (r["status"] == "open" and all_served)
        if (status == "open" and r["status"] != "open") or (status == "fulfilled" and not fulfilled) or (status == "cancelled" and r["status"] != "void"):
            continue
        served = sorted([ln for ln in lines if ln.get("served_at")], key=lambda ln: str(ln["served_at"]))
        out.append({"id": r["id"], "number": r["number"], "outlet": r["outlet"], "table_name": r.get("table_name"), "room_number": r.get("room_number"), "section_name": r.get("section_name"),
                    "guest_name": r.get("guest_name"), "status": r["status"], "stage": stage, "fulfilled": fulfilled, "total_kobo": v["total_kobo"],
                    "item_count": sum(x["quantity"] for x in live), "items": [f"{x['quantity']} × {x['name']}" for x in live][:6],
                    "opened_at": r.get("opened_at"), "settled_at": r.get("settled_at"), "delivered_at": r.get("delivered_at"), "served_at": served[-1]["served_at"] if served else None,
                    "via_qr": (qr.get(str(r["id"])) or {}).get("source"), "void_reason": r.get("void_reason"),
                    "_by": {"opened": r.get("opened_by"), "settled": r.get("settled_by") if r["status"] != "open" else None,
                            "served": r.get("delivered_by") or (served[-1].get("served_by") if served else None)}})
    names = _names(db, org_id, {i for o in out for i in o["_by"].values()})
    for o in out:
        b = o.pop("_by")
        o["taken_by"], o["closed_by"], o["served_by"] = names.get(str(b["opened"])), names.get(str(b["settled"])), names.get(str(b["served"]))
    return out
