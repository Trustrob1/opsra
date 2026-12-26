"""
app/services/short_stay_service.py
----------------------------------
SHORT-STAY-1 - rooms sold by the hour: the property's settings and plans, which rooms are vacant, selling a stay,
adding time, charging time over, and moving a short stay to another room.

A short stay is a row in `reservations` with kind 'hours' (nights 0, no nightly rates), so the bill, room PIN, room orders,
check-out and housekeeping work as they do for night bookings. It never counts as a room night. The database refuses two
bookings for the same room at the same time, whichever kinds they are.

A short stay counts on the day it STARTED (check_in), also when it ends after midnight.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from app.services import short_stay_rules as rules

logger = logging.getLogger(__name__)

SETTING_DEFAULTS: dict = {
    "short_stay_enabled": False, "ss_extra_hour_kobo": 0, "ss_rounding": "hour", "ss_grace_minutes": 15, "ss_gap_minutes": 30,
    "ss_open_time": None, "ss_close_time": None, "ss_days": [0, 1, 2, 3, 4, 5, 6], "ss_require_id": False,
}
MODES = ("fixed", "per_hour")
EARLY_MINUTES = 15            # a guest may be checked in this long before the stay starts
PAST_START_MINUTES = 30       # a stay may be recorded as having started this long ago
AHEAD_DAYS = 30
_MAX_KOBO = 100_000_000_000


def _now(now: Optional[datetime] = None) -> datetime:
    return (now or datetime.now(timezone.utc)).astimezone(timezone.utc).replace(microsecond=0)


def settings_of(db, org_id: str, property_id: Any) -> dict:
    stored = hosp.ensure_settings(db, org_id, property_id)
    out = {**hosp.SETTING_DEFAULTS, **SETTING_DEFAULTS, **{k: v for k, v in stored.items() if v is not None}}
    return out


def _public_settings(s: dict) -> dict:
    return {k: s.get(k) for k in SETTING_DEFAULTS}


# ---------------------------------------------------------------- setup
def save_settings(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = rs._property(db, org_id, property_id)
    current = settings_of(db, org_id, prop["id"])
    patch: dict = {}
    for key in ("short_stay_enabled", "ss_require_id"):
        if body.get(key) is not None:
            patch[key] = bool(body[key])
    if body.get("ss_extra_hour_kobo") is not None:
        patch["ss_extra_hour_kobo"] = hosp._int(body["ss_extra_hour_kobo"], "ss_extra_hour_kobo", 0, _MAX_KOBO)
    if body.get("ss_rounding") is not None:
        if body["ss_rounding"] not in ("hour", "half"):
            raise rs._bad("Choose whole hours or half hours.", "ss_rounding")
        patch["ss_rounding"] = body["ss_rounding"]
    for key, top in (("ss_grace_minutes", 120), ("ss_gap_minutes", 240)):
        if body.get(key) is not None:
            patch[key] = hosp._int(body[key], key, 0, top)
    for key in ("ss_open_time", "ss_close_time"):
        if key in body:
            v = (str(body[key]).strip() if body[key] else "") or None
            if v and not hosp._TIME.match(v):
                raise rs._bad("Enter a time like 09:00.", key)
            patch[key] = v
    if body.get("ss_days") is not None:
        days = sorted({hosp._int(d, "ss_days", 0, 6) for d in body["ss_days"]})
        if not days:
            raise rs._bad("Choose at least one day.", "ss_days")
        patch["ss_days"] = days
    final = {**current, **patch}
    if bool(final.get("ss_open_time")) != bool(final.get("ss_close_time")):
        raise rs._bad("Set both the first and the last start time, or neither.", "ss_open_time")
    if patch:
        db.table("hospitality_settings").update({**patch, "updated_at": rs._now()}).eq("org_id", org_id) \
            .eq("property_id", str(prop["id"])).execute()
    return _public_settings(final)


def _plans(db, org_id: str, property_id: Any) -> list:
    rows = [p for p in rs._rows(db.table("short_stay_plans").select("*").eq("org_id", org_id)
                                .eq("property_id", str(property_id)).execute()) if p.get("is_active", True)]
    rows.sort(key=lambda p: (int(p.get("position") or 0), str(p.get("name") or "").lower()))
    return rows


def _prices(db, org_id: str, plan_ids: list) -> list:
    if not plan_ids:
        return []
    return rs._rows(db.table("short_stay_prices").select("*").eq("org_id", org_id).in_("plan_id", [str(i) for i in plan_ids]).execute())


def overview(db, org_id: str, property_id: Any) -> dict:
    prop = rs._property(db, org_id, property_id)
    plans = _plans(db, org_id, prop["id"])
    prices = _prices(db, org_id, [p["id"] for p in plans])
    return {"settings": _public_settings(settings_of(db, org_id, prop["id"])),
            "plans": [{**p, "prices": [x for x in prices if str(x["plan_id"]) == str(p["id"])]} for p in plans]}


def _plan(db, org_id: str, plan_id: Any) -> dict:
    rows = rs._rows(db.table("short_stay_plans").select("*").eq("org_id", org_id).eq("id", str(plan_id)).limit(1).execute())
    if not rows or not rows[0].get("is_active", True):
        raise hosp._missing("Short-stay plan")
    return rows[0]


def _clean_plan(body: dict) -> dict:
    name = hosp._text(body.get("name"), "name", 60, required=True)
    mode = body.get("mode") or "fixed"
    if mode not in MODES:
        raise rs._bad("Choose a fixed number of hours or a price per hour.", "mode")
    out = {"name": name, "mode": mode, "hours": None, "min_hours": None, "max_hours": None,
           "deposit_kobo": hosp._int(body.get("deposit_kobo") or 0, "deposit_kobo", 0, _MAX_KOBO)}
    if mode == "fixed":
        out["hours"] = hosp._int(body.get("hours"), "hours", 1, 23)
    else:
        out["min_hours"] = hosp._int(body.get("min_hours") or 1, "min_hours", 1, 23)
        out["max_hours"] = hosp._int(body.get("max_hours") or 12, "max_hours", 1, 23)
        if out["max_hours"] < out["min_hours"]:
            raise rs._bad("The most hours cannot be fewer than the fewest.", "max_hours")
    return out


def create_plan(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = rs._property(db, org_id, property_id)
    have = _plans(db, org_id, prop["id"])
    if len(have) >= 20:
        raise rs._bad("A property can have up to 20 short-stay plans.", "name")
    row = {"org_id": org_id, "property_id": prop["id"], **_clean_plan(body), "is_active": True, "position": len(have),
           "created_at": rs._now(), "updated_at": rs._now()}
    return rs._rows(db.table("short_stay_plans").insert(row).execute())[0]


def update_plan(db, org_id: str, plan_id: Any, body: dict) -> dict:
    plan = _plan(db, org_id, plan_id)
    patch = {**_clean_plan({**plan, **{k: v for k, v in body.items() if v is not None}}), "updated_at": rs._now()}
    db.table("short_stay_plans").update(patch).eq("org_id", org_id).eq("id", plan["id"]).execute()
    return {**plan, **patch}


def remove_plan(db, org_id: str, plan_id: Any) -> None:
    """Turned off, not deleted: stays already sold keep their own copy of the plan."""
    plan = _plan(db, org_id, plan_id)
    db.table("short_stay_plans").update({"is_active": False, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", plan["id"]).execute()


def set_prices(db, org_id: str, plan_id: Any, rows: list) -> list:
    """All the prices of one plan, replaced together. [{unit_type_id, price_kobo, unit_id?}]"""
    plan = _plan(db, org_id, plan_id)
    types = {str(t["id"]) for t in hosp.list_unit_types(db, org_id, plan["property_id"])}
    units = {str(u["id"]): u for u in rs._all_units(db, org_id, plan["property_id"])}
    clean, seen = [], set()
    for row in rows or []:
        unit_id = str(row["unit_id"]) if row.get("unit_id") else None
        type_id = str(row.get("unit_type_id") or "")
        if unit_id:
            if unit_id not in units:
                raise rs._bad("Choose a room of this property.", "unit_id")
            type_id = str(units[unit_id]["unit_type_id"])
        if type_id not in types:
            raise rs._bad("Choose a room type of this property.", "unit_type_id")
        key = (type_id, unit_id)
        if key in seen:
            raise rs._bad("Each room type or room can have one price.", "unit_type_id")
        seen.add(key)
        clean.append({"org_id": org_id, "plan_id": plan["id"], "unit_type_id": type_id, "unit_id": unit_id,
                      "price_kobo": hosp._int(row.get("price_kobo"), "price_kobo", 0, _MAX_KOBO)})
    db.table("short_stay_prices").delete().eq("org_id", org_id).eq("plan_id", plan["id"]).execute()
    if clean:
        db.table("short_stay_prices").insert(clean).execute()
    return clean


def copy_to(db, org_id: str, from_property_id: Any, to_property_id: Any) -> dict:
    """Copy plans, prices and the extra-time rules to another property. Prices follow room types with the same name;
    one-room prices are not copied. Plans whose name is already there are left alone. Selling is not switched on."""
    source = rs._property(db, org_id, from_property_id)
    target = rs._property(db, org_id, to_property_id)
    if str(source["id"]) == str(target["id"]):
        raise rs._bad("Choose a different property.", "to_property_id")
    mine = settings_of(db, org_id, source["id"])
    rules_keys = [k for k in SETTING_DEFAULTS if k != "short_stay_enabled"]
    settings_of(db, org_id, target["id"])
    save_settings(db, org_id, target["id"], {k: mine.get(k) for k in rules_keys})
    name_of = {str(t["id"]): str(t.get("name") or "").strip().lower() for t in hosp.list_unit_types(db, org_id, source["id"])}
    there = {str(t.get("name") or "").strip().lower(): str(t["id"]) for t in hosp.list_unit_types(db, org_id, target["id"])}
    plans = _plans(db, org_id, source["id"])
    prices = _prices(db, org_id, [p["id"] for p in plans])
    have = {str(p.get("name") or "").strip().lower() for p in _plans(db, org_id, target["id"])}
    copied, skipped, missing = 0, [], set()
    for p in plans:
        if str(p.get("name") or "").strip().lower() in have:
            skipped.append(p["name"])
            continue
        new = create_plan(db, org_id, target["id"], p)
        rows = []
        for x in prices:
            if str(x["plan_id"]) != str(p["id"]) or x.get("unit_id"):
                continue
            key = name_of.get(str(x["unit_type_id"]))
            if key in there:
                rows.append({"unit_type_id": there[key], "price_kobo": x["price_kobo"]})
            elif key:
                missing.add(key)
        if rows:
            set_prices(db, org_id, new["id"], rows)
        copied += 1
    return {"copied": copied, "already_there": skipped, "types_missing": sorted(missing)}


# ---------------------------------------------------------------- vacancy
def _hours_of(plan: dict, hours: Any) -> int:
    if plan.get("mode") == "fixed":
        return int(plan["hours"])
    return hosp._int(plan.get("min_hours") if hours in (None, "") else hours, "hours",
                     int(plan.get("min_hours") or 1), int(plan.get("max_hours") or 23))


def _start(prop: dict, settings: dict, day: Any, start_time: Any, now: datetime) -> datetime:
    tz = rules.zone(prop)
    if not day and not start_time:
        return now.replace(second=0)
    local = now.astimezone(tz)
    d = rs._date(day, "date") if day else local.date()
    if start_time:
        if not hosp._TIME.match(str(start_time)):
            raise rs._bad("Enter a time like 14:30.", "start_time")
        t = rules.clock(start_time, "00:00")
    else:
        t = local.time().replace(second=0, microsecond=0)
    start = rules.at(d, t, tz).astimezone(timezone.utc)
    if start < now - timedelta(minutes=PAST_START_MINUTES):
        raise rs._bad("That start time has passed.", "start_time")
    if start > now + timedelta(days=AHEAD_DAYS):
        raise rs._bad(f"A short stay can be booked up to {AHEAD_DAYS} days ahead.", "date")
    return start


def _room_state(db, org_id: str, prop: dict, settings: dict, unit: dict, start: datetime, busy_until: datetime, now: datetime,
                exclude_id: Optional[str] = None, rows: Optional[list] = None, blocks: Optional[list] = None,
                in_house: Optional[dict] = None) -> dict:
    """{'free': bool, 'why': text, 'free_until': iso|None} for one room between start and busy_until."""
    tz = rules.zone(prop)
    uid = str(unit["id"])
    if rows is None:
        rows, blocks = _around(db, org_id, prop, start, busy_until)
        in_house = rs._in_house(db, org_id, prop["id"])
    taken, next_from = None, []
    occupant = (in_house or {}).get(uid)
    if occupant is not None and str(occupant["id"]) != str(exclude_id) and start <= now + timedelta(minutes=EARLY_MINUTES):
        taken = "Someone is in the room"
    for r in rows or []:
        if str(r.get("unit_id")) != uid or str(r["id"]) == str(exclude_id):
            continue
        if rules.is_hours(r):
            a, b = rules.moment(r["start_at"]), rules.moment(r["busy_until"])
        else:
            a, b = rules.night_window(rs._date(r["check_in"], "x"), rs._date(r["check_out"], "x"), settings, tz)
        if rules.overlaps(start, busy_until, a, b):
            taken = taken or ("Short stay then" if rules.is_hours(r) else "Booked for the night")
        elif a >= busy_until:
            next_from.append(a)
    first, last = start.astimezone(tz).date(), busy_until.astimezone(tz).date()
    for b in blocks or []:
        if str(b.get("unit_id")) != uid:
            continue
        a = rules.at(rs._date(b["start_date"], "x"), rules.clock("00:00", "00:00"), tz)
        z = rules.at(rs._date(b["end_date"], "x"), rules.clock("00:00", "00:00"), tz)
        if rules.overlaps(start, busy_until, a, z):
            taken = taken or "Blocked"
        elif a >= busy_until and a.date() >= last >= first:
            next_from.append(a)
    return {"free": taken is None, "why": taken,
            "free_until": rules.stamp(min(next_from)) if next_from and taken is None else None}


def _around(db, org_id: str, prop: dict, start: datetime, busy_until: datetime) -> tuple:
    """Active bookings (both kinds, as stored) and blocks that could touch the time asked for, and what follows it."""
    tz = rules.zone(prop)
    first = start.astimezone(tz).date() - timedelta(days=1)
    last = busy_until.astimezone(tz).date() + timedelta(days=rs.NEXT_AVAILABLE_DAYS)
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                    .in_("status", list(rs.ACTIVE)).gte("check_out", first.isoformat()).lt("check_in", (last + timedelta(days=1)).isoformat()).execute())
    blocks = rs._rows(db.table("unit_blocks").select("*").eq("org_id", org_id)
                      .gt("end_date", first.isoformat()).lt("start_date", (last + timedelta(days=1)).isoformat()).execute())
    return rs._with_open(db, org_id, str(prop["id"]), rows), blocks      # LONG-STAY-1


def _sellable(db, org_id: str, property_id: Any, plan_id: Any, hours: Any, day: Any, start_time: Any, now: datetime) -> tuple:
    prop = rs._property(db, org_id, property_id)
    settings = settings_of(db, org_id, prop["id"])
    if not settings.get("short_stay_enabled"):
        raise hosp.HospError("SHORT_STAY_OFF", "Short stays are not switched on for this property.", 409)
    plan = _plan(db, org_id, plan_id)
    if str(plan["property_id"]) != str(prop["id"]):
        raise rs._bad("This plan belongs to another property.", "plan_id")
    n = _hours_of(plan, hours)
    start = _start(prop, settings, day, start_time, now)
    if not rules.within_sale_hours(start, settings, rules.zone(prop)):
        raise rs._bad("Short stays are not sold at that time.", "start_time")
    end = start + timedelta(hours=n)
    busy = end + timedelta(minutes=int(settings.get("ss_gap_minutes") or 0))
    return prop, settings, plan, n, start, end, busy


def availability(db, org_id: str, property_id: Any, plan_id: Any, hours: Any = None, day: Any = None, start_time: Any = None,
                 now: Optional[datetime] = None) -> dict:
    now = _now(now)
    prop, settings, plan, n, start, end, busy = _sellable(db, org_id, property_id, plan_id, hours, day, start_time, now)
    prices = _prices(db, org_id, [plan["id"]])
    types = {str(t["id"]): t for t in hosp.list_unit_types(db, org_id, prop["id"])}
    rows, blocks = _around(db, org_id, prop, start, busy)
    in_house = rs._in_house(db, org_id, prop["id"])
    soon = start <= now + timedelta(minutes=EARLY_MINUTES)
    out, no = [], []
    for u in rs._units(db, org_id, prop["id"]):
        price = rules.price_for(prices, u)
        type_name = (types.get(str(u["unit_type_id"])) or {}).get("name")
        if price is None:
            no.append({"unit_id": u["id"], "number": u.get("number"), "type_name": type_name, "why": "No price set for this room in this plan", "until": None})
            continue
        state = _room_state(db, org_id, prop, settings, u, start, busy, now, rows=rows, blocks=blocks, in_house=in_house)
        if not state["free"]:
            guest = in_house.get(str(u["id"]))
            no.append({"unit_id": u["id"], "number": u.get("number"), "type_name": type_name, "why": state["why"],
                       "until": _leaves(prop, settings, guest) if guest and state["why"] == "Someone is in the room" else None})
            continue
        total = price * n if plan["mode"] == "per_hour" else price
        out.append({"unit_id": u["id"], "number": u.get("number"), "floor": u.get("floor"), "unit_type_id": u["unit_type_id"],
                    "type_name": type_name, "price_kobo": price, "total_kobo": total,
                    "state": "ready" if not soon or u.get("hk_status") in rs.ready_states(settings) else "cleaning",
                    "free_until": state["free_until"]})
    out.sort(key=lambda x: x["state"] != "ready")
    return {"plan_id": plan["id"], "plan_name": plan["name"], "hours": n, "start_at": rules.stamp(start), "end_at": rules.stamp(end),
            "rooms": out, "unavailable": no}


def _leaves(prop: dict, settings: dict, r: dict) -> str:
    """When the guest now in a room is due to leave."""
    if rules.is_hours(r):
        return rules.stamp(rules.moment(r["end_at"]))
    out = rules.clock(settings.get("check_out_time"), "12:00")
    return rules.stamp(rules.at(rs._date(r["check_out"], "x"), out, rules.zone(prop)))


# ---------------------------------------------------------------- selling
def _sold(plan: dict, settings: dict, price: int, hours: int) -> dict:
    return {"plan_id": str(plan["id"]), "name": plan["name"], "mode": plan["mode"], "hours": hours, "price_kobo": price,
            "extra_hour_kobo": int(settings.get("ss_extra_hour_kobo") or 0), "rounding": settings.get("ss_rounding") or "hour",
            "grace_minutes": int(settings.get("ss_grace_minutes") or 0), "gap_minutes": int(settings.get("ss_gap_minutes") or 0)}


def create(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict, is_manager: bool = False,
           now: Optional[datetime] = None) -> dict:
    now = _now(now)
    prop, settings, plan, n, start, end, busy = _sellable(db, org_id, property_id, body.get("plan_id"), body.get("hours"),
                                                          body.get("date"), body.get("start_time"), now)
    check_in_now = bool(body.get("check_in_now"))
    if check_in_now and start > now + timedelta(minutes=EARLY_MINUTES):
        raise rs._bad("This stay starts later. Check the guest in when they arrive.", "check_in_now")
    source = body.get("source") or "walk_in"
    if source not in rs.SOURCES:
        raise rs._bad("Choose walk-in, staff or phone.", "source")
    guest = rs._clean_guest({**body, "guest_name": body.get("guest_name") or "Short-stay guest"})
    adults = hosp._int(body.get("adults", 1), "adults", 1, 50)
    notes = hosp._text(body.get("notes"), "notes", 2000)
    prices = _prices(db, org_id, [plan["id"]])
    rows, blocks = _around(db, org_id, prop, start, busy)
    in_house = rs._in_house(db, org_id, prop["id"])
    free = []
    for u in rs._units(db, org_id, prop["id"]):
        if body.get("unit_id") and str(u["id"]) != str(body["unit_id"]):
            continue
        if rules.price_for(prices, u) is None:
            continue
        if _room_state(db, org_id, prop, settings, u, start, busy, now, rows=rows, blocks=blocks, in_house=in_house)["free"]:
            free.append(u)
    free.sort(key=lambda u: u.get("hk_status") not in rs.READY_STATES)
    if not free:
        raise rs._conflict("That room is not vacant for the whole of that time." if body.get("unit_id")
                           else "No room is vacant for the whole of that time.")
    tz = rules.zone(prop)
    created = None
    for unit in free[:3]:
        price = rules.price_for(prices, unit)
        total = price * n if plan["mode"] == "per_hour" else price
        row = {"org_id": org_id, "property_id": prop["id"], "unit_type_id": unit["unit_type_id"], "unit_id": unit["id"],
               "kind": "hours", "start_at": rules.stamp(start), "end_at": rules.stamp(end), "busy_until": rules.stamp(busy),
               "check_in": start.astimezone(tz).date().isoformat(), "check_out": end.astimezone(tz).date().isoformat(),
               "nights": 0, "nightly_rates": [], "stay_plan": _sold(plan, settings, price, n), "adults": adults, "children": 0,
               "status": "confirmed", "source": source, "total_kobo": total,
               "deposit_due_kobo": min(total, int(plan.get("deposit_kobo") or 0)), "notes": notes, "created_by": user_id,
               "created_at": rs._now(), "updated_at": rs._now(), **guest}
        try:
            created = rs._rows(db.table("reservations").insert(row).execute())[0]
            break
        except Exception as exc:
            if not rs._is_overlap_error(exc):
                raise
            if body.get("unit_id"):
                raise rs._conflict("That room was just taken. Choose another.")
    if not created:
        raise rs._conflict("The last vacant room was just taken.")
    rs._event(db, org_id, created["id"], "created", user_id, {"source": source, "unit_id": created["unit_id"], "short_stay": plan["name"]})
    if body.get("caution"):                                      # CAUTION-1
        from app.services import hospitality_caution_service as caution
        try:
            caution.receive(db, org_id, user_id, created["id"], body["caution"])
        except hosp.HospError:
            db.table("reservation_events").delete().eq("org_id", org_id).eq("reservation_id", created["id"]).execute()
            db.table("reservations").delete().eq("org_id", org_id).eq("id", created["id"]).execute()
            raise
    if check_in_now:
        try:
            return rs.check_in(db, org_id, user_id, created["id"],
                               {"id_type": body.get("id_type"), "id_number": body.get("id_number"),
                                "override_reason": body.get("override_reason")}, is_manager=is_manager, now=now)
        except hosp.HospError:
            try:
                db.table("reservation_events").delete().eq("org_id", org_id).eq("reservation_id", created["id"]).execute()
                db.table("reservations").delete().eq("org_id", org_id).eq("id", created["id"]).execute()
            except Exception:
                logger.warning("could not take back short stay %s after a refused check-in", created["id"], exc_info=True)
            raise
    return created


def earned(db, org_id: str, property_id: Any, start: Any, end: Any) -> list:
    """SHORT-STAY-REV-1: (stay, kobo earned) for each short stay that started from `start` to `end` and was checked in.
    The charge (with added hours and time over) less any discount, the same figure Accounts reports."""
    stays = [r for r in rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).eq("kind", "hours")
                                 .in_("status", ["checked_in", "checked_out"]).gte("check_in", start.isoformat())
                                 .lt("check_in", (end + timedelta(days=1)).isoformat()).execute()) if r.get("kind") == "hours"]
    off: dict = {}
    if stays:
        for e in rs._rows(db.table("folio_entries").select("*").eq("org_id", org_id).eq("kind", "discount")
                          .in_("reservation_id", [str(r["id"]) for r in stays]).execute()):
            if not e.get("voided_at"):
                off[str(e.get("reservation_id"))] = off.get(str(e.get("reservation_id")), 0) + int(e.get("amount_kobo") or 0)
    return [(r, max(0, int(r.get("total_kobo") or 0) - off.get(str(r["id"]), 0))) for r in stays]


# ---------------------------------------------------------------- changes
def _charged_to(r: dict) -> datetime:
    end = rules.moment(r["end_at"])
    return max(end, rules.moment(r["extra_until"])) if r.get("extra_until") else end


def add_time(db, org_id: str, user_id: Optional[str], reservation_id: Any, hours: Any, now: Optional[datetime] = None) -> dict:
    now = _now(now)
    r = rs._reservation(db, org_id, reservation_id)
    if not rules.is_hours(r):
        raise rs._bad("This is a night booking. Change its dates instead.")
    rs._need_status(r, rs.ACTIVE, "extended")
    n = hosp._int(hours, "hours", 1, 23)
    sold = r.get("stay_plan") or {}
    rate = rules.extra_hour_price(sold)
    if rate <= 0:
        raise rs._bad("Set the price of an extra hour in the short-stay settings first.", "hours")
    prop = rs._property(db, org_id, r["property_id"])
    settings = settings_of(db, org_id, prop["id"])
    end = _charged_to(r) + timedelta(hours=n)
    if (end - rules.moment(r["start_at"])) > timedelta(hours=47):
        raise rs._bad("That is too long for a short stay. Book it as a night instead.", "hours")
    busy = end + timedelta(minutes=int(sold.get("gap_minutes") or 0))
    unit = rs._rows(db.table("units").select("*").eq("org_id", org_id).eq("id", str(r["unit_id"])).limit(1).execute())[0]
    state = _room_state(db, org_id, prop, settings, unit, rules.moment(r["start_at"]), busy, now, exclude_id=r["id"])
    if not state["free"]:
        raise rs._conflict("The room is booked straight after. The stay can't be made that long.")
    total = int(r.get("total_kobo") or 0) + rate * n
    patch = {"end_at": rules.stamp(end), "busy_until": rules.stamp(busy), "check_out": end.astimezone(rules.zone(prop)).date().isoformat(),
             "total_kobo": total, "updated_at": rs._now(),
             "stay_plan": {**sold, "added_hours": int(sold.get("added_hours") or 0) + n}}
    try:
        db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    except Exception as exc:
        if rs._is_overlap_error(exc):
            raise rs._conflict("The room was just booked for after this stay.")
        raise
    rs._event(db, org_id, r["id"], "time_added", user_id, {"hours": n, "amount_kobo": rate * n})
    return rs._scrub_pin({**r, **patch})


def charge_over_time(db, org_id: str, user_id: Optional[str], r: dict, now: Optional[datetime] = None) -> dict:
    """Put time stayed past the end on the bill. Safe to call again: only time not yet charged is added."""
    now = _now(now)
    sold = r.get("stay_plan") or {}
    charged_to = _charged_to(r)
    minutes, kobo = rules.over_time(now, charged_to, sold)
    if not kobo:
        return r
    patch = {"extra_until": rules.stamp(charged_to + timedelta(minutes=minutes)), "total_kobo": int(r.get("total_kobo") or 0) + kobo,
             "stay_plan": {**sold, "over_minutes": int(sold.get("over_minutes") or 0) + minutes,
                           "over_kobo": int(sold.get("over_kobo") or 0) + kobo},
             "updated_at": rs._now()}
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    rs._event(db, org_id, r["id"], "over_time", user_id, {"minutes": minutes, "amount_kobo": kobo})
    return {**r, **patch}


def move(db, org_id: str, user_id: Optional[str], r: dict, unit_id: Any, now: Optional[datetime] = None) -> dict:
    """Another vacant room for the rest of the stay, at the same price."""
    now = _now(now)
    new = rs._new_room(db, org_id, r, unit_id)
    prop = rs._property(db, org_id, r["property_id"])
    settings = settings_of(db, org_id, prop["id"])
    start = max(rules.moment(r["start_at"]), now) if r.get("status") == "checked_in" else rules.moment(r["start_at"])
    busy = max(rules.moment(r["busy_until"]), start + timedelta(minutes=1))
    if not _room_state(db, org_id, prop, settings, new, start, busy, now, exclude_id=r["id"])["free"]:
        raise rs._conflict("That room is not vacant for the rest of this stay.")
    patch = {"unit_id": new["id"], "unit_type_id": new["unit_type_id"], "updated_at": rs._now()}
    try:
        db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    except Exception as exc:
        if rs._is_overlap_error(exc):
            raise rs._conflict("That room was just taken. Choose another.")
        raise
    if r["status"] == "checked_in":
        rs._leave_room(db, org_id, r)
    rs._moved_event(db, org_id, user_id, r, new, True, r.get("total_kobo"))
    return rs._scrub_pin({**r, **patch})


def today_view(db, org_id: str, property_id: Any, now: Optional[datetime] = None) -> dict:
    """SHORT-STAY-2b: what the front desk shows for short stays: who is in by the hour, rooms being cleaned after one,
    how the rooms are used now, and each room's day. Read only: time over is shown here but billed at check-out."""
    from app.services import folio_service as folio          # lazy: folio_service imports the booking service
    now = _now(now)
    prop = rs._property(db, org_id, property_id)
    settings = settings_of(db, org_id, prop["id"])
    tz = rules.zone(prop)
    today = rs.today_for(prop)
    midnight = rules.at(today, rules.clock("00:00", "00:00"), tz)
    end_of_day = midnight + timedelta(days=1)
    in_house = rs._in_house(db, org_id, prop["id"])
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                    .in_("status", ["held", "confirmed", "checked_in", "checked_out"])
                    .gte("check_out", (today - timedelta(days=1)).isoformat()).lt("check_in", (today + timedelta(days=1)).isoformat()).execute())
    seen = {str(r["id"]) for r in rows}
    rows += [r for r in in_house.values() if str(r["id"]) not in seen]     # a guest long past the departure date
    hourly = [r for r in in_house.values() if rules.is_hours(r)]
    if not settings.get("short_stay_enabled") and not hourly:
        return {"on": False}
    units = [u for u in rs._all_units(db, org_id, prop["id"]) if u.get("is_active", True)]
    types = {str(t["id"]): t.get("name") for t in hosp.list_unit_types(db, org_id, prop["id"])}
    by_unit = {str(u["id"]): u for u in units}

    decorated = rs._decorate(hourly, units, hosp.list_unit_types(db, org_id, prop["id"]), False)
    bills = folio.views(db, org_id, decorated) if decorated else {}
    stays = []
    for r in decorated:
        sold, charged_to = r.get("stay_plan") or {}, _charged_to(r)
        unit = by_unit.get(str(r["unit_id"])) or {}
        bill = bills.get(str(r["id"]))
        over = max(0, int((now - charged_to).total_seconds() // 60))
        stays.append({"id": r["id"], "unit_id": r["unit_id"], "number": unit.get("number"), "floor": unit.get("floor"),
                      "type_name": types.get(str(unit.get("unit_type_id"))), "guest_name": r.get("guest_name"),
                      "start_at": r.get("start_at"), "end_at": rules.stamp(charged_to), "over_minutes": over,
                      "over_kobo": rules.over_time(now, charged_to, sold)[1], "grace_minutes": int(sold.get("grace_minutes") or 0),
                      "extra_hour_kobo": rules.extra_hour_price(sold),
                      "balance_kobo": bill["balance_kobo"] if bill else None})
    stays.sort(key=lambda x: (rules.moment(x["end_at"]), str(x["number"])))

    occupied = set(in_house)
    last_out: dict = {}
    for r in rows:
        if r.get("status") == "checked_out" and r.get("checked_out_at"):
            uid = str(r.get("unit_id"))
            if uid not in last_out or rules.moment(r["checked_out_at"]) > rules.moment(last_out[uid]["checked_out_at"]):
                last_out[uid] = r
    cleaning, counts = [], {"vacant": 0, "short": len(hourly), "night": len(in_house) - len(hourly), "cleaning": 0}
    for uid, u in by_unit.items():
        st = u.get("hk_status")
        if uid in occupied or st == "out_of_service":
            continue
        if st in rs.READY_STATES:
            counts["vacant"] += 1
            continue
        counts["cleaning"] += 1
        r = last_out.get(uid)
        if r and rules.is_hours(r):
            left = rules.moment(r["checked_out_at"])
            gap = int((r.get("stay_plan") or {}).get("gap_minutes") or 0)
            cleaning.append({"unit_id": u["id"], "number": u.get("number"), "floor": u.get("floor"), "type_name": types.get(str(u.get("unit_type_id"))),
                             "left_at": rules.stamp(left), "ready_at": rules.stamp(left + timedelta(minutes=gap))})
    cleaning.sort(key=lambda x: x["ready_at"])

    bars: dict = {}

    def bar(uid, kind, a, b, r):
        a, b = max(a, midnight), min(b, end_of_day)
        if b > a:
            bars.setdefault(str(uid), []).append({"kind": kind, "from": rules.stamp(a), "to": rules.stamp(b),
                                                  "name": r.get("guest_name"), "reservation_id": r["id"]})

    for r in rows:
        uid, status = str(r.get("unit_id")), r.get("status")
        left = rules.moment(r["checked_out_at"]) if status == "checked_out" and r.get("checked_out_at") else None
        if rules.is_hours(r):
            start, end = rules.moment(r["start_at"]), _charged_to(r)
            original = rules.moment(r["end_at"])
            bar(uid, "short", start, min(end, left) if left else end, r)
            out_at = left or (now if status == "checked_in" else None)
            if out_at and out_at > original:
                bar(uid, "over", original, out_at, r)
            if left:
                gap = int((r.get("stay_plan") or {}).get("gap_minutes") or 0)
                bar(uid, "cleaning", left, left + timedelta(minutes=gap), r)
        elif status in ("checked_in", "confirmed", "held"):
            ci, co = rs._date(r["check_in"], "x"), rs._date(r["check_out"], "x")
            a, b = rules.night_window(ci, co, settings, tz)
            if status == "checked_in" and co < today:
                b = end_of_day
            bar(uid, "night", a, b, r)
    rooms = [{"unit_id": u["id"], "number": u.get("number"), "floor": u.get("floor"), "bars": bars.get(str(u["id"]), [])} for u in units]
    return {"on": True, "now": rules.stamp(now), "day_start": rules.stamp(midnight), "counts": counts,
            "stays": stays, "cleaning": cleaning, "rooms": rooms}
