"""
app/services/reservation_service.py
-----------------------------------
HOSP-2a - reservations for hotels and shortlets: availability, booking, calendar, move, change dates, cancel,
check-in, check-out, no-show and room blocks. Staff routes live in app/routers/hospitality_reservations.py.

Rules
  * A stay covers the nights check_in .. check_out - 1 (check_out is the morning the guest leaves). Two stays can
    meet on a date (one leaves, the next arrives) but never share a night.
  * Every booking is given ONE specific room. The database (exclusion constraint reservations_no_overlap) refuses two
    active bookings for the same room and nights, so two people booking the last room at the same moment cannot both win.
  * Rates are frozen on the booking (nightly_rates + total_kobo). Deposit due comes from the property's settings.
  * Money is not collected here (HOSP-2b: guest bill, payments, receipts).
  * org_id comes from get_current_org only (S1); every id from a request is checked against the org.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import short_stay_rules as short_rules
from app.services.hospitality_service import HospError

logger = logging.getLogger(__name__)

ACTIVE = ("held", "confirmed", "checked_in")
SOURCES = ("walk_in", "staff", "phone", "whatsapp")
BLOCK_REASONS = ("maintenance", "owner_use", "other")
MAX_NIGHTS = 90
MAX_RANGE_DAYS = 62
CLEAN_MINUTES = 45        # estimate: a dirty room is ready this long after we look; labelled an estimate everywhere
INSPECT_MINUTES = 15
NEXT_AVAILABLE_DAYS = 14
READY_STATES = ("clean", "inspect")


def ready_states(settings: dict) -> tuple:
    """ROOM-CLEAN-1: a branch that does not use housekeeping (hk_block_checkin off) takes a guest into a room still marked dirty."""
    return READY_STATES + ("dirty", "cleaning") if (settings or {}).get("hk_block_checkin") is False else READY_STATES


def _bad(message: str, field: Optional[str] = None) -> HospError:
    return HospError("VALIDATION_ERROR", message, 422, field)


def _conflict(message: str, code: str = "ROOM_TAKEN") -> HospError:
    return HospError(code, message, 409)


def _rows(res) -> list:
    return hosp._rows(res)


def _now() -> str:
    return hosp._now()


def today_for(prop: dict) -> date:
    """Today's date where the property is."""
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo(prop.get("timezone") or "Africa/Lagos")).date()
    except Exception:
        return datetime.now(timezone(timedelta(hours=1))).date()


def _date(v: Any, field: str) -> date:
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        raise _bad("Use a date like 2026-12-24.", field)


def _stay(ci: date, co: date) -> int:
    if co <= ci:
        raise _bad("Check-out must be after check-in.", "check_out")
    n = (co - ci).days
    if n > MAX_NIGHTS:
        raise _bad(f"A stay can be up to {MAX_NIGHTS} nights.", "check_out")
    return n


def _overlap(a_start: date, a_end: date, b_start: date, b_end: date) -> bool:
    return a_start < b_end and b_start < a_end


def _is_overlap_error(exc: Exception) -> bool:
    text = str(exc).lower()
    return "reservations_no_overlap" in text or "exclusion constraint" in text or "23p01" in text


# ---------------------------------------------------------------- loading
def _property(db, org_id: str, property_id: Any) -> dict:
    return hosp._property(db, org_id, property_id)


def _unit_key(u: dict) -> tuple:
    import re
    return ([int(p) for p in re.findall(r"\d+", str(u["number"]))], str(u["number"]))


def _local_now(prop: dict) -> datetime:
    """Right now where the property is, as a plain (naive) datetime."""
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo(prop.get("timezone") or "Africa/Lagos")).replace(tzinfo=None)
    except Exception:
        return datetime.now(timezone(timedelta(hours=1))).replace(tzinfo=None)


def _units(db, org_id: str, property_id: str, type_id: Optional[str] = None) -> list:
    rows = [u for u in _rows(db.table("units").select("*").eq("org_id", org_id).eq("property_id", property_id).execute())
            if u.get("is_active", True) and u.get("hk_status") != "out_of_service"
            and (type_id is None or str(u.get("unit_type_id")) == str(type_id))]
    rows.sort(key=_unit_key)
    return rows


def _as_nights(db, org_id: str, property_id: str, rows: list) -> list:
    """SHORT-STAY-1: a short stay, rewritten as the night dates it gets in the way of, so the night checks below see it."""
    if not any(short_rules.is_hours(r) for r in rows):
        return rows
    prop = _property(db, org_id, property_id)
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, property_id)}
    tz = short_rules.zone(prop)
    out = []
    for r in rows:
        if not short_rules.is_hours(r):
            out.append(r)
            continue
        bs, be = short_rules.nights_blocked_by(short_rules.moment(r["start_at"]), short_rules.moment(r["busy_until"]), settings, tz)
        out.append({**r, "check_in": bs.isoformat(), "check_out": be.isoformat()})
    return out


def _with_open(db, org_id: str, property_id: str, rows: list) -> list:
    """LONG-STAY-1: a stay with no end date is in the way of every later date."""
    from app.services import long_stay_service as ls           # lazy: it imports this module
    stays = {str(r["id"]): r for r in ls.open_stays(db, org_id, property_id)}
    if not stays:
        return rows
    far = (date.today() + timedelta(days=ls.HORIZON_DAYS * 2)).isoformat()
    return [r for r in rows if str(r["id"]) not in stays] + [{**r, "check_out": far} for r in stays.values()]


def _load_busy(db, org_id: str, property_id: str, start: date, end: date, exclude_id: Optional[str] = None) -> tuple:
    """Active reservations and blocks that touch [start, end). A short stay comes back with the dates it blocks for night
    bookings (see _as_nights), not the day it is on: read the table directly to show or list short stays."""
    rows = [r for r in _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", property_id)
                             .in_("status", list(ACTIVE)).gte("check_out", start.isoformat()).lt("check_in", (end + timedelta(days=1)).isoformat()).execute())
            if str(r["id"]) != str(exclude_id)]
    rows = [r for r in _with_open(db, org_id, property_id, rows) if str(r["id"]) != str(exclude_id)]
    res = [r for r in _as_nights(db, org_id, property_id, rows)
           if _overlap(start, end, _date(r["check_in"], "x"), _date(r["check_out"], "x"))]
    blocks = _rows(db.table("unit_blocks").select("*").eq("org_id", org_id)
                   .gt("end_date", start.isoformat()).lt("start_date", end.isoformat()).execute())
    return res, blocks


def unit_number(db, org_id: str, r: dict) -> Optional[str]:
    """ONLINE-ROOMNO-1: the number of the room a live booking is in, for the guest. None when no room is assigned or the booking is over. Never raises."""
    if not r.get("unit_id") or r.get("status") not in ("held", "confirmed", "checked_in"):
        return None
    try:
        rows = _rows(db.table("units").select("number").eq("org_id", org_id).eq("id", str(r["unit_id"])).limit(1).execute())
        return str(rows[0]["number"]) if rows and rows[0].get("number") not in (None, "") else None
    except Exception:
        logger.warning("room number lookup failed", exc_info=True)
        return None


def _free(units: list, res: list, blocks: list, ci: date, co: date) -> list:
    """Units with no active booking and no block on any night of [ci, co)."""
    taken = {str(r["unit_id"]) for r in res if _overlap(ci, co, _date(r["check_in"], "x"), _date(r["check_out"], "x"))}
    taken |= {str(b["unit_id"]) for b in blocks if _overlap(ci, co, _date(b["start_date"], "x"), _date(b["end_date"], "x"))}
    return [u for u in units if str(u["id"]) not in taken]


def _unit_type(db, org_id: str, type_id: Any) -> dict:
    return hosp._unit_type(db, org_id, type_id)


def _rates_for(db, org_id: str, ut: dict, nights: list) -> list:
    """[{date, rate_kobo}] - a special rate on that night, else the type's base rate. One lookup for all nights."""
    overs = hosp.list_rate_overrides(db, org_id, ut["id"])
    out = []
    for n in nights:
        rate = int(ut.get("base_rate_kobo") or 0)
        for o in overs:
            if _date(o["start_date"], "x") <= n <= _date(o["end_date"], "x"):
                rate = int(o["rate_kobo"])
                break
        out.append({"date": n.isoformat(), "rate_kobo": rate})
    return out


def _nights_of(ci: date, co: date) -> list:
    return [ci + timedelta(days=i) for i in range((co - ci).days)]


def _deposit_due(settings: dict, rates: list) -> int:
    if not settings.get("deposit_required"):
        return 0
    total = sum(r["rate_kobo"] for r in rates)
    kind, value = settings.get("deposit_type"), int(settings.get("deposit_value") or 0)
    if kind == "percent":
        return min(total, (total * value + 50) // 100)
    if kind == "fixed":
        return min(total, value)
    return rates[0]["rate_kobo"] if rates else 0   # first night


# ---------------------------------------------------------------- readiness (same-day)
def _readiness(unit: dict, in_house: dict, today: date, settings: dict, now: datetime) -> dict:
    """For a unit that is free tonight: {'state': 'ready'} or {'state': 'soon', 'ready_at': iso, 'why': text}.
    Estimates only - housekeeping timings arrive in HOSP-3."""
    occupant = in_house.get(str(unit["id"]))
    if short_rules.is_hours(occupant):
        end = short_rules.moment(occupant["end_at"])
        if end <= datetime.now(timezone.utc):
            return {"state": "none"}      # over time: not released until they are checked out
        ready = (end + timedelta(minutes=CLEAN_MINUTES)).astimezone(timezone.utc).replace(tzinfo=None)
        return {"state": "soon", "ready_at": ready.isoformat(), "why": "Short stay in the room; estimate"}
    if occupant is not None:
        due = _date(occupant["check_out"], "x")
        if due < today:
            return {"state": "none"}      # overdue: not released until they are checked out
        if due == today:
            h, m = (int(x) for x in str(settings.get("check_out_time") or "12:00").split(":"))
            ready = datetime.combine(today, datetime.min.time()).replace(hour=h, minute=m) + timedelta(minutes=CLEAN_MINUTES)
            return {"state": "soon", "ready_at": ready.isoformat(), "why": "Guest due out today; estimate"}
        return {"state": "none"}
    hk = unit.get("hk_status")
    if hk == "clean" or (settings.get("hk_block_checkin") is False and hk in ready_states(settings)):   # ROOM-CLEAN-1b
        return {"state": "ready"}
    if hk == "inspect":
        return {"state": "soon", "ready_at": (now + timedelta(minutes=INSPECT_MINUTES)).isoformat(), "why": "Waiting for inspection; estimate"}
    return {"state": "soon", "ready_at": (now + timedelta(minutes=CLEAN_MINUTES)).isoformat(), "why": "Being cleaned; estimate"}


def _in_house(db, org_id: str, property_id: str) -> dict:
    """{unit_id: reservation} for every guest still in a room, whatever their dates (a stay ending today or overdue
    is not in the date window of a same-day search but the guest is still there)."""
    rows = _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", property_id)
                 .eq("status", "checked_in").execute())
    return {str(r["unit_id"]): r for r in rows}


# ---------------------------------------------------------------- availability
def availability(db, org_id: str, property_id: Any, check_in: Any, check_out: Any, today: Optional[date] = None,
                 now: Optional[datetime] = None) -> dict:
    prop = _property(db, org_id, property_id)
    ci, co = _date(check_in, "check_in"), _date(check_out, "check_out")
    n = _stay(ci, co)
    today = today or today_for(prop)
    now = now or datetime.now(timezone.utc).replace(tzinfo=None)
    if ci < today:
        raise _bad("Check-in can't be in the past.", "check_in")
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, prop["id"])}
    units = _units(db, org_id, prop["id"])
    window_end = co + timedelta(days=NEXT_AVAILABLE_DAYS + n)
    res, blocks = _load_busy(db, org_id, prop["id"], ci, window_end)
    in_house = _in_house(db, org_id, prop["id"]) if ci == today else {}
    out, soon = [], []
    for ut in hosp.list_unit_types(db, org_id, prop["id"]):
        mine = [u for u in units if str(u["unit_type_id"]) == str(ut["id"])]
        free = _free(mine, res, blocks, ci, co)
        rates = _rates_for(db, org_id, ut, _nights_of(ci, co))
        total = sum(r["rate_kobo"] for r in rates)
        entry_units = []
        for u in free:
            state = _readiness(u, in_house, today, settings, now) if ci == today else {"state": "ready"}
            if state["state"] == "none":
                continue
            row = {"id": u["id"], "number": u["number"], "floor": u.get("floor"), **state}
            entry_units.append(row)
            if state["state"] == "soon":
                soon.append({**row, "unit_type_id": ut["id"], "type_name": ut["name"]})
        nxt = None
        if not entry_units:
            for k in range(1, NEXT_AVAILABLE_DAYS + 1):
                s, e = ci + timedelta(days=k), co + timedelta(days=k)
                if _free(mine, res, blocks, s, e):
                    nxt = s.isoformat()
                    break
        out.append({"unit_type_id": ut["id"], "name": ut["name"], "max_guests": ut.get("max_guests"),
                    "available": sum(1 for x in entry_units if x["state"] == "ready"),
                    "available_soon": sum(1 for x in entry_units if x["state"] == "soon"),
                    "avg_rate_kobo": total // n, "total_kobo": total,
                    "deposit_due_kobo": _deposit_due(settings, rates), "units": entry_units, "next_available": nxt})
    return {"check_in": ci.isoformat(), "check_out": co.isoformat(), "nights": n, "types": out, "available_soon": soon}


# ---------------------------------------------------------------- reading
def _event(db, org_id: str, reservation_id: str, kind: str, user_id: Optional[str], detail: Optional[dict] = None) -> None:
    try:
        db.table("reservation_events").insert({"org_id": org_id, "reservation_id": reservation_id, "kind": kind,
                                               "detail": detail or {}, "by_user": user_id, "created_at": _now()}).execute()
    except Exception:
        logger.warning("reservation event not saved res=%s kind=%s", reservation_id, kind, exc_info=True)


def _reservation(db, org_id: str, reservation_id: Any) -> dict:
    rows = _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("id", str(reservation_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Booking")
    return rows[0]


def _decorate(rows: list, units: list, types: list, can_view_id: bool) -> list:
    u = {str(x["id"]): x for x in units}
    t = {str(x["id"]): x for x in types}
    out = []
    for r in rows:
        r = dict(r)
        r["unit_number"] = (u.get(str(r.get("unit_id"))) or {}).get("number")
        r["type_name"] = (t.get(str(r.get("unit_type_id"))) or {}).get("name")
        if not can_view_id:
            r["guest_id_number"] = "••••" if r.get("guest_id_number") else None
        has_pin = bool(r.get("room_pin_hash"))                           # ROOMPIN-1: staff see whether a PIN exists, never the PIN or its hash
        from app.services import hospitality_roompin_service as _pin      # late import: that module imports this one
        r["room_pin"] = {**_pin.state(r), "state": "set" if has_pin else "none"}
        for k in ("room_pin_hash", "room_pin_failed", "room_pin_locked_until", "room_pin_sent_to", "room_pin_set_at"):
            r.pop(k, None)
        out.append(r)
    return out


def _all_units(db, org_id: str, property_id: str) -> list:
    return _rows(db.table("units").select("*").eq("org_id", org_id).eq("property_id", property_id).execute())


def get_reservation(db, org_id: str, reservation_id: Any, can_view_id: bool = False) -> dict:
    r = _reservation(db, org_id, reservation_id)
    if r.get("open_ended"):
        from app.services import long_stay_service as _ls
        r = _ls.roll(db, org_id, r)
    types = hosp.list_unit_types(db, org_id, r["property_id"])
    units = _all_units(db, org_id, r["property_id"])
    out = _decorate([r], units, types, can_view_id)[0]
    ev = _rows(db.table("reservation_events").select("*").eq("org_id", org_id).eq("reservation_id", r["id"]).execute())
    ev.sort(key=lambda e: str(e.get("created_at")))
    out["events"] = _readable_events(db, org_id, ev, units)
    return out


def _readable_events(db, org_id: str, events: list, units: Any) -> list:
    """LEDGER-4: who did each thing, and the room numbers of a move. Extra words only: a failed look-up never hides the history."""
    try:
        rows = units.values() if isinstance(units, dict) else units
        numbers = {str(u["id"]): u.get("number") for u in rows}
        ids = sorted({str(e["by_user"]) for e in events if e.get("by_user")})
        names = {}
        if ids:
            found = _rows(db.table("users").select("id, full_name").eq("org_id", org_id).in_("id", ids).execute())
            names = {str(u["id"]): u.get("full_name") for u in found}
    except Exception:
        logger.warning("reservation history: names could not be read", exc_info=True)
        return events
    out = []
    for e in events:
        d = e.get("detail") or {}
        extra = {"by_name": names.get(str(e.get("by_user")))}
        if e.get("kind") == "moved":
            extra.update(from_room=numbers.get(str(d.get("from_unit"))), to_room=numbers.get(str(d.get("to_unit"))))
        out.append({**e, **extra})
    return out


def list_reservations(db, org_id: str, property_id: Any, start: Any, end: Any, status: Optional[str] = None,
                      q: Optional[str] = None, can_view_id: bool = False, by: str = "stay", with_bill: bool = False) -> list:
    """by="stay": bookings whose nights touch [start, end). by="booked": bookings MADE on those days (property time).
    with_bill adds what is still owed (balance_kobo, below zero = money left) and what was paid (BOOKINGS-FILTER-1)."""
    prop = _property(db, org_id, property_id)
    s, e = _date(start, "start"), _date(end, "end")
    if e <= s or (e - s).days > 366:
        raise _bad("Choose a period of up to a year.", "end")
    if by not in ("stay", "booked"):
        raise _bad("Choose stay dates or date booked.", "by")
    query = db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", prop["id"])
    if by == "booked":
        tz = _zone(prop)
        first, after = (datetime(x.year, x.month, x.day, tzinfo=tz).astimezone(timezone.utc).isoformat() for x in (s, e))
        query = query.gte("created_at", first).lt("created_at", after)
    else:
        query = query.gte("check_out", s.isoformat()).lt("check_in", e.isoformat())
    rows = _rows(query.execute())
    if by != "booked":       # a short stay is on the same day it ends; a night stay leaving on the first day is not in it
        rows = [r for r in rows if short_rules.is_hours(r) or _date(r["check_out"], "x") > s]
    if status:
        rows = [r for r in rows if r.get("status") == status]
    if q:
        needle = " ".join(str(q).lower().split())[:60]
        rows = [r for r in rows if needle in str(r.get("guest_name") or "").lower() or needle in str(r.get("guest_phone") or "")]
    rows.sort(key=lambda r: (str(r.get("check_in")), str(r.get("guest_name") or "").lower()))
    out = _decorate(rows[:500], _all_units(db, org_id, prop["id"]), hosp.list_unit_types(db, org_id, prop["id"]), can_view_id)
    if with_bill:
        from app.services import folio_service as folio       # imported here: the bill service imports this one
        bills = folio.views(db, org_id, out)
        for r in out:
            bill = bills.get(str(r["id"]))                    # a bill that could not be read stays unknown, never "paid"
            r["balance_kobo"] = bill["balance_kobo"] if bill else None
            r["paid_kobo"] = bill["net_paid_kobo"] if bill else None
    return out


def _zone(prop: dict):
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo(prop.get("timezone") or "Africa/Lagos")
    except Exception:
        return timezone(timedelta(hours=1))


def calendar(db, org_id: str, property_id: Any, start: Any, days: int = 14) -> dict:
    prop = _property(db, org_id, property_id)
    s = _date(start, "start")
    if days not in (7, 14, 30):
        raise _bad("Choose 7, 14 or 30 days.", "days")
    e = s + timedelta(days=days)
    _, blocks = _load_busy(db, org_id, prop["id"], s, e)
    res = [r for r in _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", prop["id"])
                            .in_("status", list(ACTIVE)).gte("check_out", s.isoformat()).lt("check_in", e.isoformat()).execute())
           if short_rules.is_hours(r) or _date(r["check_out"], "x") > s]
    res = [r for r in _with_open(db, org_id, prop["id"], res) if str(r.get("check_in")) < e.isoformat()]
    types = {str(t["id"]): t for t in hosp.list_unit_types(db, org_id, prop["id"])}
    units = [u for u in hosp.list_units(db, org_id, prop["id"])]
    return {"start": s.isoformat(), "days": [(s + timedelta(days=i)).isoformat() for i in range(days)],
            "units": [{"id": u["id"], "number": u["number"], "unit_type_id": u["unit_type_id"],
                       "type_name": (types.get(str(u["unit_type_id"])) or {}).get("name"), "hk_status": u.get("hk_status")} for u in units],
            "reservations": [{"id": r["id"], "unit_id": r["unit_id"], "guest_name": r["guest_name"], "check_in": r["check_in"],
                              "check_out": r["check_out"], "status": r["status"], "kind": r.get("kind") or "night",
                              "start_at": r.get("start_at"), "end_at": r.get("end_at")} for r in res],
            "blocks": [{"id": b["id"], "unit_id": b["unit_id"], "start_date": b["start_date"], "end_date": b["end_date"],
                        "reason": b.get("reason")} for b in blocks]}




def _side_by_side(jobs: dict) -> dict:
    """RES-SPEED-1: run independent reads at the same time. A job that raises re-raises here."""
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=min(8, len(jobs))) as ex:
        futs = {k: ex.submit(fn) for k, fn in jobs.items()}
        return {k: f.result() for k, f in futs.items()}


def _desk_extras(db, org_id: str, property_id: Any, rows: list, units: list, occupied: Optional[set] = None) -> dict:
    """TODAY-DESK-1: what the front desk needs on each Today row, keyed by reservation id.
    balance_kobo = money still owed (None if the bill could not be read), net_paid_kobo = money received so far,
    room_state = ready | cleaning | occupied (the earlier guest has not left) | out_of_service | None (no room yet)."""
    from app.services import folio_service as folio           # lazy: folio_service imports this module
    by_unit = {str(u["id"]): u for u in units}
    if occupied is None:
        try:
            occupied = set(_in_house(db, org_id, str(property_id)).keys())
        except Exception:
            logger.warning("today: could not read who is still in a room", exc_info=True)
            occupied = set()
    out = {}

    def _minibar() -> dict:
        try:
            from app.services import hospitality_minibar_service as mb   # lazy: it imports this module
            return mb.check_states(db, org_id, property_id, rows)
        except Exception:
            logger.warning("today: mini-bar checks could not be read", exc_info=True)
            return {}

    both = _side_by_side({"bills": lambda: folio.views(db, org_id, rows),   # TODAY-3: every booking, read in batches
                          "minibar": _minibar})
    bills = both["bills"]
    ready = READY_STATES
    if any(u.get("hk_status") not in READY_STATES for u in units):
        try:
            ready = ready_states(hosp.ensure_settings(db, org_id, str(property_id)))
        except Exception:
            logger.warning("today: could not read the room cleaning setting", exc_info=True)
    for r in rows:
        extra = {"balance_kobo": None, "net_paid_kobo": None, "room_state": None}
        f = bills.get(str(r["id"]))
        if f is not None:
            extra["balance_kobo"] = max(0, int(f["balance_kobo"]))
            extra["net_paid_kobo"] = int(f["net_paid_kobo"])
        u = by_unit.get(str(r.get("unit_id")))
        extra["floor"] = (u or {}).get("floor")
        if u is not None and r.get("status") in ("confirmed", "held"):
            if u.get("hk_status") == "out_of_service" or not u.get("is_active", True):
                extra["room_state"] = "out_of_service"
            elif str(u["id"]) in occupied:
                extra["room_state"] = "occupied"
            else:
                extra["room_state"] = "ready" if u.get("hk_status") in ready else "cleaning"
        out[str(r["id"])] = extra
    for rid, state in both["minibar"].items():
        if rid in out:
            out[rid]["minibar"] = state
    return out


def _group_names(db, org_id: str, rows: list) -> dict:
    ids = sorted({str(r["group_id"]) for r in rows if r.get("group_id")})
    if not ids:
        return {}
    try:
        found = _rows(db.table("booking_groups").select("id, name").eq("org_id", org_id).in_("id", ids).execute())
        return {str(g["id"]): g.get("name") for g in found if g.get("name")}
    except Exception:
        logger.warning("today: group names could not be read", exc_info=True)
        return {}


def today_board(db, org_id: str, property_id: Any, today: Optional[date] = None, can_view_id: bool = False) -> dict:
    from app.services import long_stay_service as _ls
    _ls.roll_all(db, org_id, property_id)                        # LONG-STAY-1: today's night goes on the bill
    prop = _property(db, org_id, property_id)
    today = today or today_for(prop)
    got = _side_by_side({                                       # RES-SPEED-1: these four do not depend on each other
        "units": lambda: _all_units(db, org_id, prop["id"]),
        "types": lambda: hosp.list_unit_types(db, org_id, prop["id"]),
        "res": lambda: _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", prop["id"])
                             .in_("status", list(ACTIVE)).gt("check_out", (today - timedelta(days=1)).isoformat())
                             .lt("check_in", (today + timedelta(days=1)).isoformat()).execute()),
        "in_house": lambda: _in_house(db, org_id, str(prop["id"])),
    })
    units, types, res = got["units"], got["types"], got["res"]
    arrivals = [r for r in res if r["status"] in ("confirmed", "held") and _date(r["check_in"], "x") <= today]
    in_house = list(got["in_house"].values())                  # every guest still checked in, overdue ones too
    departures = [r for r in in_house if _date(r["check_out"], "x") <= today]
    active_units = [u for u in units if u.get("is_active", True)]
    staying = sorted([r for r in in_house if r not in departures], key=lambda r: (str(r.get("check_out")), str(r.get("guest_name") or "").lower()))   # TODAY-DESK-1f: in a room tonight, not leaving today
    more = _side_by_side({"extras": lambda: _desk_extras(db, org_id, prop["id"], arrivals + departures + staying, units, set(got["in_house"].keys())),
                          "groups": lambda: _group_names(db, org_id, arrivals)})
    extras, groups = more["extras"], more["groups"]
    dec = lambda rows: [{**x, **extras.get(str(x["id"]), {}), **({"group_name": groups[str(x["group_id"])]} if x.get("group_id") and str(x["group_id"]) in groups else {})}
                        for x in _decorate(rows, units, types, can_view_id)]
    taken = {str(r.get("unit_id")) for r in in_house}
    broken = sum(1 for u in active_units if u.get("hk_status") == "out_of_service" and str(u["id"]) not in taken)
    sellable = len(active_units) - broken                       # an out-of-service room cannot be sold, so it does not count as empty
    return {"date": today.isoformat(), "arrivals": dec(arrivals), "departures": dec(departures), "staying": dec(staying), "in_house": len(in_house),
            "units": len(active_units), "out_of_service": broken, "occupancy_percent": min(100, round(100 * len(in_house) / sellable)) if sellable else 0}


# ---------------------------------------------------------------- booking
def _clean_guest(body: dict) -> dict:
    name = hosp._text(body.get("guest_name"), "guest_name", 120)
    if not name:
        raise _bad("Enter the guest's name.", "guest_name")
    phone = hosp._text(body.get("guest_phone"), "guest_phone", 40)
    email = hosp._text(body.get("guest_email"), "guest_email", 200)
    if email and ("@" not in email or " " in email):
        raise _bad("Enter a valid email address.", "guest_email")
    return {"guest_name": name, "guest_phone": phone, "guest_email": email}


def create_reservation(db, org_id: str, user_id: Optional[str], body: dict, today: Optional[date] = None,
                       is_manager: bool = False, online: bool = False) -> dict:
    prop = _property(db, org_id, body.get("property_id"))
    ut = _unit_type(db, org_id, body.get("unit_type_id"))
    if str(ut["property_id"]) != str(prop["id"]):
        raise _bad("This room type belongs to another property.", "unit_type_id")
    ci, co = _date(body.get("check_in"), "check_in"), _date(body.get("check_out"), "check_out")
    n = _stay(ci, co)
    today = today or today_for(prop)
    if ci < today:
        raise _bad("Check-in can't be in the past.", "check_in")
    source = body.get("source") or "staff"
    if source not in SOURCES and not (online and source == "online"):     # "online" is only ever set by the public booking page
        raise _bad("Choose walk-in, staff or phone.", "source")
    adults = hosp._int(body.get("adults", 1), "adults", 1, 50)
    children = hosp._int(body.get("children", 0), "children", 0, 50)
    if adults + children > int(ut.get("max_guests") or 50):
        raise _bad(f"This room type sleeps up to {ut.get('max_guests')}.", "adults")
    if body.get("check_in_now") and ci != today:
        raise _bad("You can only check in now when the guest arrives today.", "check_in")
    guest = _clean_guest(body)
    notes = hosp._text(body.get("notes"), "notes", 2000)
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, prop["id"])}
    units = _units(db, org_id, prop["id"], ut["id"])
    res, blocks = _load_busy(db, org_id, prop["id"], ci, co)
    free = _free(units, res, blocks, ci, co)
    wanted = body.get("unit_id")
    if wanted:
        free = [u for u in free if str(u["id"]) == str(wanted)]
        if not free:
            raise _conflict("That room is not free for these dates.")
    elif ci == today:   # same day: prefer a room that is ready now
        inh = _in_house(db, org_id, prop["id"])
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        free = [u for u in free if _readiness(u, inh, today, settings, now)["state"] != "none"]
        free.sort(key=lambda u: 0 if _readiness(u, inh, today, settings, now)["state"] == "ready" else 1)
    if not free:
        raise _conflict("No room of this type is free for these dates.")
    rates = _rates_for(db, org_id, ut, _nights_of(ci, co))
    row = {"org_id": org_id, "property_id": prop["id"], "unit_type_id": ut["id"], "check_in": ci.isoformat(),
           "check_out": co.isoformat(), "nights": n, "adults": adults, "children": children, "status": "confirmed",
           "source": source, "nightly_rates": rates, "total_kobo": sum(r["rate_kobo"] for r in rates),
           "deposit_due_kobo": _deposit_due(settings, rates), "notes": notes, "created_by": user_id,
           "created_at": _now(), "updated_at": _now(), **guest}
    created = None
    for unit in free[:3]:     # a competing booking can win a room between our check and the insert; try the next free one
        try:
            created = _rows(db.table("reservations").insert({**row, "unit_id": unit["id"]}).execute())[0]
            break
        except Exception as exc:
            if not _is_overlap_error(exc):
                raise
            if wanted:
                raise _conflict("That room was just taken. Choose another.")
    if not created:
        raise _conflict("The last room of this type was just taken.")
    _event(db, org_id, created["id"], "created", user_id, {"source": source, "unit_id": created["unit_id"]})
    if body.get("caution"):                                      # CAUTION-1: taken at the same time as the booking
        from app.services import hospitality_caution_service as caution     # lazy: it imports this module
        try:
            caution.receive(db, org_id, user_id, created["id"], body["caution"])
        except HospError:
            db.table("reservation_events").delete().eq("org_id", org_id).eq("reservation_id", created["id"]).execute()
            db.table("reservations").delete().eq("org_id", org_id).eq("id", created["id"]).execute()
            raise
    if body.get("check_in_now"):
        try:
            return check_in(db, org_id, user_id, created["id"], {"id_type": body.get("id_type"), "id_number": body.get("id_number"),
                                                                  "override_reason": body.get("override_reason")},
                            today=today, is_manager=is_manager)
        except HospError:
            # The check-in was refused (room not ready, ID missing...). Do not leave a booking behind that the person was
            # told did not work: take the new booking back out so they can fix the problem and try once more.
            try:
                db.table("reservation_events").delete().eq("org_id", org_id).eq("reservation_id", created["id"]).execute()
                db.table("reservations").delete().eq("org_id", org_id).eq("id", created["id"]).execute()
            except Exception:
                logger.warning("could not take back booking %s after a refused check-in", created["id"], exc_info=True)
            raise
    return created


# ---------------------------------------------------------------- changes
def _need_status(r: dict, allowed: tuple, action: str) -> None:
    if r["status"] not in allowed:
        raise HospError("BAD_STATE", f"A booking that is {r['status'].replace('_', ' ')} can't be {action}.", 409)


def _new_room(db, org_id: str, r: dict, unit_id: Any) -> dict:
    rows = _rows(db.table("units").select("*").eq("org_id", org_id).eq("id", str(unit_id)).limit(1).execute())
    if not rows or str(rows[0]["property_id"]) != str(r["property_id"]):
        raise hosp._missing("Room")
    if not rows[0].get("is_active", True) or rows[0].get("hk_status") == "out_of_service":
        raise _conflict("That room is out of service.", "UNIT_UNAVAILABLE")
    return rows[0]


def _stay_rates(r: dict, fresh: dict, nights: list, today: date, reprice: bool, past: Optional[dict] = None) -> list:
    """The price of each night. Normally a night already priced keeps its price and a new one takes the rate in `fresh`.
    reprice (the guest goes to another room type and pays for it): every night not yet slept takes the rate in `fresh`.
    past (MOVE-GUARD-2): the old room type's rates, for nights already slept but never priced (an overdue guest)."""
    kept = {x["date"]: x["rate_kobo"] for x in (r.get("nightly_rates") or [])}
    out = []
    for n in nights:
        iso = n.isoformat()
        slept = r["status"] == "checked_in" and n < today
        use_kept = iso in kept and (slept or not reprice)
        rate = kept[iso] if use_kept else (past[iso] if slept and past else fresh[iso])
        out.append({"date": iso, "rate_kobo": rate})
    return out


def _money_patch(db, org_id: str, r: dict, rates: list) -> dict:
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    return {"nightly_rates": rates, "total_kobo": sum(x["rate_kobo"] for x in rates), "deposit_due_kobo": _deposit_due(settings, rates)}


def _fresh(db, org_id: str, type_id: Any, nights: list) -> dict:
    return {x["date"]: x["rate_kobo"] for x in _rates_for(db, org_id, _unit_type(db, org_id, type_id), nights)}


def _leave_room(db, org_id: str, r: dict) -> None:
    """The guest in the room leaves it dirty, with a cleaning job (a room out of service stays so)."""
    old = _rows(db.table("units").select("hk_status").eq("org_id", org_id).eq("id", r["unit_id"]).limit(1).execute())
    if not old or old[0].get("hk_status") != "out_of_service":
        db.table("units").update({"hk_status": "dirty", "updated_at": _now()}).eq("org_id", org_id).eq("id", r["unit_id"]).execute()
        from app.services import housekeeping_service as hk
        hk.on_check_out(db, org_id, r["unit_id"], r["id"])


def _moved_event(db, org_id: str, user_id: Optional[str], r: dict, new: dict, keep_price: bool, total: int) -> None:
    details = {"from_unit": r["unit_id"], "to_unit": new["id"]}
    if str(new["unit_type_id"]) != str(r["unit_type_id"]):
        details.update({"from_type": r["unit_type_id"], "to_type": new["unit_type_id"], "price": "kept" if keep_price else "new_rate",
                        "old_total_kobo": r.get("total_kobo"), "new_total_kobo": total})
    _event(db, org_id, r["id"], "moved", user_id, details)


def move_unit(db, org_id: str, user_id: Optional[str], reservation_id: Any, unit_id: Any, today: Optional[date] = None,
              keep_price: bool = False) -> dict:
    """Same room type: the price stays. Another type: the nights not yet slept take that type's rate, unless keep_price
    (a free upgrade, or the move is the hotel's fault)."""
    r = _reservation(db, org_id, reservation_id)
    _need_status(r, ACTIVE, "moved")
    if str(unit_id) == str(r["unit_id"]):
        return r
    if short_rules.is_hours(r):
        from app.services import short_stay_service as ss       # lazy: it imports this module
        return ss.move(db, org_id, user_id, r, unit_id)
    new = _new_room(db, org_id, r, unit_id)
    ci, co = _date(r["check_in"], "x"), _date(r["check_out"], "x")
    if r["status"] == "checked_in" and not r.get("open_ended"):          # MOVE-GUARD-1: no night left to price the new room
        if co <= (today or today_for(_property(db, org_id, r["property_id"]))):
            raise _bad("This guest is due to leave. Add tonight to move them to another room.", "check_out")
    res, blocks = _load_busy(db, org_id, r["property_id"], ci, co, exclude_id=r["id"])
    if not _free([new], res, blocks, ci, co):
        raise _conflict("That room is not free for these dates.")
    patch = {"unit_id": new["id"], "unit_type_id": new["unit_type_id"], "updated_at": _now()}
    if str(new["unit_type_id"]) != str(r["unit_type_id"]) and not keep_price:
        today = today or today_for(_property(db, org_id, r["property_id"]))
        nights = _nights_of(ci, co)
        patch.update(_money_patch(db, org_id, r, _stay_rates(r, _fresh(db, org_id, new["unit_type_id"], nights), nights, today, True)))
    try:
        db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    except Exception as exc:
        if _is_overlap_error(exc):
            raise _conflict("That room was just taken. Choose another.")
        raise
    if r["status"] == "checked_in":
        _leave_room(db, org_id, r)
    _moved_event(db, org_id, user_id, r, new, keep_price, patch.get("total_kobo", r.get("total_kobo")))
    return {**r, **patch}


def _new_dates(r: dict, check_in: Any, check_out: Any, today: date) -> tuple:
    if short_rules.is_hours(r):
        raise _bad("A short stay has no dates to change. Add time instead.", "check_out")
    old_ci, old_co = _date(r["check_in"], "x"), _date(r["check_out"], "x")
    ci = _date(check_in, "check_in") if check_in else old_ci
    co = _date(check_out, "check_out") if check_out else old_co
    if r["status"] == "checked_in" and ci != old_ci:
        raise _bad("A guest who has arrived keeps the arrival date. Change the departure date instead.", "check_in")
    if ci < today and ci != old_ci:
        raise _bad("Check-in can't be in the past.", "check_in")
    _stay(ci, co)
    if r["status"] == "checked_in" and (ci, co) != (old_ci, old_co) and co <= today:
        raise _bad("The departure date must be after today. Use check-out to end the stay now.", "check_out")
    return ci, co


def _short_room_options(db, org_id: str, r: dict) -> dict:
    """Rooms vacant for the rest of a short stay. The price does not change."""
    from app.services import short_stay_service as ss       # lazy: it imports this module
    prop = _property(db, org_id, r["property_id"])
    settings = ss.settings_of(db, org_id, prop["id"])
    now = datetime.now(timezone.utc).replace(microsecond=0)
    start = short_rules.moment(r["start_at"])
    start = max(start, now) if r.get("status") == "checked_in" else start
    busy = max(short_rules.moment(r["busy_until"]), start + timedelta(minutes=1))
    types = {str(t["id"]): t for t in hosp.list_unit_types(db, org_id, r["property_id"])}
    total = r.get("total_kobo")
    rooms = []
    for u in _units(db, org_id, r["property_id"]):
        if str(u["id"]) == str(r["unit_id"]) or not ss._room_state(db, org_id, prop, settings, u, start, busy, now, exclude_id=r["id"])["free"]:
            continue
        t = types.get(str(u["unit_type_id"])) or {}
        rooms.append({"unit_id": u["id"], "number": u.get("number"), "type_name": t.get("name"), "max_guests": t.get("max_guests"),
                      "same_type": str(u["unit_type_id"]) == str(r["unit_type_id"]), "hk_status": u.get("hk_status"),
                      "new_total_kobo": total, "keep_total_kobo": total})
    return {"check_in": r["check_in"], "check_out": r["check_out"], "current_total_kobo": total, "rooms": rooms}


def room_options(db, org_id: str, reservation_id: Any, check_in: Any = None, check_out: Any = None, today: Optional[date] = None) -> dict:
    """Other rooms this booking can go to (for its own dates, or the new dates asked for), each with the bill it would give."""
    r = _reservation(db, org_id, reservation_id)
    _need_status(r, ACTIVE, "moved")
    prop = _property(db, org_id, r["property_id"])
    today = today or today_for(prop)
    changing = bool(check_in or check_out)
    if short_rules.is_hours(r):
        return _short_room_options(db, org_id, r)
    ci, co = _new_dates(r, check_in, check_out, today) if changing else (_date(r["check_in"], "x"), _date(r["check_out"], "x"))
    nights = _nights_of(ci, co)
    res, blocks = _load_busy(db, org_id, r["property_id"], ci, co, exclude_id=r["id"])
    units = [u for u in _rows(db.table("units").select("*").eq("org_id", org_id).eq("property_id", r["property_id"]).execute())
             if u.get("is_active", True) and u.get("hk_status") != "out_of_service" and str(u["id"]) != str(r["unit_id"])]
    types = {str(t["id"]): t for t in hosp.list_unit_types(db, org_id, r["property_id"])}
    fresh: dict = {}

    def rates(type_id):
        if str(type_id) not in fresh:
            fresh[str(type_id)] = _fresh(db, org_id, type_id, nights)
        return fresh[str(type_id)]

    keep_total = sum(x["rate_kobo"] for x in _stay_rates(r, rates(r["unit_type_id"]), nights, today, False))
    rooms = []
    for u in _free(units, res, blocks, ci, co):
        same = str(u["unit_type_id"]) == str(r["unit_type_id"])
        t = types.get(str(u["unit_type_id"])) or {}
        priced = (_stay_rates(r, rates(r["unit_type_id"]), nights, today, False) if same
                  else _stay_rates(r, rates(u["unit_type_id"]), nights, today, True, rates(r["unit_type_id"])))
        total = sum(x["rate_kobo"] for x in priced)
        rooms.append({"unit_id": u["id"], "number": u.get("number"), "type_name": t.get("name"), "max_guests": t.get("max_guests"),
                      "same_type": same, "hk_status": u.get("hk_status"), "new_total_kobo": total, "keep_total_kobo": keep_total,
                      "added": _added_nights(r, priced, today)})
    rooms.sort(key=lambda x: (not x["same_type"], str(x["type_name"]), len(str(x["number"])), str(x["number"])))
    return {"check_in": ci.isoformat(), "check_out": co.isoformat(), "current_total_kobo": r.get("total_kobo"), "rooms": rooms}


def _added_nights(r: dict, rates: list, today: date) -> dict:
    """MOVE-GUARD-2: what the new dates add to the bill, split into nights already slept and tonight onwards."""
    known = {x["date"] for x in (r.get("nightly_rates") or [])}
    new = [x for x in rates if x["date"] not in known]
    past = [x for x in new if x["date"] < today.isoformat()]
    return {"past_nights": len(past), "past_kobo": sum(x["rate_kobo"] for x in past),
            "past_from": past[0]["date"] if past else None, "past_to": past[-1]["date"] if past else None,
            "ahead_kobo": sum(x["rate_kobo"] for x in new) - sum(x["rate_kobo"] for x in past)}


def change_dates(db, org_id: str, user_id: Optional[str], reservation_id: Any, check_in: Any = None, check_out: Any = None,
                 today: Optional[date] = None, unit_id: Any = None, keep_price: bool = False) -> dict:
    """New dates, and in the same step a new room when the present one is taken then (unit_id)."""
    r = _reservation(db, org_id, reservation_id)
    _need_status(r, ACTIVE, "changed")
    prop = _property(db, org_id, r["property_id"])
    today = today or today_for(prop)
    if r.get("open_ended"):                                      # LONG-STAY-1
        if (check_in and str(check_in) != str(r["check_in"])) or (check_out and str(check_out) != str(r["check_out"])):
            raise _bad("This stay has no end date. Use “Set leaving date” on the booking.", "check_out")
        keep_price = True
    old_ci, old_co = _date(r["check_in"], "x"), _date(r["check_out"], "x")
    ci, co = _new_dates(r, check_in, check_out, today)
    if r["status"] == "checked_in" and co <= today:
        raise _bad("The departure date must be after today. Use check-out to end the stay now.", "check_out")
    moving = bool(unit_id) and str(unit_id) != str(r["unit_id"])
    if moving:
        room = _new_room(db, org_id, r, unit_id)
    else:
        rows = _rows(db.table("units").select("*").eq("org_id", org_id).eq("id", r["unit_id"]).limit(1).execute())
        room = rows[0] if rows else {"id": r["unit_id"]}
    res, blocks = _load_busy(db, org_id, r["property_id"], ci, co, exclude_id=r["id"])
    if not _free([room], res, blocks, ci, co):
        raise _conflict("That room is not free for those dates. Choose another." if moving
                        else "The room is not free for those dates. Move the guest to another room or choose different dates.", "DATES_BLOCKED")
    nights = _nights_of(ci, co)
    reprice = moving and str(room["unit_type_id"]) != str(r["unit_type_id"]) and not keep_price
    price_type = room["unit_type_id"] if reprice else r["unit_type_id"]
    past = _fresh(db, org_id, r["unit_type_id"], nights) if reprice else None
    patch = {"check_in": ci.isoformat(), "check_out": co.isoformat(), "nights": len(nights), "updated_at": _now(),
             **_money_patch(db, org_id, r, _stay_rates(r, _fresh(db, org_id, price_type, nights), nights, today, reprice, past))}
    if moving:
        patch.update({"unit_id": room["id"], "unit_type_id": room["unit_type_id"]})
    try:
        db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    except Exception as exc:
        if _is_overlap_error(exc):
            raise _conflict("The room was just taken for those dates.", "DATES_BLOCKED")
        raise
    if moving:
        if r["status"] == "checked_in":
            _leave_room(db, org_id, r)
        _moved_event(db, org_id, user_id, r, room, keep_price, patch["total_kobo"])
    _event(db, org_id, r["id"], "dates_changed", user_id, {"from": [old_ci.isoformat(), old_co.isoformat()], "to": [ci.isoformat(), co.isoformat()]})
    return {**r, **patch}


def cancel(db, org_id: str, user_id: Optional[str], reservation_id: Any, reason: Any = None, today: Optional[date] = None) -> dict:
    r = _reservation(db, org_id, reservation_id)
    _need_status(r, ("held", "confirmed"), "cancelled")
    prop = _property(db, org_id, r["property_id"])
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    why = hosp._text(reason, "reason", 500)
    patch = {"status": "cancelled", "cancelled_at": _now(), "cancel_reason": why, "updated_at": _now()}
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    # What the property's own rule says about the deposit (no money moves here; the bill side arrives in HOSP-2b).
    arrival = datetime.combine(_date(r["check_in"], "x"), datetime.min.time()).replace(
        hour=int(str(settings["check_in_time"]).split(":")[0]), minute=int(str(settings["check_in_time"]).split(":")[1]))
    if short_rules.is_hours(r):
        arrival = short_rules.moment(r["start_at"]).astimezone(short_rules.zone(prop)).replace(tzinfo=None)
    local_now = datetime.combine(today, datetime.min.time()).replace(hour=12) if today else _local_now(prop)
    hours_left = (arrival - local_now).total_seconds() / 3600
    before_cutoff = hours_left >= int(settings["cancel_cutoff_hours"])
    policy = {"refund_rule": settings["refund_rule"], "before_cutoff": before_cutoff, "deposit_due_kobo": int(r.get("deposit_due_kobo") or 0)}
    _event(db, org_id, r["id"], "cancelled", user_id, {"reason": why, **policy})
    return {**r, **patch, "policy": policy}


def no_show(db, org_id: str, user_id: Optional[str], reservation_id: Any, today: Optional[date] = None, reason: Any = None) -> dict:
    r = _reservation(db, org_id, reservation_id)
    _need_status(r, ("held", "confirmed"), "marked no-show")
    prop = _property(db, org_id, r["property_id"])
    if _date(r["check_in"], "x") > (today or today_for(prop)):
        raise _bad("The guest isn't due yet.")
    why = hosp._text(reason, "reason", 500, required=False)
    patch = {"status": "no_show", "updated_at": _now(), **({"cancel_reason": why} if why else {})}
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    _event(db, org_id, r["id"], "no_show", user_id, {"reason": why} if why else None)
    return {**r, **patch}


def _scrub_pin(r: dict) -> dict:
    return {k: v for k, v in r.items() if k not in ("room_pin_hash", "room_pin_failed", "room_pin_locked_until")}


def past_check_out(db, org_id: str, property_id: Any, prop: dict, now: Optional[datetime] = None) -> bool:
    """NOON-1: a stay ends at the branch's check-out time on its last day, not when that day starts."""
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, property_id)}
    h, m = (int(x) for x in str(settings.get("check_out_time") or "12:00").split(":")[:2])
    zone = short_rules.zone(prop)
    local = (now or datetime.now(timezone.utc)).astimezone(zone)
    return (local.hour, local.minute) >= (h, m)


def check_in(db, org_id: str, user_id: Optional[str], reservation_id: Any, body: Optional[dict] = None,
             today: Optional[date] = None, is_manager: bool = False, now: Optional[datetime] = None) -> dict:
    body = body or {}
    r = _reservation(db, org_id, reservation_id)
    _need_status(r, ("held", "confirmed"), "checked in")
    prop = _property(db, org_id, r["property_id"])
    today = today or today_for(prop)
    if r.get("open_ended"):                                      # LONG-STAY-1
        if (r.get("long_stay") or {}).get("approval") == "waiting":
            raise HospError("NEEDS_APPROVAL", "A manager must approve this long stay first.", 409)
        if (r.get("long_stay") or {}).get("already_staying"):    # LONG-STAY-1b: a late check-in keeps the true start date
            today = _date(r["check_in"], "x")
        if today >= _date(r["check_out"], "x"):                  # arrived later than planned: the stay starts today
            rate = int((r.get("long_stay") or {}).get("rate_kobo") or 0)
            moved = {"check_in": today.isoformat(), "check_out": (today + timedelta(days=1)).isoformat(), "nights": 1,
                     "nightly_rates": [{"date": today.isoformat(), "rate_kobo": rate}], "total_kobo": rate, "updated_at": _now()}
            db.table("reservations").update(moved).eq("org_id", org_id).eq("id", r["id"]).execute()
            r = {**r, **moved}
    ci, co = _date(r["check_in"], "x"), _date(r["check_out"], "x")
    hours = short_rules.is_hours(r)
    if hours:                                                    # SHORT-STAY-1: by the clock, not by the date
        now = now or datetime.now(timezone.utc)
        start = short_rules.moment(r["start_at"])
        if now < start - timedelta(minutes=15):
            raise _bad(f"This short stay starts at {start.astimezone(short_rules.zone(prop)).strftime('%H:%M on %d %b')}.")
        if now >= short_rules.moment(r["end_at"]):
            raise _bad("This short stay has already ended.")
    else:
        if today < ci:
            raise _bad(f"This guest arrives on {ci.isoformat()}.")
        if today > co or (today == co and past_check_out(db, org_id, r["property_id"], prop, now)):     # NOON-1
            raise _bad("The stay has already ended. Change the dates first.")
    there = _in_house(db, org_id, r["property_id"]).get(str(r["unit_id"]))
    if there is not None and (hours or short_rules.is_hours(there)):
        raise _conflict("Someone is still in this room. Check them out or move this guest first.", "ROOM_OCCUPIED")
    unit = _rows(db.table("units").select("*").eq("org_id", org_id).eq("id", r["unit_id"]).limit(1).execute())[0]
    if unit.get("hk_status") == "out_of_service" or not unit.get("is_active", True):
        raise _conflict("This room is out of service. Move the guest to another room.", "UNIT_UNAVAILABLE")
    override = hosp._text(body.get("override_reason"), "override_reason", 300)
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    if unit.get("hk_status") not in ready_states(settings):
        if not (is_manager and override):
            raise HospError("NEEDS_OVERRIDE", f"{'' if str(unit['number']).strip().lower().startswith('room') else 'Room '}{unit['number']} isn't ready yet. Mark it clean in Housekeeping, or a manager can check the guest in anyway with a reason.", 409)
    id_type = hosp._text(body.get("id_type"), "id_type", 40)
    id_number = hosp._text(body.get("id_number"), "id_number", 60)
    from app.services import hospitality_caution_service as caution      # lazy: it imports this module
    caution.gate_check_in(db, org_id, r)                        # CAUTION-1: no deposit, no check-in
    patch = {"status": "checked_in", "checked_in_at": _now(), "updated_at": _now()}
    wants_id = settings.get("ss_require_id") if hours else settings.get("id_details_enabled")
    if wants_id:
        if not (id_type and id_number):
            raise _bad("Enter the guest's ID type and number.", "id_number")
        patch.update({"guest_id_type": id_type, "guest_id_number": id_number})
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    _event(db, org_id, r["id"], "checked_in", user_id, {"unit_id": r["unit_id"], **({"override": override} if override else {})})
    link = "failed"
    try:                                       # ROOM-GATE-1: the guest's room link by email; a failure never stops a check-in
        from app.services import hospitality_roomgate_service as _gate
        link = _gate.send_at_checkin_why(db, org_id, {**r, **patch})
    except Exception:
        pass
    pin = "none"
    try:                                       # ROOMPIN-1: make sure the booking has a PIN; with no email, reception makes one on screen
        from app.services import hospitality_roompin_service as _pin
        pin = _pin.at_checkin(db, org_id, user_id, {**r, **patch})
    except Exception:
        pass
    return {**_scrub_pin({**r, **patch}), "room_link": link, "room_pin": pin}


def check_out(db, org_id: str, user_id: Optional[str], reservation_id: Any, today: Optional[date] = None,
              is_manager: bool = False, override_reason: Any = None, now: Optional[datetime] = None,
              refund: Any = None, preview: bool = False, keep_kobo: Any = None, keep_reason: Any = None,
              caution: Any = None) -> dict:
    r = _reservation(db, org_id, reservation_id)
    _need_status(r, ("checked_in",), "checked out")
    if r.get("open_ended"):                                      # LONG-STAY-1: every night up to today goes on first
        from app.services import long_stay_service as _ls
        r = _ls.roll(db, org_id, r, today)
    hours = short_rules.is_hours(r)
    if hours and not preview:                                                    # SHORT-STAY-1: time over goes on the bill first
        from app.services import short_stay_service as ss        # lazy: it imports this module
        r = ss.charge_over_time(db, org_id, user_id, r, now)
    prop = _property(db, org_id, r["property_id"])
    today = today or today_for(prop)
    ci, co = _date(r["check_in"], "x"), _date(r["check_out"], "x")
    patch = {"status": "checked_out", "checked_out_at": _now(), "updated_at": _now()}
    before = None                                                # CHECKOUT-UNDO: what an early leaver's booking said before
    if not hours and ci < today < co:        # leaving early: the stay ends today and the nights not used drop off the total
        rates = [x for x in (r.get("nightly_rates") or []) if _date(x["date"], "x") < today]
        before = {k: r.get(k) for k in ("check_out", "nights", "nightly_rates", "total_kobo")}
        patch.update({"check_out": today.isoformat(), "nights": (today - ci).days, "nightly_rates": rates,
                      "total_kobo": sum(x["rate_kobo"] for x in rates)})
    if r.get("open_ended"):                                      # LONG-STAY-1: a stay that is over has an end date
        patch["open_ended"] = False
    # CHECKOUT-1: money still owed (on the bill as it will be after leaving) needs a manager and a reason
    from app.services import folio_service as folio           # lazy: folio_service imports this module
    after = folio._view(db, org_id, {**r, **patch})
    owed, holding = after["balance_kobo"], after["held_kobo"]
    from app.services import long_stay_service as longs       # lazy: it imports this module
    if preview:                                                  # REFUND-1: what would be owed back, nothing written
        keep = holding if r.get("long_stay") and holding > 0 and longs.rules(db, org_id, r["property_id"])["leave_rule"] == "no_refund" else 0
        return {**after, "held_kobo": holding - keep, "long_kept_kobo": keep}
    keep, keep_why = (0, None) if preview else longs.leaving_keep(db, org_id, {**r, **patch}, holding, is_manager, keep_kobo, keep_reason)
    holding -= keep                                              # LONG-STAY-1: what the hotel's rule keeps is not owed back
    asking = None
    if refund and holding > 0:                                   # REFUND-1: the guest's account is taken; a manager sends the money
        from app.services import refund_request_service as refunds
        asking = refunds.clean(refund)
        refunds.ready(db, org_id)
    why = hosp._text(override_reason, "override_reason", 300, required=False)
    from app.services import hospitality_caution_service as cautions      # lazy: it imports this module
    deposit = cautions.plan_check_out(db, org_id, {**r, **patch}, owed, caution)      # CAUTION-1: room checked first
    if deposit:
        owed -= deposit["to_bill"]
    if owed > 0 and not (is_manager and why and len(why) >= 3):
        raise HospError("BALANCE_DUE", f"\u20a6{owed // 100:,} is still owed on this bill. Take the payment, or a manager can check the guest out with a reason.", 409)
    # LEDGER-1: unused money is returned first, or a manager lets the guest go and it stays on "Money to return"
    if holding > 0 and not asking and not (is_manager and why and len(why) >= 3):
        raise HospError("MONEY_HELD", f"The hotel still holds \u20a6{holding // 100:,} of this guest\u2019s money. A manager can return it, or check the guest out with a reason.", 409)
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    if keep:
        db.table("folio_entries").insert({"org_id": org_id, "reservation_id": r["id"], "kind": "extra", "amount_kobo": keep,
                                          "description": f"{longs.KEPT_LABEL}. {keep_why}"[:200], "created_by": user_id, "created_at": _now()}).execute()
    db.table("units").update({"hk_status": "dirty", "updated_at": _now()}).eq("org_id", org_id).eq("id", r["unit_id"]).execute()
    if deposit:
        cautions.settle(db, org_id, user_id, r, deposit)
    _event(db, org_id, r["id"], "checked_out", user_id, {"early": "check_out" in patch, **({"before": before} if before else {}),
                                                         **({"was_open": True} if r.get("open_ended") else {})})
    if owed > 0:      # its own kind, so the list of unpaid departures stays quick to read
        _event(db, org_id, r["id"], "left_owing", user_id, {"amount_kobo": owed, "reason": why})
    if holding > 0:
        _event(db, org_id, r["id"], "left_holding", user_id, {"amount_kobo": holding, "reason": why or ("Refund asked for" if asking else None)})
    if asking:
        refunds.save(db, org_id, user_id, r, holding, asking)
    from app.services import housekeeping_service as hk      # HOSP-4a: the room gets its cleaning job (never undoes the check-out)
    hk.on_check_out(db, org_id, r["unit_id"], r["id"])
    return {**r, **patch}


UNDO_HOURS = 24


def undo_check_out(db, org_id: str, user_id: Optional[str], reservation_id: Any, now: Optional[datetime] = None) -> dict:
    """CHECKOUT-UNDO: a manager puts a guest back who was checked out by mistake. Money already on the bill is not touched."""
    r = _reservation(db, org_id, reservation_id)
    _need_status(r, ("checked_out",), "brought back")
    now = now or datetime.now(timezone.utc)
    left = datetime.fromisoformat(str(r.get("checked_out_at") or r.get("updated_at")).replace("Z", "+00:00"))
    if now - (left if left.tzinfo else left.replace(tzinfo=timezone.utc)) > timedelta(hours=UNDO_HOURS):
        raise HospError("TOO_LATE", "This check-out is more than a day old. Make a new booking instead.", 409)
    there = _in_house(db, org_id, r["property_id"]).get(str(r["unit_id"]))
    if there:
        raise HospError("ROOM_TAKEN", f"{there.get('guest_name') or 'Another guest'} is now in that room. Move them first, then undo.", 409)
    patch = {"status": "checked_in", "checked_out_at": None, "updated_at": _now()}
    note = None
    events = _rows(db.table("reservation_events").select("*").eq("org_id", org_id).eq("reservation_id", r["id"]).eq("kind", "checked_out").execute())
    events.sort(key=lambda e: str(e.get("created_at") or ""))
    said = (events[-1].get("detail") or {}) if events else {}
    before = said.get("before")
    was_open = bool(said.get("was_open"))                        # LONG-STAY-1: it goes back to having no end date
    if was_open:
        later = _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("unit_id", r["unit_id"])
                      .in_("status", ["held", "confirmed"]).execute())
        if any(str(o["check_out"]) > str(r["check_in"]) for o in later if o.get("kind") != "hours"):
            note = "The room has a later booking, so this stay now has an end date. Set the right one on the booking."
        else:
            patch["open_ended"] = True
    if before:                                                   # the nights dropped for leaving early come back, if still free
        others = _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("unit_id", r["unit_id"])
                       .in_("status", ["held", "confirmed"]).execute())
        clash = any(str(o["check_in"]) < str(before["check_out"]) and str(o["check_out"]) > str(r["check_out"]) for o in others if o.get("kind") != "hours")
        if clash:
            note = "The room is now booked for the nights that were dropped, so the departure date stays as today."
        else:
            patch.update(before)
    try:
        db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    except Exception:
        raise HospError("ROOM_TAKEN", "That room has been given to another booking, so this guest can't be put back in it.", 409)
    # the cleaning job the check-out made goes, unless a cleaner has already started on it
    tasks = _rows(db.table("hk_tasks").select("*").eq("org_id", org_id).eq("unit_id", r["unit_id"]).execute())
    started = False
    for t in tasks:
        if t.get("source") == "checkout" and t.get("status") == "open" and not t.get("started_at"):
            db.table("hk_tasks").delete().eq("org_id", org_id).eq("id", t["id"]).execute()
        elif t.get("status") in ("cleaning", "inspect"):
            started = True
    if not started:
        db.table("units").update({"hk_status": "clean", "updated_at": _now()}).eq("org_id", org_id).eq("id", r["unit_id"]).execute()
    if r.get("long_stay"):                                       # LONG-STAY-1: money kept at that check-out is unused again
        from app.services import long_stay_service as longs
        for x in _rows(db.table("folio_entries").select("*").eq("org_id", org_id).eq("reservation_id", r["id"]).eq("kind", "extra").execute()):
            if str(x.get("description") or "").startswith(longs.KEPT_LABEL) and not x.get("voided_at"):
                db.table("folio_entries").update({"voided_at": _now(), "voided_by": user_id, "void_reason": "Check-out undone"}).eq("org_id", org_id).eq("id", x["id"]).execute()
    try:                                                         # a refund asked for at that check-out is no longer due
        db.table("hotel_refund_requests").delete().eq("org_id", org_id).eq("reservation_id", r["id"]).eq("status", "open").execute()
    except Exception:
        logger.warning("undo check-out: could not remove the refund request reservation=%s", r["id"], exc_info=True)
    from app.services import hospitality_caution_service as cautions      # CAUTION-1
    note = " ".join(x for x in (note, cautions.on_undo_check_out(db, org_id, r)) if x) or None
    _event(db, org_id, r["id"], "check_out_undone", user_id)
    return {**r, **patch, "note": note}


# ---------------------------------------------------------------- blocks
def list_blocks(db, org_id: str, property_id: Any, start: Any = None) -> list:
    prop = _property(db, org_id, property_id)
    s = _date(start, "start") if start else today_for(prop)
    unit_ids = {str(u["id"]) for u in _all_units(db, org_id, prop["id"])}
    rows = [b for b in _rows(db.table("unit_blocks").select("*").eq("org_id", org_id).gt("end_date", s.isoformat()).execute())
            if str(b["unit_id"]) in unit_ids]
    rows.sort(key=lambda b: str(b["start_date"]))
    return rows


def create_block(db, org_id: str, user_id: Optional[str], unit_id: Any, start: Any, end: Any, reason: str = "maintenance",
                 note: Any = None) -> dict:
    rows = _rows(db.table("units").select("*").eq("org_id", org_id).eq("id", str(unit_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Room")
    unit = rows[0]
    s, e = _date(start, "start_date"), _date(end, "end_date")
    if e <= s or (e - s).days > 366:
        raise _bad("The block must end after it starts, and last up to a year.", "end_date")
    if reason not in BLOCK_REASONS:
        raise _bad("Choose maintenance, owner use or other.", "reason")
    res, _ = _load_busy(db, org_id, unit["property_id"], s, e)
    shorts = _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("unit_id", str(unit["id"]))
                   .in_("status", list(ACTIVE)).gte("check_out", s.isoformat()).lt("check_in", e.isoformat()).execute())
    if any(str(r["unit_id"]) == str(unit["id"]) for r in res) or any(short_rules.is_hours(r) for r in shorts):
        raise _conflict("This room has a booking on those dates. Move the guest first.", "BLOCK_CONFLICT")
    row = {"org_id": org_id, "unit_id": unit["id"], "start_date": s.isoformat(), "end_date": e.isoformat(), "reason": reason,
           "note": hosp._text(note, "note", 500), "created_by": user_id, "created_at": _now()}
    return _rows(db.table("unit_blocks").insert(row).execute())[0]


def end_block(db, org_id: str, block_id: Any, today: date) -> None:
    """The room is back in use. Days it was already out are kept, so reports still leave them out; a block that had not
    started a day yet is removed."""
    rows = _rows(db.table("unit_blocks").select("*").eq("org_id", org_id).eq("id", str(block_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Block")
    start, end = _date(rows[0]["start_date"], "start_date"), _date(rows[0]["end_date"], "end_date")
    if start >= today:
        return delete_block(db, org_id, block_id)
    if end > today:
        db.table("unit_blocks").update({"end_date": today.isoformat()}).eq("org_id", org_id).eq("id", str(block_id)).execute()


def delete_block(db, org_id: str, block_id: Any) -> None:
    rows = _rows(db.table("unit_blocks").select("id").eq("org_id", org_id).eq("id", str(block_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Block")
    db.table("unit_blocks").delete().eq("org_id", org_id).eq("id", str(block_id)).execute()
