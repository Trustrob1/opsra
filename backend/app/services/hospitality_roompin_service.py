"""ROOMPIN-1: the room PIN. One 6-digit PIN per booking, emailed to the guest when the booking is confirmed. Billing food and drinks to a room needs it.

 - Only a keyed hash is stored (HMAC with the server secret). Nobody, staff included, can read a PIN back. "Send a new PIN" always makes a new one.
 - 5 wrong tries lock that room's booking for 15 minutes. Reception can unlock it.
 - Reception sends a new PIN to the booking's email without seeing it. With no email, the PIN is shown once on screen and printed.
 - A guest can ask reception for a new PIN from the room page; reception approves after checking it is the guest.
Nothing here ever returns the hash or a stored PIN."""
import hashlib
import hmac
import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import hotel_alerts as alerts
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

MAX_TRIES = 5
LOCK_MINUTES = 15
PIN_LEN = 6


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def _when(v: Any) -> Optional[datetime]:
    try:
        t = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def hash_pin(reservation_id: Any, pin: Any) -> str:
    from app.config import settings
    return hmac.new(str(settings.SECRET_KEY).encode("utf-8"), f"roompin:{reservation_id}:{pin}".encode("utf-8"), hashlib.sha256).hexdigest()


def new_pin() -> str:
    return str(secrets.randbelow(10 ** PIN_LEN)).zfill(PIN_LEN)


def spaced(pin: str) -> str:
    return f"{pin[:3]} {pin[3:]}"


def mask_email(e: Any) -> str:
    s = str(e or "").strip()
    if "@" not in s:
        return ""
    name, host = s.split("@", 1)
    return f"{name[:2]}••••@{host}"


def _clean_pin(v: Any) -> str:
    return "".join(ch for ch in str(v or "") if ch.isdigit())


def state(r: dict) -> dict:
    """What staff may see about a booking's PIN. Never the PIN."""
    locked = _when(r.get("room_pin_locked_until"))
    return {"state": "set" if r.get("room_pin_hash") else "none", "sent_to": r.get("room_pin_sent_to"), "set_at": r.get("room_pin_set_at"),
            "locked": bool(locked and locked > _now()), "has_email": bool((r.get("guest_email") or "").strip())}


def scrub(r: Any) -> Any:
    """Take the PIN fields out of a reservation before it leaves the server."""
    if isinstance(r, dict):
        return {k: v for k, v in r.items() if k not in ("room_pin_hash", "room_pin_failed", "room_pin_locked_until")}
    return r


def _save(db, org_id: str, r: dict, patch: dict) -> None:
    db.table("reservations").update({**patch, "updated_at": _iso(_now())}).eq("org_id", org_id).eq("id", str(r["id"])).execute()
    r.update(patch)


def _checked_in(db, org_id: str, unit_id: Any) -> Optional[dict]:
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("unit_id", str(unit_id)).eq("status", "checked_in").execute())
    return rows[0] if rows else None


# ------------------------------------------------------------------ making a PIN
def set_pin(db, org_id: str, r: dict, pin: str, sent_to: str) -> None:
    _save(db, org_id, r, {"room_pin_hash": hash_pin(r["id"], pin), "room_pin_set_at": _iso(_now()), "room_pin_sent_to": sent_to, "room_pin_failed": 0, "room_pin_locked_until": None})


def _clear(db, org_id: str, r: dict) -> None:
    _save(db, org_id, r, {"room_pin_hash": None, "room_pin_set_at": None, "room_pin_sent_to": None})


def pin_lines(pin: str) -> list:
    """The block that goes into a booking email."""
    return ["", f"YOUR ROOM PIN: {spaced(pin)}", "Keep this PIN to yourself. You use it to put food and drinks on your room bill, from the QR code in your room or in our lounge, bar or restaurant. "
            "It works once you have checked in, and stops at check-out. Lost it? Ask reception for a new one. Nobody here can look it up."]


def for_booking_email(db, org_id: str, r: dict, email: Optional[str] = None) -> Optional[str]:
    """Make this booking's PIN as it is confirmed and return it for the email. None when it already has one or has no email.
    Call undo_booking_email() when the email did not go out."""
    try:
        to = (email or r.get("guest_email") or "").strip()
        if r.get("room_pin_hash") or not to:
            return None
        pin = new_pin()
        set_pin(db, org_id, r, pin, mask_email(to))
        return pin
    except Exception:
        logger.warning("room pin not made", exc_info=True)
        return None


def undo_booking_email(db, org_id: str, r: dict) -> None:
    try:
        _clear(db, org_id, r)
    except Exception:
        logger.warning("room pin not cleared", exc_info=True)


def issue(db, org_id: str, user_id: Optional[str], reservation_id: Any, mode: str) -> dict:
    """Reception: a new PIN. mode 'email' sends it to the booking's email and nobody sees it; 'show' returns it once for the screen and the slip."""
    from app.services import hospitality_online_service as o
    r = rs._reservation(db, org_id, reservation_id)
    if r.get("status") not in ("held", "confirmed", "checked_in"):
        raise hosp._bad("This booking is not active, so it has no room PIN.")
    prop = rs._property(db, org_id, r["property_id"])
    pin = new_pin()
    before = {k: r.get(k) for k in ("room_pin_hash", "room_pin_set_at", "room_pin_sent_to", "room_pin_failed", "room_pin_locked_until")}
    if mode == "email":
        if not (r.get("guest_email") or "").strip():
            raise hosp._bad("There is no email on this booking. Show the PIN on screen instead.")
        set_pin(db, org_id, r, pin, mask_email(r.get("guest_email")))
        first = (str(r.get("guest_name") or "").split() or ["there"])[0]
        sent = o._email(r.get("guest_email"), prop.get("name"), f"Your new room PIN at {prop.get('name')}", [f"Hello {first}, here is your new room PIN."] + pin_lines(pin))
        if not sent:
            _save(db, org_id, r, before)
            raise hosp.HospError("INTEGRATION_ERROR", "The email did not go out, so the old PIN still works. Please try again.", 503)
        rs._event(db, org_id, r["id"], "room_pin_issued", user_id, {"how": "email"})
        return {**state(r), "sent": True}
    if mode == "show":
        set_pin(db, org_id, r, pin, "on screen")
        rs._event(db, org_id, r["id"], "room_pin_issued", user_id, {"how": "shown"})
        return {**state(r), "pin": pin, "pin_spaced": spaced(pin), "guest_name": r.get("guest_name"), "room": rs.unit_number(db, org_id, r), "property": prop.get("name")}
    raise hosp._bad("Choose how to give the PIN.")


def at_checkin(db, org_id: str, user_id: Optional[str], r: dict) -> str:
    """At check-in: 'exists', 'sent' (made and emailed now) or 'none' (no PIN and no email: reception makes one). Never stops a check-in."""
    try:
        if r.get("room_pin_hash"):
            return "exists"
        if not (r.get("guest_email") or "").strip():
            return "none"
        issue(db, org_id, user_id, r["id"], "email")
        return "sent"
    except Exception:
        logger.warning("room pin at check-in failed", exc_info=True)
        return "none"


def unlock(db, org_id: str, user_id: Optional[str], reservation_id: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    _save(db, org_id, r, {"room_pin_failed": 0, "room_pin_locked_until": None})
    rs._event(db, org_id, r["id"], "room_pin_unlocked", user_id, {})
    return state(r)


def staff_state(db, org_id: str, reservation_id: Any) -> dict:
    return state(rs._reservation(db, org_id, reservation_id))


# ------------------------------------------------------------------ checking a PIN
def _deny(msg: str = "That PIN is not right.", code: str = "NOT_VERIFIED", status: int = 403, extra: Optional[str] = None) -> hosp.HospError:
    return hosp.HospError(code, msg + (f" {extra}" if extra else ""), status, "pin")


def verify(db, org_id: str, unit: dict, pin: Any) -> dict:
    """The booking checked in to this room, when the PIN is right. Wrong tries are counted per booking."""
    r = _checked_in(db, org_id, unit["id"])
    if not r:
        raise _deny(extra="You have 4 tries left.")                                    # a vacant room answers the same as a wrong PIN
    locked = _when(r.get("room_pin_locked_until"))
    if locked and locked > _now():
        raise hosp.HospError("PIN_LOCKED", "Too many tries. For safety this room is locked for a few minutes. Ask reception for a new PIN.", 429, "pin")
    given = _clean_pin(pin)
    ok = bool(r.get("room_pin_hash")) and len(given) == PIN_LEN and hmac.compare_digest(hash_pin(r["id"], given), str(r["room_pin_hash"]))
    if ok:
        if int(r.get("room_pin_failed") or 0) or r.get("room_pin_locked_until"):
            _save(db, org_id, r, {"room_pin_failed": 0, "room_pin_locked_until": None})
        return r
    n = int(r.get("room_pin_failed") or 0) + 1
    if n >= MAX_TRIES:
        _save(db, org_id, r, {"room_pin_failed": 0, "room_pin_locked_until": _iso(_now() + timedelta(minutes=LOCK_MINUTES))})
        raise hosp.HospError("PIN_LOCKED", "Too many tries. For safety this room is locked for 15 minutes. Ask reception for a new PIN.", 429, "pin")
    _save(db, org_id, r, {"room_pin_failed": n})
    left = MAX_TRIES - n
    raise _deny(extra=f"You have {left} {'try' if left == 1 else 'tries'} left.")


# ------------------------------------------------------------------ "I forgot my PIN"
def ask_for_new(db, org_id: str, unit: dict) -> dict:
    """From the room page. Answers the same whoever asks, so it does not reveal who is staying."""
    r = _checked_in(db, org_id, unit["id"])
    if r:
        open_ = rs._rows(db.table("hotel_pin_requests").select("id").eq("org_id", org_id).eq("reservation_id", str(r["id"])).eq("status", "new").execute())
        if not open_:
            row = {"org_id": org_id, "property_id": str(r["property_id"]), "reservation_id": str(r["id"]), "unit_id": str(unit["id"]), "room_number": unit.get("number"),
                   "guest_name": r.get("guest_name"), "has_email": bool((r.get("guest_email") or "").strip()), "status": "new", "created_at": _iso(_now())}
            made = rs._rows(db.table("hotel_pin_requests").insert(row).execute())
            try:
                alerts.tell(db, org_id, ("front_desk",), f"Room {unit.get('number')} asks for a new PIN", f"{r.get('guest_name') or 'A guest'} lost their room PIN. Check it is the guest, then send a new one.",
                            "hotel_pin_request", "hosp-res", made[0]["id"] if made else None, with_manager=True)
            except Exception:
                logger.warning("pin request alert failed", exc_info=True)
    return {"sent": True}


def list_requests(db, org_id: str, property_id: Any = None) -> list:
    q = db.table("hotel_pin_requests").select("*").eq("org_id", org_id).eq("status", "new")
    if property_id:
        q = q.eq("property_id", str(property_id))
    rows = rs._rows(q.order("created_at", desc=False).execute())
    out = []
    for x in rows:
        out.append({"id": x["id"], "reservation_id": x["reservation_id"], "room_number": x.get("room_number"), "guest_name": x.get("guest_name"),
                    "has_email": bool(x.get("has_email")), "created_at": x.get("created_at")})
    return out


def approve_request(db, org_id: str, user_id: Optional[str], rid: Any, body: dict) -> dict:
    rows = rs._rows(db.table("hotel_pin_requests").select("*").eq("org_id", org_id).eq("id", str(rid)).limit(1).execute())
    if not rows or rows[0]["status"] != "new":
        raise hosp.HospError("INVALID_STATE", "This request has already been dealt with.", 409)
    checks = body.get("checks") or {}
    if not (checks.get("called") and checks.get("name_matches")):
        raise hosp._bad("Confirm you called the room or saw the guest, and that the name matches the booking.")
    out = issue(db, org_id, user_id, rows[0]["reservation_id"], body.get("mode") or "email")
    db.table("hotel_pin_requests").update({"status": "approved", "checks": {k: bool(v) for k, v in checks.items()}, "decided_by": user_id, "decided_at": _iso(_now())}).eq("id", rows[0]["id"]).execute()
    return out


def decline_request(db, org_id: str, user_id: Optional[str], rid: Any) -> dict:
    rows = rs._rows(db.table("hotel_pin_requests").select("*").eq("org_id", org_id).eq("id", str(rid)).limit(1).execute())
    if not rows or rows[0]["status"] != "new":
        raise hosp.HospError("INVALID_STATE", "This request has already been dealt with.", 409)
    db.table("hotel_pin_requests").update({"status": "declined", "decided_by": user_id, "decided_at": _iso(_now())}).eq("id", rows[0]["id"]).execute()
    return {"declined": True}
