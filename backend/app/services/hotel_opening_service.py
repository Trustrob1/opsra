"""
app/services/hotel_opening_service.py
-------------------------------------
HOTEL-OPENING-1. Guests already staying when a hotel starts on Opsra. The owner lists them once, after Opsra approves the
hotel. Each becomes a checked-in booking. What they paid and left as deposit before Opsra counts towards their bill and
their refund, but never as money received today, and nights before today never count as earnings.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import branch_access
from app.services import folio_service as folio
from app.services import hospitality_caution_service as caution
from app.services import hospitality_service as hosp
from app.services import long_stay_service as long_stay
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

PLANS = "hotel_setup_plans"
WINDOW_DAYS = 30            # how long after it first appears the list stays open
MAX_AT_ONCE = 100
MAX_KOBO = 10 ** 12


def _err(code: str, message: str, status: int = 409) -> hosp.HospError:
    return hosp.HospError(code, message, status)


def _plan_row(db, org_id: str) -> Optional[dict]:
    """None when the hotel did not set itself up, or before the database change has been run."""
    try:
        rows = rs._rows(db.table(PLANS).select("org_id, result, opening_opened_at, opening_closed_at").eq("org_id", org_id).limit(1).execute())
    except Exception:
        logger.warning("opening: setup plan not read org=%s", org_id, exc_info=True)
        return None
    return rows[0] if rows else None


def _open_row(db, org_id: str, user: dict, now: datetime) -> Optional[dict]:
    """The hotel's row while the list is open to this person, else None. Starts the 30 days the first time."""
    if not branch_access.is_owner(user):
        return None
    org = rs._rows(db.table("organisations").select("approval_status").eq("id", org_id).limit(1).execute())
    if not org or org[0].get("approval_status") in ("pending", "rejected"):
        return None
    row = _plan_row(db, org_id)
    if not row or not row.get("result"):
        return None
    opened = row.get("opening_opened_at")
    if not opened:
        db.table(PLANS).update({"opening_opened_at": now.isoformat()}).eq("org_id", org_id).execute()
        return {**row, "opening_opened_at": now.isoformat()}
    try:
        since = now - datetime.fromisoformat(str(opened).replace("Z", "+00:00"))
    except ValueError:
        return None
    return row if since <= timedelta(days=WINDOW_DAYS) else None


def _need_open(db, org_id: str, user: dict) -> dict:
    row = _open_row(db, org_id, user, datetime.now(timezone.utc))
    if not row:
        raise _err("NOT_AVAILABLE", "Only the owner can add guests already staying, in the first 30 days after approval.", 403)
    return row


def _branch(db, org_id: str, prop: dict) -> dict:
    today = rs.today_for(prop)
    pid = str(prop["id"])
    types = {str(t["id"]): t for t in hosp.list_unit_types(db, org_id, pid)}
    units = rs._units(db, org_id, pid)
    stays = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", pid).in_("status", list(rs.ACTIVE)).execute())
    taken = {str(r.get("unit_id")) for r in stays if r.get("status") == "checked_in" or str(r.get("check_in"))[:10] <= today.isoformat()}
    number = {str(u["id"]): str(u.get("number")) for u in units}
    added = []
    for r in stays:
        o = r.get("opening")
        if not o:
            continue
        rates = r.get("nightly_rates") or []
        before = int(o.get("paid_kobo") or 0)
        added.append({"reservation_id": r["id"], "guest_name": r.get("guest_name"), "room": number.get(str(r.get("unit_id"))),
                      "arrived": str(r.get("check_in"))[:10], "leaves": None if r.get("open_ended") else str(r.get("check_out"))[:10],
                      "rate_kobo": int(rates[0]["rate_kobo"]) if rates else 0, "paid_kobo": before,
                      "owes_kobo": int(r.get("total_kobo") or 0) - before, "deposit_kobo": int(o.get("deposit_kobo") or 0)})
    return {"id": pid, "name": prop.get("name"), "today": today.isoformat(),
            "rooms": [{"id": str(u["id"]), "number": str(u.get("number")), "type": (types.get(str(u.get("unit_type_id"))) or {}).get("name"),
                       "rate_kobo": int((types.get(str(u.get("unit_type_id"))) or {}).get("base_rate_kobo") or 0)}
                      for u in units if str(u["id"]) not in taken],
            "added": sorted(added, key=lambda x: str(x["room"]))}


def status(db, org_id: str, user: dict) -> dict:
    row = _open_row(db, org_id, user, datetime.now(timezone.utc))
    if not row:
        return {"available": False, "banner": False, "branches": []}
    return {"available": True, "banner": not row.get("opening_closed_at"),
            "branches": [_branch(db, org_id, p) for p in hosp.list_properties(db, org_id)]}


def close(db, org_id: str, user: dict) -> dict:
    """"Skip for now" or "I've added everyone": the banner goes; the list stays in Setup until the 30 days end."""
    _need_open(db, org_id, user)
    db.table(PLANS).update({"opening_closed_at": rs._now()}).eq("org_id", org_id).execute()
    return {"banner": False}


def _money(value: Any, what: str) -> int:
    if value in (None, ""):
        return 0
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_KOBO:
        raise _err("VALIDATION_ERROR", f"{what} must be an amount of 0 or more.", 422)
    return value


def _delete(db, org_id: str, reservation_id: str) -> None:
    for table in (caution.TABLE, "reservation_events"):
        db.table(table).delete().eq("org_id", org_id).eq("reservation_id", reservation_id).execute()
    db.table("reservations").delete().eq("org_id", org_id).eq("id", reservation_id).execute()


def _add_one(db, org_id: str, user: dict, prop: dict, today, guest: dict) -> str:
    ci = rs._date(guest.get("arrived"), "arrived")
    if ci > today:
        raise _err("VALIDATION_ERROR", "The arrival date can't be after today.", 422)
    if (today - ci).days > long_stay.BACKDATE_DAYS:
        raise _err("VALIDATION_ERROR", "The arrival date can be up to a year back.", 422)
    open_ended = not guest.get("leaves")
    co = today + timedelta(days=1) if open_ended else rs._date(guest.get("leaves"), "leaves")
    if co < today or co <= ci:
        raise _err("VALIDATION_ERROR", "The leaving date must be today or later, and after the arrival date.", 422)
    rate = _money(guest.get("rate_kobo"), "The price per night")
    if not rate:
        raise _err("VALIDATION_ERROR", "Enter the price per night.", 422)
    paid = _money(guest.get("paid_kobo"), "Paid before Opsra")
    deposit = _money(guest.get("deposit_kobo"), "Deposit held")
    unit = next((u for u in rs._units(db, org_id, prop["id"]) if str(u["id"]) == str(guest.get("unit_id"))), None)
    if not unit:
        raise _err("VALIDATION_ERROR", "Choose the room.", 422)
    # the whole stay must be free; when nobody knows the leaving date, every later date too
    far = ci + timedelta(days=long_stay.HORIZON_DAYS) if open_ended else co
    res, blocks = rs._load_busy(db, org_id, prop["id"], ci, far)
    if not rs._free([{"id": unit["id"]}], res, blocks, ci, far):
        raise _err("ROOM_TAKEN", "That room already has a guest or a booking in these dates, or is blocked.")
    made = rs.create_reservation(db, org_id, user["id"], {
        "property_id": str(prop["id"]), "unit_type_id": str(unit["unit_type_id"]), "unit_id": str(unit["id"]),
        "check_in": ci.isoformat(), "check_out": (ci + timedelta(days=1)).isoformat(), "source": "staff", "adults": 1, "children": 0,
        "guest_name": guest.get("guest_name"), "guest_phone": guest.get("guest_phone"),
    }, today=ci, is_manager=True)
    try:
        rates = [{"date": d.isoformat(), "rate_kobo": rate} for d in rs._nights_of(ci, co)]
        patch = {"check_out": co.isoformat(), "status": "checked_in", "checked_in_at": rs._now(), "updated_at": rs._now(), "nights": len(rates),
                 "nightly_rates": rates, "total_kobo": rate * len(rates), "deposit_due_kobo": 0,
                 "opening": {"from": today.isoformat(), "paid_kobo": paid, "deposit_kobo": deposit, "by": str(user["id"]), "at": rs._now()}}
        if open_ended:
            mine = long_stay.rules(db, org_id, prop["id"])
            patch.update(open_ended=True, long_stay={"rate_kobo": rate, "free_every": mine["free_every"], "free_nights": mine["free_nights"],
                                                     "pays": "any", "approval": "approved", "asked_by": user["id"], "approved_by": user["id"],
                                                     "already_staying": True})
        db.table("reservations").update(patch).eq("org_id", org_id).eq("id", made["id"]).execute()
        if deposit:
            db.table(caution.TABLE).insert({
                "id": str(uuid.uuid4()), "org_id": org_id, "property_id": str(prop["id"]), "reservation_id": str(made["id"]),
                "status": "held", "check_status": "none", "received_kobo": deposit, "damage": [], "damage_kobo": 0,
                "damage_used_kobo": 0, "bill_kobo": 0, "returned_kobo": 0, "received_by": user["id"], "received_at": rs._now(),
                "method": "other", "reference": "Held before Opsra", "opening": True}).execute()
    except Exception:
        logger.warning("opening: guest not saved org=%s", org_id, exc_info=True)
        _delete(db, org_id, str(made["id"]))
        raise _err("INTEGRATION_ERROR", "Could not save this guest. Please try again.", 503)
    rs._event(db, org_id, made["id"], "opening_added", user["id"], {"paid_kobo": paid, "deposit_kobo": deposit})
    return str(made["id"])


def add_guests(db, org_id: str, user: dict, property_id: Any, guests: Any) -> dict:
    """Each line stands alone: a line that can't be saved is reported and the others still go in."""
    _need_open(db, org_id, user)
    if not isinstance(guests, list) or not guests:
        raise _err("VALIDATION_ERROR", "Add at least one guest.", 422)
    if len(guests) > MAX_AT_ONCE:
        raise _err("VALIDATION_ERROR", f"Add up to {MAX_AT_ONCE} guests at a time.", 422)
    prop = rs._property(db, org_id, property_id)
    today = rs.today_for(prop)
    added, failed = 0, []
    for i, guest in enumerate(guests):
        g = guest if isinstance(guest, dict) else {}
        try:
            _add_one(db, org_id, user, prop, today, g)
            added += 1
        except Exception as exc:
            why = getattr(exc, "message", None)
            if not why:
                logger.warning("opening: guest failed org=%s", org_id, exc_info=True)
            failed.append({"index": i, "name": str(g.get("guest_name") or f"Guest {i + 1}")[:120], "why": why or "It could not be saved."})
    return {"added": added, "failed": failed, **status(db, org_id, user)}


def remove_guest(db, org_id: str, user: dict, reservation_id: Any) -> dict:
    """A mistake can be taken out again while nothing else has happened on the booking."""
    _need_open(db, org_id, user)
    r = rs._reservation(db, org_id, reservation_id)
    if not r.get("opening"):
        raise _err("INVALID_STATE", "Only a guest added on this list can be removed here.")
    used = r.get("status") != "checked_in"
    for table in ("receipts", "folio_entries"):
        used = used or bool(rs._rows(db.table(table).select("id").eq("org_id", org_id).eq("reservation_id", r["id"]).limit(1).execute()))
    used = used or any(x.get("status") != "held" or x.get("check_status") != "none" for x in caution._rows_for(db, org_id, r["id"]))
    if used:
        raise _err("INVALID_STATE", "Something has been recorded on this booking since. Open the booking to correct it.")
    try:
        _delete(db, org_id, str(r["id"]))
    except Exception:
        logger.warning("opening: guest not removed res=%s", r["id"], exc_info=True)
        raise _err("INVALID_STATE", "This booking can't be removed now. Open the booking to correct it.")
    return status(db, org_id, user)
