"""
app/services/hr_attendance_service.py
-------------------------------------
HR-3: clock in and out, the daily code, attendance, and shift handover.

A person clocks in on their own phone by typing the 4-digit code shown at work; a head or HR marks in people
without a login, and corrects times (every correction is kept with the name and reason). One record per person
per day, on the day the shift STARTS, so a night shift stays whole. Late, absent and "no clock out" are worked
out when read, from the published roster. Absences are only counted from the day after attendance was first used.

Who may do what: the same as roster and leave (hr_time_service). Nobody corrects their own times except the owner.
S1: org_id only ever comes from the signed-in user; every query is filtered by it.
"""
from __future__ import annotations

import hashlib
import hmac
import io
import secrets
import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from app.services import hr_service as hr
from app.services import hr_time_service as ht

LAGOS = ZoneInfo("Africa/Lagos")
MAX_CODE_TRIES = 8
EARLY = timedelta(hours=4)          # how long before a shift a clock-in still counts for it
RULES = {"late_after_min": 15, "code_reset_hour": 4, "code_for_in": True, "code_for_out": False}


# ───────────────────────────── time ─────────────────────────────

def _clock() -> datetime:
    return datetime.now(LAGOS)


def _local(ts) -> Optional[datetime]:
    if not ts:
        return None
    v = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    return (v if v.tzinfo else v.replace(tzinfo=timezone.utc)).astimezone(LAGOS)


def _hm(ts) -> Optional[str]:
    v = _local(ts)
    return f"{v:%H:%M}" if v else None


def _at(day: date, hhmm: str) -> datetime:
    return datetime.combine(day, time.fromisoformat(hhmm), tzinfo=LAGOS)


def _window(day: date, shift: dict) -> tuple:
    start = _at(day, shift["start"])
    end = _at(day, shift.get("end2") or shift["end"])
    return start, end + timedelta(days=1) if end <= start else end


def _late(day: date, shift: Optional[dict], clock_in, rules: dict) -> int:
    if not shift or not clock_in:
        return 0
    mins = int((_local(clock_in) - _window(day, shift)[0]).total_seconds() // 60)
    return mins if mins > rules["late_after_min"] else 0


def _missed_out(r: dict, now: datetime) -> bool:
    if r.get("clock_out"):
        return False
    shift = r.get("shift")
    if shift:
        return now > _window(ht._d(r["day"]), shift)[1] + timedelta(hours=2)
    return now - _local(r["clock_in"]) > timedelta(hours=16)


def _hours(r: dict) -> float:
    if not r.get("clock_out"):
        return 0.0
    a, b = _local(r["clock_in"]), _local(r["clock_out"])
    secs = (b - a).total_seconds()
    shift = r.get("shift") or {}
    if shift.get("start2"):           # the break in a split shift is not worked time
        day = ht._d(r["day"])
        gap_a, gap_b = _at(day, shift["end"]), _at(day, shift["start2"])
        secs -= max(0.0, (min(b, gap_b) - max(a, gap_a)).total_seconds())
    return round(max(0.0, secs) / 3600, 2)


# ───────────────────────────── rules and the code ─────────────────────────────

def _cfg(db, org_id: str) -> dict:
    row = dict(ht._settings(db, org_id))
    for k, v in RULES.items():
        if row.get(k) is None:
            row[k] = v
    if not row.get("code_secret"):
        db.table("hr_settings").update({"code_secret": secrets.token_hex(24)}).eq("org_id", org_id).is_("code_secret", "null").execute()
        row["code_secret"] = hr._rows(db.table("hr_settings").select("code_secret").eq("org_id", org_id).limit(1).execute())[0]["code_secret"]
    return row


def _code_for(cfg: dict, org_id: str, now: datetime) -> tuple:
    day = (now - timedelta(hours=cfg["code_reset_hour"])).date()
    digest = hmac.new(cfg["code_secret"].encode(), f"{org_id}|{day.isoformat()}".encode(), hashlib.sha256).hexdigest()
    return f"{int(digest[:8], 16) % 10000:04d}", day


def _public_rules(cfg: dict) -> dict:
    return {k: cfg[k] for k in RULES}


def _check_code(db, cfg: dict, staff: dict, typed: Optional[str], now: datetime) -> None:
    today = now.date().isoformat()
    fails = int(staff.get("code_fails") or 0) if str(staff.get("code_fail_day")) == today else 0
    if fails >= MAX_CODE_TRIES:
        raise hr._err("Too many wrong codes today. Ask your head of department to mark you in.", "code", "TOO_MANY", 429)
    code, _ = _code_for(cfg, staff["org_id"], now)
    if not hmac.compare_digest(str(typed or ""), code):
        db.table("hr_staff").update({"code_fails": fails + 1, "code_fail_day": today}).eq("id", staff["id"]).eq("org_id", staff["org_id"]).execute()
        raise hr._err("That is not today's code. Check the screen and try again.", "code")


def _need_run(ctx: dict) -> None:
    if not ctx["manage"] and not ctx["headed"]:
        raise hr._err("You don't have access to HR.", None, "FORBIDDEN", 403)


def code(db, org: dict) -> dict:
    ctx = ht._context(db, org)
    _need_run(ctx)
    cfg = _cfg(db, ctx["org_id"])
    now = _clock()
    value, day = _code_for(cfg, ctx["org_id"], now)
    row = hr._rows(db.table("organisations").select("name").eq("id", ctx["org_id"]).limit(1).execute())
    return {"code": value, "day": day.isoformat(), "reset_hour": cfg["code_reset_hour"], "business": (row[0].get("name") if row else None)}


def save_rules(db, org: dict, data: dict) -> dict:
    org_id = hr._need(org)
    _cfg(db, org_id)
    change = {k: data[k] for k in RULES if data.get(k) is not None}
    if change:
        db.table("hr_settings").update(change).eq("org_id", org_id).execute()
        hr._audit(db, org_id, org.get("id"), "hr.attendance_rules_saved", org_id, change)
    return {"saved": True}


# ───────────────────────────── reading records ─────────────────────────────

def _all(make) -> list:
    """The database hands back at most 1,000 rows at a time; a month of attendance can be more."""
    out, start = [], 0
    while True:
        page = hr._rows(make().range(start, start + 999).execute())
        out += page
        if len(page) < 1000:
            return out
        start += 1000


def _records(db, org_id: str, first: date, last: date, staff_ids: Optional[list] = None) -> dict:
    if staff_ids is not None and not staff_ids:
        return {}

    def make():
        q = db.table("hr_attendance").select("*").eq("org_id", org_id).gte("day", first.isoformat()).lte("day", last.isoformat())
        if staff_ids is not None:
            q = q.in_("staff_id", staff_ids)
        return q.order("id")
    return {(r["staff_id"], str(r["day"])[:10]): r for r in _all(make)}


def _published(db, org_id: str, first: date, last: date, staff_ids: list) -> dict:
    """{(staff_id, day): published shift} - rest days and empty boxes left out."""
    if not staff_ids:
        return {}

    def make():
        return db.table("hr_roster").select("*").eq("org_id", org_id).gte("day", first.isoformat()).lte("day", last.isoformat()
                                                                                                      ).in_("staff_id", staff_ids).order("id")
    return {(r["staff_id"], str(r["day"])[:10]): r["published"] for r in _all(make) if (r.get("published") or {}).get("kind") == "shift"}


def _on_leave(db, org_id: str, since: date) -> dict:
    return ht._leave_days(ht._requests(db, org_id, since=since, kind="leave", status="approved"))


def _open_record(db, org_id: str, staff_id: str, now: datetime) -> Optional[dict]:
    rows = _records(db, org_id, now.date() - timedelta(days=1), now.date(), [staff_id])
    live = [r for r in rows.values() if not r.get("clock_out") and now - _local(r["clock_in"]) <= timedelta(hours=24)]
    return max(live, key=lambda r: str(r["clock_in"])) if live else None


def _shift_for(db, org_id: str, staff_id: str, now: datetime) -> tuple:
    """(day, shift or None, existing record or None) a clock-in right now would belong to."""
    today = now.date()
    yesterday = today - timedelta(days=1)
    shifts = _published(db, org_id, yesterday, today, [staff_id])
    done = _records(db, org_id, yesterday, today, [staff_id])
    leave = _on_leave(db, org_id, yesterday)
    for day in (yesterday, today):
        key = (staff_id, day.isoformat())
        shift = shifts.get(key)
        if shift and key not in done and key not in leave:
            start, end = _window(day, shift)
            if start - EARLY <= now <= end:
                return day, shift, None
    key = (staff_id, today.isoformat())
    shift = shifts.get(key)
    if shift and (key in leave or now > _window(today, shift)[1]):
        shift = None
    return today, shift, done.get(key)


def _shift_view(day: date, shift: Optional[dict]) -> Optional[dict]:
    return {"day": day.isoformat(), **{k: shift.get(k) for k in ("name", "start", "end", "start2", "end2", "area")}} if shift else None


# ───────────────────────────── departments and handover helpers ─────────────────────────────

def _dept_raw(db, org_id: str, department_id: Optional[str]) -> Optional[dict]:
    return next((d for d in hr._org(db, org_id)["departments"] if d.get("id") == department_id), None)


def _handover_on(d: Optional[dict]) -> bool:
    return bool(d) and d.get("handover_on", True) is not False


def _handover_view(h: dict) -> dict:
    return {"id": h["id"], "day": str(h["day"])[:10], "shift_name": h.get("shift_name"), "notes": h.get("notes") or [],
            "ticks": h.get("ticks") or [], "received_name": h.get("received_name"), "received_at": _hm(h.get("received_at")),
            "problem": h.get("problem"), "left_at": _hm(h.get("updated_at"))}


def _issue_view(i: dict) -> dict:
    return {"id": i["id"], "title": i["title"], "detail": i.get("detail"), "added_name": i.get("added_name"),
            "since": _local(i["created_at"]).date().isoformat() if i.get("created_at") else None}


def _open_issues(db, org_id: str, department_id: str) -> list:
    rows = hr._rows(db.table("hr_issues").select("*").eq("org_id", org_id).eq("department_id", department_id).is_("done_at", "null").execute())
    return [_issue_view(i) for i in sorted(rows, key=lambda i: str(i.get("created_at")))]


def _waiting_handover(db, org_id: str, department_id: str, staff_id: str, mine: Optional[dict], now: datetime) -> Optional[dict]:
    """The newest handover left by someone else, not yet received, from a shift other than mine."""
    since = (now.date() - timedelta(days=1)).isoformat()
    rows = hr._rows(db.table("hr_handovers").select("*").eq("org_id", org_id).eq("department_id", department_id).gte("day", since).execute())
    out = []
    for h in rows:
        if h.get("received_at") or now - _local(h["updated_at"]) > timedelta(hours=20):
            continue
        if any(n.get("staff_id") == staff_id for n in h.get("notes") or []):
            continue
        if mine and str(h["day"])[:10] == str(mine["day"])[:10] and h.get("shift_id") == ((mine.get("shift") or {}).get("shift_id") or ""):
            continue
        out.append(h)
    return max(out, key=lambda h: str(h["updated_at"])) if out else None


def _save_issue(db, org_id: str, department_id: str, title: str, detail: Optional[str], by: str) -> None:
    title = " ".join(str(title or "").split())
    if not title:
        raise hr._err("Say what the issue is.", "title")
    db.table("hr_issues").insert({"org_id": org_id, "department_id": department_id, "title": title[:120],
                                  "detail": (" ".join(str(detail or "").split())[:300]) or None, "added_name": by,
                                  "created_at": _clock().isoformat()}).execute()


# ───────────────────────────── my clock ─────────────────────────────

def _me(db, org: dict) -> tuple:
    ctx = ht._context(db, org)
    s = ctx["me"]
    if not s or s.get("status") != "active":
        raise hr._err("You don't have a staff record that can clock in. Ask HR.", None, "FORBIDDEN", 403)
    return ctx, s


def my_clock(db, org: dict) -> dict:
    ctx = ht._context(db, org)
    s = ctx["me"]
    if not s or s.get("status") != "active":
        return {"staff": None}
    org_id = ctx["org_id"]
    cfg = _cfg(db, org_id)
    now = _clock()
    rec = _open_record(db, org_id, s["id"], now)
    if rec:
        state, day, shift = "in", ht._d(rec["day"]), rec.get("shift")
    else:
        day, shift, rec = _shift_for(db, org_id, s["id"], now)
        state = "done" if rec else "ready"
        if rec:
            shift = rec.get("shift")
    d = _dept_raw(db, org_id, s.get("department_id"))
    handover = _waiting_handover(db, org_id, d["id"], s["id"], rec if state == "in" else None, now) if _handover_on(d) else None
    month = _tally(db, org_id, cfg, [s["id"]], now.date().replace(day=1), now.date(), now)[s["id"]]
    return {"staff": {"id": s["id"], "name": s["full_name"]}, "now": now.isoformat(), "state": state,
            "shift": _shift_view(day, shift), "clock_in": _hm((rec or {}).get("clock_in")), "clock_out": _hm((rec or {}).get("clock_out")),
            "late_min": _late(day, shift, (rec or {}).get("clock_in"), cfg), "code_in": cfg["code_for_in"], "code_out": cfg["code_for_out"],
            "department": {"id": d["id"], "name": d["name"]} if d else None, "handover_on": _handover_on(d),
            "items": (d or {}).get("handover_items") or [], "handover": _handover_view(handover) if handover else None,
            "issues": _open_issues(db, org_id, d["id"]) if _handover_on(d) else [],
            "month": {"worked": month["worked"] + month["extra"], "late": month["late"]}}


def _mark_started(db, org_id: str, cfg: dict, day: date) -> None:
    if not cfg.get("attendance_from"):
        db.table("hr_settings").update({"attendance_from": (day + timedelta(days=1)).isoformat()}).eq("org_id", org_id).execute()


def clock_in(db, org: dict, typed: Optional[str]) -> dict:
    ctx, s = _me(db, org)
    org_id = ctx["org_id"]
    cfg = _cfg(db, org_id)
    now = _clock()
    if _open_record(db, org_id, s["id"], now):
        raise hr._err("You are already clocked in.", None, "CONFLICT", 409)
    day, shift, existing = _shift_for(db, org_id, s["id"], now)
    if existing:
        raise hr._err("You have already clocked in and out today. Ask your head of department to correct it.", None, "CONFLICT", 409)
    if cfg["code_for_in"]:
        _check_code(db, cfg, s, typed, now)
    try:
        db.table("hr_attendance").insert({"org_id": org_id, "staff_id": s["id"], "day": day.isoformat(), "shift": shift,
                                          "clock_in": now.isoformat(), "in_by": "self", "changes": []}).execute()
    except Exception as exc:
        raise hr._err("You are already clocked in.", None, "CONFLICT", 409) from exc
    _mark_started(db, org_id, cfg, now.date())
    return {"clock_in": f"{now:%H:%M}", "late_min": _late(day, shift, now.isoformat(), cfg)}


def clock_out(db, org: dict, data: dict) -> dict:
    ctx, s = _me(db, org)
    org_id = ctx["org_id"]
    cfg = _cfg(db, org_id)
    now = _clock()
    rec = _open_record(db, org_id, s["id"], now)
    if not rec:
        raise hr._err("You are not clocked in.", None, "CONFLICT", 409)
    if cfg["code_for_out"]:
        _check_code(db, cfg, s, data.get("code"), now)
    issues = data.get("issues") or []
    if any(not " ".join(str(i.get("title") or "").split()) for i in issues):
        raise hr._err("Say what each issue is.", "issues")
    db.table("hr_attendance").update({"clock_out": now.isoformat()}).eq("id", rec["id"]).eq("org_id", org_id).execute()
    d = _dept_raw(db, org_id, s.get("department_id"))
    left = False
    if _handover_on(d):
        note = " ".join(str(data.get("note") or "").split())[:500]
        items = d.get("handover_items") or []
        for i in issues:
            _save_issue(db, org_id, d["id"], i.get("title"), i.get("detail"), s["full_name"])
        if note or items or issues:
            _write_handover(db, org_id, d, rec, s, note, set(data.get("ticks") or []), now)
            left = True
    return {"clock_out": f"{now:%H:%M}", "handover": left}


def _write_handover(db, org_id: str, d: dict, rec: dict, s: dict, note: str, done: set, now: datetime) -> None:
    """One handover per department per shift; each person leaving that shift adds to it."""
    shift = rec.get("shift") or {}
    day = str(rec["day"])[:10]
    sid = shift.get("shift_id") or ""
    rows = hr._rows(db.table("hr_handovers").select("*").eq("org_id", org_id).eq("department_id", d["id"]).eq("day", day
                                                                                                          ).eq("shift_id", sid).execute())
    old = rows[0] if rows else None
    was = {t["id"] for t in (old or {}).get("ticks") or [] if t.get("done")}
    row = {"notes": ((old or {}).get("notes") or []) + [{"staff_id": s["id"], "name": s["full_name"], "text": note, "at": f"{now:%H:%M}"}],
           "ticks": [{"id": i["id"], "label": i["label"], "hint": i.get("hint"), "done": i["id"] in done or i["id"] in was}
                     for i in d.get("handover_items") or []],
           "updated_at": now.isoformat()}
    if old:
        db.table("hr_handovers").update(row).eq("id", old["id"]).eq("org_id", org_id).execute()
    else:
        db.table("hr_handovers").insert({"org_id": org_id, "department_id": d["id"], "day": day, "shift_id": sid,
                                         "shift_name": shift.get("name"), **row}).execute()


def receive(db, org: dict, handover_id: str, problem: Optional[str]) -> dict:
    ctx, s = _me(db, org)
    org_id = ctx["org_id"]
    now = _clock()
    rows = hr._rows(db.table("hr_handovers").select("*").eq("org_id", org_id).eq("id", handover_id).limit(1).execute())
    h = rows[0] if rows else None
    if not h or h.get("department_id") != s.get("department_id"):
        raise hr._err("That handover was not found.", None, "NOT_FOUND", 404)
    if h.get("received_at"):
        raise hr._err(f"{h.get('received_name') or 'Someone'} has already received it.", None, "CONFLICT", 409)
    if any(n.get("staff_id") == s["id"] for n in h.get("notes") or []):
        raise hr._err("Someone on the next shift has to receive it.", None, "FORBIDDEN", 403)
    if not _open_record(db, org_id, s["id"], now):
        raise hr._err("Clock in first, then receive the handover.", None, "CONFLICT", 409)
    problem = " ".join(str(problem or "").split())[:300] or None
    db.table("hr_handovers").update({"received_by": s["id"], "received_name": s["full_name"], "received_at": now.isoformat(),
                                     "problem": problem}).eq("id", handover_id).eq("org_id", org_id).execute()
    if problem:
        ids, _ = ht._approvers(db, ctx, s)
        ht._tell(db, org_id, [i for i in ids if i != org.get("id")], f"{s['full_name']} found a problem at handover", problem,
                 "hr_handover", handover_id)
    return {"done": True}


# ───────────────────────────── issues and checklist ─────────────────────────────

def _issue_dept(ctx: dict, department_id: Optional[str]) -> str:
    me = ctx["me"]
    own = me.get("department_id") if me and me.get("status") == "active" else None
    department_id = department_id or own
    if not department_id or not (department_id == own or any(d["id"] == department_id for d in ctx["mine"])):
        raise hr._err("That is not your department.", None, "FORBIDDEN", 403)
    return department_id


def add_issue(db, org: dict, data: dict) -> dict:
    ctx = ht._context(db, org)
    dept = _issue_dept(ctx, data.get("department_id"))
    by = (ctx["me"] or {}).get("full_name") or "HR"
    _save_issue(db, ctx["org_id"], dept, data.get("title"), data.get("detail"), by)
    return {"saved": True}


def done_issue(db, org: dict, issue_id: str) -> dict:
    ctx = ht._context(db, org)
    org_id = ctx["org_id"]
    rows = hr._rows(db.table("hr_issues").select("*").eq("org_id", org_id).eq("id", issue_id).limit(1).execute())
    if not rows:
        raise hr._err("That issue was not found.", None, "NOT_FOUND", 404)
    _issue_dept(ctx, rows[0]["department_id"])
    db.table("hr_issues").update({"done_at": _clock().isoformat(), "done_name": (ctx["me"] or {}).get("full_name") or "HR"}
                                 ).eq("id", issue_id).eq("org_id", org_id).execute()
    return {"done": True}


def handovers(db, org: dict, department_id: str, day: Optional[str] = None) -> dict:
    ctx = ht._context(db, org)
    ht._need_dept(ctx, department_id)
    org_id = ctx["org_id"]
    now = _clock()
    x = ht._d(day) or now.date()
    d = _dept_raw(db, org_id, department_id)
    rows = hr._rows(db.table("hr_handovers").select("*").eq("org_id", org_id).eq("department_id", department_id).eq("day", x.isoformat()).execute())
    out = [{**_handover_view(h), "state": "received" if h.get("received_at") else "waiting", "shift_id": h.get("shift_id")}
           for h in sorted(rows, key=lambda h: str(h.get("updated_at")), reverse=True)]
    # shifts that have people on them but have left nothing yet
    members = [s["id"] for s in ht._members(hr._staff_rows(db, org_id), department_id)]
    have = {h["shift_id"] for h in out}
    seen: dict = {}
    for r in _records(db, org_id, x, x, members).values():
        sid = (r.get("shift") or {}).get("shift_id") or ""
        if sid not in have:
            seen.setdefault(sid, {"name": (r.get("shift") or {}).get("name"), "on": False})
            seen[sid]["on"] |= not r.get("clock_out") and not _missed_out(r, now)
    out = [{"id": None, "state": "on" if v["on"] else "none", "shift_name": v["name"], "shift_id": k, "day": x.isoformat()}
           for k, v in seen.items()] + out
    return {"day": x.isoformat(), "today": now.date().isoformat(), "on": _handover_on(d), "items": d.get("handover_items") or [],
            "handovers": out, "issues": _open_issues(db, org_id, department_id)}


def save_checklist(db, org: dict, data: dict) -> dict:
    ctx = ht._context(db, org)
    ht._need_dept(ctx, data["department_id"])
    org_id = ctx["org_id"]
    items = []
    for i in data.get("items") or []:
        label = " ".join(str(i.get("label") or "").split())
        if not label:
            continue
        items.append({"id": i.get("id") or uuid.uuid4().hex[:10], "label": label[:80],
                      "hint": " ".join(str(i.get("hint") or "").split())[:120] or None})
    departments = hr._org(db, org_id)["departments"]
    for d in departments:
        if d.get("id") == data["department_id"]:
            d["handover_on"] = bool(data.get("on", True))
            d["handover_items"] = items
    db.table("organisations").update({"departments": departments}).eq("id", org_id).execute()
    hr._audit(db, org_id, org.get("id"), "hr.handover_checklist_saved", data["department_id"], {"items": len(items)})
    return {"saved": True}


# ───────────────────────────── today ─────────────────────────────

def today(db, org: dict) -> dict:
    """Who is on duty now, who is late or not in, and what at the clock or handover needs a look."""
    ctx = ht._context(db, org)
    _need_run(ctx)
    org_id = ctx["org_id"]
    cfg = _cfg(db, org_id)
    now = _clock()
    day = now.date()
    yesterday = day - timedelta(days=1)
    staff = hr._staff_rows(db, org_id)
    ids = [s["id"] for s in staff if s.get("status") == "active"]
    shifts = _published(db, org_id, yesterday, day, ids)
    records = _records(db, org_id, yesterday, day, ids)
    leave = _on_leave(db, org_id, yesterday)
    departments, attention = [], []
    totals = {"on_duty": 0, "late": 0, "not_in": 0, "rostered": 0}
    for d in ctx["mine"]:
        people, on_leave = [], []
        for s in ht._members(staff, d["id"]):
            if (s["id"], day.isoformat()) in leave:
                on_leave.append({"id": s["id"], "name": s["full_name"]})
            picked = None
            for x in (day, yesterday):
                key = (s["id"], x.isoformat())
                rec, shift = records.get(key), shifts.get(key)
                if rec:
                    shift = rec.get("shift") or shift
                if x == yesterday:
                    # only a shift still running past midnight, or someone still clocked in from it
                    still = (rec and not rec.get("clock_out") and not _missed_out(rec, now)) or (
                        not rec and shift and key not in leave and _window(x, shift)[1] > now)
                    if rec and _missed_out(rec, now):
                        attention.append({"kind": "no_out", "title": f"{s['full_name']} did not clock out",
                                          "sub": f"{(shift or {}).get('name') or 'Shift'} on {ht._short(x)}", "staff_id": s["id"],
                                          "day": x.isoformat()})
                    if not still:
                        continue
                elif not rec and (not shift or key in leave):
                    continue
                if picked:
                    continue
                picked = (x, rec, shift)
            if not picked:
                continue
            x, rec, shift = picked
            late = _late(x, shift, (rec or {}).get("clock_in"), cfg)
            if rec:
                state = "out" if rec.get("clock_out") else "no_out" if _missed_out(rec, now) else "late" if late else "on"
            else:
                start, end = _window(x, shift)
                state = "absent" if now > end else "not_in" if now > start + timedelta(minutes=cfg["late_after_min"]) else "due"
            totals["rostered"] += 1 if shift else 0
            totals["on_duty"] += 1 if state in ("on", "late") else 0
            totals["late"] += 1 if late else 0
            totals["not_in"] += 1 if state == "not_in" else 0
            people.append({"id": s["id"], "name": s["full_name"], "job_title": s.get("job_title"), "phone": s.get("phone"),
                           "has_login": bool(s.get("user_id")), "day": x.isoformat(), "state": state, "late_min": late,
                           "in": _hm((rec or {}).get("clock_in")), "out": _hm((rec or {}).get("clock_out")),
                           "shift": _shift_view(x, shift),
                           "can_mark": ht._may_decide(ctx, org, s)})
            if state in ("not_in", "absent") and ht._may_decide(ctx, org, s):
                attention.append({"kind": "not_in", "title": f"{s['full_name']} is not clocked in",
                                  "sub": f"{d['name']} · shift started {shift['start']}", "staff_id": s["id"], "day": x.isoformat()})
        departments.append({"id": d["id"], "name": d["name"], "on_leave": on_leave,
                            "people": sorted(people, key=lambda p: (p["day"], (p["shift"] or {}).get("start") or "99", p["name"]))})
    mine = {d["id"]: d["name"] for d in ctx["mine"]}
    for h in hr._rows(db.table("hr_handovers").select("*").eq("org_id", org_id).gte("day", yesterday.isoformat()).execute()):
        age = now - _local(h["updated_at"])
        if h.get("department_id") in mine and not h.get("received_at") and timedelta(minutes=30) < age < timedelta(hours=24):
            attention.append({"kind": "handover", "title": f"{mine[h['department_id']]} handover not received",
                              "sub": f"{h.get('shift_name') or 'Shift'} shift, left {_hm(h['updated_at'])}",
                              "department_id": h["department_id"], "day": str(h["day"])[:10]})
    for f in waiting_fixes(db, org, ctx):
        attention.append({"kind": "time_fix", "title": f"{f['name']} asks to fix a time", "sub": f"{ht._short(ht._d(f['day']))} · {f['reason']}",
                          "fix_id": f["id"]})
    order = {"time_fix": 0, "not_in": 1, "no_out": 2, "handover": 3}
    return {"today": day.isoformat(), "now": f"{now:%H:%M}", "departments": departments, "totals": totals,
            "attention": sorted(attention, key=lambda a: order[a["kind"]])[:10]}


def mark(db, org: dict, data: dict) -> dict:
    """A head or HR records or corrects someone's times. The old times, the reason and the name are kept."""
    ctx = ht._context(db, org)
    org_id = ctx["org_id"]
    s = hr._one_staff(db, org_id, data["staff_id"])
    if not ht._may_decide(ctx, org, s):
        raise hr._err("Someone else has to record this one.", None, "FORBIDDEN", 403)
    reason = " ".join(str(data.get("reason") or "").split())[:200]
    if not reason:
        raise hr._err("Say why you are recording it.", "reason")
    cfg = _cfg(db, org_id)
    now = _clock()
    day = ht._d(data["day"])
    if day > now.date() or (now.date() - day).days > 62:
        raise hr._err("Choose a day in the last two months.", "day")
    key = (s["id"], day.isoformat())
    old = _records(db, org_id, day, day, [s["id"]]).get(key)
    shift = (old or {}).get("shift") or _published(db, org_id, day, day, [s["id"]]).get(key)
    came = _at(day, data["time_in"])
    if shift and came < _window(day, shift)[0] - timedelta(hours=12):     # after midnight on a night shift
        came += timedelta(days=1)
    left = None
    if data.get("time_out"):
        left = _at(came.date(), data["time_out"])
        if left <= came:
            left += timedelta(days=1)
    if came > now or (left and left > now):
        raise hr._err("That time has not happened yet.", "time_in" if came > now else "time_out")
    by = (ctx["me"] or {}).get("full_name") or next((u.get("full_name") for u in hr._users(db, org_id) if u["id"] == org.get("id")), "HR")
    change = {"by": by, "at": now.isoformat(), "reason": reason, "was_in": _hm((old or {}).get("clock_in")),
              "was_out": _hm((old or {}).get("clock_out")), "in": f"{came:%H:%M}", "out": f"{left:%H:%M}" if left else None}
    row = {"clock_in": came.isoformat(), "clock_out": left.isoformat() if left else None,
           "changes": ((old or {}).get("changes") or []) + [change]}
    if old:
        db.table("hr_attendance").update(row).eq("id", old["id"]).eq("org_id", org_id).execute()
    else:
        db.table("hr_attendance").insert({"org_id": org_id, "staff_id": s["id"], "day": day.isoformat(), "shift": shift,
                                          "in_by": "head", **row}).execute()
    _mark_started(db, org_id, cfg, now.date())
    hr._audit(db, org_id, org.get("id"), "hr.attendance_marked", s["id"], {"day": day.isoformat(), **change})
    return {"saved": True}


# ───────────────────────────── fixing a missed clock-in or clock-out (HR-4) ─────────────────────────────

FIX_DAYS = 14


def _fixes(db, org_id: str, **eq) -> list:
    q = db.table("hr_time_fixes").select("*").eq("org_id", org_id)
    for k, v in eq.items():
        q = q.eq(k, v)
    return hr._rows(q.limit(1000).execute())


def _fix_view(f: dict) -> dict:
    return {"id": f["id"], "staff_id": f["staff_id"], "day": str(f["day"])[:10], "time_in": f["time_in"], "time_out": f.get("time_out"),
            "was_in": f.get("was_in"), "was_out": f.get("was_out"), "reason": f.get("reason"), "status": f["status"],
            "decided_name": f.get("decided_name"), "decide_note": f.get("decide_note")}


def my_fixes(db, org: dict) -> dict:
    """The days I could put right, and what I have already asked."""
    ctx = ht._context(db, org)
    s = ctx["me"]
    if not s or s.get("status") != "active":
        return {"staff": None}
    org_id = ctx["org_id"]
    cfg = _cfg(db, org_id)
    now = _clock()
    first = now.date() - timedelta(days=FIX_DAYS)
    asked = sorted(_fixes(db, org_id, staff_id=s["id"]), key=lambda f: str(f.get("asked_at")), reverse=True)
    waiting = {str(f["day"])[:10] for f in asked if f["status"] == "waiting"}
    records = _records(db, org_id, first, now.date(), [s["id"]])
    days = []
    for i in range(FIX_DAYS + 1):
        x = now.date() - timedelta(days=i)
        r = records.get((s["id"], x.isoformat()))
        days.append({"day": x.isoformat(), "in": _hm((r or {}).get("clock_in")), "out": _hm((r or {}).get("clock_out"))})
    problems = [{"day": d["day"], "kind": "no_out" if d["no_out"] else "absent"}
                for d in _tally(db, org_id, cfg, [s["id"]], first, now.date(), now)[s["id"]]["days"]
                if (d["no_out"] or d["absent"]) and d["day"] not in waiting]
    return {"staff": {"id": s["id"]}, "days": days, "problems": problems[:3], "items": [_fix_view(f) for f in asked[:10]]}


def ask_fix(db, org: dict, data: dict) -> dict:
    ctx, s = _me(db, org)
    org_id = ctx["org_id"]
    now = _clock()
    day = ht._d(data["day"])
    if day > now.date() or (now.date() - day).days > FIX_DAYS:
        raise hr._err(f"You can fix days in the last {FIX_DAYS} days.", "day")
    reason = " ".join(str(data.get("reason") or "").split())[:150]
    if not reason:
        raise hr._err("Say what happened.", "reason")
    came = _at(day, data["time_in"])
    left = _at(day, data["time_out"]) if data.get("time_out") else None
    if left and left <= came:
        left += timedelta(days=1)
    if came > now or (left and left > now):
        raise hr._err("That time has not happened yet.", "time_in" if came > now else "time_out")
    if any(str(f["day"])[:10] == day.isoformat() for f in _fixes(db, org_id, staff_id=s["id"], status="waiting")):
        raise hr._err("You have already asked about that day.", None, "CONFLICT", 409)
    old = _records(db, org_id, day, day, [s["id"]]).get((s["id"], day.isoformat()))
    row = {"id": str(uuid.uuid4()), "org_id": org_id, "staff_id": s["id"], "day": day.isoformat(), "time_in": data["time_in"],
           "time_out": data.get("time_out"), "was_in": _hm((old or {}).get("clock_in")), "was_out": _hm((old or {}).get("clock_out")),
           "reason": reason, "status": "waiting", "asked_at": now.isoformat()}
    db.table("hr_time_fixes").insert(row).execute()
    ids, name = ht._approvers(db, ctx, s)
    ht._tell(db, org_id, [i for i in ids if i != org.get("id")], f"{s['full_name']} asks to fix a time", f"{ht._short(day)}: {reason}",
             "hr_time_fix", row["id"])
    return {"id": row["id"], "goes_to": name}


def waiting_fixes(db, org: dict, ctx: Optional[dict] = None) -> list:
    ctx = ctx or ht._context(db, org)
    _need_run(ctx)
    org_id = ctx["org_id"]
    rows = _fixes(db, org_id, status="waiting")
    if not rows:
        return []
    staff = {s["id"]: s for s in hr._staff_rows(db, org_id)}
    out = []
    for f in sorted(rows, key=lambda f: str(f.get("asked_at"))):
        s = staff.get(f["staff_id"])
        if s and ht._may_decide(ctx, org, s):
            out.append({**_fix_view(f), "name": s["full_name"], "job_title": s.get("job_title")})
    return out


def decide_fix(db, org: dict, fix_id: str, data: dict) -> dict:
    ctx = ht._context(db, org)
    org_id = ctx["org_id"]
    rows = hr._rows(db.table("hr_time_fixes").select("*").eq("org_id", org_id).eq("id", fix_id).limit(1).execute())
    if not rows:
        raise hr._err("That request was not found.", None, "NOT_FOUND", 404)
    f = rows[0]
    s = hr._one_staff(db, org_id, f["staff_id"])
    if not ht._may_decide(ctx, org, s):
        raise hr._err("Someone else has to answer this one.", None, "FORBIDDEN", 403)
    if f["status"] != "waiting":
        raise hr._err("This one has already been answered.", None, "CONFLICT", 409)
    by = (ctx["me"] or {}).get("full_name") or next((u.get("full_name") for u in hr._users(db, org_id) if u["id"] == org.get("id")), "HR")
    approve = bool(data.get("approve"))
    if approve:
        mark(db, org, {"staff_id": s["id"], "day": str(f["day"])[:10], "time_in": data.get("time_in") or f["time_in"],
                       "time_out": data.get("time_out") if data.get("time_in") else f.get("time_out"),
                       "reason": f"Asked by {s['full_name']}: {f['reason']}"})
    db.table("hr_time_fixes").update({"status": "approved" if approve else "declined", "decided_name": by,
                                      "decided_at": _clock().isoformat(),
                                      "decide_note": " ".join(str(data.get("note") or "").split())[:200] or None}
                                     ).eq("id", fix_id).eq("org_id", org_id).eq("status", "waiting").execute()
    ht._tell(db, org_id, [s.get("user_id")], f"Your time fix was {'approved' if approve else 'declined'}",
             f"{ht._short(ht._d(f['day']))}", "hr_time_fix", fix_id)
    return {"status": "approved" if approve else "declined"}


# ───────────────────────────── the month ─────────────────────────────

def _tally(db, org_id: str, cfg: dict, staff_ids: list, first: date, last: date, now: datetime) -> dict:
    """{staff_id: {worked, rostered, late, absent, no_out, hours, days[]}} for the days up to now."""
    last = min(last, now.date())
    shifts = _published(db, org_id, first, last, staff_ids)
    records = _records(db, org_id, first, last, staff_ids)
    leave = _on_leave(db, org_id, first)
    since = ht._d(cfg.get("attendance_from"))
    out = {i: {"worked": 0, "rostered": 0, "extra": 0, "late": 0, "absent": 0, "no_out": 0, "hours": 0.0, "days": []} for i in staff_ids}
    for staff_id in staff_ids:
        t = out[staff_id]
        for x in ht._days(first, last) if first <= last else []:
            key = (staff_id, x.isoformat())
            rec, shift = records.get(key), shifts.get(key)
            if key in leave and not rec:
                continue
            if rec:
                shift = rec.get("shift") or shift
            started = shift and _window(x, shift)[0] <= now
            absent = bool(not rec and started and since and x >= since and _window(x, shift)[1] < now)
            if not rec and not absent:
                continue
            late = _late(x, shift, (rec or {}).get("clock_in"), cfg)
            missed = bool(rec and _missed_out(rec, now))
            t["rostered"] += 1 if shift else 0
            t["worked"] += 1 if rec and shift else 0
            t["extra"] += 1 if rec and not shift else 0
            t["late"] += 1 if late else 0
            t["absent"] += 1 if absent else 0
            t["no_out"] += 1 if missed else 0
            t["hours"] += _hours(rec) if rec else 0
            change = ((rec or {}).get("changes") or [None])[-1]
            t["days"].append({"day": x.isoformat(), "shift": (shift or {}).get("name"), "in": _hm((rec or {}).get("clock_in")),
                              "out": _hm((rec or {}).get("clock_out")), "late_min": late, "absent": absent, "no_out": missed,
                              "marked": f"Marked by {change['by']}: {change['reason']}" if change else None})
        t["hours"] = round(t["hours"], 1)
        t["days"].reverse()
    return out


def _month_of(month: Optional[str], now: datetime) -> tuple:
    first = ht._d(f"{month}-01") if month else now.date().replace(day=1)
    return first, ht._add_months(first, 1) - timedelta(days=1)


def _scope_people(db, org: dict, ctx: dict, department_id: str, q: str, first: date) -> list:
    staff = hr._staff_rows(db, ctx["org_id"])
    ids = {d["id"] for d in ctx["mine"]}
    q = (q or "").strip().lower()
    out = []
    for s in staff:
        if s.get("status") == "left" and not (s.get("leaving_on") and ht._d(s["leaving_on"]) >= first):
            continue
        if not (ctx["manage"] or s.get("department_id") in ids):
            continue
        if (department_id and s.get("department_id") != department_id) or (q and q not in str(s["full_name"]).lower()):
            continue
        out.append(s)
    return sorted(out, key=lambda s: str(s["full_name"]).lower())


def month(db, org: dict, month_: Optional[str] = None, department_id: str = "", q: str = "", view: str = "all",
          limit: int = 25, offset: int = 0) -> dict:
    ctx = ht._context(db, org)
    _need_run(ctx)
    org_id = ctx["org_id"]
    cfg = _cfg(db, org_id)
    now = _clock()
    first, last = _month_of(month_, now)
    people = _scope_people(db, org, ctx, department_id, q, first)
    tally = _tally(db, org_id, cfg, [s["id"] for s in people], first, last, now)
    wanted = {"all": lambda t: True, "late": lambda t: t["late"], "absent": lambda t: t["absent"], "no_out": lambda t: t["no_out"]}
    counts = {k: sum(1 for s in people if f(tally[s["id"]])) for k, f in wanted.items()}
    shown = [s for s in people if wanted[view](tally[s["id"]])]
    items = [{"id": s["id"], "name": s["full_name"], "job_title": s.get("job_title"), "can_mark": ht._may_decide(ctx, org, s),
              **{k: v for k, v in tally[s["id"]].items() if k != "days"}} for s in shown[offset:offset + limit]]
    return {"month": first.isoformat()[:7], "today": now.date().isoformat(), "items": items, "total": len(shown), "counts": counts,
            "counting_from": cfg.get("attendance_from"), "rules": _public_rules(cfg), "manage": ctx["manage"]}


def person_month(db, org: dict, staff_id: str, month_: Optional[str] = None) -> dict:
    ctx = ht._context(db, org)
    org_id = ctx["org_id"]
    s = hr._one_staff(db, org_id, staff_id)
    if not ht._may_run(ctx, s):
        raise hr._err("You can only see people in your department.", None, "FORBIDDEN", 403)
    cfg = _cfg(db, org_id)
    now = _clock()
    first, last = _month_of(month_, now)
    return {"days": _tally(db, org_id, cfg, [staff_id], first, last, now)[staff_id]["days"]}


def export(db, org: dict, month_: Optional[str] = None, department_id: str = "") -> tuple:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    ctx = ht._context(db, org)
    _need_run(ctx)
    org_id = ctx["org_id"]
    cfg = _cfg(db, org_id)
    now = _clock()
    first, last = _month_of(month_, now)
    people = _scope_people(db, org, ctx, department_id, "", first)
    tally = _tally(db, org_id, cfg, [s["id"] for s in people], first, last, now)
    safe = lambda v: f"'{v}" if isinstance(v, str) and v[:1] in ("=", "+", "-", "@") else v     # never a formula
    book = Workbook()
    a = book.active
    a.title = "Summary"
    a.append(["Person", "Job title", "Rostered shifts worked", "Rostered shifts", "Days not rostered", "Late", "Absent", "No clock out", "Hours"])
    b = book.create_sheet("Days")
    b.append(["Person", "Day", "Shift", "In", "Out", "Minutes late", "Absent", "No clock out", "Note"])
    for s in people:
        t = tally[s["id"]]
        a.append([safe(s["full_name"]), safe(s.get("job_title")), t["worked"], t["rostered"], t["extra"], t["late"], t["absent"], t["no_out"], t["hours"]])
        for d in reversed(t["days"]):
            b.append([safe(s["full_name"]), d["day"], safe(d["shift"]), d["in"], d["out"], d["late_min"] or None,
                      "Yes" if d["absent"] else None, "Yes" if d["no_out"] else None, safe(d["marked"])])
    for sheet in (a, b):
        for c in sheet[1]:
            c.font = Font(bold=True)
        sheet.column_dimensions["A"].width = 28
        sheet.freeze_panes = "A2"
    out = io.BytesIO()
    book.save(out)
    return out.getvalue(), f"attendance-{first.isoformat()[:7]}.xlsx"


def recent(db, org_id: str, staff_id: str) -> dict:
    """Late and absent over the last 30 days, for a person's page."""
    now = _clock()
    t = _tally(db, org_id, _cfg(db, org_id), [staff_id], now.date() - timedelta(days=30), now.date(), now)[staff_id]
    return {k: t[k] for k in ("worked", "extra", "late", "absent", "no_out")}
