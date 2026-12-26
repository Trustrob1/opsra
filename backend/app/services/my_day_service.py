"""
MY-DAY-1 - one staff member's own day at the hotel: the money they took, the rooms they booked, the orders they processed
and the services they entered. Read-only.

The money uses the same receipts and the same business day as End of day (day_close_service), so "Collected by me" agrees with
that person's line there. An order is theirs if they took it, closed it or received its payment; only money they received
counts as collected. Staff see only themselves, today and yesterday. Managers can open anyone, any day.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Optional

from app.services import branch_access
from app.services import day_close_service as dayclose
from app.services import invoice_service as inv
from app.services import order_pages_service as pages
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import hospitality_service as hosp
from app.services import hospitality_caution_service as cautions

_IDS = 200


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else []


def _kobo(amount: Any) -> int:
    return int(inv._money(amount) * 100)


def business_today(db, org_id: str, now: Optional[datetime] = None) -> date:
    now = now or datetime.now(inv.LAGOS)
    return (now - timedelta(hours=dayclose.day_ends_hour(db, org_id))).date()


def _in(db, table: str, org_id: str, col: str, ids) -> list:
    ids, out = sorted({str(i) for i in ids if i}), []
    for i in range(0, len(ids), _IDS):
        out += _rows(db.table(table).select("*").eq("org_id", org_id).in_(col, ids[i:i + _IDS]).execute())
    return out


def _between(db, table: str, org_id: str, col: str, who: str, at: str, start: str, end: str) -> list:
    return _rows(db.table(table).select("*").eq("org_id", org_id).eq(col, who).gte(at, start).lt(at, end).execute())


def my_day(db, org_ctx: dict, property_id: Any = None, day: Any = None, user_id: Any = None) -> dict:
    org_id, me = org_ctx["org_id"], str(org_ctx.get("id") or "")
    who = str(user_id or me)
    manager = dayclose.can_close(org_ctx)
    today = business_today(db, org_id)
    if day in (None, ""):
        d = today
    else:
        try:
            d = day if isinstance(day, date) else date.fromisoformat(str(day))
        except ValueError:
            raise hosp._bad("That date is not valid.", "day")
    if not manager and (who != me or d not in (today, today - timedelta(days=1))):
        raise hosp.HospError("FORBIDDEN", "You can see your own day, for today and yesterday.", 403)
    limit = branch_access.allowed(db, org_ctx)
    business = ""
    if property_id:
        prop = hosp._property(db, org_id, property_id)
        if limit is not None and str(prop["id"]) not in limit:
            raise hosp._missing("Property")
        pids, business = {str(prop["id"])}, prop.get("name") or ""
    elif not manager:
        raise hosp._bad("Choose a branch.", "property_id")
    else:
        pids = None if limit is None else set(limit)

    def here(row: Optional[dict]) -> bool:
        return pids is None or bool(row) and str(row.get("property_id")) in pids

    start, end = dayclose._bounds(d, dayclose.day_ends_hour(db, org_id))

    mine = [r for r in _between(db, "receipts", org_id, "recorded_by", who, "paid_at", start, end) if not r.get("voided_at")]
    mine = [r for r in mine if r.get("reference") != cautions.MARK]      # CAUTION-1: moved from a deposit, not collected
    moves = []
    if pids is None:
        moves = cautions.movements(db, org_id, start, end)
    else:
        for p in sorted(pids):
            moves += cautions.movements(db, org_id, start, end, p)
    moves = [x for x in moves if str(x.get("by")) == who]
    stays = {str(r["id"]): r for r in _in(db, "reservations", org_id, "id", [r.get("reservation_id") for r in mine])}
    paid_orders = {str(o["id"]): o for o in _in(db, "pos_orders", org_id, "id", [r.get("pos_order_id") for r in mine])}
    if pids is not None:
        mine = [r for r in mine if here(stays.get(str(r.get("reservation_id"))) or paid_orders.get(str(r.get("pos_order_id"))))]

    refunds = [e for e in _between(db, "folio_entries", org_id, "created_by", who, "created_at", start, end)
               if e.get("kind") == "refund" and not e.get("voided_at")]
    if pids is not None and refunds:
        at = {str(r["id"]): r for r in _in(db, "reservations", org_id, "id", [e.get("reservation_id") for e in refunds])}
        refunds = [e for e in refunds if here(at.get(str(e.get("reservation_id"))))]

    booked = [r for r in _between(db, "reservations", org_id, "created_by", who, "created_at", start, end) if here(r)]

    found = {str(o["id"]): o for o in paid_orders.values()}
    for col, at in (("opened_by", "opened_at"), ("settled_by", "settled_at")):
        found.update({str(o["id"]): o for o in _between(db, "pos_orders", org_id, col, who, at, start, end)})
    found = {k: o for k, o in found.items() if here(o)}

    units = {str(u["id"]): u.get("number") for u in _in(db, "units", org_id, "id", [r.get("unit_id") for r in booked] + [r.get("unit_id") for r in stays.values()])}
    room_pay = [r for r in _in(db, "receipts", org_id, "reservation_id", [r["id"] for r in booked]) if not r.get("voided_at")]
    order_pay = [r for r in _in(db, "receipts", org_id, "pos_order_id", found) if not r.get("voided_at")]
    lines = pages._lines_by_order(db, org_id, sorted(found))
    names = inv.staff_names(db, org_id, [who] + [r.get("recorded_by") for r in order_pay] + [o.get("discount_approved_by") for o in found.values()])

    # -- rooms
    rooms = []
    for r in sorted(booked, key=lambda x: str(x.get("created_at")), reverse=True):
        got = [p for p in room_pay if str(p.get("reservation_id")) == str(r["id"])]
        paid = sum(_kobo(p.get("amount")) for p in got)
        total = int(r.get("total_kobo") or 0)
        if r.get("status") == "cancelled":
            tag = "Cancelled"
        elif total and paid >= total:
            tag = "Paid"
        else:
            tag = "Part paid" if paid else "Owing"
        rooms.append({"id": r["id"], "guest": r.get("guest_name"), "room": units.get(str(r.get("unit_id"))),
                      "kind": "long" if r.get("open_ended") or r.get("long_stay") else r.get("kind") or "night",
                      "nights": r.get("nights"), "check_in": r.get("check_in"), "check_out": r.get("check_out"),
                      "time": r.get("created_at"), "total_kobo": total, "paid_kobo": paid,
                      "methods": sorted({p.get("method") or "other" for p in got}), "tag": tag})

    # -- orders (an order of games only is listed with services and games)
    listed, games, on_bill = [], [], 0
    for o in sorted(found.values(), key=lambda x: str(x.get("opened_at")), reverse=True):
        key, status = str(o["id"]), o.get("status")
        every = lines.get(key, [])
        live = [ln for ln in every if ln.get("status") != "void"] or (every if status == "void" else [])
        if not live:
            continue
        if status == "open":
            total = orders._view(db, org_id, o, every, hosp.get_settings(db, org_id, o["property_id"]))["total_kobo"]
        else:
            total = int(o.get("total_kobo") or 0)
        got = [p for p in order_pay if str(p.get("pos_order_id")) == key]
        items = [{"quantity": ln.get("quantity"), "name": ln.get("name"), "price_kobo": int(ln.get("price_kobo") or 0),
                  "total_kobo": 0 if ln.get("comp") else int(ln.get("price_kobo") or 0) * int(ln.get("quantity") or 0),
                  "comp": bool(ln.get("comp"))} for ln in live]
        discount = sum(int(ln.get("discount_kobo") or 0) for ln in live) or int(o.get("discount_amount_kobo") or 0)
        row = {"id": o["id"], "number": o.get("number"), "table": o.get("table_name"), "room": o.get("room_number"),
               "guest": o.get("guest_name"), "time": o.get("opened_at"), "total_kobo": total, "lines": items,
               "discount_kobo": discount, "discount_reason": o.get("discount_reason"),
               "discount_by": names.get(o.get("discount_approved_by")),
               "charges_kobo": max(0, total - sum(i["total_kobo"] for i in items) + discount) if status != "void" else 0,
               "void_reason": o.get("void_reason"), "methods": sorted({p.get("method") or "other" for p in got}),
               "received_by": sorted({names.get(p.get("recorded_by")) or "Online" for p in got}),
               "tag": {"void": "Cancelled", "charged": "On room bill", "paid": "Paid"}.get(status, "Not paid")}
        if status == "charged":
            on_bill += total
        (games if all(ln.get("outlet") == "games" for ln in live) else listed).append(row)

    # -- services entered at the desk
    services = []
    asked = _between(db, "hotel_guest_requests", org_id, "handled_by", who, "created_at", start, end)
    for s in sorted((x for x in asked if here(x) and x.get("kind") == "service" and x.get("status") != "declined"),
                    key=lambda x: str(x.get("created_at")), reverse=True):
        total, paid = int(s.get("total_kobo") or 0), int(s.get("paid_kobo") or 0)
        done = s.get("status") == "done"
        if s.get("status") == "cancelled":
            tag = "Cancelled"
        elif not done:
            tag = "Not done yet"
        elif total and paid >= total:
            tag = "Paid"
        elif s.get("folio_entry_id"):
            tag = "On room bill"
            on_bill += total - paid
        else:
            tag = "Paid to provider" if s.get("pay_to") == "provider" else "Done"
        services.append({"id": s["id"], "title": s.get("title"), "room": s.get("room_number"), "time": s.get("created_at"),
                         "total_kobo": total, "tag": tag, "lines": s.get("lines") or []})

    # -- money
    by_method: dict = {}
    for r in mine:
        m = r.get("method") if r.get("method") in dayclose.METHODS else "other"
        by_method[m] = by_method.get(m, 0) + _kobo(r.get("amount"))
    in_lists = {str(r["id"]) for r in booked} | set(found)
    other = []
    for r in sorted(mine, key=lambda x: str(x.get("paid_at")), reverse=True):
        key = str(r.get("reservation_id") or r.get("pos_order_id") or "")
        if key in in_lists:
            continue
        stay = stays.get(str(r.get("reservation_id")))
        label = " · ".join(x for x in (f"Room {units.get(str(stay.get('unit_id')))}" if stay and units.get(str(stay.get("unit_id"))) else None,
                                        (stay or {}).get("guest_name") or r.get("customer_name")) if x) or r.get("description") or "Payment"
        other.append({"label": label, "time": r.get("paid_at"), "method": r.get("method") or "other", "kobo": _kobo(r.get("amount"))})

    live_total = lambda rows: sum(x["total_kobo"] for x in rows if x["tag"] != "Cancelled")
    return {"day": d.isoformat(), "today": today.isoformat(), "yesterday": (today - timedelta(days=1)).isoformat(),
            "user_id": who, "name": names.get(who) or "Staff", "business": business,
            "collected_kobo": sum(by_method.values()),
            "by_method": [{"method": m, "kobo": by_method[m]} for m in dayclose.METHODS if m in by_method],
            "given_back_kobo": sum(int(e.get("amount_kobo") or 0) for e in refunds), "on_room_bill_kobo": on_bill,
            "caution_in": [{"method": m, "kobo": sum(x["kobo"] for x in moves if x["kind"] == "received" and x["method"] == m)}
                           for m in dayclose.METHODS if any(x["kind"] == "received" and x["method"] == m for x in moves)],
            "caution_back_kobo": sum(x["kobo"] for x in moves if x["kind"] == "returned"),
            "rooms": rooms, "rooms_total_kobo": live_total(rooms),
            "orders": listed, "orders_total_kobo": live_total(listed),
            "games": games, "services": services, "services_total_kobo": live_total(games) + live_total(services),
            "other": other}
