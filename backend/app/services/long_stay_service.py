"""
app/services/long_stay_service.py
---------------------------------
LONG-STAY-1: a stay with no end date. The guest pays whenever and however much they like.

How it is held: an ordinary night booking with open_ended = true, whose check_out is always tomorrow. Each day one more night
is priced and added to nightly_rates, so the bill, the reports and check-out work exactly as for any other stay. The database
keeps the room from everyone else for all later dates (see 2027_02_11_long_stay_1.sql).

long_stay = {rate_kobo, free_every, free_nights, pays, approval: waiting|approved, asked_by, approved_by, ended_at, reminded_for}
Free nights are earned after paid nights have been stayed: with 3 per 30, nights 31-33 are free, then 64-66, and so on.
"""
from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from app.services.hospitality_service import HospError

logger = logging.getLogger(__name__)

LEAVE_RULES = ("regular", "no_refund", "manager")
PAYS = ("weekly", "monthly", "any")
BACKDATE_DAYS = 365          # a manager can bring in a guest who was already staying before this was recorded
KEPT_LABEL = "Long stay: unused payment kept"
RULE_DEFAULTS = {"free_every": 30, "free_nights": 0, "leave_rule": "regular", "warn_days": 5}
HORIZON_DAYS = 3650


# ---------------------------------------------------------------- rules
def rules(db, org_id: str, property_id: Any) -> dict:
    s = hosp.ensure_settings(db, org_id, property_id)
    out = {k: s.get("long_" + k) for k in RULE_DEFAULTS}
    return {k: (RULE_DEFAULTS[k] if v is None else v) for k, v in out.items()}


def save_rules(db, org_id: str, property_id: Any, body: dict) -> dict:
    rs._property(db, org_id, property_id)
    hosp.ensure_settings(db, org_id, property_id)
    rule = body.get("leave_rule")
    if rule not in LEAVE_RULES:
        raise rs._bad("Choose what happens when a guest leaves early.", "leave_rule")
    patch = {"long_free_every": hosp._int(body.get("free_every"), "free_every", 1, 365),
             "long_free_nights": hosp._int(body.get("free_nights"), "free_nights", 0, 90),
             "long_warn_days": hosp._int(body.get("warn_days"), "warn_days", 0, 60),
             "long_leave_rule": rule, "updated_at": rs._now()}
    db.table("hospitality_settings").update(patch).eq("org_id", org_id).eq("property_id", str(property_id)).execute()
    return rules(db, org_id, property_id)


# ---------------------------------------------------------------- nights and money
def _free_night(index: int, terms: dict) -> bool:
    every, free = int(terms.get("free_every") or 0), int(terms.get("free_nights") or 0)
    return free > 0 and every > 0 and index % (every + free) >= every


def _money_in(db, org_id: str, r: dict) -> int:
    """What the guest has paid towards rooms: money in, less money back and less what extras took."""
    f = folio._view(db, org_id, r)
    return f["net_paid_kobo"] - max(0, f["extras_kobo"] - f["discounts_kobo"])


def night_rates(r: dict, last: date, paid_kobo: int, agreed_after: Optional[date] = None) -> list:
    """Every night from check-in to `last` inclusive. Nights already priced never change. A free night is only given
    when the nights before it have been paid for; otherwise it is charged like any other. Nights after `agreed_after`
    are still to come (a leaving date was just set): they follow the free pattern, to be paid as usual."""
    terms = r.get("long_stay") or {}
    ci = rs._date(r["check_in"], "x")
    kept = {str(x["date"])[:10]: int(x["rate_kobo"]) for x in (r.get("nightly_rates") or [])}
    rate = int(terms.get("rate_kobo") or 0)
    out, total = [], 0
    for i in range((last - ci).days + 1):
        day = ci + timedelta(days=i)
        iso = day.isoformat()
        if iso in kept:
            price = kept[iso]
        else:
            to_come = agreed_after is not None and day > agreed_after
            price = 0 if _free_night(i, terms) and (to_come or paid_kobo >= total) else rate
        total += price
        out.append({"date": iso, "rate_kobo": price})
    return out


def roll(db, org_id: str, r: dict, today: Optional[date] = None) -> dict:
    """Charge every night up to and including today. Returns the booking as it now stands. Safe to call often."""
    if not r.get("open_ended") or r.get("status") != "checked_in":
        return r
    today = today or rs.today_for(rs._property(db, org_id, r["property_id"]))
    want = today + timedelta(days=1)
    if rs._date(r["check_out"], "x") >= want:
        return r
    rates = night_rates(r, today, _money_in(db, org_id, r))
    patch = {"check_out": want.isoformat(), "nights": len(rates), "nightly_rates": rates,
             "total_kobo": sum(x["rate_kobo"] for x in rates), "updated_at": rs._now()}
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    return {**r, **patch}


def open_stays(db, org_id: Optional[str] = None, property_id: Any = None) -> list:
    """Live bookings with no end date. Empty (never an error) before the database change has been run."""
    try:
        q = db.table("reservations").select("*").eq("open_ended", True).in_("status", list(rs.ACTIVE))
        if org_id:
            q = q.eq("org_id", org_id)
        if property_id:
            q = q.eq("property_id", str(property_id))
        return [r for r in rs._rows(q.execute()) if r.get("open_ended")]
    except Exception:
        logger.warning("long stays could not be read", exc_info=True)
        return []


def roll_all(db, org_id: Optional[str] = None, property_id: Any = None) -> int:
    n = 0
    for r in open_stays(db, org_id, property_id):
        try:
            if roll(db, r["org_id"], r) is not r:
                n += 1
        except Exception:
            logger.warning("long stay could not be charged res=%s", r.get("id"), exc_info=True)
    return n


def cover(db, org_id: str, r: dict, today: date) -> dict:
    """How far the money reaches: paid_up_to is the first morning the guest has not paid for."""
    terms = r.get("long_stay") or {}
    money = max(0, _money_in(db, org_id, r))
    ci = rs._date(r["check_in"], "x")
    rates = [int(x["rate_kobo"]) for x in (r.get("nightly_rates") or [])]
    covered, spent = 0, 0
    for price in rates:
        if spent + price > money:
            break
        spent += price
        covered += 1
    if covered == len(rates):
        rate = int(terms.get("rate_kobo") or 0)
        while covered < HORIZON_DAYS:
            price = 0 if _free_night(covered, terms) and money >= spent else rate
            if rate <= 0 or spent + price > money:
                break
            spent += price
            covered += 1
    until = ci + timedelta(days=covered)
    f = folio._view(db, org_id, r)
    # nights that have started but are not paid for count as behind
    started = max(0, (today - ci).days + 1) if r.get("status") == "checked_in" else 0
    return {"paid_up_to": until.isoformat(), "days_left": (until - today).days,
            "nights_behind": max(0, started - covered), "nights_charged": len(rates),
            "free_given": sum(1 for p in rates if p == 0), "paid_kobo": f["net_paid_kobo"], "used_kobo": f["charges_kobo"],
            "unused_kobo": max(0, -f["balance_kobo"]), "owed_kobo": max(0, f["balance_kobo"])}


def summary(db, org_id: str, reservation_id: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    terms = r.get("long_stay")
    if not terms:
        return {"long_stay": False}
    prop = rs._property(db, org_id, r["property_id"])
    today = rs.today_for(prop)
    r = roll(db, org_id, r, today)
    return {"long_stay": True, "open": bool(r.get("open_ended")), "status": r["status"], "terms": terms,
            "rules": rules(db, org_id, r["property_id"]), **cover(db, org_id, r, today)}


def listing(db, org_id: str, property_id: Any) -> dict:
    """For the Home notices: long stays waiting for approval, and those whose money is running out."""
    prop = rs._property(db, org_id, property_id)
    today = rs.today_for(prop)
    warn = int(rules(db, org_id, prop["id"])["warn_days"])
    units = {str(u["id"]): u.get("number") for u in rs._all_units(db, org_id, prop["id"])}
    waiting, running = [], []
    for r in open_stays(db, org_id, prop["id"]):
        terms = r.get("long_stay") or {}
        base = {"reservation_id": r["id"], "guest_name": r.get("guest_name"), "room": units.get(str(r.get("unit_id")))}
        if terms.get("approval") == "waiting":
            waiting.append({**base, "rate_kobo": terms.get("rate_kobo")})
            continue
        if r.get("status") != "checked_in":
            continue
        r = roll(db, org_id, r, today)
        c = cover(db, org_id, r, today)
        if c["days_left"] <= warn:
            running.append({**base, **{k: c[k] for k in ("paid_up_to", "days_left", "nights_behind", "owed_kobo")}})
    running.sort(key=lambda x: x["days_left"])
    return {"waiting": waiting, "running_out": running}


# ---------------------------------------------------------------- start, approve, leave
def _notify(db, org_id: str, r: dict, kind: str, title: str, body: str) -> None:
    """Tell the manager. Never raises."""
    try:
        from app.services import demo_service as ds
        mgr = ds._get_manager_id(db, org_id)
        if not mgr:
            return
        db.table("notifications").insert({"id": str(uuid.uuid4()), "org_id": org_id, "user_id": mgr, "type": kind, "title": title,
                                          "body": body, "resource_type": "long_stay", "resource_id": str(r["id"]),
                                          "is_read": False, "created_at": rs._now()}).execute()
        try:
            from app.routers.push_notifications import send_push_notification
            send_push_notification(db=db, user_id=mgr, title=title, body=body)
        except Exception:
            logger.warning("long stay push failed", exc_info=True)
    except Exception:
        logger.warning("could not tell a manager about a long stay res=%s", r.get("id"), exc_info=True)


def create(db, org_id: str, user_id: Optional[str], body: dict, is_manager: bool = False, today: Optional[date] = None) -> dict:
    prop = rs._property(db, org_id, body.get("property_id"))
    today = today or rs.today_for(prop)
    ci = rs._date(body.get("check_in") or today.isoformat(), "check_in")
    if ci < today and not is_manager:
        raise rs._bad("Only a manager can add a guest who has already been staying.", "check_in")
    if (today - ci).days > BACKDATE_DAYS:
        raise rs._bad("The start date can be up to a year back.", "check_in")
    unit_id = body.get("unit_id")
    if not unit_id:
        raise rs._bad("Choose the room.", "unit_id")
    pays = body.get("pays") or "any"
    if pays not in PAYS:
        raise rs._bad("Choose how the guest usually pays.", "pays")
    amount = body.get("amount_kobo") or 0
    if amount:
        folio._kobo(amount, "amount")
        if body.get("method") not in folio.PAY_METHODS:
            raise rs._bad("Choose how the guest paid.", "method")
        folio._pick_account(db, org_id, str(prop["id"]), body.get("method"), body.get("payment_account_id"))
    # every later date must be free, because nobody knows when this guest leaves
    far = ci + timedelta(days=HORIZON_DAYS)
    res, blocks = rs._load_busy(db, org_id, prop["id"], ci, far)
    if not rs._free([{"id": unit_id}], res, blocks, ci, far):
        raise HospError("ROOM_TAKEN", "That room has a later booking or is blocked. Choose another room, or move that booking first.", 409)
    try:
        db.table("reservations").select("open_ended").eq("org_id", org_id).limit(1).execute()
    except Exception:
        raise HospError("NOT_READY", "Long stays are not set up yet: the database change has to be run first.", 503)
    made = rs.create_reservation(db, org_id, user_id, {
        "property_id": str(prop["id"]), "unit_type_id": body.get("unit_type_id"), "unit_id": str(unit_id),
        "check_in": ci.isoformat(), "check_out": (ci + timedelta(days=1)).isoformat(), "source": "walk_in" if ci == today else "staff",
        "adults": body.get("adults") or 1, "children": body.get("children") or 0, "notes": body.get("notes"),
        "guest_name": body.get("guest_name"), "guest_phone": body.get("guest_phone"), "guest_email": body.get("guest_email"),
    }, today=min(ci, today), is_manager=is_manager)
    regular = int(made["nightly_rates"][0]["rate_kobo"])
    rate = folio._kobo(body["rate_kobo"], "rate_kobo") if is_manager and body.get("rate_kobo") else regular
    mine = rules(db, org_id, prop["id"])
    terms = {"rate_kobo": rate, "free_every": mine["free_every"], "free_nights": mine["free_nights"], "pays": pays,
             "approval": "approved" if is_manager else "waiting", "asked_by": user_id, "approved_by": user_id if is_manager else None,
             "id_type": body.get("id_type"), "id_number": body.get("id_number"), "already_staying": ci < today}
    rates = [{"date": ci.isoformat(), "rate_kobo": rate}]
    patch = {"open_ended": True, "long_stay": terms, "nightly_rates": rates, "total_kobo": rate, "deposit_due_kobo": 0, "updated_at": rs._now()}
    try:
        db.table("reservations").update(patch).eq("org_id", org_id).eq("id", made["id"]).execute()
    except Exception:
        rs.cancel(db, org_id, user_id, made["id"], "Room was taken while starting a long stay", today=today)
        raise HospError("ROOM_TAKEN", "That room has a later booking. Choose another room.", 409)
    r = {**made, **patch}
    rs._event(db, org_id, r["id"], "long_stay_started", user_id, {"rate_kobo": rate})
    if amount:
        folio.record_payment(db, org_id, user_id, r["id"], amount, body.get("method"),
                             payment_account_id=body.get("payment_account_id"), advance=True)
    note = None
    if is_manager:
        r, note = _check_in_if_due(db, org_id, user_id, r, min(ci, today))     # an earlier start date is kept
        r = roll(db, org_id, r, today)                                          # and every night since is charged
    else:
        _notify(db, org_id, r, "hotel_long_stay_request", f"Approve a long stay for {r.get('guest_name')}",
                f"No end date, {folio._money(rate)} a night. Open the booking to approve or decline.")
    return {**r, "note": note}


def _check_in_if_due(db, org_id: str, user_id: Optional[str], r: dict, today: date) -> tuple:
    if rs._date(r["check_in"], "x") > today or r.get("status") == "checked_in":
        return r, None
    terms = r.get("long_stay") or {}
    try:
        done = rs.check_in(db, org_id, user_id, r["id"], {"id_type": terms.get("id_type"), "id_number": terms.get("id_number")},
                           today=today, is_manager=True)
        return {**r, **{k: done[k] for k in ("status", "checked_in_at") if k in done}}, None
    except HospError as e:
        return r, f"Approved. Check the guest in from the booking: {e.message}"


def approve(db, org_id: str, manager_id: Optional[str], reservation_id: Any, body: Optional[dict] = None, today: Optional[date] = None) -> dict:
    body = body or {}
    r = rs._reservation(db, org_id, reservation_id)
    terms = dict(r.get("long_stay") or {})
    if terms.get("approval") != "waiting" or r.get("status") not in ("confirmed", "held"):
        raise HospError("INVALID_STATE", "This booking is not waiting for approval.", 409)
    today = today or rs.today_for(rs._property(db, org_id, r["property_id"]))
    if body.get("free_nights") is not None:
        terms["free_nights"] = hosp._int(body["free_nights"], "free_nights", 0, 90)
    if body.get("rate_kobo"):
        terms["rate_kobo"] = folio._kobo(body["rate_kobo"], "rate_kobo")
    terms.update({"approval": "approved", "approved_by": manager_id})
    rates = [{**x, "rate_kobo": terms["rate_kobo"]} for x in (r.get("nightly_rates") or [])]
    patch = {"long_stay": terms, "nightly_rates": rates, "total_kobo": sum(x["rate_kobo"] for x in rates), "updated_at": rs._now()}
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    rs._event(db, org_id, r["id"], "long_stay_approved", manager_id, {})
    r, note = _check_in_if_due(db, org_id, manager_id, {**r, **patch}, today)
    return {**r, "note": note}


def decline(db, org_id: str, manager_id: Optional[str], reservation_id: Any, reason: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    if (r.get("long_stay") or {}).get("approval") != "waiting":
        raise HospError("INVALID_STATE", "This booking is not waiting for approval.", 409)
    why = hosp._text(reason, "reason", 300)
    if not why or len(why) < 3:
        raise rs._bad("Say why it is declined.", "reason")
    return rs.cancel(db, org_id, manager_id, r["id"], f"Long stay declined: {why}")


def set_leaving(db, org_id: str, user_id: Optional[str], reservation_id: Any, leaving: Any, today: Optional[date] = None) -> dict:
    """The guest has said when they are going: from now on it is an ordinary stay with an end date."""
    r = rs._reservation(db, org_id, reservation_id)
    if not r.get("open_ended") or r.get("status") not in rs.ACTIVE:
        raise HospError("INVALID_STATE", "This stay already has an end date.", 409)
    today = today or rs.today_for(rs._property(db, org_id, r["property_id"]))
    r = roll(db, org_id, r, today)
    day = rs._date(leaving, "leaving")
    ci = rs._date(r["check_in"], "x")
    if day <= max(today, ci):
        raise rs._bad("Choose a date after today. To leave today, use Check out.", "leaving")
    if (day - ci).days > 365:
        raise rs._bad("Choose a date within a year of the start.", "leaving")
    rates = night_rates(r, day - timedelta(days=1), _money_in(db, org_id, r), agreed_after=today)
    patch = {"open_ended": False, "check_out": day.isoformat(), "nights": len(rates), "nightly_rates": rates,
             "total_kobo": sum(x["rate_kobo"] for x in rates), "long_stay": {**(r.get("long_stay") or {}), "ended_at": rs._now()},
             "updated_at": rs._now()}
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    rs._event(db, org_id, r["id"], "leaving_date_set", user_id, {"date": day.isoformat()})
    return {**r, **patch}


def leaving_keep(db, org_id: str, r: dict, held: int, is_manager: bool, keep_kobo: Any, keep_reason: Any) -> tuple:
    """(how much of the unused money the hotel keeps at this check-out, why). Follows the branch's rule."""
    if not r.get("long_stay") or held <= 0:
        return 0, None
    rule = rules(db, org_id, r["property_id"])["leave_rule"]
    if rule == "no_refund":
        return held, "Hotel rule: no refund for the paid period"
    if rule != "manager":
        return 0, None
    if not is_manager:
        raise HospError("MANAGER_DECIDES", f"{folio._money(held)} is unused. A manager decides the refund, so a manager must check this guest out.", 409)
    if keep_kobo in (None, "", 0):
        return 0, None
    keep = folio._kobo(keep_kobo, "keep_kobo")
    why = hosp._text(keep_reason, "keep_reason", 200)
    if keep > held or not why or len(why) < 3:
        raise rs._bad("Keep no more than the unused money, and say why.", "keep_kobo")
    return keep, why


def send_reminders(db) -> int:
    """Once per paid period, a few days before the money runs out."""
    sent = 0
    for r in open_stays(db):
        try:
            terms = r.get("long_stay") or {}
            if r.get("status") != "checked_in" or terms.get("approval") == "waiting":
                continue
            org = r["org_id"]
            today = rs.today_for(rs._property(db, org, r["property_id"]))
            r = roll(db, org, r, today)
            c = cover(db, org, r, today)
            if c["days_left"] > int(rules(db, org, r["property_id"])["warn_days"]) or terms.get("reminded_for") == c["paid_up_to"]:
                continue
            title = (f"{r.get('guest_name')} owes {folio._money(c['owed_kobo'])}" if c["owed_kobo"]
                     else f"{r.get('guest_name')}: money runs out on {c['paid_up_to']}")
            _notify(db, org, r, "hotel_long_stay_due", title, "Long stay. Collect the next payment.")
            db.table("reservations").update({"long_stay": {**terms, "reminded_for": c["paid_up_to"]}}).eq("org_id", org).eq("id", r["id"]).execute()
            sent += 1
        except Exception:
            logger.warning("long stay reminder failed res=%s", r.get("id"), exc_info=True)
    return sent
