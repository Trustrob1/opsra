"""
app/services/short_stay_rules.py
--------------------------------
SHORT-STAY-1 - the time and price sums for rooms sold by the hour. No database calls.

A night booking holds its room from check-in time on the first day to check-out time on the last day. A short stay holds it
from start_at to busy_until (its end plus the cleaning gap). All clock times are the property's own time zone.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Optional


def is_hours(r: Optional[dict]) -> bool:
    return bool(r) and r.get("kind") == "hours"


def zone(prop: dict):
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo((prop or {}).get("timezone") or "Africa/Lagos")
    except Exception:
        return timezone(timedelta(hours=1))


def moment(v: Any) -> datetime:
    """A stored timestamp as an aware datetime."""
    if isinstance(v, datetime):
        d = v
    else:
        s = str(v).strip().replace("Z", "+00:00").replace(" ", "T")
        if "." in s:                                   # Python 3.10 only reads 3 or 6 decimal places
            head, rest = s.split(".", 1)
            i = next((k for k, c in enumerate(rest) if c in "+-"), len(rest))
            s = head + rest[i:]
        if len(s) > 3 and s[-3] in "+-":
            s += ":00"
        d = datetime.fromisoformat(s)
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def stamp(d: datetime) -> str:
    return d.astimezone(timezone.utc).replace(microsecond=0).isoformat()


def clock(v: Any, fallback: str) -> time:
    try:
        h, m = (int(x) for x in str(v or fallback).split(":")[:2])
        return time(h, m)
    except (TypeError, ValueError):
        h, m = (int(x) for x in fallback.split(":"))
        return time(h, m)


def at(day: date, t: time, tz) -> datetime:
    return datetime.combine(day, t).replace(tzinfo=tz)


def night_window(check_in: date, check_out: date, settings: dict, tz) -> tuple:
    return (at(check_in, clock(settings.get("check_in_time"), "14:00"), tz),
            at(check_out, clock(settings.get("check_out_time"), "12:00"), tz))


def overlaps(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    return a_start < b_end and b_start < a_end


def nights_blocked_by(start: datetime, busy_until: datetime, settings: dict, tz) -> tuple:
    """(bs, be): a night stay [ci, co) clashes with this short stay exactly when ci < be and bs < co - the same test the
    night code already uses for two night stays."""
    local_start, local_end = start.astimezone(tz), busy_until.astimezone(tz)
    t_in, t_out = clock(settings.get("check_in_time"), "14:00"), clock(settings.get("check_out_time"), "12:00")
    bs = local_start.date() + timedelta(days=1)
    while at(bs, t_out, tz) > start:                  # the last day whose check-out time is at or before the start
        bs -= timedelta(days=1)
    be = local_end.date() - timedelta(days=1)
    while at(be, t_in, tz) < busy_until:              # the first day whose check-in time is at or after the end
        be += timedelta(days=1)
    return bs, be


def within_sale_hours(start: datetime, settings: dict, tz) -> bool:
    """May a short stay start then? Days are 0 = Monday. No opening times set = any time. A close earlier than the open
    time means the window runs past midnight; the hours after midnight belong to the day it opened."""
    local = start.astimezone(tz)
    days = settings.get("ss_days")
    days = [0, 1, 2, 3, 4, 5, 6] if days is None else [int(d) for d in days]
    day = local.date()
    opens, closes = settings.get("ss_open_time"), settings.get("ss_close_time")
    if opens and closes:
        o, c, t = clock(opens, "00:00"), clock(closes, "23:59"), local.time().replace(second=0, microsecond=0)
        if o <= c:
            if not o <= t <= c:
                return False
        elif t <= c:
            day = day - timedelta(days=1)
        elif t < o:
            return False
    return day.weekday() in days


def price_for(prices: list, unit: dict) -> Optional[int]:
    """This room's own price for the plan, else its room type's. None = this room is not sold on this plan."""
    by_type = None
    for p in prices:
        if p.get("unit_id"):
            if str(p["unit_id"]) == str(unit.get("id")):
                return int(p["price_kobo"])
        elif str(p.get("unit_type_id")) == str(unit.get("unit_type_id")):
            by_type = int(p["price_kobo"])
    return by_type


def extra_hour_price(sold: dict) -> int:
    """What an extra hour costs: the hourly price for a per-hour plan, else the property's price for an extra hour."""
    if sold.get("mode") == "per_hour":
        return int(sold.get("price_kobo") or 0)
    return int(sold.get("extra_hour_kobo") or 0)


def over_time(now: datetime, charged_to: datetime, sold: dict) -> tuple:
    """(minutes charged, kobo). Nothing inside the grace time; after it, every started hour (or half hour) counts."""
    over = int((now - charged_to).total_seconds() // 60)
    rate = extra_hour_price(sold)
    if rate <= 0 or over <= int(sold.get("grace_minutes") or 0):
        return 0, 0
    step = 30 if sold.get("rounding") == "half" else 60
    units = -(-over // step)
    return units * step, (rate * step * units) // 60
