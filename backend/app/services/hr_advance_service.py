"""
app/services/hr_advance_service.py
----------------------------------
HR-4: salary advances. Money in naira.

Staff ask; ONLY the owner, an operations manager or an admin sees other people's advances, approves, pays out and
records repayments (department heads and "Manage HR" people don't). Nobody approves their own except the owner.

An advance is not an expense: paying it writes a cash movement (kind "advance") so till and petty cash come out
right, and cash paid back writes "advance_back". Repayment is a plan of salary months; each is ticked as taken from
salary, paid in cash, or skipped (which adds a month at the end). Nothing is deleted.
S1: org_id only ever comes from the signed-in user.
"""
from __future__ import annotations

import io
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_DOWN, Decimal
from typing import Optional

from app.services import cash_service as cash
from app.services import expense_service as exp
from app.services import hr_service as hr
from app.services import hr_time_service as ht
from app.services import invoice_service as inv

INTO = ("till_cash", "petty_cash", "bank")
INTO_LABEL = {"till_cash": "Till cash", "petty_cash": "Petty cash box", "bank": "Bank"}
VIEWS = {"owing": ("paid",), "waiting": ("waiting",), "to_pay": ("approved",), "finished": ("finished",), "declined": ("declined",)}
MONTH_NAMES = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")


def is_boss(org: dict) -> bool:
    return hr._template(org) in ("owner", "ops_manager") or hr._perms(org).get("is_admin") is True


def _boss(org: dict) -> str:
    if not is_boss(org):
        raise hr._err("Only the owner or a manager can do this.", None, "FORBIDDEN", 403)
    return org["org_id"]


def _m(v) -> Decimal:
    return inv._money(v)


def _next_month(ym: str) -> str:
    y, m = int(ym[:4]), int(ym[5:7])
    return f"{y + (m == 12):04d}-{m % 12 + 1:02d}"


def _plan(amount: Decimal, months: int, first: str) -> list:
    """Equal whole-naira instalments; the last one takes what is left over."""
    each = (amount / months).quantize(Decimal("1"), rounding=ROUND_DOWN)
    if each <= 0:
        each, months = amount, 1
    out, ym = [], first
    for i in range(months):
        value = each if i < months - 1 else amount - each * (months - 1)
        out.append({"month": ym, "amount": float(value), "state": "due"})
        ym = _next_month(ym)
    return out


def _first_month(value: Optional[str]) -> str:
    today = inv.today()
    this = f"{today.year:04d}-{today.month:02d}"
    ym = (value or this)[:7]
    allowed = [this, _next_month(this), _next_month(_next_month(this))]
    if ym not in allowed:
        raise hr._err("Choose one of the next three salary months.", "first_month")
    return ym


def _left(a: dict) -> Decimal:
    return _m(a.get("amount")) - _m(a.get("paid_back"))


def _next_due(a: dict) -> Optional[dict]:
    return next((e for e in a.get("plan") or [] if e.get("state") == "due"), None)


def _one(db, org_id: str, advance_id: str) -> dict:
    rows = hr._rows(db.table("hr_advances").select("*").eq("org_id", org_id).eq("id", advance_id).limit(1).execute())
    if not rows:
        raise hr._err("That advance was not found.", None, "NOT_FOUND", 404)
    return rows[0]


def _all(db, org_id: str, **eq) -> list:
    def make():
        q = db.table("hr_advances").select("*").eq("org_id", org_id)
        for k, v in eq.items():
            q = q.eq(k, v)
        return q.order("id")
    out, start = [], 0
    while True:
        page = hr._rows(make().range(start, start + 999).execute())
        out += page
        if len(page) < 1000:
            return out
        start += 1000


def _change(db, a: dict, patch: dict) -> dict:
    """Only if nobody else changed it since it was read - two taps can't pay or count the same money twice."""
    patch = {**patch, "updated_at": datetime.now(timezone.utc).isoformat()}
    done = hr._rows(db.table("hr_advances").update(patch).eq("id", a["id"]).eq("org_id", a["org_id"])
                    .eq("updated_at", a["updated_at"]).execute())
    if not done:
        raise hr._err("This advance was just changed by someone else. Look again.", None, "CONFLICT", 409)
    return {**a, **patch}


def _my_name(db, org: dict) -> str:
    return next((u.get("full_name") for u in hr._users(db, org["org_id"]) if u["id"] == org.get("id")), None) or "Manager"


def _view(a: dict) -> dict:
    """What a screen is told (the plan is trimmed of what undo needs)."""
    due = _next_due(a)
    left = _left(a) if a["status"] in ("paid", "finished") else Decimal("0")
    return {"id": a["id"], "staff_id": a["staff_id"], "amount": float(_m(a["amount"])), "months": a["months"],
            "first_month": str(a["first_month"])[:7], "reason": a.get("reason"), "status": a["status"],
            "paid_back": float(_m(a.get("paid_back"))), "left": float(left),
            "plan": [{k: v for k, v in e.items() if k not in ("before", "ref", "move_id", "seq")} for e in a.get("plan") or []],
            "asked_name": a.get("asked_name"), "asked_on": str(a.get("asked_at"))[:10], "decided_name": a.get("decided_name"),
            "decide_note": a.get("decide_note"), "paid_from": a.get("paid_from"), "paid_on": str(a["paid_on"])[:10] if a.get("paid_on") else None,
            "next": {k: due[k] for k in ("month", "amount", "state")} if due else None, "skipped": sum(1 for e in a.get("plan") or [] if e.get("state") == "skipped")}


def _admins(db, org_id: str, but: Optional[str]) -> list:
    return [u["id"] for u in hr._users(db, org_id)
            if u.get("is_active") and not u.get("is_system_user") and u["id"] != but and is_boss({"roles": u.get("roles")})]


# ───────────────────────────── staff ─────────────────────────────

def mine(db, org: dict) -> dict:
    ctx = ht._context(db, org)
    s = ctx["me"]
    if not s:
        return {"staff": None}
    rows = sorted(_all(db, ctx["org_id"], staff_id=s["id"]), key=lambda a: str(a.get("asked_at")), reverse=True)
    return {"staff": {"id": s["id"], "name": s["full_name"]}, "can_ask": s.get("status") == "active",
            "owed": float(sum((_left(a) for a in rows if a["status"] == "paid"), Decimal("0"))),
            "items": [_view(a) for a in rows if a["status"] != "cancelled"][:30]}


def ask(db, org: dict, data: dict) -> dict:
    ctx = ht._context(db, org)
    org_id = ctx["org_id"]
    for_id = data.get("staff_id")
    if for_id and not (ctx["me"] and ctx["me"]["id"] == for_id):
        _boss(org)
        s = hr._one_staff(db, org_id, for_id)
    else:
        s = ctx["me"]
    if not s or s.get("status") != "active":
        raise hr._err("There is no working staff record for this advance.", None, "FORBIDDEN", 403)
    amount = _m(data.get("amount"))
    if amount < 1 or amount > Decimal("100000000"):
        raise hr._err("Enter the amount in naira.", "amount")
    reason = " ".join(str(data.get("reason") or "").split())[:300]
    if not reason:
        raise hr._err("Say what the advance is for.", "reason")
    months = int(data.get("months") or 1)
    if not 1 <= months <= 6:
        raise hr._err("Choose 1 to 6 months.", "months")
    first = _first_month(data.get("first_month"))
    if any(a["status"] == "waiting" for a in _all(db, org_id, staff_id=s["id"])):
        raise hr._err("There is already a request waiting for an answer.", None, "CONFLICT", 409)
    now = datetime.now(timezone.utc).isoformat()
    mine_ = bool(ctx["me"] and s["id"] == ctx["me"]["id"])
    row = {"id": str(uuid.uuid4()), "org_id": org_id, "staff_id": s["id"], "amount": float(amount), "months": months,
           "first_month": f"{first}-01", "reason": reason, "status": "waiting", "plan": _plan(amount, months, first), "paid_back": 0,
           "asked_name": s["full_name"] if mine_ else _my_name(db, org), "asked_at": now, "updated_at": now}
    db.table("hr_advances").insert(row).execute()
    hr._audit(db, org_id, org.get("id"), "hr.advance_asked", row["id"], {"amount": float(amount), "staff_id": s["id"]})
    ht._tell(db, org_id, _admins(db, org_id, org.get("id")), f"{s['full_name']} asks for a salary advance",
             f"{exp.naira(amount)} over {months} month{'s' if months > 1 else ''}", "hr_advance", row["id"])
    return {"id": row["id"]}


def cancel(db, org: dict, advance_id: str) -> dict:
    ctx = ht._context(db, org)
    a = _one(db, ctx["org_id"], advance_id)
    own = bool(ctx["me"] and a["staff_id"] == ctx["me"]["id"])
    if not (is_boss(org) or (own and a["status"] == "waiting")):
        raise hr._err("You can't cancel this advance.", None, "FORBIDDEN", 403)
    if a["status"] not in ("waiting", "approved"):
        raise hr._err("This one can't be cancelled any more.", None, "CONFLICT", 409)
    _change(db, a, {"status": "cancelled"})
    hr._audit(db, ctx["org_id"], org.get("id"), "hr.advance_cancelled", advance_id)
    return {"done": True}


# ───────────────────────────── owner and managers ─────────────────────────────

def decide(db, org: dict, advance_id: str, data: dict) -> dict:
    org_id = _boss(org)
    a = _one(db, org_id, advance_id)
    s = hr._one_staff(db, org_id, a["staff_id"])
    if s.get("user_id") == org.get("id") and hr._template(org) != "owner":
        raise hr._err("Someone else has to decide your own advance.", None, "FORBIDDEN", 403)
    if a["status"] != "waiting":
        raise hr._err("This one has already been decided.", None, "CONFLICT", 409)
    note = " ".join(str(data.get("note") or "").split())[:300] or None
    patch = {"decided_name": _my_name(db, org), "decided_at": datetime.now(timezone.utc).isoformat(), "decide_note": note}
    if data.get("approve"):
        if s.get("status") != "active":
            raise hr._err("This person is no longer working.", None, "CONFLICT", 409)
        amount = _m(data.get("amount") or a["amount"])
        if amount < 1 or amount > Decimal("100000000"):
            raise hr._err("Enter the amount in naira.", "amount")
        months = int(data.get("months") or a["months"])
        if not 1 <= months <= 6:
            raise hr._err("Choose 1 to 6 months.", "months")
        first = _first_month(data.get("first_month") or max(str(a["first_month"])[:7], f"{inv.today():%Y-%m}"))
        patch.update(status="approved", amount=float(amount), months=months, first_month=f"{first}-01", plan=_plan(amount, months, first))
    else:
        if not note:
            raise hr._err("Say why you are declining it. They will see this.", "note")
        patch.update(status="declined")
    _change(db, a, patch)
    hr._audit(db, org_id, org.get("id"), f"hr.advance_{patch['status']}", advance_id, {"amount": patch.get("amount", float(_m(a["amount"])))})
    word = "approved" if data.get("approve") else "declined"
    ht._tell(db, org_id, [s.get("user_id")], f"Your salary advance was {word}",
             note or f"{exp.naira(_m(patch.get('amount', a['amount'])))}", "hr_advance", advance_id)
    return {"status": patch["status"]}


def _cash_day(value) -> date:
    return cash._day(value, "on")


def _check_cash(db, org_id: str, into: str, on: date, amount: Decimal, going_out: bool) -> None:
    if into not in INTO:
        raise hr._err("Choose till cash, petty cash or bank.", "paid_from")
    settings = exp.get_settings(db, org_id)
    if into == "till_cash" and not settings["till_cash_on"]:
        raise hr._err("Paying from the till is switched off in Accounts settings.", "paid_from")
    if into == "petty_cash":
        if not settings["petty_cash_on"]:
            raise hr._err("The petty cash box is switched off in Accounts settings.", "paid_from")
        have = cash.balance(db, org_id)
        if going_out and amount > have:
            raise hr._err(f"The petty cash box should only have {exp.naira(have)}.", "paid_from")
    exp._guard_till(db, org_id, into, on.isoformat(), "", "on")


def _move(db, org: dict, kind: str, into: str, on: date, amount: Decimal, name: str) -> Optional[str]:
    """Bank transfers don't touch the till or the box, so they need no cash movement."""
    if into == "bank":
        return None
    return cash._insert(db, org, {"kind": kind, "amount": float(amount), "source": into, "entry_on": on.isoformat(),
                                  "note": name, "done_by": org.get("id")})["id"]


def pay(db, org: dict, advance_id: str, data: dict) -> dict:
    org_id = _boss(org)
    a = _one(db, org_id, advance_id)
    s = hr._one_staff(db, org_id, a["staff_id"])
    if a["status"] != "approved":
        raise hr._err("Only an approved advance can be paid.", None, "CONFLICT", 409)
    if s.get("user_id") == org.get("id") and hr._template(org) != "owner":
        raise hr._err("Someone else has to pay out your own advance.", None, "FORBIDDEN", 403)
    into, on, amount = data.get("paid_from"), _cash_day(data.get("on")), _m(a["amount"])
    _check_cash(db, org_id, into, on, amount, going_out=True)
    claimed = _change(db, a, {"status": "paid", "paid_from": into, "paid_on": on.isoformat(), "paid_name": _my_name(db, org)})
    try:
        move = _move(db, org, "advance", into, on, amount, s["full_name"])
    except Exception:
        _change(db, claimed, {"status": "approved", "paid_from": None, "paid_on": None, "paid_name": None})
        raise
    if move:
        _change(db, claimed, {"move_id": move})
    hr._audit(db, org_id, org.get("id"), "hr.advance_paid", advance_id, {"amount": float(amount), "from": into})
    ht._tell(db, org_id, [s.get("user_id")], "Your salary advance was paid", exp.naira(amount), "hr_advance", advance_id)
    return {"status": "paid"}


def _cancel_move(db, org: dict, move_id: Optional[str], why: str) -> None:
    if not move_id:
        return
    rows = hr._rows(db.table("cash_moves").select("*").eq("org_id", org["org_id"]).eq("id", move_id).limit(1).execute())
    if rows and not rows[0].get("cancelled_at"):
        m = rows[0]
        exp._guard_till(db, org["org_id"], m.get("source"), m.get("entry_on"), m.get("region") or "", "reason")
        db.table("cash_moves").update({"cancelled_by": org.get("id"), "cancelled_at": inv._now_iso(), "cancel_reason": why}) \
            .eq("org_id", org["org_id"]).eq("id", move_id).execute()


def _check_move_open(db, org: dict, move_id: Optional[str]) -> None:
    if move_id:
        rows = hr._rows(db.table("cash_moves").select("*").eq("org_id", org["org_id"]).eq("id", move_id).limit(1).execute())
        if rows:
            exp._guard_till(db, org["org_id"], rows[0].get("source"), rows[0].get("entry_on"), rows[0].get("region") or "", "reason")


def unpay(db, org: dict, advance_id: str) -> dict:
    """Marked paid by mistake: only before anything has been paid back."""
    org_id = _boss(org)
    a = _one(db, org_id, advance_id)
    if a["status"] != "paid" or any(e.get("state") != "due" for e in a.get("plan") or []):
        raise hr._err("This can only be undone before any repayment.", None, "CONFLICT", 409)
    _check_move_open(db, org, a.get("move_id"))
    _change(db, a, {"status": "approved", "paid_from": None, "paid_on": None, "paid_name": None, "move_id": None})
    _cancel_move(db, org, a.get("move_id"), "Advance marked paid by mistake")
    hr._audit(db, org_id, org.get("id"), "hr.advance_unpaid", advance_id)
    return {"status": "approved"}


def repay(db, org: dict, advance_id: str, data: dict) -> dict:
    org_id = _boss(org)
    a = _one(db, org_id, advance_id)
    s = hr._one_staff(db, org_id, a["staff_id"])
    if a["status"] != "paid":
        raise hr._err("Nothing is owed on this advance.", None, "CONFLICT", 409)
    if s.get("user_id") == org.get("id") and hr._template(org) != "owner":
        raise hr._err("Someone else has to record your own repayment.", None, "FORBIDDEN", 403)
    how = data.get("how")
    plan = [dict(e) for e in a.get("plan") or []]
    i = next((n for n, e in enumerate(plan) if e.get("state") == "due"), None)
    if i is None:
        raise hr._err("Nothing is owed on this advance.", None, "CONFLICT", 409)
    stamp = {"on": inv.today().isoformat(), "by": _my_name(db, org), "ref": uuid.uuid4().hex[:10],
             "seq": 1 + max((e.get("seq", 0) for e in a.get("plan") or []), default=0),
             "before": [dict(e) for e in a.get("plan") or []]}
    note = " ".join(str(data.get("note") or "").split())[:200]
    paid = _m(a.get("paid_back"))
    move_into = None
    if how == "skip":
        if not note:
            raise hr._err("Say why this month is skipped.", "note")
        month = plan[i]
        plan.append({"month": _next_month(plan[-1]["month"]), "amount": month["amount"], "state": "due"})
        plan[i] = {**month, "state": "skipped", "note": note, **stamp}
    elif how == "salary":
        value = _m(plan[i]["amount"])
        plan[i] = {**plan[i], "state": "salary", **stamp}
        paid += value
    elif how == "cash":
        value = _m(data.get("amount"))
        if value <= 0 or value > _left(a):
            raise hr._err(f"Enter an amount up to {exp.naira(_left(a))}.", "amount")
        into, on = data.get("into"), _cash_day(data.get("on"))
        _check_cash(db, org_id, into, on, value, going_out=False)
        move_into = (into, on, value)
        month = plan[i]["month"]
        rest = value
        n = i
        while rest > 0 and n < len(plan):            # settle the earliest months first
            if plan[n].get("state") != "due":
                n += 1
                continue
            have = _m(plan[n]["amount"])
            if rest >= have:
                rest -= have
                plan.pop(n)
            else:
                plan[n]["amount"] = float(have - rest)
                rest = Decimal("0")
        plan.insert(i, {"month": month, "amount": float(value), "state": "cash", "into": into, **stamp, "on": on.isoformat()})
        paid += value
    else:
        raise hr._err("Choose what happened.", "how")
    done = paid >= _m(a["amount"])
    claimed = _change(db, a, {"plan": plan, "paid_back": float(paid), "status": "finished" if done else "paid"})
    if move_into:
        try:
            move = _move(db, org, "advance_back", *move_into, s["full_name"])
        except Exception:
            _change(db, claimed, {"plan": a["plan"], "paid_back": a.get("paid_back"), "status": "paid"})
            raise
        if move:
            for e in plan:
                if e.get("ref") == stamp["ref"]:
                    e["move_id"] = move
            _change(db, claimed, {"plan": plan})
    hr._audit(db, org_id, org.get("id"), f"hr.advance_{how}", advance_id, {"paid_back": float(paid)})
    return {"status": "finished" if done else "paid", "left": float(_m(a["amount"]) - paid)}


def undo(db, org: dict, advance_id: str) -> dict:
    """Takes back the last thing recorded against the plan."""
    org_id = _boss(org)
    a = _one(db, org_id, advance_id)
    if a["status"] not in ("paid", "finished"):
        raise hr._err("There is nothing to undo.", None, "CONFLICT", 409)
    done = [e for e in a.get("plan") or [] if e.get("state") != "due" and "before" in e]
    if not done:
        raise hr._err("There is nothing to undo.", None, "CONFLICT", 409)
    last = max(done, key=lambda e: e.get("seq", 0))
    _check_move_open(db, org, last.get("move_id"))
    plan = last["before"]
    paid = sum((_m(e["amount"]) for e in plan if e.get("state") in ("salary", "cash")), Decimal("0"))
    _change(db, a, {"plan": plan, "paid_back": float(paid), "status": "paid"})
    _cancel_move(db, org, last.get("move_id"), "Repayment undone")
    hr._audit(db, org_id, org.get("id"), "hr.advance_undo", advance_id)
    return {"done": True}


def _listing(db, org_id: str, view: str, q: str, department_id: str) -> tuple:
    rows = _all(db, org_id)
    staff = {s["id"]: s for s in hr._staff_rows(db, org_id)}
    q = (q or "").strip().lower()[:60]

    def keep(a):
        s = staff.get(a["staff_id"]) or {}
        return (not q or q in str(s.get("full_name", "")).lower()) and (not department_id or s.get("department_id") == department_id)
    hit = [a for a in rows if keep(a)]
    counts = {k: sum(1 for a in hit if a["status"] in v) for k, v in VIEWS.items()}
    shown = [a for a in hit if a["status"] in VIEWS.get(view, ("paid",))]
    shown.sort(key=lambda a: (str((staff.get(a["staff_id"]) or {}).get("full_name", "")).lower(), str(a.get("asked_at"))))
    return rows, staff, shown, counts


def _with_person(a: dict, staff: dict) -> dict:
    s = staff.get(a["staff_id"]) or {}
    leaving = s.get("status") == "left" or bool(s.get("leaving_on"))
    return {**_view(a), "name": s.get("full_name"), "job_title": s.get("job_title"), "has_login": bool(s.get("user_id")),
            "leaving": leaving, "leaving_on": s.get("leaving_on")}


def listing(db, org: dict, view: str = "owing", q: str = "", department_id: str = "", limit: int = 25, offset: int = 0) -> dict:
    org_id = _boss(org)
    rows, staff, shown, counts = _listing(db, org_id, view, q, department_id)
    this = f"{inv.today():%Y-%m}"
    paid = [a for a in rows if a["status"] == "paid"]
    due = sum((_m(e["amount"]) for a in paid for e in a.get("plan") or [] if e.get("state") == "due" and e["month"] <= this), Decimal("0"))
    stats = {"owed": float(sum((_left(a) for a in paid), Decimal("0"))), "people": len({a["staff_id"] for a in paid}), "due": float(due),
             "waiting": sum(1 for a in rows if a["status"] == "waiting"),
             "waiting_amount": float(sum((_m(a["amount"]) for a in rows if a["status"] == "waiting"), Decimal("0"))),
             "to_pay": sum(1 for a in rows if a["status"] == "approved"),
             "to_pay_amount": float(sum((_m(a["amount"]) for a in rows if a["status"] == "approved"), Decimal("0")))}
    items = []
    for a in shown[offset:offset + limit]:
        item = _with_person(a, staff)
        others = [x for x in rows if x["staff_id"] == a["staff_id"] and x["id"] != a["id"]]
        item["already_owes"] = float(sum((_left(x) for x in others if x["status"] == "paid"), Decimal("0")))
        year_ago = (inv.today() - timedelta(days=365)).isoformat()
        item["advances_year"] = sum(1 for x in others if x["status"] in ("paid", "finished") and str(x.get("paid_on"))[:10] >= year_ago)
        items.append(item)
    return {"items": items, "total": len(shown), "counts": counts, "stats": stats, "month": this,
            "petty_cash_on": bool(exp.get_settings(db, org_id)["petty_cash_on"]), "till_cash_on": bool(exp.get_settings(db, org_id)["till_cash_on"]),
            "petty_balance": float(cash.balance(db, org_id)) if exp.get_settings(db, org_id)["petty_cash_on"] else None}


def export(db, org: dict) -> tuple:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    org_id = _boss(org)
    rows = _all(db, org_id)
    staff = {s["id"]: s for s in hr._staff_rows(db, org_id)}
    safe = lambda v: f"'{v}" if isinstance(v, str) and v[:1] in ("=", "+", "-", "@") else v
    book = Workbook()
    a_ = book.active
    a_.title = "Advances"
    a_.append(["Person", "Asked", "Amount", "Months", "Status", "Paid on", "Paid from", "Paid back", "Left", "What for"])
    b = book.create_sheet("Repayments")
    b.append(["Person", "Advance", "Salary month", "Amount", "What happened", "Recorded on", "By", "Note"])
    words = {"due": "Due", "salary": "Taken from salary", "cash": "Paid in cash", "skipped": "Skipped"}
    for a in sorted(rows, key=lambda a: (str((staff.get(a["staff_id"]) or {}).get("full_name", "")).lower(), str(a.get("asked_at")))):
        if a["status"] == "cancelled":
            continue
        name = safe((staff.get(a["staff_id"]) or {}).get("full_name"))
        v = _view(a)
        a_.append([name, v["asked_on"], v["amount"], v["months"], v["status"].capitalize(), v["paid_on"], INTO_LABEL.get(v["paid_from"]),
                   v["paid_back"], v["left"], safe(v["reason"])])
        if a["status"] in ("paid", "finished"):
            for e in a.get("plan") or []:
                b.append([name, v["amount"], e["month"], e["amount"], words.get(e["state"]), e.get("on"), safe(e.get("by")), safe(e.get("note"))])
    for sheet in (a_, b):
        for c in sheet[1]:
            c.font = Font(bold=True)
        sheet.column_dimensions["A"].width = 28
        sheet.freeze_panes = "A2"
    out = io.BytesIO()
    book.save(out)
    return out.getvalue(), f"salary-advances-{inv.today().isoformat()}.xlsx"


def owed_by(db, org_id: str, staff_id: str) -> float:
    return float(sum((_left(a) for a in _all(db, org_id, staff_id=staff_id) if a["status"] == "paid"), Decimal("0")))


def totals_for_cash(db, org_id: str) -> dict:
    """For the petty cash screen: is there anything to show, and what staff owe."""
    rows = _all(db, org_id)
    return {"any": any(a["status"] in ("paid", "finished") for a in rows),
            "owed": float(sum((_left(a) for a in rows if a["status"] == "paid"), Decimal("0")))}
