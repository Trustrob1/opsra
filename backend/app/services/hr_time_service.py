"""
app/services/hr_time_service.py
-------------------------------
HR-2: the shift roster, time off and staff requests.

The roster is one row per person per day: `cell` is the draft the manager is working on, `published` is what
the person has been shown. Leave is not typed into the roster; approved leave shows on top of it.

Who may do what:
  * HR (owner, operations manager, admins, "Manage HR") - every department, leave rules.
  * A department's head or deputy - that department's roster and requests. Never their own request.
  * Everyone with a staff record - their own shifts and requests ("My work").
S1: org_id only ever comes from the signed-in user; every query is filtered by it.
"""
from __future__ import annotations

import logging
import uuid
from datetime import date, timedelta
from typing import Optional

from app.services import hr_service as hr

logger = logging.getLogger(__name__)

DEFAULT_TYPES = [  # starting suggestions; each business changes them to its own policy
    {"name": "Annual leave", "days_per_year": 12, "after_months": 6, "carry_max": 5, "note_after_days": None},
    {"name": "Sick leave", "days_per_year": 10, "after_months": 0, "carry_max": 0, "note_after_days": 2},
    {"name": "Maternity", "days_per_year": 84, "after_months": 6, "carry_max": 0, "note_after_days": 0},
    {"name": "Compassionate", "days_per_year": 5, "after_months": 0, "carry_max": 0, "note_after_days": None},
    {"name": "Unpaid leave", "days_per_year": None, "after_months": 0, "carry_max": 0, "note_after_days": None},
]
OPEN = ("waiting", "asked_colleague")
SHIFT_KEYS = ("start", "end", "start2", "end2")


# ───────────────────────────── helpers ─────────────────────────────

def _d(v) -> Optional[date]:
    return date.fromisoformat(str(v)[:10]) if v else None


def _days(a: date, b: date) -> list:
    return [a + timedelta(days=i) for i in range((b - a).days + 1)]


def _monday(v) -> date:
    d = _d(v) or hr._today()
    return d - timedelta(days=d.weekday())


def _short(d: date) -> str:
    return f"{d:%a} {d.day} {d:%b}"


def _span(a, b) -> str:
    a, b = _d(a), _d(b)
    if a == b:
        return f"{a.day} {a:%B}"
    if a.month == b.month and a.year == b.year:
        return f"{a.day} to {b.day} {b:%B}"
    return f"{a.day} {a:%B} to {b.day} {b:%B}"


def _departments(db, org_id: str) -> list:
    return sorted((hr._dept_view(d) for d in hr._org(db, org_id)["departments"] if d.get("is_active", True)),
                  key=lambda d: (d["sort_order"], str(d["name"])))


def _mine(db, org: dict) -> Optional[dict]:
    rows = hr._rows(db.table("hr_staff").select("*").eq("org_id", org["org_id"]).eq("user_id", org.get("id")).limit(1).execute())
    return rows[0] if rows else None


def _context(db, org: dict) -> dict:
    """Who I am here: my record, whether I run HR, and the departments I look after."""
    org_id = org["org_id"]
    me = _mine(db, org)
    departments = _departments(db, org_id)
    manage = hr.can_manage(org)
    headed = [d for d in departments if me and me.get("status") == "active" and me["id"] in (d["head_staff_id"], d["deputy_staff_id"])]
    return {"org_id": org_id, "me": me, "manage": manage, "departments": departments, "headed": [d["id"] for d in headed],
            "mine": departments if manage else headed}


def _need_dept(ctx: dict, department_id: str) -> dict:
    d = next((d for d in ctx["mine"] if d["id"] == department_id), None)
    if not d:
        raise hr._err("You don't look after that department.", None, "FORBIDDEN", 403)
    return d


def _may_run(ctx: dict, staff: dict) -> bool:
    return ctx["manage"] or staff.get("department_id") in ctx["headed"]


def _may_decide(ctx: dict, org: dict, staff: dict) -> bool:
    if ctx["me"] and staff["id"] == ctx["me"]["id"] and hr._template(org) != "owner":
        return False
    return _may_run(ctx, staff)


def _members(staff: list, department_id: str) -> list:
    return sorted((s for s in staff if s.get("department_id") == department_id and s.get("status") == "active"),
                  key=lambda s: str(s["full_name"]).lower())


def _on_the_books(s: dict, day: date) -> bool:
    return not s.get("leaving_on") or day <= _d(s["leaving_on"])


def _roster_rows(db, org_id: str, first: date, last: date, staff_ids: Optional[list] = None) -> dict:
    q = db.table("hr_roster").select("*").eq("org_id", org_id).gte("day", first.isoformat()).lte("day", last.isoformat())
    if staff_ids is not None:
        if not staff_ids:
            return {}
        q = q.in_("staff_id", staff_ids)
    return {(r["staff_id"], str(r["day"])[:10]): r for r in hr._rows(q.execute())}


def _requests(db, org_id: str, since: Optional[date] = None, **eq) -> list:
    q = db.table("hr_requests").select("*").eq("org_id", org_id)
    if since:                       # only leave still running on or after this day, so old years never crowd it out
        q = q.gte("date_to", since.isoformat())
    for k, v in eq.items():
        q = q.in_(k, list(v)) if isinstance(v, (list, tuple)) else q.eq(k, v)
    return hr._rows(q.execute())


def _leave_days(requests: list) -> dict:
    """{(staff_id, day): request} for approved leave."""
    return {(r["staff_id"], day): r for r in requests if r.get("kind") == "leave" and r.get("status") == "approved"
            for day in r.get("dates") or []}


def _same(a: Optional[dict], b: Optional[dict]) -> bool:
    strip = lambda c: {k: v for k, v in (c or {}).items() if v not in (None, "")}
    return strip(a) == strip(b)


def _write_cell(db, org_id: str, staff_id: str, day: str, row: Optional[dict], change: dict, by) -> None:
    change = {**change, "updated_by": by, "updated_at": hr._now()}
    if row:
        if change.get("cell", row.get("cell")) is None and change.get("published", row.get("published")) is None:
            db.table("hr_roster").delete().eq("id", row["id"]).eq("org_id", org_id).execute()
        else:
            db.table("hr_roster").update(change).eq("id", row["id"]).eq("org_id", org_id).execute()
    elif change.get("cell") or change.get("published"):
        db.table("hr_roster").insert({"org_id": org_id, "staff_id": staff_id, "day": day, **change}).execute()


# ───────────────────────────── telling people ─────────────────────────────

def _tell(db, org_id: str, user_ids: list, title: str, body: str, kind: str, resource_id: Optional[str] = None) -> None:
    """In-app notice and phone push. Never raises: the work is already saved."""
    for uid in dict.fromkeys(u for u in user_ids if u):
        try:
            db.table("notifications").insert({
                "id": str(uuid.uuid4()), "org_id": org_id, "user_id": uid, "type": kind, "title": title[:200], "body": body[:1000],
                "resource_type": "hr", "resource_id": resource_id, "is_read": False, "created_at": hr._now()}).execute()
            from app.routers.push_notifications import send_push_notification
            send_push_notification(db=db, user_id=uid, title=title, body=body, url="/?open=hr")
        except Exception as exc:
            logger.warning("hr notify failed user=%s: %s", uid, exc)


def _approvers(db, ctx: dict, staff: dict) -> tuple:
    """(user ids to tell, the name the request 'goes to')."""
    org_id = ctx["org_id"]
    users = {u["id"]: u for u in hr._users(db, org_id) if u.get("is_active") and not u.get("is_system_user")}
    d = next((d for d in ctx["departments"] if d["id"] == staff.get("department_id")), None)
    if d:
        people = {s["id"]: s for s in hr._staff_rows(db, org_id)}
        leads = [people[i] for i in (d["head_staff_id"], d["deputy_staff_id"]) if i in people and i != staff["id"]]
        ids = [p["user_id"] for p in leads if p.get("user_id") in users]
        if ids:
            return ids, next(p["full_name"] for p in leads if p.get("user_id") in users)
    ids = [uid for uid, u in users.items() if uid != staff.get("user_id") and hr.can_manage({"roles": u.get("roles")})]
    return ids, "HR"


# ───────────────────────────── what the app needs first ─────────────────────────────

def me(db, org: dict) -> dict:
    ctx = _context(db, org)
    s = ctx["me"]
    return {"staff_id": s["id"] if s else None, "my_work": bool(s and s.get("status") == "active" and hr._template(org) != "owner"),
            "manage": ctx["manage"], "head_of": ctx["headed"],
            "advances": hr._template(org) in ("owner", "ops_manager") or hr._perms(org).get("is_admin") is True}


def team(db, org: dict) -> dict:
    """Departments I look after and their people - what the Roster, Time off and Today screens need."""
    ctx = _context(db, org)
    if not ctx["manage"] and not ctx["headed"]:
        raise hr._err("You don't have access to HR.", None, "FORBIDDEN", 403)
    org_id = ctx["org_id"]
    if ctx["manage"]:
        hr.sync_logins(db, org_id)
    staff = hr._staff_rows(db, org_id)
    ids = {d["id"] for d in ctx["mine"]}
    people = [s for s in staff if s.get("status") == "active" and (ctx["manage"] or s.get("department_id") in ids)]
    return {"manage": ctx["manage"], "me_staff_id": (ctx["me"] or {}).get("id"), "today": hr._today().isoformat(),
            "departments": [{k: d[k] for k in ("id", "name", "shifts", "areas", "property_id")} for d in ctx["mine"]],
            "people": sorted(({"id": s["id"], "name": s["full_name"], "job_title": s.get("job_title"), "department_id": s.get("department_id"),
                               "has_login": bool(s.get("user_id"))} for s in people), key=lambda p: p["name"].lower()),
            "properties": hr._properties(db, org_id), "types": _types(db, org_id)}


# ───────────────────────────── roster ─────────────────────────────

def roster(db, org: dict, department_id: str, week: Optional[str] = None) -> dict:
    ctx = _context(db, org)
    d = _need_dept(ctx, department_id)
    org_id = ctx["org_id"]
    monday = _monday(week)
    days = _days(monday, monday + timedelta(days=6))
    members = _members(hr._staff_rows(db, org_id), department_id)
    members = [s for s in members if _on_the_books(s, monday)]
    ids = [s["id"] for s in members]
    rows = _roster_rows(db, org_id, days[0], days[-1], ids)
    reqs = _requests(db, org_id, since=days[0], kind="leave", status=["approved", "waiting"])
    off = _leave_days(reqs)
    asked = {(r["staff_id"], day) for r in reqs if r["status"] == "waiting" for day in r.get("dates") or []}
    people, changed, shown = [], 0, 0
    for s in members:
        cells = []
        for day in days:
            key = (s["id"], day.isoformat())
            row = rows.get(key) or {}
            if row.get("published"):
                shown += 1
            if not _same(row.get("cell"), row.get("published")):
                changed += 1
            cells.append({"day": day.isoformat(), "cell": row.get("cell"), "leave": key in off, "asked": key in asked,
                          "gone": not _on_the_books(s, day)})
        people.append({"id": s["id"], "name": s["full_name"], "job_title": s.get("job_title"), "has_login": bool(s.get("user_id")),
                       "cells": cells, "shifts": sum(1 for c in cells if (c["cell"] or {}).get("kind") == "shift" and not c["leave"])})
    cover = []
    for sh in d["shifts"]:
        counts = [sum(1 for p in people if not p["cells"][i]["leave"] and (p["cells"][i]["cell"] or {}).get("shift_id") == sh["id"])
                  for i in range(7)]
        cover.append({"shift_id": sh["id"], "name": sh["name"], "min_staff": sh.get("min_staff") or 0, "counts": counts})
    return {"week": monday.isoformat(), "days": [x.isoformat() for x in days], "people": people, "cover": cover,
            "changed": changed, "published": shown > 0, "today": hr._today().isoformat()}


def set_cell(db, org: dict, data: dict) -> dict:
    ctx = _context(db, org)
    d = _need_dept(ctx, data["department_id"])
    org_id = ctx["org_id"]
    s = hr._one_staff(db, org_id, data["staff_id"])
    if s.get("department_id") != d["id"] or s.get("status") != "active":
        raise hr._err("That person is not working in this department.")
    first = _d(data["day"])
    if abs((first - hr._today()).days) > 400:
        raise hr._err("Choose a date within a year.", "day")
    kind = data.get("kind")
    cell = None
    if kind == "off":
        cell = {"kind": "off"}
    elif kind == "shift":
        sh = next((x for x in d["shifts"] if x["id"] == data.get("shift_id")), None)
        if not sh:
            raise hr._err("Choose one of the department's shifts.", "shift_id")
        area = data.get("area") or None
        if area and area not in d["areas"]:
            raise hr._err("Choose a place from the list.", "area")
        branch = data.get("property_id") or d.get("property_id") or s.get("property_id")
        if data.get("property_id") and data["property_id"] not in {p["id"] for p in hr._properties(db, org_id)}:
            raise hr._err("Choose a branch from the list.", "property_id")
        cell = {"kind": "shift", "shift_id": sh["id"], "name": sh["name"], **{k: sh.get(k) for k in SHIFT_KEYS},
                "area": area, "property_id": branch}
    elif kind != "clear":
        raise hr._err("Choose a shift or a day off.", "kind")
    last = first + timedelta(days=6 - first.weekday()) if data.get("rest_of_week") else first
    rows = _roster_rows(db, org_id, first, last, [s["id"]])
    for day in _days(first, last):
        if _on_the_books(s, day):
            _write_cell(db, org_id, s["id"], day.isoformat(), rows.get((s["id"], day.isoformat())), {"cell": cell}, org.get("id"))
    return {"saved": True}


def copy_week(db, org: dict, department_id: str, week: str) -> dict:
    """Last week's shifts into this week's empty boxes. Nothing already set is touched."""
    ctx = _context(db, org)
    d = _need_dept(ctx, department_id)
    org_id = ctx["org_id"]
    monday = _monday(week)
    members = _members(hr._staff_rows(db, org_id), department_id)
    ids = [s["id"] for s in members]
    before = _roster_rows(db, org_id, monday - timedelta(days=7), monday - timedelta(days=1), ids)
    now = _roster_rows(db, org_id, monday, monday + timedelta(days=6), ids)
    shifts = {x["id"]: x for x in d["shifts"]}
    copied = 0
    for s in members:
        for day in _days(monday, monday + timedelta(days=6)):
            old = (before.get((s["id"], (day - timedelta(days=7)).isoformat())) or {}).get("cell")
            if not old or (s["id"], day.isoformat()) in now or not _on_the_books(s, day):
                continue
            if old.get("kind") == "shift":
                sh = shifts.get(old.get("shift_id"))
                if not sh:
                    continue
                old = {**old, "name": sh["name"], **{k: sh.get(k) for k in SHIFT_KEYS}}
            _write_cell(db, org_id, s["id"], day.isoformat(), None, {"cell": old}, org.get("id"))
            copied += 1
    return {"copied": copied}


def publish(db, org: dict, department_id: str, week: str, notify: bool = True) -> dict:
    ctx = _context(db, org)
    d = _need_dept(ctx, department_id)
    org_id = ctx["org_id"]
    monday = _monday(week)
    sunday = monday + timedelta(days=6)
    members = _members(hr._staff_rows(db, org_id), department_id)
    rows = _roster_rows(db, org_id, monday, sunday, [s["id"] for s in members])
    first_time = not any(r.get("published") for r in rows.values())
    changed = set()
    for (staff_id, day), row in rows.items():
        if not _same(row.get("cell"), row.get("published")):
            _write_cell(db, org_id, staff_id, day, row, {"published": row.get("cell"), "published_at": hr._now()}, org.get("id"))
            changed.add(staff_id)
    told = [s for s in members if s["id"] in changed and s.get("user_id")]
    if notify and told:
        title = "Your roster is out" if first_time else "Your shifts changed"
        _tell(db, org_id, [s["user_id"] for s in told if s["user_id"] != org.get("id")], title,
              f"{d['name']}, {_span(monday, sunday)}. Open My work to see your shifts.", "hr_roster")
    hr._audit(db, org_id, org.get("id"), "hr.roster_published", d["id"], {"week": monday.isoformat(), "people": len(changed)})
    return {"changed": len(changed), "told": len(told) if notify else 0, "no_login": [s["full_name"] for s in members if not s.get("user_id")]}


# ───────────────────────────── leave types, rules and balances ─────────────────────────────

def _settings(db, org_id: str) -> dict:
    rows = hr._rows(db.table("hr_settings").select("*").eq("org_id", org_id).limit(1).execute())
    if rows:
        return rows[0]
    row = {"org_id": org_id, "prorate": True, "skip_off_days": True, "skip_holidays": True, "warn_short": True,
           "holidays": [], "started_year": hr._today().year}
    try:
        db.table("hr_settings").insert(row).execute()
    except Exception as exc:  # two people opening at once: one of them writes the starting types
        logger.info("hr settings already made org=%s: %s", org_id, exc)
        return row
    if not hr._rows(db.table("hr_leave_types").select("id").eq("org_id", org_id).limit(1).execute()):
        for i, t in enumerate(DEFAULT_TYPES):
            db.table("hr_leave_types").insert({"org_id": org_id, "sort_order": i, "is_active": True, **t}).execute()
    return row


def _types(db, org_id: str) -> list:
    _settings(db, org_id)
    rows = hr._rows(db.table("hr_leave_types").select("*").eq("org_id", org_id).execute())
    return sorted(rows, key=lambda t: (t.get("sort_order", 0), str(t.get("name"))))


def leave_settings(db, org: dict) -> dict:
    org_id = hr._need(org)
    cfg = _settings(db, org_id)
    return {"types": [t for t in _types(db, org_id) if t.get("is_active", True)],
            "rules": {k: cfg.get(k) for k in ("prorate", "skip_off_days", "skip_holidays", "warn_short")},
            "holidays": sorted(cfg.get("holidays") or [], key=lambda h: h["date"])}


def save_type(db, org: dict, data: dict, type_id: Optional[str] = None) -> dict:
    org_id = hr._need(org)
    types = _types(db, org_id)
    current = next((t for t in types if t["id"] == type_id), None)
    if type_id and not current:
        raise hr._err("That leave type was not found.", None, "NOT_FOUND", 404)
    row = {k: data[k] for k in ("name", "days_per_year", "after_months", "carry_max", "note_after_days", "is_active") if k in data}
    if "name" in row or not type_id:
        name = " ".join(str(row.get("name") or "").split())
        if not name:
            raise hr._err("Give the leave type a name.", "name")
        if any(t["id"] != type_id and t.get("is_active", True) and t["name"].lower() == name.lower() for t in types):
            raise hr._err("There is already a leave type with this name.", "name")
        row["name"] = name
    for k in ("after_months", "carry_max", "is_active"):
        if k in row and row[k] is None:
            row.pop(k)
    if type_id:
        db.table("hr_leave_types").update(row).eq("id", type_id).eq("org_id", org_id).execute()
    else:
        made = hr._rows(db.table("hr_leave_types").insert({"org_id": org_id, "sort_order": len(types), "is_active": True, **row}).execute())
        type_id = made[0]["id"]
    hr._audit(db, org_id, org.get("id"), "hr.leave_type_saved", type_id, row)
    return {"id": type_id}


def save_rules(db, org: dict, data: dict) -> dict:
    org_id = hr._need(org)
    _settings(db, org_id)
    change = {k: bool(data[k]) for k in ("prorate", "skip_off_days", "skip_holidays", "warn_short") if data.get(k) is not None}
    if change:
        db.table("hr_settings").update(change).eq("org_id", org_id).execute()
        hr._audit(db, org_id, org.get("id"), "hr.leave_rules_saved", org_id, change)
    return {"saved": True}


def set_holiday(db, org: dict, add: Optional[dict] = None, remove: Optional[str] = None) -> dict:
    org_id = hr._need(org)
    days = list(_settings(db, org_id).get("holidays") or [])
    if add:
        name = " ".join(str(add.get("name") or "").split())
        if not name:
            raise hr._err("Name the holiday.", "name")
        if any(h["date"] == add["date"] for h in days):
            raise hr._err("That date is already on the list.", "date")
        days.append({"id": str(uuid.uuid4()), "date": add["date"], "name": name[:60]})
    if remove:
        days = [h for h in days if h["id"] != remove]
    db.table("hr_settings").update({"holidays": days}).eq("org_id", org_id).execute()
    return {"saved": True}


def _counted_days(db, org_id: str, staff_id: str, first: date, last: date, cfg: dict) -> list:
    """The days that come off the balance: not public holidays, not the person's rostered off days."""
    holidays = {h["date"] for h in cfg.get("holidays") or []} if cfg.get("skip_holidays") else set()
    rows = _roster_rows(db, org_id, first, last, [staff_id]) if cfg.get("skip_off_days") else {}
    return [x.isoformat() for x in _days(first, last)
            if x.isoformat() not in holidays and ((rows.get((staff_id, x.isoformat())) or {}).get("cell") or {}).get("kind") != "off"]


def _add_months(d: date, months: int) -> date:
    y, m = divmod(d.year * 12 + d.month - 1 + months, 12)
    return date(y, m + 1, min(d.day, 28))


def _balance(staff: dict, t: dict, year: int, cfg: dict, mine: list) -> dict:
    """mine = this person's leave requests."""
    def count(y: int, status: str) -> int:
        return sum(1 for r in mine if r.get("leave_type_id") == t["id"] and r.get("status") == status
                   for day in r.get("dates") or [] if day.startswith(f"{y}-"))

    def allowed(y: int) -> Optional[int]:
        per = t.get("days_per_year")
        start = _d(staff.get("start_date"))
        if per is None:
            return None
        if start and start.year > y:
            return 0
        if start and start.year == y and cfg.get("prorate"):
            return round(per * (13 - start.month) / 12)
        return per

    total = allowed(year)
    carried = 0
    if total is not None and t.get("carry_max") and year > int(cfg.get("started_year") or year):
        carried = min(t["carry_max"], max(0, (allowed(year - 1) or 0) - count(year - 1, "approved")))
    used, waiting = count(year, "approved"), count(year, "waiting")
    start = _d(staff.get("start_date"))
    can_from = _add_months(start, t.get("after_months") or 0) if start and t.get("after_months") else None
    return {"type_id": t["id"], "name": t["name"], "allowed": None if total is None else total + carried, "used": used,
            "waiting": waiting, "left": None if total is None else total + carried - used,
            "from": can_from.isoformat() if can_from and can_from > hr._today() else None}


def balances(db, org_id: str, staff: dict, year: Optional[int] = None) -> list:
    cfg = _settings(db, org_id)
    mine = _requests(db, org_id, staff_id=staff["id"], kind="leave")
    return [_balance(staff, t, year or hr._today().year, cfg, mine) for t in _types(db, org_id) if t.get("is_active", True)]


def _short_warnings(db, ctx: dict, staff: dict, dates: list, cfg: dict) -> list:
    """Shifts that would fall below the fewest people if this person is away on these days."""
    d = next((d for d in ctx["departments"] if d["id"] == staff.get("department_id")), None)
    if not d or not dates or not cfg.get("warn_short"):
        return []
    org_id = ctx["org_id"]
    members = [s["id"] for s in _members(hr._staff_rows(db, org_id), d["id"])]
    rows = _roster_rows(db, org_id, _d(min(dates)), _d(max(dates)), members)
    off = _leave_days(_requests(db, org_id, since=_d(min(dates)), kind="leave", status="approved"))
    shifts = {s["id"]: s for s in d["shifts"]}
    out = []
    for day in dates:
        sid = ((rows.get((staff["id"], day)) or {}).get("cell") or {}).get("shift_id")
        sh = shifts.get(sid)
        if not sh or not sh.get("min_staff"):
            continue
        left = sum(1 for m in members if m != staff["id"] and (m, day) not in off
                   and ((rows.get((m, day)) or {}).get("cell") or {}).get("shift_id") == sid)
        if left < sh["min_staff"]:
            out.append(f"{sh['name']} shift on {_short(_d(day))} would have {left}, needs {sh['min_staff']}.")
    return out[:4]


# ───────────────────────────── requests ─────────────────────────────

def _target(db, org: dict, ctx: dict, staff_id: Optional[str]) -> tuple:
    """(the staff record the request is for, whether it is my own)."""
    if not staff_id or (ctx["me"] and staff_id == ctx["me"]["id"]):
        if not ctx["me"]:
            raise hr._err("You don't have a staff record yet. Ask HR to add you.")
        return ctx["me"], True
    s = hr._one_staff(db, ctx["org_id"], staff_id)
    if not _may_run(ctx, s):
        raise hr._err("You can only do this for people in your department.", None, "FORBIDDEN", 403)
    return s, False


def _check_leave(db, ctx: dict, staff: dict, mine: bool, data: dict) -> dict:
    org_id = ctx["org_id"]
    cfg = _settings(db, org_id)
    t = next((t for t in _types(db, org_id) if t["id"] == data.get("leave_type_id") and t.get("is_active", True)), None)
    if not t:
        raise hr._err("Choose the type of leave.", "leave_type_id")
    first, last = _d(data.get("date_from")), _d(data.get("date_to") or data.get("date_from"))
    if not first:
        raise hr._err("Choose the dates.", "date_from")
    if last < first:
        raise hr._err("The last day is before the first day.", "date_to")
    today = hr._today()
    if (last - first).days > 200 or first > today + timedelta(days=400) or first < today - timedelta(days=366):
        raise hr._err("Choose dates within a year.", "date_from")
    if mine and first < today - timedelta(days=14):
        raise hr._err("That was more than two weeks ago. Ask your head of department to record it.", "date_from")
    if staff.get("status") != "active" or not _on_the_books(staff, first):
        raise hr._err("That person is not working on those dates.")
    theirs = _requests(db, org_id, staff_id=staff["id"], kind="leave")
    if any(r["status"] in ("waiting", "approved") and str(r["date_from"])[:10] <= last.isoformat() and str(r["date_to"])[:10] >= first.isoformat()
           for r in theirs):
        raise hr._err("There is already time off on some of those dates.", "date_from")
    dates = _counted_days(db, org_id, staff["id"], first, last, cfg)
    if not dates:
        raise hr._err("Those are all rest days or public holidays, so no leave is needed.", "date_from")
    b = _balance(staff, t, first.year, cfg, theirs)
    problems = []
    if b["from"] and b["from"] > first.isoformat():
        problems.append(f"{t['name']} can be taken from {_span(b['from'], b['from'])}.")
    wanted = sum(1 for x in dates if x.startswith(f"{first.year}-"))
    free = None if b["left"] is None else b["left"] - b["waiting"]
    if free is not None and wanted > free:
        problems.append(f"Only {max(free, 0)} day{'s' if free != 1 else ''} of {t['name'].lower()} left.")
    need_note = t.get("note_after_days") is not None and len(dates) > t["note_after_days"]
    return {"type": t, "first": first, "last": last, "dates": dates, "days": len(dates), "left": free,
            "left_after": None if free is None else free - wanted, "problems": problems, "need_note": need_note,
            "warnings": _short_warnings(db, ctx, staff, dates, cfg)}


def check(db, org: dict, data: dict) -> dict:
    ctx = _context(db, org)
    s, mine = _target(db, org, ctx, data.get("staff_id"))
    c = _check_leave(db, ctx, s, mine, data)
    _, goes_to = _approvers(db, ctx, s)
    return {k: c[k] for k in ("days", "left", "left_after", "problems", "warnings", "need_note")} | {"goes_to": goes_to}


def _own_file(org: dict, path: Optional[str]) -> Optional[str]:
    if not path:
        return None
    prefix = f"{org['org_id']}/{org.get('id')}/"
    if not path.startswith(prefix) or ".." in path or "/" in path[len(prefix):]:
        raise hr._err("Add the file again.", "file_path")
    return path


def create_request(db, org: dict, data: dict) -> dict:
    ctx = _context(db, org)
    kind = data.get("kind")
    s, mine = _target(db, org, ctx, data.get("staff_id"))
    org_id = ctx["org_id"]
    reason = " ".join(str(data.get("reason") or "").split()) or None
    row = {"org_id": org_id, "staff_id": s["id"], "kind": kind, "status": "waiting", "reason": reason,
           "file_path": _own_file(org, data.get("file_path")), "created_by": org.get("id")}
    approve_now = bool(data.get("approve_now"))
    if approve_now and not _may_decide(ctx, org, s):
        raise hr._err("Someone else has to approve this.", None, "FORBIDDEN", 403)
    if kind == "leave":
        c = _check_leave(db, ctx, s, mine, data)
        if mine and c["problems"]:
            raise hr._err(c["problems"][0], "date_from")
        if mine and c["need_note"] and not row["file_path"]:
            raise hr._err(f"{c['type']['name']} of this length needs a note or photo.", "file_path")
        row.update(leave_type_id=c["type"]["id"], date_from=c["first"].isoformat(), date_to=c["last"].isoformat(), dates=c["dates"])
        what = f"{c['days']} day{'s' if c['days'] != 1 else ''} off"
        line = f"{_span(c['first'], c['last'])} · {c['type']['name']}"
    elif kind == "swap":
        if not mine:
            raise hr._err("People ask for their own swaps. Change the roster instead.")
        day = _d(data.get("day"))
        if not day or day < hr._today():
            raise hr._err("Choose one of your coming shifts.", "day")
        other = next((p for p in _swap_choices(db, org_id, s, day) if p["id"] == data.get("with_staff_id")), None)
        if not other:
            raise hr._err("Choose a colleague who can take it.", "with_staff_id")
        if any(r["status"] in OPEN and str(r.get("date_from"))[:10] == day.isoformat()
               for r in _requests(db, org_id, staff_id=s["id"], kind="swap")):
            raise hr._err("You already asked to swap that day.", "day")
        row.update(date_from=day.isoformat(), date_to=day.isoformat(), with_staff_id=other["id"],
                   swap={"mine": other["my_cell"], "theirs": other["cell"], "with_name": other["name"]},
                   status="asked_colleague" if other["has_login"] else "waiting")
        what, line = "a shift swap", f"{_short(day)} with {other['name']}"
    elif kind == "other":
        title = " ".join(str(data.get("title") or "").split())
        if not title:
            raise hr._err("Say what you need.", "title")
        row["title"] = title[:120]
        what, line = title.lower(), reason or title
    else:
        raise hr._err("Choose what you are asking for.", "kind")
    made = hr._rows(db.table("hr_requests").insert(row).execute())[0]
    if row["status"] == "asked_colleague":
        colleague = hr._one_staff(db, org_id, row["with_staff_id"])
        _tell(db, org_id, [colleague.get("user_id")], f"{s['full_name']} asks to swap with you", f"{line.split(' with ')[0]}. Open My work to answer.",
              "hr_request", made["id"])
    elif approve_now:
        _decide(db, org, ctx, made, s, True, None)
    else:
        ids, _ = _approvers(db, ctx, s)
        _tell(db, org_id, [i for i in ids if i != org.get("id")], f"{s['full_name']} asks for {what}", line, "hr_request", made["id"])
    hr._audit(db, org_id, org.get("id"), "hr.request_made", made["id"], {"kind": kind, "for": s["id"]})
    return {"id": made["id"], "status": "approved" if approve_now and row["status"] == "waiting" else row["status"]}


def _one_request(db, org_id: str, request_id: str) -> dict:
    rows = _requests(db, org_id, id=request_id)
    if not rows:
        raise hr._err("That request was not found.", None, "NOT_FOUND", 404)
    return rows[0]


def _apply_swap(db, org: dict, ctx: dict, r: dict, staff: dict) -> None:
    org_id, day = ctx["org_id"], str(r["date_from"])[:10]
    other = hr._one_staff(db, org_id, r["with_staff_id"])
    rows = _roster_rows(db, org_id, _d(day), _d(day), [staff["id"], other["id"]])
    a, b = rows.get((staff["id"], day)), rows.get((other["id"], day))
    agreed = r.get("swap") or {}
    if not _same((a or {}).get("published"), agreed.get("mine")) or not _same((b or {}).get("published"), agreed.get("theirs")):
        raise hr._err("The roster changed since this was asked. Decline it and ask again.")
    mine, theirs = agreed.get("mine"), agreed.get("theirs") or {"kind": "off"}
    _write_cell(db, org_id, staff["id"], day, a, {"cell": theirs, "published": theirs, "published_at": hr._now()}, org.get("id"))
    _write_cell(db, org_id, other["id"], day, b, {"cell": mine, "published": mine, "published_at": hr._now()}, org.get("id"))
    _tell(db, org_id, [other.get("user_id")], "Shift swap approved", f"{_short(_d(day))} with {staff['full_name']}.", "hr_request", r["id"])


def _decide(db, org: dict, ctx: dict, r: dict, staff: dict, approve: bool, note: Optional[str]) -> None:
    org_id = ctx["org_id"]
    if approve and r["kind"] == "swap":
        _apply_swap(db, org, ctx, r, staff)
    db.table("hr_requests").update({"status": "approved" if approve else "declined", "decided_by": org.get("id"), "decided_at": hr._now(),
                                    "decision_note": note}).eq("id", r["id"]).eq("org_id", org_id).execute()
    if staff.get("user_id") != org.get("id"):
        what = {"leave": f"Leave {_span(r['date_from'], r['date_to'])}" if r.get("date_from") else "Leave",
                "swap": "Shift swap", "other": r.get("title") or "Request"}[r["kind"]]
        _tell(db, org_id, [staff.get("user_id")], f"{what}: {'approved' if approve else 'declined'}", note or "Open My work to see it.",
              "hr_request", r["id"])


def decide(db, org: dict, request_id: str, approve: bool, note: Optional[str] = None) -> dict:
    ctx = _context(db, org)
    r = _one_request(db, ctx["org_id"], request_id)
    s = hr._one_staff(db, ctx["org_id"], r["staff_id"])
    if not _may_decide(ctx, org, s):
        raise hr._err("Someone else has to answer this one.", None, "FORBIDDEN", 403)
    if r["status"] != "waiting":
        raise hr._err("This request has already been answered.", None, "CONFLICT", 409)
    _decide(db, org, ctx, r, s, approve, " ".join(str(note or "").split()) or None)
    hr._audit(db, ctx["org_id"], org.get("id"), "hr.request_" + ("approved" if approve else "declined"), request_id)
    return {"done": True}


def colleague_answer(db, org: dict, request_id: str, yes: bool) -> dict:
    ctx = _context(db, org)
    org_id = ctx["org_id"]
    r = _one_request(db, org_id, request_id)
    if not ctx["me"] or r.get("with_staff_id") != ctx["me"]["id"]:
        raise hr._err("This question is for someone else.", None, "FORBIDDEN", 403)
    if r["status"] != "asked_colleague":
        raise hr._err("This request has already been answered.", None, "CONFLICT", 409)
    s = hr._one_staff(db, org_id, r["staff_id"])
    name = ctx["me"]["full_name"]
    change = {"status": "waiting"} if yes else {"status": "declined", "decision_note": f"{name} said no", "decided_at": hr._now()}
    db.table("hr_requests").update(change).eq("id", request_id).eq("org_id", org_id).execute()
    if yes:
        ids, _ = _approvers(db, ctx, s)
        _tell(db, org_id, ids, f"{s['full_name']} and {name} want to swap", _short(_d(r["date_from"])), "hr_request", request_id)
    else:
        _tell(db, org_id, [s.get("user_id")], f"{name} cannot swap with you", _short(_d(r["date_from"])), "hr_request", request_id)
    return {"done": True}


def cancel(db, org: dict, request_id: str) -> dict:
    ctx = _context(db, org)
    org_id = ctx["org_id"]
    r = _one_request(db, org_id, request_id)
    s = hr._one_staff(db, org_id, r["staff_id"])
    mine = bool(ctx["me"] and s["id"] == ctx["me"]["id"])
    if r["status"] in OPEN:
        if not mine and not _may_decide(ctx, org, s):
            raise hr._err("You can't cancel this request.", None, "FORBIDDEN", 403)
    elif r["status"] == "approved" and r["kind"] == "leave" and str(r.get("date_to"))[:10] >= hr._today().isoformat():
        if not _may_decide(ctx, org, s):
            raise hr._err("Ask your head of department to cancel approved leave.", None, "FORBIDDEN", 403)
    else:
        raise hr._err("This one can no longer be cancelled.")
    db.table("hr_requests").update({"status": "cancelled", "decided_by": org.get("id"), "decided_at": hr._now()}
                                   ).eq("id", request_id).eq("org_id", org_id).execute()
    if not mine:
        _tell(db, org_id, [s.get("user_id")], "A request was cancelled", "Open My work to see it.", "hr_request", request_id)
    hr._audit(db, org_id, org.get("id"), "hr.request_cancelled", request_id)
    return {"done": True}


def request_file(db, org: dict, request_id: str) -> dict:
    ctx = _context(db, org)
    r = _one_request(db, ctx["org_id"], request_id)
    s = hr._one_staff(db, ctx["org_id"], r["staff_id"])
    if not (_may_run(ctx, s) or (ctx["me"] and s["id"] == ctx["me"]["id"])) or not r.get("file_path"):
        raise hr._err("There is no file here.", None, "NOT_FOUND", 404)
    res = db.storage.from_(hr.BUCKET).create_signed_url(r["file_path"], 600) or {}
    url = res.get("signedURL") or res.get("signedUrl") or res.get("signed_url")
    if not url:
        raise hr._err("Could not open the file. Please try again.", None, "INTEGRATION_ERROR", 503)
    return {"url": url}


def _view(r: dict, people: dict, types: dict, departments: dict) -> dict:
    s = people.get(r["staff_id"]) or {}
    return {"id": r["id"], "kind": r["kind"], "status": r["status"], "staff_id": r["staff_id"], "name": s.get("full_name"),
            "job_title": s.get("job_title"), "department": departments.get(s.get("department_id")),
            "type": (types.get(r.get("leave_type_id")) or {}).get("name"), "date_from": r.get("date_from"), "date_to": r.get("date_to"),
            "days": len(r.get("dates") or []), "title": r.get("title"), "reason": r.get("reason"), "has_file": bool(r.get("file_path")),
            "with_name": (r.get("swap") or {}).get("with_name"), "with_staff_id": r.get("with_staff_id"), "swap": r.get("swap"),
            "note": r.get("decision_note"), "asked_on": str(r.get("created_at"))[:10]}


def _names(db, org_id: str, ctx: dict) -> tuple:
    people = {s["id"]: s for s in hr._staff_rows(db, org_id)}
    return people, {t["id"]: t for t in _types(db, org_id)}, {d["id"]: d["name"] for d in ctx["departments"]}


def list_requests(db, org: dict, status: str = "waiting", limit: int = 20, offset: int = 0) -> dict:
    ctx = _context(db, org)
    if not ctx["manage"] and not ctx["headed"]:
        raise hr._err("You don't have access to HR.", None, "FORBIDDEN", 403)
    org_id = ctx["org_id"]
    people, types, depts = _names(db, org_id, ctx)
    wanted = {"waiting": ["waiting", "asked_colleague"], "approved": ["approved"], "declined": ["declined", "cancelled"]}[status]
    rows = [r for r in _requests(db, org_id, status=wanted) if r["staff_id"] in people and _may_run(ctx, people[r["staff_id"]])]
    rows.sort(key=lambda r: str(r.get("created_at")), reverse=status != "waiting")
    cfg = _settings(db, org_id)
    items = []
    for r in rows[offset:offset + limit]:
        s = people[r["staff_id"]]
        v = _view(r, people, types, depts)
        v["can_decide"] = r["status"] == "waiting" and _may_decide(ctx, org, s)
        v["can_cancel"] = r["status"] == "approved" and r["kind"] == "leave" and str(r.get("date_to"))[:10] >= hr._today().isoformat() and _may_decide(ctx, org, s)
        if r["kind"] == "leave" and r["status"] == "waiting":
            t = types.get(r.get("leave_type_id"))
            if t:
                v["left"] = _balance(s, t, _d(r["date_from"]).year, cfg, _requests(db, org_id, staff_id=s["id"], kind="leave"))["left"]
            v["warnings"] = _short_warnings(db, ctx, s, r.get("dates") or [], cfg)
        items.append(v)
    return {"items": items, "total": len(rows)}


def _scope_leave(db, org: dict, ctx: dict, people: dict) -> list:
    return [r for r in _requests(db, ctx["org_id"], kind="leave", status="approved")
            if r["staff_id"] in people and _may_run(ctx, people[r["staff_id"]])]


def away(db, org: dict, month: Optional[str] = None) -> dict:
    ctx = _context(db, org)
    if not ctx["manage"] and not ctx["headed"]:
        raise hr._err("You don't have access to HR.", None, "FORBIDDEN", 403)
    org_id = ctx["org_id"]
    people, types, depts = _names(db, org_id, ctx)
    today = hr._today()
    first = _d(f"{month}-01") if month else today.replace(day=1)
    last = _add_months(first, 1) - timedelta(days=1)
    leave = _scope_leave(db, org, ctx, people)
    items = sorted((_view(r, people, types, depts) for r in leave
                    if str(r["date_from"])[:10] <= last.isoformat() and str(r["date_to"])[:10] >= first.isoformat()),
                   key=lambda r: str(r["date_from"]))
    now = [r for r in leave if today.isoformat() in (r.get("dates") or [])]
    soon = {r["staff_id"] for r in leave if any(today.isoformat() <= x <= (today + timedelta(days=30)).isoformat() for x in r.get("dates") or [])}
    open_rows = [r for r in _requests(db, org_id, status="waiting") if r["staff_id"] in people and _may_run(ctx, people[r["staff_id"]])]
    return {"month": first.isoformat()[:7], "items": items,
            "stats": {"waiting": sum(1 for r in open_rows if r["kind"] != "swap"), "swaps": sum(1 for r in open_rows if r["kind"] == "swap"),
                      "away_today": len({r["staff_id"] for r in now}), "away_30": len(soon)}}


# ───────────────────────────── today ─────────────────────────────

def today(db, org: dict) -> dict:
    ctx = _context(db, org)
    if not ctx["manage"] and not ctx["headed"]:
        raise hr._err("You don't have access to HR.", None, "FORBIDDEN", 403)
    org_id = ctx["org_id"]
    day = hr._today()
    ids = {d["id"] for d in ctx["mine"]}
    staff = hr._staff_rows(db, org_id)
    people = {s["id"]: s for s in staff}
    rows = _roster_rows(db, org_id, day, day + timedelta(days=6))
    off = _leave_days(_requests(db, org_id, since=day, kind="leave", status="approved"))
    departments, attention = [], []
    totals = {"rostered": 0, "off": 0, "leave": 0}
    for d in ctx["mine"]:
        members = [s for s in _members(staff, d["id"]) if _on_the_books(s, day)]
        working, away_names = [], []
        for s in members:
            key = (s["id"], day.isoformat())
            cell = (rows.get(key) or {}).get("published")
            if key in off:
                totals["leave"] += 1
                away_names.append({"id": s["id"], "name": s["full_name"]})
            elif (cell or {}).get("kind") == "off":
                totals["off"] += 1
            elif (cell or {}).get("kind") == "shift":
                totals["rostered"] += 1
                working.append({**cell, "shift": cell.get("name"), "id": s["id"], "name": s["full_name"], "job_title": s.get("job_title"), "phone": s.get("phone")})
        departments.append({"id": d["id"], "name": d["name"], "people": len(members), "working": sorted(working, key=lambda w: (w.get("start") or "", w["name"])),
                            "on_leave": away_names, "roster_out": any((rows.get((s["id"], day.isoformat())) or {}).get("published") for s in members)})
        # the first short shift in the coming week, counted on the working copy of the roster
        found = None
        for x in _days(day, day + timedelta(days=6)):
            planned = [(rows.get((s["id"], x.isoformat())) or {}).get("cell") for s in members]
            if not any(planned):
                continue
            for sh in d["shifts"]:
                n = sum(1 for s, c in zip(members, planned) if (s["id"], x.isoformat()) not in off and (c or {}).get("shift_id") == sh["id"])
                if sh.get("min_staff") and n < sh["min_staff"]:
                    found = {"kind": "short", "title": f"{d['name']}: {sh['name'].lower()} shift is short", "sub": f"{_short(x)} · needs {sh['min_staff']}, has {n}",
                             "department_id": d["id"], "week": _monday(x.isoformat()).isoformat()}
                    break
            if found:
                break
        if found:
            attention.append(found)
    types = {t["id"]: t for t in _types(db, org_id)}
    asks = []
    for r in sorted(_requests(db, org_id, status="waiting"), key=lambda r: str(r.get("created_at"))):
        s = people.get(r["staff_id"])
        if not s or not _may_decide(ctx, org, s):
            continue
        what = {"leave": "time off", "swap": "to swap a shift", "other": str(r.get("title") or "something").lower()}[r["kind"]]
        sub = _span(r["date_from"], r["date_to"]) if r.get("date_from") else (r.get("reason") or "")
        if r["kind"] == "leave" and types.get(r.get("leave_type_id")):
            sub += " · " + types[r["leave_type_id"]]["name"].lower()
        asks.append({"kind": "request", "title": f"{s['full_name']} asks for {what}" if r["kind"] != "swap" else f"{s['full_name']} wants to swap a shift", "sub": sub})
    papers = []
    if ctx["manage"]:
        soon = (day + timedelta(days=30)).isoformat()
        for rec in hr._rows(db.table("hr_staff_records").select("*").eq("org_id", org_id).eq("kind", "document").lte("expires_on", soon).execute()):
            s = people.get(rec["staff_id"])
            if s and s.get("status") == "active" and rec.get("expires_on"):
                papers.append({"kind": "document", "title": f"{rec['title']} {'ended' if str(rec['expires_on']) < day.isoformat() else 'ends soon'}",
                               "sub": f"{s['full_name']} · {_span(rec['expires_on'], rec['expires_on'])}", "staff_id": s["id"]})
    return {"today": day.isoformat(), "departments": departments, "waiting": len(asks), "totals": totals,
            "attention": (asks[:5] + attention + papers)[:12], "empty": sum(len(_members(staff, i)) for i in ids) == 0}


# ───────────────────────────── my work ─────────────────────────────

def _swap_choices(db, org_id: str, staff: dict, day: date) -> list:
    """Colleagues who could take my shift on a day: not on leave, and not already on the same shift."""
    colleagues = [s for s in _members(hr._staff_rows(db, org_id), staff.get("department_id")) if s["id"] != staff["id"] and _on_the_books(s, day)] if staff.get("department_id") else []
    key = day.isoformat()
    rows = _roster_rows(db, org_id, day, day, [staff["id"]] + [s["id"] for s in colleagues])
    mine = (rows.get((staff["id"], key)) or {}).get("published")
    if not mine or mine.get("kind") != "shift":
        return []
    off = _leave_days(_requests(db, org_id, since=day, kind="leave", status="approved"))
    out = []
    for s in colleagues:
        cell = (rows.get((s["id"], key)) or {}).get("published")
        if (s["id"], key) in off or (cell or {}).get("shift_id") == mine.get("shift_id"):
            continue
        out.append({"id": s["id"], "name": s["full_name"], "job_title": s.get("job_title"), "has_login": bool(s.get("user_id")),
                    "cell": cell, "my_cell": mine})
    return out


def swap_choices(db, org: dict, day: str) -> list:
    ctx = _context(db, org)
    s, _ = _target(db, org, ctx, None)
    return [{k: c[k] for k in ("id", "name", "job_title", "cell")} for c in _swap_choices(db, ctx["org_id"], s, _d(day))]


def my_work(db, org: dict, week: Optional[str] = None) -> dict:
    ctx = _context(db, org)
    s = ctx["me"]
    if not s:
        return {"staff": None}
    org_id = ctx["org_id"]
    now = hr._today()
    monday = _monday(week)
    people, types, depts = _names(db, org_id, ctx)
    leave = _leave_days(_requests(db, org_id, staff_id=s["id"], kind="leave"))
    rows = _roster_rows(db, org_id, min(monday, now), max(monday + timedelta(days=6), now + timedelta(days=28)), [s["id"]])

    def at(x: date) -> dict:
        key = (s["id"], x.isoformat())
        return {"day": x.isoformat(), "cell": (rows.get(key) or {}).get("published"), "leave": key in leave}

    coming = [at(x) for x in _days(now, now + timedelta(days=28))]
    mine = sorted(_requests(db, org_id, staff_id=s["id"]), key=lambda r: str(r.get("created_at")), reverse=True)[:40]
    asked = _requests(db, org_id, with_staff_id=s["id"], status="asked_colleague")
    _, goes_to = _approvers(db, ctx, s)
    return {"staff": {"id": s["id"], "name": s["full_name"], "department": depts.get(s.get("department_id")), "status": s.get("status")},
            "today": now.isoformat(), "now": at(now), "week": monday.isoformat(), "shifts": [at(x) for x in _days(monday, monday + timedelta(days=6))],
            "coming": coming, "next_off": next((c["day"] for c in coming[1:] if (c["cell"] or {}).get("kind") == "off"), None),
            "balances": balances(db, org_id, s), "types": [t for t in types.values() if t.get("is_active", True)],
            "requests": [_view(r, people, types, depts) for r in mine], "asked_me": [_view(r, people, types, depts) for r in asked],
            "goes_to": goes_to}


def staff_time(db, org: dict, staff_id: str) -> dict:
    """The time-off part of a person's page (HR only)."""
    org_id = hr._need(org)
    s = hr._one_staff(db, org_id, staff_id)
    ctx = _context(db, org)
    people, types, depts = _names(db, org_id, ctx)
    now = hr._today()
    rows = _roster_rows(db, org_id, now, now + timedelta(days=13), [staff_id])
    mine = sorted(_requests(db, org_id, staff_id=staff_id), key=lambda r: str(r.get("date_from") or r.get("created_at")), reverse=True)[:10]
    leave = _leave_days(_requests(db, org_id, staff_id=staff_id, kind="leave"))
    return {"balances": balances(db, org_id, s), "requests": [_view(r, people, types, depts) for r in mine],
            "shifts": [{"day": x.isoformat(), "cell": (rows.get((staff_id, x.isoformat())) or {}).get("cell"), "leave": (staff_id, x.isoformat()) in leave}
                       for x in _days(now, now + timedelta(days=6))]}


# ───────────────────────────── who is on duty (used by Lead Assignment) ─────────────────────────────

def _minutes(t) -> Optional[int]:
    try:
        h, m = str(t)[:5].split(":")
        return int(h) * 60 + int(m)
    except (ValueError, AttributeError):
        return None


def cell_spans(cell: Optional[dict]) -> list:
    """The stretches of a published shift, in minutes from midnight of its own day. A shift that ends after midnight runs past 1440."""
    if not cell or cell.get("kind") != "shift":
        return []
    out = []
    for a, b in (("start", "end"), ("start2", "end2")):
        x, y = _minutes(cell.get(a)), _minutes(cell.get(b))
        if x is None or y is None or x == y:
            continue
        out.append((x, y if y > x else y + 1440))
    return out


def duty_view(db, org_id: str, department_id: str, now_local) -> dict:
    """The published roster of one department for the week of `now_local`: whether it is filled in, who is on duty right now
    (rostered and not on approved leave), the week as a grid, and the hours nobody is rostered. Read only."""
    today = now_local.date()
    monday = today - timedelta(days=today.weekday())
    days = _days(monday - timedelta(days=1), monday + timedelta(days=6))
    members = [s for s in _members(hr._staff_rows(db, org_id), department_id) if _on_the_books(s, today)]
    ids = [s["id"] for s in members]
    rows = _roster_rows(db, org_id, days[0], days[-1], ids)
    off = _leave_days(_requests(db, org_id, since=days[0], kind="leave", status=["approved"]))
    week = {d.isoformat() for d in days[1:]}
    filled = any(k[1] in week and cell_spans(r.get("published")) for k, r in rows.items())

    def spans_on(staff_id: str, day: date) -> list:
        key = (staff_id, day.isoformat())
        return [] if key in off else cell_spans((rows.get(key) or {}).get("published"))

    now_min = now_local.hour * 60 + now_local.minute
    on_now = []
    for s in members:
        here = any(a <= now_min < b for a, b in spans_on(s["id"], today))
        late = any(a <= now_min + 1440 < b for a, b in spans_on(s["id"], today - timedelta(days=1)))
        if here or late:
            on_now.append(s)

    grid, gaps = [], []
    for s in members:
        cells = []
        for d in days[1:]:
            key = (s["id"], d.isoformat())
            sp = cell_spans((rows.get(key) or {}).get("published"))
            cells.append({"day": d.isoformat(), "leave": key in off, "shift": bool(sp) and key not in off})
        grid.append({"id": s["id"], "name": s["full_name"], "user_id": s.get("user_id"), "cells": cells})
    for d in days[1:]:
        busy = [False] * 24
        for s in members:
            for day, add in ((d - timedelta(days=1), -1440), (d, 0)):
                for a, b in spans_on(s["id"], day):
                    for h in range(24):
                        if a + add <= h * 60 + 30 < b + add:
                            busy[h] = True
        start = None
        for h in range(25):
            free = h < 24 and not busy[h]
            if free and start is None:
                start = h
            if not free and start is not None:
                gaps.append({"day": d.isoformat(), "from": f"{start:02d}:00", "to": f"{h % 24:02d}:00"})
                start = None
    return {"filled": filled, "on_now": [{"id": s["id"], "name": s["full_name"], "user_id": s.get("user_id")} for s in on_now],
            "grid": grid, "gaps": gaps if filled else [], "week": monday.isoformat()}
