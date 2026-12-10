"""
DAY-CLOSE-1 - end-of-day closing.

For one Lagos day (and optionally one region) the money that should be there, per way of paying:
  expected = receipts paid that day (not voided) - refunds approved that day (RETURNS-1)
             - refunds recorded on hotel bills that day (LEDGER-1), per method
             - for cash only, expenses and supplier bills paid out of the till that day (ACCOUNTS-1, ACCOUNTS-2)
             - for cash only, cash moved out of the till: to the bank or into the petty cash box (ACCOUNTS-2).
The person counts what is really there; any difference needs a reason; then the day is closed. Only an owner reopens it.
Money waiting for an admin's OK is shown, not counted: it counts on the day it is confirmed.
Store-credit refunds are shown but move no cash, so they stay out of "expected".
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Optional

from app.services import cash_service as cash
from app.services import expense_service as expenses
from app.services import supplier_bill_service as supplier_bills
from app.services import invoice_service as inv
from app.services import inventory_service as stock

logger = logging.getLogger(__name__)

METHODS = ("bank_transfer", "cash", "pos", "ussd", "paystack", "other")
CASH_OUT = ("bank_transfer", "cash", "pos")   # refund methods that take money out of the same bucket


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _bad(message: str, field: Optional[str] = None, code: str = "VALIDATION_ERROR", status: int = 422) -> inv.InvoiceError:
    return inv.InvoiceError(code, message, status, field)


def _day(value) -> date:
    try:
        d = value if isinstance(value, date) else date.fromisoformat(str(value)[:10])
    except Exception:
        raise _bad("Choose a valid day.", "day")
    if d > inv.today():
        raise _bad("You can't close a day that hasn't happened yet.", "day")
    return d


def day_ends_hour(db, org_id: str) -> int:
    """REPORTS-4a: when this business's day ends (0 = midnight, 6 = 6am the next morning)."""
    try:
        rows = _rows(db.table("expense_settings").select("day_ends_hour").eq("org_id", org_id).limit(1).execute())
        return max(0, min(12, int((rows[0].get("day_ends_hour") if rows else 0) or 0)))
    except Exception:
        logger.warning("could not read the day-end hour for org %s", org_id, exc_info=True)
        return 0


def _bounds(d: date, hour: int = 0) -> tuple[str, str]:
    start = datetime(d.year, d.month, d.day, tzinfo=inv.LAGOS) + timedelta(hours=hour)
    return start.isoformat(), (start + timedelta(days=1)).isoformat()


def can_close(org_ctx: dict) -> bool:
    return stock.is_manager(org_ctx)


def can_reopen(org_ctx: dict) -> bool:
    return (org_ctx.get("roles") or {}).get("template") == "owner"


def _hotel_refunds(db, org_id: str, start: str, end: str, region: str = "") -> list:
    """Refunds recorded on hotel bills that day (folio entries, kobo). A refund belongs to the region its booking paid in."""
    rows = [e for e in _rows(db.table("folio_entries").select("reservation_id, amount_kobo, method, voided_at").eq("org_id", org_id)
                             .eq("kind", "refund").gte("created_at", start).lt("created_at", end).execute()) if not e.get("voided_at")]
    if region and rows:
        ids = sorted({str(e["reservation_id"]) for e in rows})
        in_region = {str(x["reservation_id"]) for x in _rows(db.table("receipts").select("reservation_id, region").eq("org_id", org_id)
                                                             .in_("reservation_id", ids).execute()) if x.get("region") == region}
        rows = [e for e in rows if str(e["reservation_id"]) in in_region]
    return [{"method": e.get("method"), "amount": Decimal(int(e.get("amount_kobo") or 0)) / 100} for e in rows]


def compute(db, org_id: str, d: date, region: str = "") -> dict:
    """The live numbers for a day: lines per method, summary, by rep, money still waiting."""
    start, end = _bounds(d, day_ends_hour(db, org_id))
    q = db.table("receipts").select("id, invoice_id, amount, method, recorded_by, region, voided_at") \
        .eq("org_id", org_id).gte("paid_at", start).lt("paid_at", end)
    if region:
        q = q.eq("region", region)
    receipts = [r for r in _rows(q.execute()) if not r.get("voided_at")]

    rq = db.table("sale_returns").select("id, invoice_id, amount, refund_method, status, decided_at") \
        .eq("org_id", org_id).eq("status", "approved").gte("decided_at", start).lt("decided_at", end)
    refunds = _rows(rq.execute())
    if region and refunds:   # a refund belongs to the region of its invoice
        ids = sorted({r["invoice_id"] for r in refunds})
        inv_region = {i["id"]: i.get("region") for i in _rows(db.table("invoices").select("id, region").eq("org_id", org_id)
                                                              .in_("id", ids).execute())}
        refunds = [r for r in refunds if inv_region.get(r["invoice_id"]) == region]

    hotel = _hotel_refunds(db, org_id, start, end, region)   # LEDGER-1: money handed back to hotel guests

    by_m: dict = {m: {"method": m, "sales": 0, "received": Decimal("0"), "refunded": Decimal("0"), "_inv": set()} for m in METHODS}
    for r in receipts:
        m = r.get("method") if r.get("method") in by_m else "other"
        by_m[m]["received"] += inv._money(r.get("amount"))
        by_m[m]["_inv"].add(r.get("invoice_id") or r["id"])
    credit = Decimal("0")
    for r in refunds:
        if r.get("refund_method") in CASH_OUT:
            by_m[r["refund_method"]]["refunded"] += inv._money(r.get("amount"))
        else:
            credit += inv._money(r.get("amount"))
    for h in hotel:
        by_m[h.get("method") if h.get("method") in by_m else "other"]["refunded"] += h["amount"]
    paid_out = expenses.till_paid_out(db, org_id, d.isoformat(), region)   # ACCOUNTS-1: cash taken from the till
    paid_out += supplier_bills.till_payments(db, org_id, d.isoformat(), region)   # ACCOUNTS-2
    out_total = sum((inv._money(e["amount"]) for e in paid_out), Decimal("0"))
    moved = cash.till_moves(db, org_id, d.isoformat(), region)                    # ACCOUNTS-2: not spent, only moved
    moved_total = sum((inv._money(e["amount"]) for e in moved), Decimal("0"))

    lines = []
    for m in METHODS:
        b = by_m[m]
        out = out_total if m == "cash" else Decimal("0")
        gone = moved_total if m == "cash" else Decimal("0")
        if not (b["received"] or b["refunded"] or out or gone):
            continue
        lines.append({"method": m, "sales": len(b["_inv"]), "received": inv._f(b["received"]), "refunded": inv._f(b["refunded"]),
                      "paid_out": inv._f(out), "moved": inv._f(gone), "expected": inv._f(b["received"] - b["refunded"] - out - gone)})

    names = inv.staff_names(db, org_id, [r.get("recorded_by") for r in receipts])
    reps: dict = {}
    for r in receipts:
        who = names.get(r.get("recorded_by")) or "Unknown"
        e = reps.setdefault(who, {"name": who, "amount": Decimal("0"), "_inv": set()})
        e["amount"] += inv._money(r.get("amount"))
        e["_inv"].add(r.get("invoice_id") or r["id"])
    by_rep = sorted(({"name": e["name"], "sales": len(e["_inv"]), "amount": inv._f(e["amount"])} for e in reps.values()),
                    key=lambda x: -x["amount"])

    pq = db.table("payment_approvals").select("amount, requested_at").eq("org_id", org_id).eq("status", "pending") \
        .lt("requested_at", end)
    waiting = _rows(pq.execute())
    iq = db.table("invoices").select("id, total, amount_paid, status, region").eq("org_id", org_id).eq("doc_type", "invoice") \
        .eq("issue_date", d.isoformat()).in_("status", ["issued", "part_paid"])
    if region:
        iq = iq.eq("region", region)
    unpaid = sum((inv._money(i.get("total")) - inv._money(i.get("amount_paid")) for i in _rows(iq.execute())), Decimal("0"))

    received = sum((inv._money(r.get("amount")) for r in receipts), Decimal("0"))
    refunded = sum((inv._money(r.get("amount")) for r in refunds), Decimal("0")) + sum((h["amount"] for h in hotel), Decimal("0"))
    return {"day": d.isoformat(), "region": region, "lines": lines, "by_rep": by_rep, "paid_out": paid_out, "moved": moved,
            "summary": {"sales": len({r.get("invoice_id") or r["id"] for r in receipts}), "total_sold": inv._f(received),
                        "refunds": inv._f(refunded), "store_credit": inv._f(credit), "unpaid": inv._f(unpaid)},
            "waiting": {"count": len(waiting), "amount": inv._f(sum((inv._money(w.get("amount")) for w in waiting), Decimal("0")))}}


def _record(db, org_id: str, d: date, region: str) -> Optional[dict]:
    rows = _rows(db.table("day_closings").select("*").eq("org_id", org_id).eq("day", d.isoformat()).eq("region", region)
                 .limit(1).execute())
    return rows[0] if rows else None


def get_day(db, org_ctx: dict, day, region: str = "") -> dict:
    if not can_close(org_ctx):
        raise _bad("Only an owner or manager can see end of day.", None, "FORBIDDEN", 403)
    org_id, d, region = org_ctx["org_id"], _day(day), (region or "").strip()
    live = compute(db, org_id, d, region)
    rec = _record(db, org_id, d, region)
    closing = None
    if rec and rec.get("status") == "closed":
        names = inv.staff_names(db, org_id, [rec.get("closed_by")])
        old = {l["method"]: l["expected"] for l in rec.get("lines") or []}
        new = {l["method"]: l["expected"] for l in live["lines"]}
        closing = {"closed_at": rec.get("closed_at"), "closed_by_name": names.get(rec.get("closed_by")), "lines": rec.get("lines") or [],
                   "summary": rec.get("summary") or {}, "changed_since": any(abs(old.get(m, 0) - new.get(m, 0)) > 0.004 for m in set(old) | set(new))}
    return {**live, "closing": closing, "can_reopen": can_reopen(org_ctx)}


def close_day(db, org_ctx: dict, day, region: str, counts: dict) -> dict:
    if not can_close(org_ctx):
        raise _bad("Only an owner or manager can close the day.", None, "FORBIDDEN", 403)
    org_id, d, region = org_ctx["org_id"], _day(day), (region or "").strip()
    rec = _record(db, org_id, d, region)
    if rec and rec.get("status") == "closed":
        raise _bad("This day is already closed.", None, "INVALID_TRANSITION", 409)
    live = compute(db, org_id, d, region)
    lines = []
    for l in live["lines"]:
        c = (counts or {}).get(l["method"]) or {}
        raw = c.get("counted")
        if raw in (None, ""):
            raise _bad(f"Enter what was counted for {l['method'].replace('_', ' ')}.", "counts")
        counted = inv._money(raw)
        if counted < 0 and inv._money(l["expected"]) >= 0:   # below zero only when more left the till than came in
            raise _bad("A counted amount can't be negative.", "counts")
        diff = counted - inv._money(l["expected"])
        reason = str(c.get("reason") or "").strip()[:300]
        if diff != 0 and not reason:
            raise _bad(f"Say why {l['method'].replace('_', ' ')} is {'short' if diff < 0 else 'over'} by ₦{abs(float(diff)):,.2f}.", "counts")
        lines.append({**l, "counted": inv._f(counted), "difference": inv._f(diff), "reason": reason or None})
    row = {"org_id": org_id, "day": d.isoformat(), "region": region, "status": "closed", "lines": lines,
           "summary": {**live["summary"], "by_rep": live["by_rep"], "waiting": live["waiting"], "paid_out": live["paid_out"], "moved": live["moved"]},
           "closed_by": org_ctx.get("id"), "closed_at": inv._now_iso(), "reopened_by": None, "reopened_at": None}
    if rec:
        db.table("day_closings").update(row).eq("org_id", org_id).eq("id", rec["id"]).eq("status", "open").execute()
    else:
        db.table("day_closings").insert(row).execute()
    inv._audit(db, org_id, org_ctx.get("id"), "day.closed", d.isoformat(), {"region": region, "lines": lines})
    return get_day(db, org_ctx, d, region)


def reopen_day(db, org_ctx: dict, day, region: str = "") -> dict:
    if not can_reopen(org_ctx):
        raise _bad("Only the owner can reopen a closed day.", None, "FORBIDDEN", 403)
    org_id, d, region = org_ctx["org_id"], _day(day), (region or "").strip()
    rec = _record(db, org_id, d, region)
    if not rec or rec.get("status") != "closed":
        raise _bad("This day isn't closed.", None, "INVALID_TRANSITION", 409)
    db.table("day_closings").update({"status": "open", "reopened_by": org_ctx.get("id"), "reopened_at": inv._now_iso()}) \
        .eq("org_id", org_id).eq("id", rec["id"]).execute()
    inv._audit(db, org_id, org_ctx.get("id"), "day.reopened", d.isoformat(), {"region": region})
    return get_day(db, org_ctx, d, region)


def list_closed(db, org_ctx: dict, limit: int = 30) -> dict:
    if not can_close(org_ctx):
        raise _bad("Only an owner or manager can see end of day.", None, "FORBIDDEN", 403)
    rows = _rows(db.table("day_closings").select("day, region, status, lines, closed_at, closed_by").eq("org_id", org_ctx["org_id"])
                 .eq("status", "closed").order("day", desc=True).limit(max(1, min(limit, 90))).execute())
    names = inv.staff_names(db, org_ctx["org_id"], [r.get("closed_by") for r in rows])
    return {"items": [{"day": r["day"], "region": r.get("region") or "", "closed_at": r.get("closed_at"),
                       "closed_by_name": names.get(r.get("closed_by")),
                       "difference": inv._f(sum((inv._money(l.get("difference")) for l in r.get("lines") or []), Decimal("0")))}
                      for r in rows]}
