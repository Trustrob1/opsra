"""
STAYOVER-1 - rooms with a guest staying are made dirty by themselves, so housekeeping cleans them.

The hotel chooses (Setup > Housekeeping, owner or manager): on or off, clean every 1 to 7 days, and the time it runs.
Each morning at that time (the hotel's own clock) every room with a guest checked in that is DUE becomes dirty and gets a
cleaning job with source 'stayover'. A room is due when the days since the guest arrived, or since its last stay-over job
(done, or declined by the guest), reach the chosen number. Skipped: rooms where the guest arrives or leaves today, rooms
out of service, and rooms that are already dirty, being cleaned or waiting for inspection.
A guest who declines service: the job is cancelled, the room goes back to clean, and the day counts as its service day.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, time, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)


def _day(v: Any) -> Optional[date]:
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def _zone(prop: dict):
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo(prop.get("timezone") or "Africa/Lagos")
    except Exception:
        return timezone.utc


def _local_day(iso: Any, prop: dict) -> Optional[date]:
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(_zone(prop)).date()


def due_rooms(db, org_id: str, prop: dict, today: date, every: int) -> list:
    """[(room, reservation)] that need a stay-over clean today."""
    res = [r for r in rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("status", "checked_in").execute()) if r.get("unit_id")]
    if not res:
        return []
    last: dict = {}                                            # reservation id -> the latest day it had a stay-over job (done or declined)
    for t in rs._rows(db.table("hk_tasks").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("source", "stayover").execute()):
        d = _local_day(t.get("created_at"), prop)
        if d and t.get("reservation_id") and (str(t["reservation_id"]) not in last or d > last[str(t["reservation_id"])]):
            last[str(t["reservation_id"])] = d
    units = {str(u["id"]): u for u in rs._all_units(db, org_id, prop["id"])}
    out = []
    for r in res:
        ci, co = _day(r.get("check_in")), _day(r.get("check_out"))
        u = units.get(str(r["unit_id"]))
        if r.get("kind") == "hours" or not ci or not u or not u.get("is_active", True) or ci >= today or co == today:
            continue                                           # arrives today, or leaves today (made dirty at check-out)
        if (u.get("hk_status") or "clean") != "clean" or hk._live_task(db, org_id, u["id"]):
            continue                                           # out of service, dirty, being cleaned, waiting for inspection
        since = max([ci] + ([last[str(r["id"])]] if str(r["id"]) in last else []))
        if (today - since).days >= every:
            out.append((u, r))
    return out


def run_property(db, org_id: str, property_id: Any, today: Optional[date] = None) -> dict:
    """Make today's stay-over jobs for one property. Safe to run twice: rooms already dirty are skipped."""
    prop = rs._property(db, org_id, property_id)
    s = hosp.get_settings(db, org_id, prop["id"])
    today = today or rs.today_for(prop)
    made = 0
    if s.get("stayover_enabled"):
        for u, r in due_rooms(db, org_id, prop, today, int(s.get("stayover_every_days") or 1)):
            try:
                hk._set_unit(db, org_id, u["id"], "dirty")
                hk.ensure_task(db, org_id, u, "stayover", r["id"])
                made += 1
            except Exception:
                logger.warning("stay-over: could not make the job room=%s", u.get("id"), exc_info=True)
    db.table("hospitality_settings").update({"stayover_last_run": today.isoformat()}).eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()
    return {"property_id": prop["id"], "date": today.isoformat(), "made": made}


def sweep(db, now: Optional[datetime] = None) -> dict:
    """Every few minutes: for each hotel that has it on, run once a day when its own clock passes the chosen time."""
    out = {"hotels": 0, "rooms": 0}
    for s in rs._rows(db.table("hospitality_settings").select("*").eq("stayover_enabled", True).execute()):
        try:
            org_id = str(s["org_id"])
            prop = rs._property(db, org_id, s["property_id"])
            local = (now or datetime.now(timezone.utc)).astimezone(_zone(prop))
            hh, mm = (s.get("stayover_time") or "07:00").split(":")
            if str(s.get("stayover_last_run") or "")[:10] == local.date().isoformat() or local.time() < time(int(hh), int(mm)):
                continue
            done = run_property(db, org_id, prop["id"], local.date())
            out["hotels"] += 1
            out["rooms"] += done["made"]
        except Exception:
            logger.warning("stay-over sweep failed for a hotel id=%s", s.get("property_id"), exc_info=True)
    return out


def declined(db, org_id: str, user_id: Optional[str], unit_id: Any, note: Any = None) -> dict:
    """The guest does not want the room cleaned today: no job, the room goes back to clean."""
    unit = hk._unit(db, org_id, unit_id)
    task = hk._live_task(db, org_id, unit["id"])
    if not task or task.get("source") != "stayover" or task.get("status") != "open":
        raise hosp.HospError("INVALID_STATE", f"Room {unit['number']} has no stay-over clean waiting. Only a stay-over clean that has not started can be declined.", 409)
    text = hosp._text(note, "note", 200) or "Guest declined service"
    hk._patch_task(db, org_id, task["id"], {"status": "cancelled", "note": text, "finished_by": user_id, "finished_at": rs._now()})
    hk._set_unit(db, org_id, unit["id"], "clean")
    return {"unit_id": unit["id"], "hk_status": "clean", "declined": True}
