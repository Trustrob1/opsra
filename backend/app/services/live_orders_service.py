"""
LIVE-1 - Live orders: every order that is not served yet, with its stage and how long it has waited.

One card per order, oldest first. The stage is the earliest stage of the items still to be served:
  in_kitchen  sent, nobody has started   preparing  someone is cooking or mixing it   ready  finished, waiting to be carried
An order is late when any of its items has waited longer than the late time for its place (kitchen or bar, set in Setup).
Read only. Starting and finishing items stays on the Kitchen & bar tab.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import sales_points_service as sp

LIVE = ("sent", "preparing", "ready")
RANK = {"sent": 1, "preparing": 2, "ready": 3}
STAGE = {1: "in_kitchen", 2: "preparing", 3: "ready"}
PLACES = ("all", "kitchen", "bar")


def _ts(v: Any) -> Optional[datetime]:
    if not v:
        return None
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _mins(since: Optional[datetime], now: datetime) -> int:
    return max(0, int((now - since).total_seconds() // 60)) if since else 0


def _line(ln: dict) -> dict:
    return {"id": ln["id"], "name": ln.get("name"), "quantity": int(ln.get("quantity") or 0), "place": orders._place_of(ln.get("outlet")),
            "status": ln.get("status"), "sent_at": ln.get("sent_at"), "ready_at": ln.get("ready_at"), "served_at": ln.get("served_at")}


def live(db, org_id: str, property_id: Any, place: str = "all", acc: sp.Access = sp.ALL, now: Optional[datetime] = None) -> dict:
    prop = hosp._property(db, org_id, property_id)
    if place not in PLACES:
        raise orders._bad("Choose all, kitchen or bar.", "place")
    now = now or datetime.now(timezone.utc)
    s = hosp.get_settings(db, org_id, prop["id"])
    late = {"kitchen": int(s.get("late_minutes_kitchen") or 15), "bar": int(s.get("late_minutes_bar") or 15)}
    empty = {"orders": [], "counts": {"live": 0, "in_kitchen": 0, "preparing": 0, "ready": 0, "late": 0, "average_wait": 0}, "late_minutes": late, "now": now.isoformat()}
    live_lines = rs._rows(db.table("pos_order_lines").select("order_id, outlet, status").eq("org_id", org_id).in_("status", list(LIVE)).execute())
    if not live_lines:
        return empty
    heads = {str(o["id"]): o for o in rs._rows(db.table("pos_orders").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                                                .in_("id", sorted({str(ln["order_id"]) for ln in live_lines})).execute())
             if o.get("status") != "void" and sp.order_allowed(acc, o)}
    if not heads:
        return empty
    by: dict = {}
    for ln in rs._rows(db.table("pos_order_lines").select("*").eq("org_id", org_id).in_("order_id", sorted(heads)).execute()):
        if ln.get("status") != "void":
            by.setdefault(str(ln["order_id"]), []).append(ln)
    from app.services import invoice_service as inv
    names = inv.staff_names(db, org_id, [o.get("opened_by") for o in heads.values()])
    out = []
    for oid, o in heads.items():
        lines = by.get(oid, [])
        open_ = [ln for ln in lines if ln["status"] in LIVE and (place == "all" or orders._place_of(ln.get("outlet")) == place)]
        if not open_:
            continue
        sent = [(_ts(ln.get("sent_at")), ln) for ln in open_]
        oldest = min((t for t, _ in sent if t), default=None)
        is_late = any(t and _mins(t, now) >= late[orders._place_of(ln.get("outlet"))] for t, ln in sent)
        lines.sort(key=lambda x: (str(x.get("sent_at") or ""), str(x.get("created_at") or "")))
        out.append({"order_id": oid, "number": o["number"], "outlet": o["outlet"], "table_name": o.get("table_name"), "room_number": o.get("room_number"),
                    "guest_name": o.get("guest_name"), "section_name": o.get("section_name"), "note": o.get("note"), "taken_by": names.get(o.get("opened_by")),
                    "stage": STAGE[min(RANK[ln["status"]] for ln in open_)], "places": sorted({orders._place_of(ln.get("outlet")) for ln in open_}),
                    "sent_at": oldest.isoformat() if oldest else None, "wait_minutes": _mins(oldest, now), "late": is_late,
                    "lines": [_line(ln) for ln in lines]})
    out.sort(key=lambda t: (str(t["sent_at"] or "9"), str(t["number"])))
    n = len(out)
    counts = {"live": n, "late": sum(1 for t in out if t["late"]), "average_wait": round(sum(t["wait_minutes"] for t in out) / n) if n else 0}
    for st in ("in_kitchen", "preparing", "ready"):
        counts[st] = sum(1 for t in out if t["stage"] == st)
    return {"orders": out, "counts": counts, "late_minutes": late, "now": now.isoformat()}
