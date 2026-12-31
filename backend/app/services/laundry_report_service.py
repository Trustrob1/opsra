"""
app/services/laundry_report_service.py
--------------------------------------
LAUNDRY-4 - the owner's report. Days are Lagos days. Money received counts by the day it was marked paid; orders,
discounts and items count by the day the order was placed; unpaid is everything still owed, whatever its date.
A rider's delivery fee is never part of an order's total, so it is not counted.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Any

from app.services.laundry_service import _bad, _rows

PERIODS = ("today", "week", "month", "custom")
MAX_DAYS = 370
PAGE = 1000
_LAGOS = timezone(timedelta(hours=1))


def _today() -> date:
    return datetime.now(_LAGOS).date()


def _range(period: str, start: Any, end: Any) -> tuple[date, date]:
    today = _today()
    if period == "today":
        return today, today
    if period == "week":
        return today - timedelta(days=today.weekday()), today
    if period == "month":
        return today.replace(day=1), today
    if period != "custom":
        raise _bad("Choose a period.", "period")
    try:
        a, b = date.fromisoformat(str(start)), date.fromisoformat(str(end))
    except ValueError:
        raise _bad("Choose both dates.", "from")
    if b < a:
        raise _bad("The end date is before the start date.", "to")
    if (b - a).days > MAX_DAYS:
        raise _bad("Choose a period of one year or less.", "from")
    return a, b


def _utc(d: date) -> str:
    return datetime.combine(d, time.min, _LAGOS).astimezone(timezone.utc).isoformat()


def _all(query) -> list:
    out: list = []
    while True:
        rows = _rows(query().range(len(out), len(out) + PAGE - 1).execute())
        out += rows
        if len(rows) < PAGE:
            return out


def report(db, org_id: str, period: str, start: Any = None, end: Any = None) -> dict:
    a, b = _range(period, start, end)
    lo, hi = _utc(a), _utc(b + timedelta(days=1))
    table = lambda name, cols: db.table(name).select(cols).eq("org_id", org_id)
    cols = ("id, number, status, speed, customer_name, total, discount, staff_discount, payment_status, "
            "payment_method, amount_paid, pay_when, has_quote, created_at, paid_at")
    placed = _all(lambda: table("laundry_orders", cols).gte("created_at", lo).lt("created_at", hi).order("number"))
    paid = _all(lambda: table("laundry_orders", cols).eq("payment_status", "paid").gte("paid_at", lo)
                .lt("paid_at", hi).order("number"))
    unpaid = _all(lambda: table("laundry_orders", cols).eq("payment_status", "unpaid").neq("status", "cancelled")
                  .order("number"))
    owed = [o for o in unpaid if float(o.get("total") or 0) > 0 and (o["status"] != "new" or o.get("pay_when") == "order")]
    live = [o for o in placed if o["status"] != "cancelled"]
    methods: dict = {}
    for o in paid:
        key = o.get("payment_method") or "Other"
        methods[key] = round(methods.get(key, 0) + float(o.get("amount_paid") or 0), 2)
    speeds = {k: sum(1 for o in live if o.get("speed") == k) for k in ("regular", "urgent", "emergency")}
    items: dict = {}
    ids = [o["id"] for o in live]
    for i in range(0, len(ids), 100):
        chunk = ids[i:i + 100]
        for x in _all(lambda: table("laundry_order_lines", "name, qty, order_id").in_("order_id", chunk).order("order_id")):
            items[x["name"]] = items.get(x["name"], 0) + x["qty"]
    given = [float(o.get("discount") or 0) + float(o.get("staff_discount") or 0) for o in live]
    return {
        "from": a.isoformat(), "to": b.isoformat(),
        "received": round(sum(methods.values()), 2), "paid_orders": len(paid),
        "orders": len(live), "cancelled": len(placed) - len(live),
        "unpaid": round(sum(float(o["total"]) for o in owed), 2), "unpaid_orders": len(owed),
        "discounts": round(sum(given), 2), "discounted_orders": sum(1 for g in given if g > 0),
        "methods": [{"name": k, "amount": v} for k, v in sorted(methods.items(), key=lambda x: -x[1])],
        "speeds": [{"key": k, "count": v} for k, v in speeds.items()],
        "items": [{"name": k, "qty": v} for k, v in sorted(items.items(), key=lambda x: (-x[1], x[0]))[:8]],
        "waiting": [{k: o.get(k) for k in ("id", "number", "status", "customer_name", "total", "created_at")}
                    for o in owed[:20]],
        "rows": [{k: o.get(k) for k in ("number", "created_at", "customer_name", "status", "total", "discount",
                                        "staff_discount", "payment_status", "payment_method", "paid_at")} for o in placed],
    }
