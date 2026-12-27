"""
DAY-CLOSE-1 - end-of-day closing.

For one Lagos day (and optionally one region) the money that should be there, per way of paying:
  expected = receipts paid that day (not voided) - refunds approved that day (RETURNS-1)
             - refunds recorded on hotel bills that day (LEDGER-1), per method
             - for cash only, expenses and supplier bills paid out of the till that day (ACCOUNTS-1, ACCOUNTS-2)
             - for cash only, cash moved out of the till: to the bank or into the petty cash box (ACCOUNTS-2).
The person counts what is really there; any difference needs a reason; then the day is closed. Only an owner reopens it.
Money waiting for an admin's OK is shown, not counted: it counts on the day it is confirmed.
BRANCHES-4c: a business with two or more branches can close one branch. It is stored under region 'branch:<property id>' and
counts the money of that branch's stays and restaurant/bar orders. Till payments are not recorded by branch, so the person
closing ticks the ones that came out of this branch's till; one ticked at another branch's close is not offered again.
Store-credit refunds are shown but move no cash, so they stay out of "expected".
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Optional

from app.services import branch_access
from app.services import cash_service as cash
from app.services import expense_service as expenses
from app.services import supplier_bill_service as supplier_bills
from app.services import invoice_service as inv
from app.services import inventory_service as stock
from app.services import hospitality_caution_service as cautions

logger = logging.getLogger(__name__)

METHODS = ("bank_transfer", "cash", "pos", "ussd", "paystack", "other")
CASH_OUT = ("bank_transfer", "cash", "pos")   # refund methods that take money out of the same bucket
BRANCH = "branch:"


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


def _properties(db, org_id: str) -> list:
    try:
        rows = _rows(db.table("properties").select("id, name, is_active").eq("org_id", org_id).execute())
    except Exception:
        logger.warning("day close: branches not read org=%s", org_id, exc_info=True)
        return []
    return sorted((p for p in rows if p.get("is_active", True)), key=lambda p: str(p.get("name") or "").lower())


def _scope(db, org_ctx: dict, region: str) -> tuple:
    """(branches this person can close, may they close the whole business, the region asked for). A person limited to some
    branches only ever gets those."""
    org_id = org_ctx["org_id"]
    props = _properties(db, org_id)
    limit = branch_access.allowed(db, org_ctx)
    mine = [p for p in props if limit is None or str(p["id"]) in limit] if len(props) > 1 else []
    region = (region or "").strip()
    if region.startswith(BRANCH) and region[len(BRANCH):] not in {str(p["id"]) for p in mine}:
        raise _bad("Branch not found.", "region", "NOT_FOUND", 404)
    if limit is not None and mine and not region.startswith(BRANCH):
        region = BRANCH + str(mine[0]["id"])
    return [{"id": str(p["id"]), "name": p.get("name")} for p in mine], limit is None, region


def _property_map(db, org_id: str, table: str, ids: set) -> dict:
    if not ids:
        return {}
    return {str(r["id"]): str(r.get("property_id")) for r in
            _rows(db.table(table).select("id, property_id").eq("org_id", org_id).in_("id", sorted(ids)).execute())}


def _claimed(db, org_id: str, d: date, region: str) -> set:
    """Till payments already counted in another branch's closed day."""
    rows = _rows(db.table("day_closings").select("region, status, summary").eq("org_id", org_id).eq("day", d.isoformat()).execute())
    return {str(x["id"]) for r in rows if r.get("status") == "closed" and r.get("region") != region
            and str(r.get("region") or "").startswith(BRANCH)
            for k in ("paid_out", "moved") for x in ((r.get("summary") or {}).get(k) or [])}


def _bounds(d: date, hour: int = 0) -> tuple[str, str]:
    start = datetime(d.year, d.month, d.day, tzinfo=inv.LAGOS) + timedelta(hours=hour)
    return start.isoformat(), (start + timedelta(days=1)).isoformat()


def can_close(org_ctx: dict) -> bool:
    return stock.is_manager(org_ctx)


def can_reopen(org_ctx: dict) -> bool:
    return (org_ctx.get("roles") or {}).get("template") == "owner"


def _hotel_refunds(db, org_id: str, start: str, end: str, region: str = "", pid: str = "") -> list:
    """Refunds recorded on hotel bills that day (folio entries, kobo). A refund belongs to the region its booking paid in."""
    rows = [e for e in _rows(db.table("folio_entries").select("reservation_id, amount_kobo, method, voided_at").eq("org_id", org_id)
                             .eq("kind", "refund").gte("created_at", start).lt("created_at", end).execute()) if not e.get("voided_at")]
    if pid and rows:
        at = _property_map(db, org_id, "reservations", {str(e["reservation_id"]) for e in rows})
        rows = [e for e in rows if at.get(str(e["reservation_id"])) == pid]
    elif region and rows:
        ids = sorted({str(e["reservation_id"]) for e in rows})
        in_region = {str(x["reservation_id"]) for x in _rows(db.table("receipts").select("reservation_id, region").eq("org_id", org_id)
                                                             .in_("reservation_id", ids).execute()) if x.get("region") == region}
        rows = [e for e in rows if str(e["reservation_id"]) in in_region]
    out = [{"method": e.get("method"), "amount": Decimal(int(e.get("amount_kobo") or 0)) / 100} for e in rows]
    from app.services import order_correction_service as corrections     # ORDER-CORR-1: refunds on orders of closed days
    for c in corrections.refunds_between(db, org_id, start, end):
        if pid and str(c.get("property_id")) != pid:
            continue
        if region and not pid and c.get("region") != region:
            continue
        out.append({"method": c.get("method"), "amount": Decimal(int(c.get("kobo") or 0)) / 100})
    return out


def compute(db, org_id: str, d: date, region: str = "", till_ids: Optional[list] = None) -> dict:
    """The live numbers for a day: lines per method, summary, by rep, money still waiting."""
    start, end = _bounds(d, day_ends_hour(db, org_id))
    pid = region[len(BRANCH):] if region.startswith(BRANCH) else ""
    if pid:
        region = ""                                    # a branch is not a sales region
    cols = "id, invoice_id, amount, method, recorded_by, region, voided_at" + (", reservation_id, pos_order_id" if pid else "")
    q = db.table("receipts").select(cols).eq("org_id", org_id).gte("paid_at", start).lt("paid_at", end)
    if region:
        q = q.eq("region", region)
    receipts = [r for r in _rows(q.execute()) if not r.get("voided_at")]
    untied = Decimal("0")                              # taken today but not tied to any branch
    if pid:
        stays = _property_map(db, org_id, "reservations", {str(r["reservation_id"]) for r in receipts if r.get("reservation_id")})
        orders = _property_map(db, org_id, "pos_orders", {str(r["pos_order_id"]) for r in receipts if r.get("pos_order_id")})
        at = {r["id"]: stays.get(str(r.get("reservation_id"))) or orders.get(str(r.get("pos_order_id"))) for r in receipts}
        untied = sum((inv._money(r.get("amount")) for r in receipts if not at[r["id"]]), Decimal("0"))
        receipts = [r for r in receipts if at[r["id"]] == pid]

    rq = db.table("sale_returns").select("id, invoice_id, amount, refund_method, status, decided_at") \
        .eq("org_id", org_id).eq("status", "approved").gte("decided_at", start).lt("decided_at", end)
    refunds = [] if pid else _rows(rq.execute())      # sale returns belong to invoices, not to a branch
    if region and refunds:   # a refund belongs to the region of its invoice
        ids = sorted({r["invoice_id"] for r in refunds})
        inv_region = {i["id"]: i.get("region") for i in _rows(db.table("invoices").select("id, region").eq("org_id", org_id)
                                                              .in_("id", ids).execute())}
        refunds = [r for r in refunds if inv_region.get(r["invoice_id"]) == region]

    hotel = _hotel_refunds(db, org_id, start, end, region, pid)   # LEDGER-1: money handed back to hotel guests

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
    moved = cash.till_moves(db, org_id, d.isoformat(), region)                    # ACCOUNTS-2: not spent, only moved
    choices = None
    if pid:                                                                       # BRANCHES-4c: only what is ticked
        taken = _claimed(db, org_id, d, BRANCH + pid)
        offered = {"paid_out": [e for e in paid_out if str(e["id"]) not in taken], "moved": [e for e in moved if str(e["id"]) not in taken]}
        wanted = {str(i) for i in (till_ids or [])}
        if wanted - {str(e["id"]) for rows in offered.values() for e in rows}:
            raise _bad("One of the till payments you ticked was counted at another branch. Reload and try again.", "till_ids", "CONFLICT", 409)
        paid_out = [e for e in offered["paid_out"] if str(e["id"]) in wanted]
        moved = [e for e in offered["moved"] if str(e["id"]) in wanted]
        choices = offered
    out_total = sum((inv._money(e["amount"]) for e in paid_out), Decimal("0"))
    moved_total = sum((inv._money(e["amount"]) for e in moved), Decimal("0"))

    # CAUTION-1: deposit money is in the drawer but is not sales. Received adds to what should be there; money moved
    # into a sale (already counted as a receipt) and money handed back take it out again.
    held_in: dict = {}
    totals = {"received": Decimal("0"), "used": Decimal("0"), "returned": Decimal("0")}
    if not region:
        for x in cautions.movements(db, org_id, start, end, pid or None):
            amt = Decimal(x["kobo"]) / 100
            m = x["method"] if x["method"] in by_m else "other"
            held_in[m] = held_in.get(m, Decimal("0")) + (amt if x["kind"] == "received" else -amt)
            totals[x["kind"]] += amt

    lines = []
    for m in METHODS:
        b = by_m[m]
        out = out_total if m == "cash" else Decimal("0")
        gone = moved_total if m == "cash" else Decimal("0")
        dep = held_in.get(m, Decimal("0"))
        if not (dep or b["received"] or b["refunded"] or out or gone or (pid and m == "cash" and choices and (choices["paid_out"] or choices["moved"]))):
            continue
        lines.append({"method": m, "sales": len(b["_inv"]), "received": inv._f(b["received"]), "refunded": inv._f(b["refunded"]),
                      "paid_out": inv._f(out), "moved": inv._f(gone), "caution": inv._f(dep),
                      "expected": inv._f(b["received"] - b["refunded"] - out - gone + dep)})

    names = inv.staff_names(db, org_id, [r.get("recorded_by") for r in receipts])
    reps: dict = {}
    for r in receipts:
        who = names.get(r.get("recorded_by")) or "Unknown"
        e = reps.setdefault(who, {"name": who, "user_id": r.get("recorded_by"), "amount": Decimal("0"), "_inv": set()})
        e["amount"] += inv._money(r.get("amount"))
        e["_inv"].add(r.get("invoice_id") or r["id"])
    by_rep = sorted(({"name": e["name"], "user_id": e["user_id"], "sales": len(e["_inv"]), "amount": inv._f(e["amount"])} for e in reps.values()),
                    key=lambda x: -x["amount"])

    if pid:   # money waiting and unpaid invoices are not recorded by branch: they stay with the whole-business close
        received = sum((inv._money(r.get("amount")) for r in receipts), Decimal("0"))
        refunded = sum((h["amount"] for h in hotel), Decimal("0"))
        return {"day": d.isoformat(), "region": BRANCH + pid, "lines": lines, "by_rep": by_rep, "paid_out": paid_out, "moved": moved,
                "till_choices": choices, "untied": inv._f(untied), "caution": {k: inv._f(v) for k, v in totals.items()},
                "summary": {"sales": len({r.get("invoice_id") or r["id"] for r in receipts}), "total_sold": inv._f(received),
                            "refunds": inv._f(refunded), "store_credit": 0, "unpaid": 0},
                "waiting": {"count": 0, "amount": 0}}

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
            "caution": {k: inv._f(v) for k, v in totals.items()},
            "summary": {"sales": len({r.get("invoice_id") or r["id"] for r in receipts}), "total_sold": inv._f(received),
                        "refunds": inv._f(refunded), "store_credit": inv._f(credit), "unpaid": inv._f(unpaid)},
            "waiting": {"count": len(waiting), "amount": inv._f(sum((inv._money(w.get("amount")) for w in waiting), Decimal("0")))}}


def _record(db, org_id: str, d: date, region: str) -> Optional[dict]:
    rows = _rows(db.table("day_closings").select("*").eq("org_id", org_id).eq("day", d.isoformat()).eq("region", region)
                 .limit(1).execute())
    return rows[0] if rows else None


def brought_forward(db, org_id: str, start: str, end: str, pid: str = "") -> Optional[dict]:
    """HOTEL-OPENING-1: what was recorded that day as paid or held before Opsra. Shown for the record, added to nothing."""
    try:
        q = db.table("reservations").select("id, opening, property_id").eq("org_id", org_id).gte("created_at", start).lt("created_at", end)
        if pid:
            q = q.eq("property_id", pid)
        found = [r["opening"] for r in _rows(q.execute()) if r.get("opening")]
    except Exception:
        return None
    paid = sum(int(o.get("paid_kobo") or 0) for o in found)
    deposit = sum(int(o.get("deposit_kobo") or 0) for o in found)
    if not (paid or deposit):
        return None
    return {"paid": paid / 100, "deposit": deposit / 100, "guests": len(found)}


def get_day(db, org_ctx: dict, day, region: str = "") -> dict:
    if not can_close(org_ctx):
        raise _bad("Only an owner or manager can see end of day.", None, "FORBIDDEN", 403)
    org_id, d = org_ctx["org_id"], _day(day)
    branches, whole, region = _scope(db, org_ctx, region)
    live = compute(db, org_id, d, region)
    pid = region[len(BRANCH):] if region.startswith(BRANCH) else ""
    live["brought_forward"] = brought_forward(db, org_id, *_bounds(d, day_ends_hour(db, org_id)), pid) if pid or not region else None
    rec = _record(db, org_id, d, region)
    closing = None
    if rec and rec.get("status") == "closed":
        names = inv.staff_names(db, org_id, [rec.get("closed_by")])
        now = live
        if region.startswith(BRANCH):       # compare like with like: the same till payments as were ticked
            ticked = {str(x["id"]) for k in ("paid_out", "moved") for x in ((rec.get("summary") or {}).get(k) or [])}
            there = {str(x["id"]) for rows in (live.get("till_choices") or {}).values() for x in rows}
            now = compute(db, org_id, d, region, sorted(ticked & there))
        old = {l["method"]: l["expected"] for l in rec.get("lines") or []}
        new = {l["method"]: l["expected"] for l in now["lines"]}
        closing = {"closed_at": rec.get("closed_at"), "closed_by_name": names.get(rec.get("closed_by")), "lines": rec.get("lines") or [],
                   "summary": rec.get("summary") or {}, "changed_since": any(abs(old.get(m, 0) - new.get(m, 0)) > 0.004 for m in set(old) | set(new))}
    return {**live, "closing": closing, "can_reopen": can_reopen(org_ctx), "branches": branches, "whole_business": whole}


def close_day(db, org_ctx: dict, day, region: str, counts: dict, till_ids: Optional[list] = None) -> dict:
    if not can_close(org_ctx):
        raise _bad("Only an owner or manager can close the day.", None, "FORBIDDEN", 403)
    org_id, d = org_ctx["org_id"], _day(day)
    region = _scope(db, org_ctx, region)[2]
    rec = _record(db, org_id, d, region)
    if rec and rec.get("status") == "closed":
        raise _bad("This day is already closed.", None, "INVALID_TRANSITION", 409)
    live = compute(db, org_id, d, region, till_ids)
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
    org_id, d = org_ctx["org_id"], _day(day)
    region = _scope(db, org_ctx, region)[2]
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
    limit_to = branch_access.allowed(db, org_ctx)
    if limit_to is not None and len(_properties(db, org_ctx["org_id"])) > 1:
        rows = [r for r in rows if str(r.get("region") or "").startswith(BRANCH) and r["region"][len(BRANCH):] in limit_to]
    named = {BRANCH + str(p["id"]): p.get("name") for p in _properties(db, org_ctx["org_id"])}
    names = inv.staff_names(db, org_ctx["org_id"], [r.get("closed_by") for r in rows])
    return {"items": [{"branch_name": named.get(r.get("region")), "day": r["day"], "region": r.get("region") or "", "closed_at": r.get("closed_at"),
                       "closed_by_name": names.get(r.get("closed_by")),
                       "difference": inv._f(sum((inv._money(l.get("difference")) for l in r.get("lines") or []), Decimal("0")))}
                      for r in rows]}
