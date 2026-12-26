"""
backend/app/services/hospitality_board_service.py
HOSP-8a - the room board and the in-house list: every active room of a property with who is in it today, who is due in, and the bill.

Read-only. One row per room:
  status = occupied | leaving (checked in, due out today) | arriving (booked in for today) | vacant | dirty | cleaning | out_of_service
  guest  = the booking in the room today (checked in, or arriving today), with phone, party, dates, source, notes and the bill
  next   = the next booking for that room after today (held or confirmed)
The booking only stores who booked and how many adults and children, not the other guests' names. Money is kobo.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_recon_service as recon
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
MAX_ROOMS = 300


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def _d(v: Any) -> Optional[date]:
    try:
        return date.fromisoformat(str(v)[:10])
    except (TypeError, ValueError):
        return None


def _rate(r: dict) -> int:
    rates = r.get("nightly_rates") or []
    return _int(rates[0].get("rate_kobo")) if rates else (_int(r.get("total_kobo")) // max(1, _int(r.get("nights"))))


def _bill(db, org_id: str, r: dict) -> dict:
    try:
        f = folio._view(db, org_id, r)
        return {"charges_kobo": f["charges_kobo"], "paid_kobo": f["net_paid_kobo"], "balance_kobo": f["balance_kobo"],
                "deposit_paid": f["deposit_paid"]}
    except Exception:
        logger.warning("board: folio for %s failed", r.get("id"), exc_info=True)
        return {"charges_kobo": None, "paid_kobo": None, "balance_kobo": None, "deposit_paid": None}


def _overdue(r: dict, cout: Optional[date], day: date) -> bool:
    """Still checked in past the departure date; a short stay is over time by the clock."""
    if r.get("status") != "checked_in":
        return False
    if r.get("kind") == "hours" and r.get("end_at"):
        try:
            end = datetime.fromisoformat(str(r["end_at"]).replace("Z", "+00:00"))
            return datetime.now(end.tzinfo or timezone.utc) > end
        except ValueError:
            return False
    return bool(cout and cout < day)


def _guest(db, org_id: str, r: dict, day: date) -> dict:
    cin, cout = _d(r.get("check_in")), _d(r.get("check_out"))
    night = max(1, min(_int(r.get("nights")), (day - cin).days + 1)) if cin else 1
    g = {"reservation_id": r["id"], "name": r.get("guest_name"), "phone": r.get("guest_phone"), "email": r.get("guest_email"),
         "adults": _int(r.get("adults")) or 1, "children": _int(r.get("children")), "check_in": r.get("check_in"), "check_out": r.get("check_out"),
         "open_ended": bool(r.get("open_ended")), "nights": _int(r.get("nights")), "night_no": night, "rate_kobo": _rate(r), "source": r.get("source"), "status": r.get("status"),
         "kind": r.get("kind") or "night", "start_at": r.get("start_at"), "end_at": r.get("end_at"),
         "notes": r.get("notes"), "id_checked": bool(r.get("guest_id_number")), "leaving_today": bool(cout and cout == day),
         "overdue": _overdue(r, cout, day)}
    g.update(_bill(db, org_id, r))
    return g


def board(db, org_id: str, property_id: Any, day: Optional[date] = None) -> dict:
    from app.services import long_stay_service as longs       # LONG-STAY-1: today's night is on the bill
    longs.roll_all(db, org_id, property_id)
    prop = hosp._property(db, org_id, property_id)
    pid = str(prop["id"])
    day = day or recon.today()
    def _photos() -> dict:                                                              # HOSP-8b: the first photo of each room type, else the hotel's own
        found: dict = {}
        try:
            for m in sorted(rs._rows(db.table("hotel_media").select("unit_type_id, url, position, kind").eq("org_id", org_id).eq("property_id", pid).eq("kind", "photo").execute()), key=lambda m: _int(m.get("position"))):
                found.setdefault(str(m.get("unit_type_id") or ""), m.get("url"))
        except Exception:
            logger.warning("board: photos unavailable", exc_info=True)
        return found

    got = rs._side_by_side({                                                            # RES-SPEED-1: independent reads, run together
        "units": lambda: rs._rows(db.table("units").select("id, number, hk_status, unit_type_id, is_active").eq("org_id", org_id).eq("property_id", pid).eq("is_active", True).execute())[:MAX_ROOMS],
        "types": lambda: {str(t["id"]): t.get("name") for t in rs._rows(db.table("unit_types").select("id, name").eq("org_id", org_id).eq("property_id", pid).execute())},
        "photos": _photos,
        "res": lambda: rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", pid).in_("status", ["checked_in", "held", "confirmed"])
                                .gt("check_out", (day - timedelta(days=1)).isoformat()).execute()),   # check_out == today is still in the building
        "in_house": lambda: rs._in_house(db, org_id, pid),
    })
    units, types, photos, res = got["units"], got["types"], got["photos"], got["res"]
    seen = {str(r.get("id")) for r in res}                                              # guests past their departure date are still in the room
    res += [r for r in got["in_house"].values() if str(r.get("id")) not in seen]
    by_unit: dict = {}
    for r in res:
        by_unit.setdefault(str(r.get("unit_id")), []).append(r)

    def _num(u):
        n = str(u.get("number") or "")
        return (0, int(n), n) if n.isdigit() else (1, 0, n)

    rooms, bookings = [], {}
    for u in sorted(units, key=_num):
        mine = sorted(by_unit.get(str(u["id"]), []), key=lambda r: str(r.get("check_in")))
        here = next((r for r in mine if r.get("status") == "checked_in"), None)
        arriving = next((r for r in mine if r.get("status") != "checked_in" and str(r.get("check_in"))[:10] == day.isoformat()), None)
        cur = here or arriving
        later = [r for r in mine if r is not cur and str(r.get("check_in"))[:10] >= day.isoformat()]
        hk = u.get("hk_status")
        if here:
            status = "leaving" if str(here.get("check_out"))[:10] <= day.isoformat() else "occupied"
        elif arriving:
            status = "arriving"
        elif hk == "out_of_service":
            status = "out_of_service"
        elif hk == "dirty":
            status = "dirty"
        elif hk in ("cleaning", "inspect"):
            status = "cleaning"
        else:
            status = "vacant"
        nxt = later[0] if later else None
        if cur:
            bookings[str(u["id"])] = cur
        rooms.append({"unit_id": u["id"], "number": u.get("number"), "type": types.get(str(u.get("unit_type_id"))), "photo": photos.get(str(u.get("unit_type_id"))) or photos.get(""), "hk_status": hk, "status": status,
                      "guest": None,
                      "next": ({"name": nxt.get("guest_name"), "check_in": nxt.get("check_in"), "nights": _int(nxt.get("nights")), "kind": nxt.get("kind") or "night", "start_at": nxt.get("start_at"), "end_at": nxt.get("end_at")} if nxt else None)})
    if bookings:                                                                        # one bill per room with a guest, read side by side
        guests = rs._side_by_side({k: (lambda r=r: _guest(db, org_id, r, day)) for k, r in bookings.items()})
        for room in rooms:
            room["guest"] = guests.get(str(room["unit_id"]))
    counts = {"all": len(rooms)}
    for r in rooms:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    owing = [r for r in rooms if r["guest"] and (r["guest"].get("balance_kobo") or 0) > 0 and r["guest"]["status"] == "checked_in"]
    return {"day": day.isoformat(), "rooms": rooms, "counts": counts,
            "owing": {"count": len(owing), "total_kobo": sum(r["guest"]["balance_kobo"] for r in owing)}}
