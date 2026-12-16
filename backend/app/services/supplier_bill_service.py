"""
PO-2 / ACCOUNTS-2 - supplier bills: what you owe suppliers. Money in naira. Opsra never moves money.

  waiting  -> over the approval amount; approve -> open, reject -> rejected
  open     -> unpaid or part paid; each payment is recorded; when nothing is left it becomes paid
  paid     -> fully paid
  void     -> cancelled with a reason (only while nothing has been paid)

A bill is either a STOCK PURCHASE (not an expense: it counts as a cost when the stock is used or sold) or has an expense
category and department. A payment from till cash comes off that day's end of day; from petty cash, off the box.
A wrong payment is cancelled with a reason, never deleted.

Who (server-enforced): bills_record records, bills_pay records payments, expense approvers approve (never their own, except the owner).
Owners, admins and operations managers have all of it.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any, Optional
from uuid import uuid4

from app.services import expense_service as exp
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)

STOCK_LABEL = "Stock purchase"
PAID_FROM = exp.PAID_FROM
VIEWS = ("all", "waiting", "to_pay", "overdue", "paid", "cancelled")


def _rows(res) -> list:
    return exp._rows(res)


def _caps(db, org_ctx: dict) -> tuple:
    settings = exp.get_settings(db, org_ctx["org_id"])
    return settings, exp.caps(org_ctx, settings)


def _view_guard(c: dict) -> None:
    if not c["bills_view"] and not c["approve"]:
        raise exp._forbidden("You can't see supplier bills.")


def _day(value, field: str, required: bool = False) -> Optional[str]:
    if value in (None, ""):
        if required:
            raise exp._err("Choose a date.", field)
        return None
    try:
        return date.fromisoformat(str(value)[:10]).isoformat()
    except ValueError:
        raise exp._err("Enter a valid date.", field)


def _names(db, org_id: str) -> tuple:
    sup = {s["id"]: s.get("name") for s in exp._fetch_all(lambda: db.table("suppliers").select("id, name").eq("org_id", org_id).order("name"))}
    pos = {p["id"]: p.get("number") for p in exp._fetch_all(lambda: db.table("purchase_orders").select("id, number").eq("org_id", org_id).order("number"))}
    return sup, pos


def labels(db, org_id: str, bill_ids: list) -> dict:
    """'Supplier · invoice number' for each bill, for the cash records."""
    ids = list({str(x) for x in bill_ids})
    if not ids:
        return {}
    rows = _rows(db.table("supplier_bills").select("id, supplier_id, bill_number").eq("org_id", org_id).in_("id", ids).execute())
    sup, _ = _names(db, org_id)
    return {r["id"]: " · ".join(x for x in (sup.get(r.get("supplier_id")) or "Supplier", r.get("bill_number")) if x) for r in rows}


def _owed(b: dict) -> Decimal:
    if b.get("status") not in ("waiting", "open"):
        return Decimal("0")
    return inv._money(b.get("amount")) - inv._money(b.get("paid_total"))


def _state(b: dict, today: str) -> str:
    s = b.get("status")
    if s == "open":
        if b.get("due_date") and str(b["due_date"])[:10] < today:
            return "overdue"
        return "part_paid" if inv._money(b.get("paid_total")) > 0 else "unpaid"
    return "cancelled" if s == "void" else s


def _public(b: dict, sup: dict, pos: dict, today: str) -> dict:
    due = str(b["due_date"])[:10] if b.get("due_date") else None
    return {"id": b["id"], "supplier_id": b["supplier_id"], "supplier_name": sup.get(b["supplier_id"]),
            "po_id": b.get("po_id"), "po_number": pos.get(b.get("po_id")), "bill_number": b.get("bill_number"),
            "amount": float(inv._money(b.get("amount"))), "paid": float(inv._money(b.get("paid_total"))), "owed": float(_owed(b)),
            "bill_date": str(b.get("bill_date"))[:10], "due_date": due, "state": _state(b, today),
            "is_stock": bool(b.get("is_stock")), "category_id": b.get("category_id"),
            "what_for": STOCK_LABEL if b.get("is_stock") else (b.get("category_name") or "Not set"),
            "department": b.get("department"), "has_photo": bool(b.get("photo_path")),
            "days_late": (date.fromisoformat(today) - date.fromisoformat(due)).days if due and due < today and b.get("status") == "open" else 0}


def _all(db, org_id: str) -> list:
    return exp._fetch_all(lambda: db.table("supplier_bills").select("*").eq("org_id", org_id).order("due_date").order("bill_date"))


def _payments(db, org_id: str, **where) -> list:
    def build():
        q = db.table("supplier_bill_payments").select("*").eq("org_id", org_id)
        for k, v in where.items():
            q = q.eq(k, v)
        return q.order("created_at")
    return exp._fetch_all(build)


def list_bills(db, org_ctx: dict, view: str = "all", q: str = "", supplier_id: str = "", what: str = "", department: str = "",
               po_id: str = "", limit: int = 25, offset: int = 0) -> dict:
    org_id = org_ctx["org_id"]
    _, c = _caps(db, org_ctx)
    _view_guard(c)
    view = view if view in VIEWS else "all"
    rows = _all(db, org_id)
    sup, pos = _names(db, org_id)
    today = inv.today()
    t = today.isoformat()
    open_rows = [b for b in rows if b.get("status") == "open"]
    over = [b for b in open_rows if _state(b, t) == "overdue"]
    week = (today + timedelta(days=7)).isoformat()
    soon = [b for b in open_rows if b.get("due_date") and t <= str(b["due_date"])[:10] <= week]
    first = today.replace(day=1).isoformat()
    month_pays = [p for p in _payments(db, org_id) if not p.get("cancelled_at") and str(p.get("paid_on"))[:10] >= first]
    total = lambda xs: float(sum((_owed(b) for b in xs), Decimal("0")))
    stats = {"owed": {"amount": total(open_rows), "count": len(open_rows)}, "overdue": {"amount": total(over), "count": len(over)},
             "due_soon": {"amount": total(soon), "count": len(soon)},
             "paid_month": {"amount": float(sum((inv._money(p.get("amount")) for p in month_pays), Decimal("0"))), "count": len(month_pays)},
             "waiting": sum(1 for b in rows if b.get("status") == "waiting")}

    text = (q or "").strip().lower()[:80]
    digits = text.replace("₦", "").replace(",", "").strip()
    try:
        wanted = inv._money(digits) if digits.replace(".", "", 1).isdigit() else None
    except (InvalidOperation, ValueError):
        wanted = None

    def match(b) -> bool:
        if supplier_id and str(b.get("supplier_id")) != supplier_id:
            return False
        if po_id and str(b.get("po_id")) != po_id:
            return False
        if what == "stock" and not b.get("is_stock"):
            return False
        if what and what != "stock" and str(b.get("category_id")) != what:
            return False
        if department and b.get("department") != department:
            return False
        if text:
            hay = f"{sup.get(b.get('supplier_id')) or ''} {b.get('bill_number') or ''} {pos.get(b.get('po_id')) or ''}".lower()
            if text not in hay and not (wanted is not None and inv._money(b.get("amount")) == wanted):
                return False
        return True

    def in_view(b, v: str) -> bool:
        s = b.get("status")
        return {"all": True, "waiting": s == "waiting", "to_pay": s == "open", "overdue": _state(b, t) == "overdue",
                "paid": s == "paid", "cancelled": s in ("void", "rejected")}[v]

    found = [b for b in rows if match(b)]
    counts = {v: sum(1 for b in found if in_view(b, v)) for v in VIEWS}
    hit = [b for b in found if in_view(b, view)]
    # work to do first (soonest due first), then paid and cancelled, newest first
    todo = sorted((b for b in hit if b.get("status") in ("waiting", "open")), key=lambda b: (str(b.get("due_date") or "9999"), str(b.get("bill_date"))))
    done = sorted((b for b in hit if b.get("status") not in ("waiting", "open")), key=lambda b: str(b.get("bill_date")), reverse=True)
    hit = todo + done
    limit, offset = max(1, min(int(limit), 100)), max(0, int(offset))
    return {"items": [_public(b, sup, pos, t) for b in hit[offset:offset + limit]], "total": len(hit), "counts": counts, "stats": stats}


def options(db, org_ctx: dict) -> dict:
    """Suppliers and purchase orders to choose from when recording a bill."""
    org_id = org_ctx["org_id"]
    _, c = _caps(db, org_ctx)
    _view_guard(c)
    suppliers = exp._fetch_all(lambda: db.table("suppliers").select("id, name, is_active").eq("org_id", org_id).order("name"))
    sup = {s["id"]: s.get("name") for s in suppliers}
    orders = []
    if c["bills_record"]:
        rows = _rows(db.table("purchase_orders").select("id, number, supplier_id, status, created_at").eq("org_id", org_id)
                     .order("created_at", desc=True).limit(200).execute())
        orders = [{"id": o["id"], "number": o.get("number"), "supplier_id": o.get("supplier_id"), "supplier_name": sup.get(o.get("supplier_id"))}
                  for o in rows if o.get("status") not in ("draft", "cancelled")]
    return {"suppliers": [{"id": s["id"], "name": s.get("name")} for s in suppliers if s.get("is_active") is not False], "orders": orders}


def _get(db, org_id: str, bill_id: str) -> dict:
    rows = _rows(db.table("supplier_bills").select("*").eq("org_id", org_id).eq("id", str(bill_id)).limit(1).execute())
    if not rows:
        raise exp._err("Bill not found.", None, "NOT_FOUND", 404)
    return rows[0]


def _detail(db, org_ctx: dict, b: dict, c: dict) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    sup, pos = _names(db, org_id)
    pays = _payments(db, org_id, bill_id=b["id"])
    names = inv.staff_names(db, org_id, [b.get("created_by"), b.get("decided_by"), b.get("cancelled_by")] + [p.get("paid_by") for p in pays])
    out = _public(b, sup, pos, inv.today().isoformat())
    steps = [{"what": "Recorded", "by": names.get(b.get("created_by")), "at": b.get("created_at")}]
    if b.get("decided_at"):
        steps.append({"what": "Rejected" if b.get("status") == "rejected" else "Approved", "by": names.get(b.get("decided_by")),
                      "at": b.get("decided_at"), "reason": b.get("decision_reason")})
    if b.get("cancelled_at"):
        steps.append({"what": "Cancelled", "by": names.get(b.get("cancelled_by")), "at": b.get("cancelled_at"), "reason": b.get("cancel_reason")})
    mine = b.get("created_by") == me and not c["approve_own"]
    s = b.get("status")
    nothing_paid = inv._money(b.get("paid_total")) == 0
    return {**out, "note": b.get("note") or b.get("paid_note"), "steps": steps,
            "photo_url": exp._signed(db, b["photo_path"]) if b.get("photo_path") else None,
            "payments": [{"id": p["id"], "amount": float(inv._money(p.get("amount"))), "paid_from": p.get("paid_from"),
                          "paid_from_label": exp.PAID_FROM_LABEL.get(p.get("paid_from")), "paid_on": str(p.get("paid_on"))[:10],
                          "note": p.get("note"), "by": names.get(p.get("paid_by")), "cancelled": bool(p.get("cancelled_at")),
                          "cancel_reason": p.get("cancel_reason"),
                          "can_cancel": not p.get("cancelled_at") and c["approve"]} for p in pays],
            "can": {"approve": s == "waiting" and c["approve"] and not mine, "own_waiting": s == "waiting" and c["approve"] and mine,
                    "pay": s == "open" and c["bills_pay"],
                    "cancel": s in ("waiting", "open") and nothing_paid and (c["approve"] or c["bills_pay"] or (mine and s == "waiting"))}}


def get_bill(db, org_ctx: dict, bill_id: str) -> dict:
    _, c = _caps(db, org_ctx)
    _view_guard(c)
    return _detail(db, org_ctx, _get(db, org_ctx["org_id"], bill_id), c)


def _supplier(db, org_ctx: dict, data: dict) -> str:
    org_id = org_ctx["org_id"]
    sid = data.get("supplier_id")
    if sid:
        if not _rows(db.table("suppliers").select("id").eq("org_id", org_id).eq("id", str(sid)).limit(1).execute()):
            raise exp._err("Supplier not found.", "supplier_id", "NOT_FOUND", 404)
        return str(sid)
    name = exp._text(data.get("new_supplier_name"), 120, "new_supplier_name")
    if not name:
        raise exp._err("Choose the supplier.", "supplier_id")
    for s in exp._fetch_all(lambda: db.table("suppliers").select("id, name").eq("org_id", org_id).order("name")):
        if (s.get("name") or "").strip().lower() == name.lower():
            return s["id"]
    new_id = str(uuid4())
    db.table("suppliers").insert({"id": new_id, "org_id": org_id, "name": name, "is_active": True}).execute()
    return new_id


def create(db, org_ctx: dict, data: dict) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    settings, c = _caps(db, org_ctx)
    if not c["bills_record"]:
        raise exp._forbidden("You can't record supplier bills.")
    amount = exp._amount(data.get("amount"), "amount")
    bill_date = _day(data.get("bill_date"), "bill_date") or inv.today().isoformat()
    if bill_date > inv.today().isoformat():
        raise exp._err("The bill date can't be in the future.", "bill_date")
    due = _day(data.get("due_date"), "due_date")
    if due and due < bill_date:
        raise exp._err("The due date is before the bill date.", "due_date")

    po_id = data.get("po_id")
    if po_id:
        po = _rows(db.table("purchase_orders").select("id, supplier_id").eq("org_id", org_id).eq("id", str(po_id)).limit(1).execute())
        if not po:
            raise exp._err("Purchase order not found.", "po_id", "NOT_FOUND", 404)
        if data.get("supplier_id") and str(data["supplier_id"]) != str(po[0]["supplier_id"]):
            raise exp._err("That order is from a different supplier.", "supplier_id")
        data = {**data, "supplier_id": po[0]["supplier_id"]}

    is_stock = bool(data.get("is_stock"))
    category = None
    if not is_stock:
        category = next((x for x in exp.list_categories(db, org_id) if x["id"] == str(data.get("category_id")) and x["is_active"]), None)
        if not category:
            raise exp._err("Say what the bill is for.", "category_id")
    department = exp._text(data.get("department"), 60, "department") or (category or {}).get("department")
    if not department:
        raise exp._err("Choose a department.", "department")
    photo = exp._own_path(org_ctx, data.get("photo_path"))
    supplier_id = _supplier(db, org_ctx, data)
    number = exp._text(data.get("bill_number"), 60, "bill_number")

    if not data.get("confirm_duplicate"):
        for b in _rows(db.table("supplier_bills").select("id, bill_number, amount, status, bill_date").eq("org_id", org_id)
                       .eq("supplier_id", supplier_id).in_("status", ["waiting", "open", "paid"]).execute()):
            same_no = number and (b.get("bill_number") or "").strip().lower() == number.lower()
            same_amt = not number and inv._money(b.get("amount")) == amount and str(b.get("bill_date"))[:10] == bill_date
            if same_no or same_amt:
                raise exp._err(f"This looks like a bill already recorded: {exp.naira(b.get('amount'))} on {str(b.get('bill_date'))[:10]}.",
                               None, "DUPLICATE", 409)

    needs = bool(settings["approval_on"] and settings["bill_approval_on"]) and amount > inv._money(settings["approval_above"])
    row = {"id": str(uuid4()), "org_id": org_id, "supplier_id": supplier_id, "po_id": str(po_id) if po_id else None,
           "bill_number": number, "amount": float(amount), "paid_total": 0, "bill_date": bill_date, "due_date": due,
           "is_stock": is_stock, "category_id": category["id"] if category else None,
           "category_name": STOCK_LABEL if is_stock else category["name"], "department": department,
           "status": "waiting" if needs else "open", "needed_approval": needs, "photo_path": photo,
           "note": exp._text(data.get("note"), 500, "note"), "created_by": me, "created_at": inv._now_iso()}
    db.table("supplier_bills").insert(row).execute()
    exp._audit(db, org_id, me, "bill.recorded", row["id"], {"amount": row["amount"], "status": row["status"]})
    return _detail(db, org_ctx, row, c)


def _change(db, org_id: str, b: dict, patch: dict) -> dict:
    """Write only if nobody else moved the bill on in the meantime."""
    res = db.table("supplier_bills").update(patch).eq("org_id", org_id).eq("id", b["id"]).eq("status", b["status"]) \
        .eq("paid_total", 0 if b.get("paid_total") is None else b["paid_total"]).execute()
    if not _rows(res):
        raise exp._err("Someone else just changed this bill. Refresh and try again.", None, "CONFLICT", 409)
    return {**b, **patch}


def decide(db, org_ctx: dict, bill_id: str, approve: bool, reason: str = "") -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    _, c = _caps(db, org_ctx)
    if not c["approve"]:
        raise exp._forbidden("You can't approve bills.")
    b = _get(db, org_id, bill_id)
    if b.get("created_by") == me and not c["approve_own"]:
        raise exp._forbidden("You can't approve or reject a bill you recorded.")
    if b.get("status") != "waiting":
        raise exp._err("This bill is no longer waiting for approval.", None, "INVALID_TRANSITION", 409)
    why = exp._text(reason, 300, "reason", None if approve else "Say why you are rejecting it.")
    b = _change(db, org_id, b, {"status": "open" if approve else "rejected", "decided_by": me, "decided_at": inv._now_iso(),
                                "decision_reason": why})
    exp._audit(db, org_id, me, "bill.approved" if approve else "bill.rejected", b["id"], {"reason": why})
    return _detail(db, org_ctx, b, c)


def pay(db, org_ctx: dict, bill_id: str, data: dict) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    settings, c = _caps(db, org_ctx)
    if not c["bills_pay"]:
        raise exp._forbidden("You can't record bill payments.")
    b = _get(db, org_id, bill_id)
    if b.get("status") == "waiting":
        raise exp._err("This bill must be approved before it is paid.", None, "INVALID_TRANSITION", 409)
    if b.get("status") != "open":
        raise exp._err("This bill has nothing left to pay.", None, "INVALID_TRANSITION", 409)
    amount = exp._amount(data.get("amount"), "amount")
    left = _owed(b)
    if amount > left:
        raise exp._err(f"Only {exp.naira(left)} is still owed.", "amount")
    paid_from = data.get("paid_from")
    if paid_from not in PAID_FROM or (paid_from == "till_cash" and not settings["till_cash_on"]) \
            or (paid_from == "petty_cash" and not settings["petty_cash_on"]):
        raise exp._err("Choose where it was paid from.", "paid_from")
    paid_on = _day(data.get("paid_on"), "paid_on") or inv.today().isoformat()
    if paid_on > inv.today().isoformat() or paid_on < (inv.today() - timedelta(days=90)).isoformat():
        raise exp._err("The payment date must be within the last three months.", "paid_on")
    region = exp._text(data.get("region"), 255, "region") or ""
    exp._guard_till(db, org_id, paid_from, paid_on, region, "paid_on")

    before = dict(b)
    total = inv._money(b.get("paid_total")) + amount
    done = total >= inv._money(b.get("amount"))
    after = _change(db, org_id, b, {"paid_total": float(total), **({"status": "paid", "paid_at": paid_on} if done else {})})
    row = {"id": str(uuid4()), "org_id": org_id, "bill_id": b["id"], "amount": float(amount), "paid_from": paid_from,
           "paid_on": paid_on, "note": exp._text(data.get("note"), 300, "note"), "region": region, "paid_by": me, "created_at": inv._now_iso()}
    try:
        db.table("supplier_bill_payments").insert(row).execute()
    except Exception:   # the payment was not saved: put the bill back as it was
        db.table("supplier_bills").update({"paid_total": before.get("paid_total") or 0, "status": before["status"], "paid_at": None}) \
            .eq("org_id", org_id).eq("id", b["id"]).execute()
        raise
    exp._audit(db, org_id, me, "bill.paid", b["id"], {"amount": row["amount"], "paid_from": paid_from, "paid_on": paid_on})
    return _detail(db, org_ctx, after, c)


def cancel_payment(db, org_ctx: dict, payment_id: str, reason: str) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    _, c = _caps(db, org_ctx)
    if not c["approve"]:
        raise exp._forbidden("Ask someone who approves expenses to cancel a payment.")
    rows = _rows(db.table("supplier_bill_payments").select("*").eq("org_id", org_id).eq("id", str(payment_id)).limit(1).execute())
    if not rows:
        raise exp._err("Payment not found.", None, "NOT_FOUND", 404)
    p = rows[0]
    if p.get("cancelled_at"):
        raise exp._err("That payment is already cancelled.", None, "INVALID_TRANSITION", 409)
    why = exp._text(reason, 300, "reason", "Say why you are cancelling it.")
    exp._guard_till(db, org_id, p.get("paid_from"), p.get("paid_on"), p.get("region") or "", "reason")
    b = _get(db, org_id, p["bill_id"])
    total = max(Decimal("0"), inv._money(b.get("paid_total")) - inv._money(p.get("amount")))
    b = _change(db, org_id, b, {"paid_total": float(total), "status": "open", "paid_at": None})
    db.table("supplier_bill_payments").update({"cancelled_by": me, "cancelled_at": inv._now_iso(), "cancel_reason": why}) \
        .eq("org_id", org_id).eq("id", p["id"]).execute()
    exp._audit(db, org_id, me, "bill.payment_cancelled", b["id"], {"amount": float(inv._money(p.get("amount"))), "reason": why})
    return _detail(db, org_ctx, b, c)


def cancel(db, org_ctx: dict, bill_id: str, reason: str) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    _, c = _caps(db, org_ctx)
    _view_guard(c)
    b = _get(db, org_id, bill_id)
    if b.get("status") not in ("waiting", "open"):
        raise exp._err("This bill can't be cancelled any more.", None, "INVALID_TRANSITION", 409)
    if inv._money(b.get("paid_total")) > 0:
        raise exp._err("Something has been paid on this bill. Cancel the payment first.", None, "INVALID_TRANSITION", 409)
    if not (c["approve"] or c["bills_pay"] or (b.get("created_by") == me and b.get("status") == "waiting")):
        raise exp._forbidden("Ask a manager to cancel this bill.")
    why = exp._text(reason, 300, "reason", "Say why you are cancelling it.")
    b = _change(db, org_id, b, {"status": "void", "cancelled_by": me, "cancelled_at": inv._now_iso(), "cancel_reason": why})
    exp._audit(db, org_id, me, "bill.cancelled", b["id"], {"reason": why})
    return _detail(db, org_ctx, b, c)


def till_payments(db, org_id: str, day: str, region: str = "") -> list:
    """Bill payments made out of the till on one day, for end of day."""
    q = db.table("supplier_bill_payments").select("*").eq("org_id", org_id).eq("paid_from", "till_cash").eq("paid_on", day)
    if region:
        q = q.eq("region", region)
    rows = [p for p in _rows(q.order("created_at").limit(1000).execute()) if not p.get("cancelled_at")]
    if not rows:
        return []
    names = inv.staff_names(db, org_id, [p.get("paid_by") for p in rows])
    what = labels(db, org_id, [p["bill_id"] for p in rows])
    return [{"id": p["id"], "code": "Bill", "what": what.get(p["bill_id"], "Supplier bill"), "paid_to": None,
             "who": names.get(p.get("paid_by")), "amount": float(inv._money(p.get("amount"))), "waiting": False} for p in rows]


def remind(db, today: Optional[date] = None) -> dict:
    """Daily: tell the owner (and managers) about bills coming due. Each bill is mentioned once."""
    today = today or inv.today()
    bills = exp._fetch_all(lambda: db.table("supplier_bills").select("id, org_id, supplier_id, amount, paid_total, due_date, reminded_on, status")
                           .eq("status", "open").lte("due_date", (today + timedelta(days=30)).isoformat()).order("due_date"))
    by_org: dict = {}
    for b in bills:
        if not b.get("reminded_on") and b.get("due_date"):
            by_org.setdefault(b["org_id"], []).append(b)
    sent = 0
    for org_id, rows in by_org.items():
        try:
            settings = exp.get_settings(db, org_id)
            edge = (today + timedelta(days=int(settings["bill_remind_days"]))).isoformat()
            due = [b for b in rows if str(b["due_date"])[:10] <= edge]
            if not due:
                continue
            who = ("owner",) if settings["bill_remind_to"] == "owner" else ("owner", "ops_manager")
            users = []
            for u in _rows(db.table("users").select("id, roles(template)").eq("org_id", org_id).execute()):
                role = u.get("roles") or {}
                role = role[0] if isinstance(role, list) and role else role
                if (role or {}).get("template") in who:
                    users.append(u["id"])
            owed = sum((inv._money(b.get("amount")) - inv._money(b.get("paid_total")) for b in due), Decimal("0"))
            title = f"{len(due)} supplier bill{'s' if len(due) != 1 else ''} due soon"
            for uid in users:
                db.table("notifications").insert({"org_id": org_id, "user_id": uid, "type": "bill_due", "title": title,
                                                  "body": f"{exp.naira(owed)} is due or overdue. See Accounts, then Bills.",
                                                  "resource_type": "supplier_bill", "resource_id": due[0]["id"]}).execute()
                sent += 1
            for b in due:
                db.table("supplier_bills").update({"reminded_on": today.isoformat()}).eq("org_id", org_id).eq("id", b["id"]).execute()
        except Exception as exc:   # S14: one business never stops the others
            logger.warning("bill reminder failed org=%s: %s", org_id, exc)
    return {"sent": sent}


# ───────────────────────────── paid bills in the Expenses list (PAIDBILL-1) ─────────────────────────────

def _live_payments(db, org_id: str, since: Optional[str] = None) -> list:
    def build():
        q = db.table("supplier_bill_payments").select("*").eq("org_id", org_id)
        if since:
            q = q.gte("paid_on", since)
        return q.order("created_at")
    return [p for p in exp._fetch_all(build) if not p.get("cancelled_at")]


def _bills_by_id(db, org_id: str, ids: list) -> dict:
    out: dict = {}
    ids = sorted({str(i) for i in ids})
    for n in range(0, len(ids), 100):
        for b in _rows(db.table("supplier_bills").select("*").eq("org_id", org_id).in_("id", ids[n:n + 100]).execute()):
            out[b["id"]] = b
    return out


def expense_rows(db, org_id: str, since: Optional[str] = None) -> list:
    """Each payment on a bill that is not a stock purchase, shaped like an expense row for the Expenses list. Read only: the payment
    stays on the bill, so nothing is counted twice and the till and petty cash are taken off once. Cancelled payments are left out.
    since: only payments made on or after this day (the list never needs older ones for a month view)."""
    pays = _live_payments(db, org_id, since)
    if not pays:
        return []
    bills = _bills_by_id(db, org_id, [p["bill_id"] for p in pays])
    sup, _ = _names(db, org_id)
    names = inv.staff_names(db, org_id, [p.get("paid_by") for p in pays])
    out = []
    for p in pays:
        b = bills.get(p["bill_id"])
        if not b or b.get("is_stock"):                   # a stock purchase is a cost when the stock is used or sold, not an expense
            continue
        out.append({"id": f"bill:{p['id']}", "kind": "bill", "bill_id": b["id"], "payment_id": p["id"], "code": b.get("bill_number") or "Bill",
                    "spent_on": str(p.get("paid_on"))[:10], "description": sup.get(b.get("supplier_id")) or "Supplier bill",
                    "paid_to": b.get("bill_number"), "amount": float(inv._money(p.get("amount"))), "category_id": b.get("category_id"),
                    "category": b.get("category_name"), "department": b.get("department"), "paid_from": p.get("paid_from"),
                    "paid_from_label": exp.PAID_FROM_LABEL.get(p.get("paid_from"), "Not paid yet"), "state": "paid",
                    "has_receipt": bool(b.get("photo_path")), "region": p.get("region") or "", "by": names.get(p.get("paid_by")), "recorded_by": p.get("paid_by")})
    return out


def recent_payments(db, org_id: str, first: str, last: str) -> list:
    """[{amount, name, day}] for payments in a few days, so a new expense can be checked against money already paid on a bill."""
    pays = [p for p in _live_payments(db, org_id, first) if str(p.get("paid_on"))[:10] <= last]
    if not pays:
        return []
    bills = _bills_by_id(db, org_id, [p["bill_id"] for p in pays])
    sup, _ = _names(db, org_id)
    return [{"amount": inv._money(p.get("amount")), "day": str(p.get("paid_on"))[:10],
             "name": (sup.get((bills.get(p["bill_id"]) or {}).get("supplier_id")) or "").strip()} for p in pays]
