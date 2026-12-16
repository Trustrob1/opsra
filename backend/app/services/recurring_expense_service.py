"""
backend/app/services/recurring_expense_service.py
ACCOUNTS-3 - repeating expenses: rent, internet, generator service. A rule says what, how much and how often. On each due day an
expense is made for you, waiting approval, and the managers are told. A due day is never made twice (unique recurring_id + recurring_due).

S1/S2: org_id only from the signed-in user. Money in naira (Decimal) like the rest of Accounts.
"""
from __future__ import annotations

import calendar
import logging
from datetime import date, timedelta
from decimal import Decimal
from typing import Optional
from uuid import uuid4

from app.services import expense_service as exp
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)
REPEATS = ("weekly", "monthly", "yearly")
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
CATCH_UP = 12        # most due days made in one run for a rule that was missed for a while


# ───────────────────────────── dates ─────────────────────────────

def _ordinal(n: int) -> str:
    if 10 <= n % 100 <= 20:
        return f"{n}th"
    return f"{n}{ {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th') }"


def _in_month(year: int, month: int, day: int) -> date:
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))       # 29 to 31 fall on the last day of a short month


def due_on_or_after(rule: dict, d: date) -> date:
    kind = rule["repeats"]
    if kind == "weekly":
        return d + timedelta(days=(int(rule["day_of_week"]) - d.weekday()) % 7)
    if kind == "monthly":
        here = _in_month(d.year, d.month, int(rule["day_of_month"]))
        if here >= d:
            return here
        y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
        return _in_month(y, m, int(rule["day_of_month"]))
    here = _in_month(d.year, int(rule["month_of_year"]), int(rule["day_of_month"]))
    return here if here >= d else _in_month(d.year + 1, int(rule["month_of_year"]), int(rule["day_of_month"]))


def next_after(rule: dict, d: date) -> date:
    return due_on_or_after(rule, d + timedelta(days=1))


def label_of(rule: dict) -> str:
    kind = rule.get("repeats")
    if kind == "weekly":
        return f"Every {WEEKDAYS[int(rule.get('day_of_week') or 0)]}"
    if kind == "monthly":
        return f"Monthly on the {_ordinal(int(rule.get('day_of_month') or 1))}"
    return f"Every {int(rule.get('day_of_month') or 1)} {MONTHS[int(rule.get('month_of_year') or 1) - 1]}"


# ───────────────────────────── who may do what ─────────────────────────────

def _manage(c: dict) -> bool:
    return bool(c["approve"] or c["settings"])


def _public(row: dict) -> dict:
    return {"id": row["id"], "description": row.get("description"), "paid_to": row.get("paid_to"),
            "amount": float(inv._money(row.get("amount"))), "category_id": row.get("category_id"), "category": row.get("category_name"),
            "department": row.get("department"), "paid_from": row.get("paid_from"),
            "paid_from_label": exp.PAID_FROM_LABEL.get(row.get("paid_from"), "Not set"), "region": row.get("region") or "",
            "repeats": row.get("repeats"), "day_of_week": row.get("day_of_week"), "day_of_month": row.get("day_of_month"),
            "month_of_year": row.get("month_of_year"), "label": label_of(row), "starts_on": str(row.get("starts_on"))[:10],
            "ends_on": str(row["ends_on"])[:10] if row.get("ends_on") else None,
            "next_due": str(row["next_due"])[:10] if row.get("next_due") else None, "status": row.get("status")}


def _load(db, org_id: str, rule_id: str) -> dict:
    rows = exp._rows(db.table("recurring_expenses").select("*").eq("org_id", org_id).eq("id", rule_id).limit(1).execute())
    if not rows:
        raise exp._err("That repeating expense was not found.", None, "NOT_FOUND", 404)
    return rows[0]


def list_rules(db, org_ctx: dict) -> dict:
    org_id = org_ctx["org_id"]
    c = exp.caps(org_ctx, exp.get_settings(db, org_id))
    exp._require_access(c)
    if not (c["view_all"] or _manage(c)):
        raise exp._forbidden("You can't see repeating expenses.")
    rows = exp._rows(db.table("recurring_expenses").select("*").eq("org_id", org_id).order("created_at").limit(500).execute())
    order = {"on": 0, "paused": 1, "stopped": 2}
    items = sorted((_public(r) for r in rows), key=lambda x: (order.get(x["status"], 3), x["next_due"] or "9999", x["description"] or ""))
    return {"items": items, "counts": {"on": sum(1 for r in items if r["status"] == "on"), "all": len(items)}, "can": {"manage": _manage(c)}}


# ───────────────────────────── make, change, pause ─────────────────────────────

def _day(value, field: str, required: bool = True) -> Optional[date]:
    if not value:
        if required:
            raise exp._err("Choose a date.", field)
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        raise exp._err("Choose a valid date.", field)


def _int(value, low: int, high: int, field: str, message: str) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        raise exp._err(message, field)
    if not low <= n <= high:
        raise exp._err(message, field)
    return n


def _clean(db, org_id: str, data: dict, settings: dict) -> dict:
    repeats = data.get("repeats")
    if repeats not in REPEATS:
        raise exp._err("Choose how often it repeats.", "repeats")
    amount = exp._amount(data.get("amount"), "amount")
    category = next((x for x in exp.list_categories(db, org_id) if x["id"] == str(data.get("category_id")) and x["is_active"]), None)
    if not category:
        raise exp._err("Choose a category.", "category_id")
    paid_from = data.get("paid_from") or None
    if paid_from and (paid_from not in exp.PAID_FROM or (paid_from == "till_cash" and not settings["till_cash_on"])
                      or (paid_from == "petty_cash" and not settings["petty_cash_on"])):
        raise exp._err("Choose where it is paid from.", "paid_from")
    row = {"description": exp._text(data.get("description"), 200, "description", "Say what it is for."),
           "paid_to": exp._text(data.get("paid_to"), 120, "paid_to"), "amount": float(amount), "category_id": category["id"],
           "category_name": category["name"], "department": exp._text(data.get("department"), 60, "department") or category["department"],
           "paid_from": paid_from, "region": exp._text(data.get("region"), 255, "region") or "", "repeats": repeats,
           "day_of_week": None, "day_of_month": None, "month_of_year": None}
    if repeats == "weekly":
        row["day_of_week"] = _int(data.get("day_of_week"), 0, 6, "day_of_week", "Choose the day of the week.")
    else:
        row["day_of_month"] = _int(data.get("day_of_month"), 1, 31, "day_of_month", "Choose a day from 1 to 31.")
        if repeats == "yearly":
            row["month_of_year"] = _int(data.get("month_of_year"), 1, 12, "month_of_year", "Choose the month.")
    starts = _day(data.get("starts_on") or inv.today().isoformat(), "starts_on")
    ends = _day(data.get("ends_on"), "ends_on", False)
    if ends and ends < starts:
        raise exp._err("It can't end before it starts.", "ends_on")
    row["starts_on"], row["ends_on"] = starts.isoformat(), ends.isoformat() if ends else None
    return row


def _first_due(row: dict) -> Optional[str]:
    """The first due day that is today or later (a start date in the past never makes old ones)."""
    due = due_on_or_after(row, max(date.fromisoformat(str(row["starts_on"])[:10]), inv.today()))
    ends = row.get("ends_on")
    return None if ends and due > date.fromisoformat(str(ends)[:10]) else due.isoformat()


def create_rule(db, org_ctx: dict, data: dict) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    settings = exp.get_settings(db, org_id)
    c = exp.caps(org_ctx, settings)
    if not _manage(c):
        raise exp._forbidden("You can't set up repeating expenses.")
    row = _clean(db, org_id, data, settings)
    row.update({"id": str(uuid4()), "org_id": org_id, "created_by": me, "created_at": inv._now_iso()})
    row["next_due"] = _first_due(row)
    row["status"] = "on" if row["next_due"] else "stopped"
    db.table("recurring_expenses").insert(row).execute()
    exp._audit(db, org_id, me, "expense.repeating_made", row["id"], {"amount": row["amount"], "repeats": row["repeats"]})
    return _public(row)


def update_rule(db, org_ctx: dict, rule_id: str, data: dict) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    settings = exp.get_settings(db, org_id)
    c = exp.caps(org_ctx, settings)
    if not _manage(c):
        raise exp._forbidden("You can't change repeating expenses.")
    old = _load(db, org_id, rule_id)
    if old.get("status") == "stopped":
        raise exp._err("This repeating expense has been stopped. Make a new one.", None, "INVALID_TRANSITION", 409)
    row = _clean(db, org_id, {**old, **data}, settings)        # only what changes: expenses already made stay as they are
    row["next_due"] = _first_due(row)
    row["updated_at"] = inv._now_iso()
    db.table("recurring_expenses").update(row).eq("org_id", org_id).eq("id", rule_id).execute()
    exp._audit(db, org_id, me, "expense.repeating_changed", rule_id, {"amount": row["amount"]})
    return _public({**old, **row})


def set_state(db, org_ctx: dict, rule_id: str, action: str) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    c = exp.caps(org_ctx, exp.get_settings(db, org_id))
    if not _manage(c):
        raise exp._forbidden("You can't change repeating expenses.")
    old = _load(db, org_id, rule_id)
    status = old.get("status")
    if action == "pause" and status == "on":
        patch = {"status": "paused"}
    elif action == "resume" and status == "paused":
        due = _first_due(old)                                  # days missed while paused are not made afterwards
        patch = {"status": "on" if due else "stopped", "next_due": due}
    elif action == "stop" and status in ("on", "paused"):
        patch = {"status": "stopped", "next_due": None}
    else:
        raise exp._err("That can't be done to this repeating expense now.", None, "INVALID_TRANSITION", 409)
    patch["updated_at"] = inv._now_iso()
    db.table("recurring_expenses").update(patch).eq("org_id", org_id).eq("id", rule_id).execute()
    exp._audit(db, org_id, me, f"expense.repeating_{action}", rule_id, {})
    return _public({**old, **patch})


# ───────────────────────────── each morning ─────────────────────────────

def _make_expense(db, rule: dict, due: date, settings: dict) -> Optional[dict]:
    """One expense for one due day, waiting approval. None when that day was already made."""
    org_id = rule["org_id"]
    paid_from = rule.get("paid_from")
    if paid_from == "till_cash" and exp._day_closed(db, org_id, due.isoformat(), rule.get("region") or ""):
        paid_from = None                                       # that till is already closed: it will be marked paid by hand
    row = {"id": str(uuid4()), "org_id": org_id, "spent_on": due.isoformat(), "description": rule["description"], "paid_to": rule.get("paid_to"),
           "amount": float(inv._money(rule["amount"])), "category_id": rule.get("category_id"), "category_name": rule.get("category_name"),
           "department": rule.get("department"), "paid_from": paid_from, "paid_on": due.isoformat() if paid_from else None,
           "status": "waiting", "needed_approval": True, "note": "Made by a repeating expense", "region": rule.get("region") or "",
           "recorded_by": rule.get("created_by"), "created_at": inv._now_iso(), "recurring_id": rule["id"], "recurring_due": due.isoformat()}
    for attempt in range(5):
        last = exp._rows(db.table("expenses").select("number").eq("org_id", org_id).order("number", desc=True).limit(1).execute())
        row["number"] = (int(last[0]["number"]) if last else 0) + 1
        try:
            db.table("expenses").insert(row).execute()
            return row
        except Exception as exc:
            text = str(exc)
            if "expenses_recurring_once" in text:
                return None                                    # already made on an earlier run
            if attempt == 4 or "expenses_org_number" not in text:
                raise
    return None


def _tell(db, org_id: str, made: list, settings: dict) -> int:
    who = ("owner",) if settings.get("approver") == "owner" else ("owner", "ops_manager")
    users = []
    for u in exp._rows(db.table("users").select("id, roles(template)").eq("org_id", org_id).execute()):
        role = u.get("roles") or {}
        role = role[0] if isinstance(role, list) and role else role
        if (role or {}).get("template") in who:
            users.append(u["id"])
    sent = 0
    for e in made:
        for uid in users:
            try:
                db.table("notifications").insert({"org_id": org_id, "user_id": uid, "type": "expense_repeating",
                                                  "title": f"{e['description']} {exp.naira(e['amount'])} is due",
                                                  "body": "It is waiting for approval. See Accounts, then Expenses.",
                                                  "resource_type": "expense", "resource_id": e["id"]}).execute()
                sent += 1
            except Exception as exc:
                logger.warning("repeating expense alert failed org=%s: %s", org_id, exc)
    return sent


def run_due(db, today: Optional[date] = None) -> dict:
    """Daily: make the expense for every rule whose day has come. One business never stops the others (S14)."""
    today = today or inv.today()
    rules = exp._fetch_all(lambda: db.table("recurring_expenses").select("*").eq("status", "on").lte("next_due", today.isoformat()).order("next_due"))
    by_org: dict = {}
    for r in rules:
        by_org.setdefault(r["org_id"], []).append(r)
    made_total = sent = 0
    for org_id, rows in by_org.items():
        try:
            settings = exp.get_settings(db, org_id)
            made = []
            for rule in rows:
                due = date.fromisoformat(str(rule["next_due"])[:10])
                ends = date.fromisoformat(str(rule["ends_on"])[:10]) if rule.get("ends_on") else None
                count = 0
                while due <= today and count < CATCH_UP and not (ends and due > ends):
                    e = _make_expense(db, rule, due, settings)
                    if e:
                        made.append(e)
                    count += 1
                    due = next_after(rule, due)
                patch = {"next_due": due.isoformat(), "updated_at": inv._now_iso()}
                if ends and due > ends:
                    patch = {"next_due": None, "status": "stopped", "updated_at": inv._now_iso()}
                db.table("recurring_expenses").update(patch).eq("org_id", org_id).eq("id", rule["id"]).execute()
            made_total += len(made)
            sent += _tell(db, org_id, made, settings)
        except Exception as exc:
            logger.warning("repeating expenses failed org=%s: %s", org_id, exc)
    return {"made": made_total, "alerts": sent}
