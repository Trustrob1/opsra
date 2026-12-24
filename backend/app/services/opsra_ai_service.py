"""
OPSRA-AI-1 - what the Opsra AI panel shows without asking the model: today's four figures, and each staff member's
recorded payments to check against their book or printed receipts. Hotel managers only, limited to their branches.
A figure that cannot be read is None, never zero.
"""
from __future__ import annotations

import logging
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Optional

from app.services import ask_hotel_service as ask
from app.services import hospitality_recon_service as recon
from app.services import hospitality_report_service as hrs
from app.services import hospitality_stock_service as hs
from app.services import reservation_service as rs
from app.services import store_request_service as store

logger = logging.getLogger(__name__)

# what a staff book is usually split into -> the payment methods Opsra records
BOOK = {"cash": ("cash",), "transfer": ("bank_transfer", "ussd"), "pos": ("pos",)}


class CheckError(Exception):
    """A request that cannot be done; the message is shown to the person."""


def _scope(db, org: dict, branch_id: Optional[str]):
    sc = ask._Scope(db, org, None)
    mine = sc.branches
    if branch_id:
        picked = [p for p in mine if str(p["id"]) == str(branch_id)]
        if not picked:
            raise CheckError("That branch is not one of yours.")
        sc.branches, sc.ids = picked, {str(branch_id)}
    return sc, [{"id": str(p["id"]), "name": p.get("name")} for p in mine]


def _safe(fn):
    try:
        return fn()
    except Exception:
        logger.warning("opsra ai: a figure could not be read", exc_info=True)
        return None


def _kobo(v: Any) -> int:
    return int((Decimal(str(v or 0)) * 100).to_integral_value())


def _payments(db, sc, start: date, end: date) -> list:
    """Payments taken on those Lagos days that belong to the chosen branches, with what each was for."""
    units = ask._units(db, sc.org_id)
    stays = {str(r["id"]): r for r in ask._rows(db, "reservations", "id, property_id, unit_id", sc.org_id)}
    orders = {str(r["id"]): r for r in ask._rows(db, "pos_orders", "id, property_id, number", sc.org_id)}
    out = []
    for r in ask._between(db, "receipts", "id, number, amount, method, description, paid_at, recorded_by, reservation_id, pos_order_id, voided_at", sc.org_id, "paid_at", start, end):
        if r.get("voided_at"):
            continue
        stay, order = stays.get(str(r.get("reservation_id"))), orders.get(str(r.get("pos_order_id")))
        at = (stay or order or {}).get("property_id")
        if str(at) not in sc.ids:
            continue
        if order:
            what = f"Order {order.get('number')}"
        elif stay and (units.get(str(stay.get("unit_id"))) or {}).get("number"):
            what = f"Room {units[str(stay['unit_id'])]['number']}"
        else:
            what = r.get("description") or "Payment"
        out.append({"id": str(r["id"]), "number": r.get("number"), "amount_kobo": _kobo(r.get("amount")), "method": r.get("method") or "other",
                    "what": what, "day": (ask._local(r.get("paid_at")) or "")[:10], "time": (ask._local(r.get("paid_at")) or "")[11:], "by": str(r.get("recorded_by") or "")})
    return sorted(out, key=lambda x: x["time"])


def _totals(payments: list) -> dict:
    by: dict = defaultdict(int)
    for x in payments:
        by[x["method"]] += x["amount_kobo"]
    got = {k: sum(by.get(m, 0) for m in v) for k, v in BOOK.items()}
    total = sum(by.values())
    return {**got, "other": total - sum(got.values()), "total": total}


def today_summary(db, org: dict, branch_id: Optional[str] = None) -> dict:
    sc, branches = _scope(db, org, branch_id)
    day = recon.today()

    def money():
        both = _payments(db, sc, day - timedelta(days=1), day)
        now = _totals([x for x in both if x["day"] == day.isoformat()])
        return {**now, "yesterday": sum(x["amount_kobo"] for x in both if x["day"] != day.isoformat())}

    def earned():
        by: dict = defaultdict(int)
        for p in sc.branches:
            for x in hrs.report(db, sc.org_id, p["id"], day, day)["revenue"]["departments"]:
                by[x["label"]] += x["amount_kobo"]
        return [{"label": k, "amount_kobo": v} for k, v in by.items() if v]

    def rooms():
        t = {"taken": 0, "total": 0, "arriving": 0, "leaving": 0}
        for p in sc.branches:
            b = rs.today_board(db, sc.org_id, p["id"])
            t["taken"] += b["in_house"]
            t["total"] += b["units"]
            t["arriving"] += len(b["arrivals"])
            t["leaving"] += len(b["departures"])
        return t

    def unpaid():
        got = ask.money_owed(db, sc, day, day)["guest_bills_unpaid"]
        if not isinstance(got, dict) or got.get("bills_that_could_not_be_read"):
            return None
        return {"amount": got["total_owed"], "guests": got["count"]}

    def stock():
        low, done = set(), set()
        for p in sc.branches:
            for i in store.store_stock(db, sc.org_id, p["id"]) + hs.list_items(db, sc.org_id, p["id"], "consumable"):
                key = str(i.get("id") or i.get("label"))
                if i.get("on_hand") == 0:
                    done.add(key)
                elif i.get("low"):
                    low.add(key)
        return {"low": len(low | done), "finished": len(done)}

    parts = {"money": money, "sales": earned, "rooms": rooms, "unpaid": unpaid, "stock": stock}
    got = rs._side_by_side({k: (lambda f=f: _safe(f)) for k, f in parts.items()})      # read at the same time: they do not depend on each other
    return {"day": day.isoformat(), "time": datetime.now(timezone(timedelta(hours=1))).strftime("%H:%M"), "branches": branches, **got}


def _day(v: Any) -> date:
    today = recon.today()
    try:
        d = date.fromisoformat(str(v)[:10]) if v else today
    except ValueError:
        raise CheckError("That date is not a real date.")
    if d > today or d < today - timedelta(days=ask.MAX_DAYS):
        raise CheckError("Choose a day in the last three months.")
    return d


def staff_sales(db, org: dict, day_text: Optional[str] = None, branch_id: Optional[str] = None) -> dict:
    """Who took what money on a day, with each payment, and the last saved check for each person."""
    sc, branches = _scope(db, org, branch_id)
    day = _day(day_text)
    names = ask._names(db, sc.org_id)
    by: dict = defaultdict(list)
    for x in _payments(db, sc, day, day):
        by[x["by"]].append(x)
    saved = rs._rows(db.table("staff_book_checks").select("*").eq("org_id", sc.org_id).eq("day", day.isoformat()).order("created_at").execute())
    last = {(str(c.get("staff_id") or ""), str(c.get("property_id") or "")): c for c in saved}
    staff = []
    for who, rows in by.items():
        c = last.get((who, str(branch_id or "")))
        staff.append({"staff_id": who, "name": names.get(who) or "Not recorded", "count": len(rows), "recorded": _totals(rows), "payments": rows,
                      "last_check": {"difference_kobo": c.get("difference_kobo"), "by": names.get(str(c.get("checked_by"))) or "someone",
                                     "at": ask._local(c.get("created_at")), "book": c.get("book"), "ticked": c.get("ticked"), "note": c.get("note")} if c else None})
    staff.sort(key=lambda s: -s["recorded"]["total"])
    return {"day": day.isoformat(), "branches": branches, "staff": staff, "total": sum(s["recorded"]["total"] for s in staff)}


def _amount(v: Any) -> Optional[int]:
    """What the person typed for one column of the book, in naira. Empty means they did not check that column."""
    text = str(v if v is not None else "").replace(",", "").replace("₦", "").strip()
    if not text:
        return None
    try:
        n = Decimal(text)
    except InvalidOperation:
        raise CheckError("Enter amounts in figures only.")
    if not n.is_finite() or n < 0 or n > 10_000_000_000:
        raise CheckError("That amount is not possible.")
    return _kobo(n)


def save_check(db, org: dict, body: dict) -> dict:
    """The recorded figures are worked out again here; only the book figures, ticks and note come from the person."""
    branch_id = body.get("branch_id") or None
    sales = staff_sales(db, org, body.get("day"), branch_id)
    person = next((s for s in sales["staff"] if s["staff_id"] == str(body.get("staff_id") or "")), None)
    if person is None:
        raise CheckError("There are no payments for that person on that day.")
    typed = body.get("book") or {}
    book = {k: _amount(typed.get(k)) for k in BOOK}
    if all(v is None for v in book.values()):
        raise CheckError("Enter at least one amount from their book.")
    difference = sum(v - person["recorded"][k] for k, v in book.items() if v is not None)
    mine = {p["id"] for p in person["payments"]}
    row = {"org_id": org["org_id"], "day": sales["day"], "property_id": branch_id, "staff_id": person["staff_id"] or None,
           "recorded": person["recorded"], "book": book, "difference_kobo": difference,
           "ticked": [i for i in (body.get("ticked") or []) if str(i) in mine][:500],
           "note": str(body.get("note") or "").strip()[:500] or None, "checked_by": org["id"]}
    db.table("staff_book_checks").insert(row).execute()
    return {"difference_kobo": difference}
