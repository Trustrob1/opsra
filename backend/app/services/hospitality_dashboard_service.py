"""
backend/app/services/hospitality_dashboard_service.py
HOSP-7b - the hotel dashboard: today's arrivals and departures, occupancy, rooms right now, revenue by department, stock alerts and the
"Needs a decision" list. Read-only. Money fields are left out unless with_money is true (managers only).

Revenue today = room nights charged for tonight + short stays started today + settled restaurant/bar/room-service lines (before VAT and service charge, grouped by the
outlet of each line) + mini-bar items billed today. Days are Lagos days.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import orders_service as orders_svc
from app.services import hospitality_batch_service as hb
from app.services import hospitality_board_service as board
from app.services import hospitality_recon_service as recon
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import reservation_service as rs
from app.services import short_stay_service as short_stays

logger = logging.getLogger(__name__)
OUTLET = {"restaurant": "Restaurant", "bar": "Bar", "room_service": "Room service", "games": "Games"}


def _naira(kobo: int) -> str:
    return "\u20a6{:,}".format(int(kobo or 0) // 100)


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def _safe(label: str, fn, default):
    try:
        return fn()
    except Exception:
        logger.warning("dashboard: %s failed", label, exc_info=True)
        return default


def _units(db, org_id: str, pid: str) -> list:
    return rs._rows(db.table("units").select("id, number, hk_status, is_active").eq("org_id", org_id).eq("property_id", pid).eq("is_active", True).execute())


def _stay_rows(db, org_id: str, pid: str, day: date) -> dict:
    base = lambda: db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", pid)       # noqa: E731
    return {"in_house": rs._rows(base().eq("status", "checked_in").execute()),
            "arrivals": rs._rows(base().eq("check_in", day.isoformat()).in_("status", ["held", "confirmed", "checked_in"]).execute()),
            "leaving": rs._rows(base().lt("check_out", (day + timedelta(days=1)).isoformat()).eq("status", "checked_in").execute()),
            "tonight": [r for r in rs._rows(base().in_("status", ["checked_in", "checked_out"]).lt("check_in", (day + timedelta(days=1)).isoformat())
                                            .gt("check_out", day.isoformat()).execute()) if r.get("kind") != "hours"]}


def _rooms_now(units: list, in_house: list) -> dict:
    occupied = {str(r["unit_id"]) for r in in_house if r.get("unit_id")}
    c = {"occupied": 0, "vacant_clean": 0, "dirty": 0, "cleaning": 0, "out_of_service": 0}
    for u in units:
        st = u.get("hk_status")
        if st == "out_of_service":
            c["out_of_service"] += 1
        elif str(u["id"]) in occupied:
            c["occupied"] += 1
        elif st == "dirty":
            c["dirty"] += 1
        elif st in ("cleaning", "inspect"):
            c["cleaning"] += 1
        else:
            c["vacant_clean"] += 1
    return c


def _arrival_rows(db, org_id: str, arrivals: list) -> list:
    from app.services import folio_service as folio
    types = {str(t["id"]): t.get("name") for t in rs._rows(db.table("unit_types").select("id, name").eq("org_id", org_id).execute())}
    units = {str(u["id"]): u["number"] for u in rs._rows(db.table("units").select("id, number").eq("org_id", org_id).execute())}
    out = []
    shown = sorted(arrivals, key=lambda r: (r.get("status") == "checked_in", str(r.get("guest_name") or "")))[:8]   # CHECKIN-ASK-1: still to come first

    def _paid(rid: Any) -> str:
        try:
            f = folio.get_folio(db, org_id, rid)
            return "paid" if f["balance_kobo"] <= 0 else "deposit" if f["net_paid_kobo"] > 0 else "unpaid"
        except Exception:
            logger.warning("dashboard: folio for arrival failed", exc_info=True)
            return "unpaid"

    # DASH-SPEED-1: one bill per arrival, read side by side
    bills = _par({str(r["id"]): (lambda rid=r["id"]: _paid(rid)) for r in shown}) if shown else {}
    for r in shown:
        paid = bills[str(r["id"])]
        out.append({"reservation_id": r["id"], "guest_name": r.get("guest_name"), "unit_type": types.get(str(r.get("unit_type_id"))),
                    "room": units.get(str(r.get("unit_id"))), "nights": _int(r.get("nights")), "source": r.get("source"),
                    "status": r.get("status"), "payment": paid})
    return out


def _revenue(db, org_id: str, pid: str, day: date, tonight: list) -> dict:
    start, end = recon._window(day)
    rooms = 0
    for r in tonight:
        for n in folio.in_opsra(r):
            if str(n.get("date"))[:10] == day.isoformat():
                rooms += _int(n.get("rate_kobo"))
    orders = [o for o in rs._rows(db.table("pos_orders").select("id, status, settled_at").eq("org_id", org_id).eq("property_id", pid).in_("status", ["paid", "charged"])
                                  .gt("settled_at", (start - timedelta(seconds=1)).isoformat()).lt("settled_at", end.isoformat()).execute())
              if recon._lagos_day(o.get("settled_at")) == day]
    by = {k: 0 for k in OUTLET}
    if orders:
        for ln in rs._rows(db.table("pos_order_lines").select("order_id, outlet, price_kobo, quantity, status, comp, discount_kobo").eq("org_id", org_id)
                           .in_("order_id", [str(o["id"]) for o in orders]).execute()):
            if ln.get("status") != "void" and ln.get("outlet") in by:
                by[ln["outlet"]] += orders_svc.line_net(ln)
    mini = sum(_int(c.get("total_kobo")) for c in rs._rows(db.table("minibar_checks").select("total_kobo, billed, checked_at").eq("org_id", org_id).eq("property_id", pid).eq("billed", True)
                                                          .gt("checked_at", (start - timedelta(seconds=1)).isoformat()).lt("checked_at", end.isoformat()).execute())
               if recon._lagos_day(c.get("checked_at")) == day)
    rows = [{"key": "rooms", "label": "Rooms and shortlets", "amount_kobo": rooms}] + [{"key": k, "label": v, "amount_kobo": by[k]} for k, v in OUTLET.items() if k != "games" or by[k]] + [{"key": "minibar", "label": "Mini-bar", "amount_kobo": mini}]
    hourly = sum(kobo for _r, kobo in short_stays.earned(db, org_id, pid, day, day))      # SHORT-STAY-REV-1
    if hourly:
        rows.insert(1, {"key": "short_stays", "label": "Short stays", "amount_kobo": hourly})
    total = sum(r["amount_kobo"] for r in rows)
    for r in rows:
        r["pct"] = round(100 * r["amount_kobo"] / total) if total else 0
    return {"total_kobo": total, "departments": rows}


def _forecast(db, org_id: str, pid: str, day: date, units: list, days: int = 14) -> list:
    """HOSP-8b: how full the hotel is each of the next days (rooms taken by held, confirmed or checked-in bookings, check-out day is free)."""
    if not units:
        return []
    ids = {str(u["id"]) for u in units}
    broken = {str(u["id"]) for u in units if u.get("hk_status") == "out_of_service"}
    blocks = [b for b in rs._rows(db.table("unit_blocks").select("unit_id, start_date, end_date").eq("org_id", org_id).execute()) if str(b.get("unit_id")) in ids]
    rows = [r for r in rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", pid).in_("status", ["held", "confirmed", "checked_in"]).execute())
            if r.get("kind") != "hours"]                # SHORT-STAY-1: short stays are not room nights
    # a guest still checked in after their departure date takes the room tonight
    rows = [{**r, "check_out": (day + timedelta(days=1)).isoformat()} if r.get("status") == "checked_in" and str(r["check_out"])[:10] < day.isoformat() else {**r, "check_out": "9999-12-31"} if r.get("open_ended") else r for r in rows]
    out = []
    for i in range(days):
        d = day + timedelta(days=i)
        n = sum(1 for r in rows if str(r["check_in"])[:10] <= d.isoformat() < str(r["check_out"])[:10])
        shut = {str(b["unit_id"]) for b in blocks if str(b["start_date"])[:10] <= d.isoformat() < str(b["end_date"])[:10]} | (broken if i == 0 else set())
        total = len(units) - len(shut)
        out.append({"date": d.isoformat(), "occupied": n, "pct": min(100, round(100 * n / total)) if total > 0 else 0})
    return out


def _approvals(db, org_id: str, pid: str) -> list:
    """APPROVE-OPEN-1: what the front desk is waiting on a manager for, at this branch."""
    out = []
    for table, what in (("order_corrections", "order change"), ("discount_requests", "discount"), ("comp_requests", "complimentary request")):
        n = len(rs._rows(db.table(table).select("id").eq("org_id", org_id).eq("property_id", pid).eq("status", "pending").execute()))
        if n:
            out.append({"kind": "approval", "text": f"{n} {what}{'s' if n != 1 else ''} waiting for your approval.", "action": "Review", "what": what, "size": n})
    return out


def _left_owing(db, org_id: str, pid: str, with_money: bool) -> list:
    """CHECKOUT-1: guests a manager let leave with money owed, until it is paid."""
    from app.services import folio_service as folio
    events = rs._rows(db.table("reservation_events").select("reservation_id, detail, by_user, created_at").eq("org_id", org_id).eq("kind", "left_owing").execute())
    if not events:
        return []
    last = {str(e["reservation_id"]): e for e in sorted(events, key=lambda e: str(e.get("created_at")))}
    res = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", pid).eq("status", "checked_out").in_("id", list(last)).execute())
    if not res:
        return []
    names = {str(u["id"]): u.get("full_name") for u in rs._rows(db.table("users").select("id, full_name").eq("org_id", org_id).execute())}
    units = {str(u["id"]): u["number"] for u in rs._rows(db.table("units").select("id, number").eq("org_id", org_id).execute())}
    out = []
    for r in res:
        owed = folio._view(db, org_id, r)["balance_kobo"]
        if owed <= 0:
            continue
        e = last[str(r["id"])]
        out.append({"reservation_id": r["id"], "guest_name": r.get("guest_name"), "room": units.get(str(r.get("unit_id"))),
                    "balance_kobo": owed if with_money else None, "allowed_by": names.get(str(e.get("by_user"))),
                    "reason": (e.get("detail") or {}).get("reason"), "at": e.get("created_at")})
    return sorted(out, key=lambda x: str(x["at"]), reverse=True)


def _money_to_return(db, org_id: str, pid: str, with_money: bool) -> list:
    """LEDGER-1: guests who have gone (or cancelled) while the hotel still holds their money."""
    from app.services import folio_service as folio
    rows = folio.money_to_return(db, org_id, pid)
    if not rows:
        return []
    units = {str(u["id"]): u["number"] for u in rs._rows(db.table("units").select("id, number").eq("org_id", org_id).execute())}
    asked, names = {}, {}
    try:                                                              # REFUND-1: who asked, when the front desk has
        from app.services import refund_request_service as refunds
        asked = refunds._open_rows(db, org_id, str(pid))
        names = refunds._names(db, org_id, [q.get("requested_by") for q in asked.values()])
    except Exception:
        logger.warning("refund requests could not be read", exc_info=True)
    return [{**{k: v for k, v in x.items() if k != "unit_id"}, "room": units.get(str(x.get("unit_id"))),
             "asked_by": names.get(str((asked.get(str(x["reservation_id"])) or {}).get("requested_by"))),
             "held_kobo": x["held_kobo"] if with_money else None} for x in rows]


def _par(jobs: dict) -> dict:
    """DB-INDEX-1: run independent lookups side by side. Each job is a no-argument function; a job that raises
    re-raises here (jobs that must not fail the page are wrapped in _safe by the caller)."""
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=min(8, len(jobs))) as ex:
        futs = {k: ex.submit(fn) for k, fn in jobs.items()}
        return {k: f.result() for k, f in futs.items()}


def dashboard(db, org_id: str, property_id: Any, day: Optional[date] = None, with_money: bool = True) -> dict:
    prop = hosp._property(db, org_id, property_id)
    pid = str(prop["id"])
    day = day or recon.today()
    # The page used to run ~30 lookups one after another (3-4 s). These groups do not depend on each other.
    # DASH-SPEED-1: only arrivals, forecast and revenue need the rooms and stays, so they follow those inside "core";
    # everything else starts at once.
    def core():
        base = _par({"units": lambda: _units(db, org_id, pid), "stays": lambda: _stay_rows(db, org_id, pid, day)})
        u, s = base["units"], base["stays"]
        rest = _par({
            "arrivals": lambda: _arrival_rows(db, org_id, s["arrivals"]),
            "forecast": lambda: _safe("forecast", lambda: _forecast(db, org_id, pid, day, u), []),
            "revenue": lambda: (_safe("revenue", lambda: _revenue(db, org_id, pid, day, s["tonight"]), {"total_kobo": 0, "departments": []}) if with_money else None),
        })
        return {**base, **rest}

    def longs():                                               # LONG-STAY-1: waiting for approval, or money running out
        from app.services import long_stay_service as ls
        return ls.listing(db, org_id, pid)

    first = _par({
        "core": core,
        "long_stays": lambda: _safe("long stays", longs, {"waiting": [], "running_out": []}),
        "approvals": lambda: _safe("approvals", lambda: _approvals(db, org_id, pid), []),
        "left_owing": lambda: _safe("left owing", lambda: _left_owing(db, org_id, pid, with_money), []),
        "money_to_return": lambda: _safe("money to return", lambda: _money_to_return(db, org_id, pid, with_money), []),
        "expiring": lambda: _safe("expiry", lambda: hb.list_batches(db, org_id, pid, None, 7), []),
        "out_of_stock": lambda: _safe("stock", lambda: [i for i in hs.list_items(db, org_id, pid) if i.get("on_hand") == 0], []),
        "decisions": lambda: _safe("decisions", lambda: recon.needs_decision(db, org_id, pid, 3, with_money), []),
        "unbilled": lambda: _safe("minibar", lambda: [c for c in rs._rows(db.table("minibar_checks").select("total_kobo, billed, checked_at").eq("org_id", org_id).eq("property_id", pid).execute())
                                                      if c.get("total_kobo") and not c.get("billed")], []),
        "board": lambda: _safe("board", lambda: board.board(db, org_id, pid, day), None),
    })
    second = first["core"]
    units, stays = second["units"], second["stays"]
    rooms = _rooms_now(units, stays["in_house"])
    total = len(units)
    sellable = total - rooms["out_of_service"]
    out = {"day": day.isoformat(), "units": total, "occupancy_pct": round(100 * rooms["occupied"] / sellable) if sellable else 0,
           "in_house": len(stays["in_house"]), "arrivals_count": len(stays["arrivals"]), "departures_count": len(stays["leaving"]),
           "rooms": rooms, "arrivals": second["arrivals"]}
    expiring, out_of_stock = first["expiring"], first["out_of_stock"]
    out["stock"] = {"expiring": len(expiring), "out": len(out_of_stock),
                    "items": ([{"label": b.get("label") or b.get("title"), "what": "expiring", "days_left": b.get("days_left")} for b in expiring[:3]]
                              + [{"label": i["label"], "what": "out"} for i in out_of_stock[:3]])}
    out["forecast"] = second["forecast"]
    out["needs_decision"] = list(first["decisions"])          # ALERTS-1: Home groups these and shows the top few
    unbilled = first["unbilled"]
    if unbilled:
        out["needs_decision"].append({"kind": "minibar", "day": day.isoformat(), "text": f"{len(unbilled)} mini-bar check{'s' if len(unbilled) != 1 else ''} found missing items that could not be billed.", "action": "Open mini-bar", "size": len(unbilled)})
    late = [r for r in stays["leaving"] if str(r.get("check_out"))[:10] < day.isoformat()]
    if late:
        out["needs_decision"].insert(0, {"kind": "overstay", "day": day.isoformat(), "action": "Open today's departures", "size": len(late),
                                         "text": f"{len(late)} guest{'s are' if len(late) != 1 else ' is'} still checked in after the departure date."})
    out["needs_decision"] = [{**a, "day": day.isoformat()} for a in first["approvals"]] + out["needs_decision"]
    out["left_owing"] = first["left_owing"]
    out["money_to_return"] = first["money_to_return"]
    out["long_stays"] = first["long_stays"]
    b = first["board"]
    if b:
        out["room_tiles"] = [{"unit_id": r["unit_id"], "number": r["number"], "status": r["status"], "guest_name": (r["guest"] or {}).get("name")} for r in b["rooms"]]
        out["leaving"] = [{"reservation_id": r["guest"]["reservation_id"], "room": r["number"], "guest_name": r["guest"]["name"],
                           "balance_kobo": r["guest"]["balance_kobo"] if with_money else None, "owes": (r["guest"]["balance_kobo"] or 0) > 0}
                          for r in b["rooms"] if r["status"] == "leaving" and r["guest"]]
        n = b["owing"]["count"]
        out["owing"] = {"count": n, "total_kobo": b["owing"]["total_kobo"] if with_money else None}
        if n:
            amt = f" {_naira(b['owing']['total_kobo'])}" if with_money else ""
            out["needs_decision"].append({"kind": "owing", "day": day.isoformat(), "text": f"{n} guest{'s' if n != 1 else ''} in house still owe{'' if n != 1 else 's'}{amt}.", "action": "Open in-house list", "size": b["owing"]["total_kobo"] or n})
    if with_money:
        out["revenue"] = second["revenue"]
    return out
