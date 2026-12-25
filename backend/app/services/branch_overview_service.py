"""
backend/app/services/branch_overview_service.py
BRANCHES-4a - "All branches": today at each branch side by side, the totals, and what needs a look. Read only, for owners and managers.

Sales today is the same figure as Home (before VAT). Cash taken today is the cash received today at that branch (stays and
restaurant/bar), less cash given back today. It is not a count of the till.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_dashboard_service as dash
from app.services import hospitality_recon_service as recon
from app.services import hospitality_stock_service as hs
from app.services import reservation_service as rs
from app.services import short_stay_rules as rules
from app.services import short_stay_service as short

_int, _safe, _par = dash._int, dash._safe, dash._par


def _today_only(rows: list, column: str, day) -> list:
    return [r for r in rows if recon._lagos_day(r.get(column)) == day]


def _cash(db, org_id: str, day) -> dict:
    """{property id: cash taken today, in kobo}."""
    start, end = recon._window(day)
    since = (start - timedelta(seconds=1)).isoformat()
    taken = [r for r in _today_only(rs._rows(db.table("receipts").select("*").eq("org_id", org_id).eq("method", "cash")
                                             .gt("paid_at", since).lt("paid_at", end.isoformat()).execute()), "paid_at", day)
             if not r.get("voided_at")]
    back = [r for r in _today_only(rs._rows(db.table("folio_entries").select("*").eq("org_id", org_id).eq("kind", "refund").eq("method", "cash")
                                            .gt("created_at", since).lt("created_at", end.isoformat()).execute()), "created_at", day)
            if not r.get("voided_at")]

    def where(table: str, ids: set) -> dict:
        if not ids:
            return {}
        return {str(r["id"]): str(r.get("property_id")) for r in
                rs._rows(db.table(table).select("id, property_id").eq("org_id", org_id).in_("id", sorted(ids)).execute())}

    stays = where("reservations", {str(r["reservation_id"]) for r in taken + back if r.get("reservation_id")})
    orders = where("pos_orders", {str(r["pos_order_id"]) for r in taken if r.get("pos_order_id")})
    out: dict = {}
    for r in taken:
        pid = stays.get(str(r.get("reservation_id"))) or orders.get(str(r.get("pos_order_id")))
        if pid:
            out[pid] = out.get(pid, 0) + round(float(r.get("amount") or 0) * 100)
    for r in back:
        pid = stays.get(str(r.get("reservation_id")))
        if pid:
            out[pid] = out.get(pid, 0) - _int(r.get("amount_kobo"))
    from app.services import order_correction_service as corrections     # ORDER-CORR-1: refunds on orders of closed days
    for c in corrections.refunds_between(db, org_id, start.isoformat(), end.isoformat()):
        if c.get("method") == "cash" and c.get("property_id"):
            out[str(c["property_id"])] = out.get(str(c["property_id"]), 0) - _int(c.get("kobo"))
    return out


def _incoming(db, org_id: str) -> dict:
    """{property id: units of stock sent to that branch and not yet received}."""
    from app.services import stock_transfer_service as st
    open_moves = rs._rows(db.table("stock_transfers").select("id, to_location_id").eq("org_id", org_id).eq("status", "in_transit").execute())
    if not open_moves:
        return {}
    place = {str(l["id"]): str(l.get("property_id") or "") for l in
             rs._rows(db.table("stock_locations").select("id, property_id").eq("org_id", org_id).execute())}
    out: dict = {}
    for t in open_moves:
        pid = place.get(str(t.get("to_location_id")))
        if pid:
            out[pid] = out.get(pid, 0) + sum(st._left(l) for l in st._lines(db, org_id, t["id"]))
    return out


def _branch(db, org_id: str, prop: dict, day, now: datetime) -> dict:
    pid = str(prop["id"])
    units = dash._units(db, org_id, pid)
    stays = dash._stay_rows(db, org_id, pid, day)
    rooms = dash._rooms_now(units, stays["in_house"])
    numbers = {str(u["id"]): u.get("number") for u in units}
    hourly = [r for r in rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", pid).eq("kind", "hours")
                                  .in_("status", ["checked_in", "checked_out"]).execute())
              if r.get("status") == "checked_in" or recon._lagos_day(r.get("start_at")) == day]
    needs: list = []
    over = 0
    for r in hourly:
        if r.get("status") != "checked_in" or not r.get("end_at"):
            continue
        minutes = int((now - short._charged_to(r)).total_seconds() // 60)
        if minutes > _int((r.get("stay_plan") or {}).get("grace_minutes")):
            over += 1
            needs.append({"go": "hosp-res", "params": {"tab": "today", "open": r["id"]},
                          "text": f"Room {numbers.get(str(r.get('unit_id'))) or '?'} short stay is {minutes} minutes over time"})
    late = [r for r in stays["leaving"] if str(r.get("check_out"))[:10] < day.isoformat() and not rules.is_hours(r)]
    if late:
        needs.append({"go": "hosp-res", "params": {"tab": "today"},
                      "text": f"{len(late)} guest{'s are' if len(late) != 1 else ' is'} still checked in after the departure date"})
    bills = _safe("in-house bills", lambda: folio.views(db, org_id, stays["in_house"]), {}) if stays["in_house"] else {}
    owed = [b["balance_kobo"] for b in bills.values() if b["balance_kobo"] > 0]
    if owed:
        needs.append({"go": "hosp-res", "params": {"tab": "rooms", "filter": "owing"},
                      "text": f"{len(owed)} guest{'s' if len(owed) != 1 else ''} in house still owe{'' if len(owed) != 1 else 's'} {dash._naira(sum(owed))}"})
    empty = _safe("stock", lambda: [i for i in hs.list_items(db, org_id, pid) if i.get("on_hand") == 0], [])
    if empty:
        needs.append({"go": "hosp-rb", "params": None,
                      "text": f"{len(empty)} stock item{'s are' if len(empty) != 1 else ' is'} out of stock"})
    revenue = _safe("revenue", lambda: dash._revenue(db, org_id, pid, day, stays["tonight"]), None)
    return {"id": pid, "name": prop.get("name"), "rooms_total": len(units), "rooms_in_use": rooms["occupied"],
            "short_stays_today": len(hourly), "short_stays_running": sum(1 for r in hourly if r.get("status") == "checked_in"),
            "short_stays_over": over, "sales_kobo": revenue["total_kobo"] if revenue else None, "needs": needs}


def overview(db, org_id: str, properties: list, now: Optional[datetime] = None) -> dict:
    now = short._now(now)
    day = recon.today()
    done = _par({str(p["id"]): (lambda p=p: _branch(db, org_id, p, day, now)) for p in properties}) if properties else {}
    cash = _safe("cash", lambda: _cash(db, org_id, day), None)
    incoming = _safe("transfers", lambda: _incoming(db, org_id), {})
    branches = []
    for p in properties:
        b = done[str(p["id"])]
        b["cash_kobo"] = None if cash is None else cash.get(b["id"], 0)
        n = incoming.get(b["id"])
        if n:
            b["needs"].append({"go": "hosp-rb", "params": None,
                               "text": f"Stock sent to this branch is waiting to be received ({n} item{'s' if n != 1 else ''})"})
        branches.append(b)

    def total(key: str) -> Any:
        values = [b[key] for b in branches]
        return None if any(v is None for v in values) else sum(values)

    keys = ("rooms_total", "rooms_in_use", "short_stays_today", "sales_kobo", "cash_kobo")
    return {"day": day.isoformat(), "branches": branches, "totals": {k: total(k) for k in keys}}
