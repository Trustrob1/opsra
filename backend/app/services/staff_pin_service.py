"""
PIN-1 - staff sign in with a 6-digit PIN on a device the owner or a manager has approved.

A PIN is only ever accepted together with the device's secret token. Five wrong tries lock it until it is reset. A forgotten
(or first) PIN is set with a 4-digit code the manager reads out, which works once, for 15 minutes, on the device that asked.
PIN-2: managers may use a PIN too; the owner and admins keep using a password. A manager's code is given by the owner
or an admin, so that one manager cannot set another's PIN and sign in as them.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import httpx

from app.config import settings
from app.services import hotel_access, hotel_alerts

logger = logging.getLogger(__name__)

MAX_TRIES = 5
CODE_MINUTES = 15
_USER_COLS = "id, org_id, email, full_name, is_active, roles(name, template, permissions)"


class PinError(Exception):
    def __init__(self, code: str, message: str, status: int = 422):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if isinstance(data, dict) else [])


def password_only(user: Optional[dict]) -> bool:
    """The owner and admins."""
    role = (user or {}).get("roles") or {}
    return (role.get("template") or "").lower() in ("owner", "admin") or (role.get("permissions") or {}).get("is_admin") is True


def can_use_pin(user: Optional[dict]) -> bool:
    role = (user or {}).get("roles") or {}
    return bool(user) and user.get("is_active") is not False and not password_only(user) \
        and (role.get("template") or "") != "affiliate_partner"


def can_manage(user: Optional[dict]) -> bool:
    return hotel_access.is_manager(user) or ((user or {}).get("roles") or {}).get("permissions", {}).get("manage_users") is True


def may_give_code(giver: dict, person: Optional[dict]) -> bool:
    """A manager's own code comes from the owner or an admin (or from themselves, already signed in)."""
    return not can_manage(person) or password_only(giver) or str(giver.get("id")) == str((person or {}).get("id"))


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _hash_pin(pin: str, salt: str) -> str:
    peppered = hmac.new(settings.SECRET_KEY.encode(), pin.encode(), hashlib.sha256).digest()
    return hashlib.pbkdf2_hmac("sha256", peppered, bytes.fromhex(salt), 200_000).hex()


def check_new_pin(pin: Any) -> str:
    pin = str(pin or "")
    if len(pin) != 6 or not pin.isdigit():
        raise PinError("VALIDATION_ERROR", "A PIN is 6 digits.")
    if len(set(pin)) == 1 or pin in "01234567890" or pin in "09876543210":
        raise PinError("VALIDATION_ERROR", "That PIN is too easy to guess. Choose another.")
    return pin


# ------------------------------------------------------------------ devices
def device_from_token(db, token: str) -> dict:
    rows = _rows(db.table("staff_devices").select("*").eq("token_hash", _hash_token(str(token or ""))).limit(1).execute())
    if not rows or rows[0].get("revoked_at"):
        raise PinError("DEVICE_REMOVED", "This device is no longer approved. Sign in with email and password.", 403)
    return rows[0]


def approve_device(db, org: dict, name: str, property_id: Optional[str]) -> dict:
    _need_manager(org)
    name = (name or "").strip()[:60]
    if not name:
        raise PinError("VALIDATION_ERROR", "Give the device a name.")
    if property_id and not _rows(db.table("properties").select("id").eq("org_id", org["org_id"]).eq("id", property_id).limit(1).execute()):
        raise PinError("NOT_FOUND", "Branch not found.", 404)
    token = secrets.token_urlsafe(32)
    made = _rows(db.table("staff_devices").insert({"org_id": org["org_id"], "property_id": property_id, "name": name,
                                                    "token_hash": _hash_token(token), "created_by": org["id"]}).execute())
    return {"id": made[0]["id"] if made else None, "name": name, "device_token": token}


def remove_device(db, org: dict, device_id: str) -> None:
    _need_manager(org)
    db.table("staff_devices").update({"revoked_at": _now().isoformat()}).eq("org_id", org["org_id"]).eq("id", device_id).execute()


def _need_manager(org: dict) -> None:
    if not can_manage(org):
        raise PinError("FORBIDDEN", "Only the owner or a manager can do this.", 403)


# ------------------------------------------------------------------ who may sign in on a device
def _eligible(db, device: dict) -> list:
    users = _rows(db.table("users").select(_USER_COLS).eq("org_id", device["org_id"]).eq("is_active", True).execute())
    users = [u for u in users if can_use_pin(u)]
    if device.get("property_id"):   # staff tied to other branches are not offered on this one
        links = _rows(db.table("user_properties").select("user_id, property_id").eq("org_id", device["org_id"]).execute())
        tied: dict = {}
        for x in links:
            tied.setdefault(str(x["user_id"]), set()).add(str(x["property_id"]))
        users = [u for u in users if str(u["id"]) not in tied or str(device["property_id"]) in tied[str(u["id"])]]
    return sorted(users, key=lambda u: str(u.get("full_name") or "").lower())


def _person(db, device: dict, user_id: str) -> dict:
    hit = next((u for u in _eligible(db, device) if str(u["id"]) == str(user_id)), None)
    if not hit:
        raise PinError("NOT_FOUND", "That person cannot sign in on this device.", 404)
    return hit


def _pin_row(db, user_id: str) -> Optional[dict]:
    rows = _rows(db.table("staff_pins").select("*").eq("user_id", str(user_id)).limit(1).execute())
    return rows[0] if rows else None


def people(db, token: str) -> dict:
    device = device_from_token(db, token)
    users = _eligible(db, device)
    pins = {str(p["user_id"]): p for p in _rows(db.table("staff_pins").select("user_id, failed_count").eq("org_id", device["org_id"]).execute())}
    org = _rows(db.table("organisations").select("name").eq("id", device["org_id"]).limit(1).execute())
    return {"business": org[0]["name"] if org else "", "device_name": device["name"],
            "people": [{"id": u["id"], "name": u.get("full_name") or u.get("email"), "has_pin": str(u["id"]) in pins,
                        "locked": (pins.get(str(u["id"])) or {}).get("failed_count", 0) >= MAX_TRIES,
                        "manager": can_manage(u)} for u in users]}


# ------------------------------------------------------------------ signing in
def _try_pin(db, user_id: str, pin: str) -> None:
    """Counts the try before looking at the PIN, so many guesses at once cannot beat the limit."""
    row = _pin_row(db, user_id)
    if not row:
        raise PinError("NO_PIN", "No PIN yet. Ask your manager for a code.")
    used = int(row.get("failed_count") or 0)
    if used >= MAX_TRIES:
        raise PinError("LOCKED", "This PIN is locked after 5 wrong tries. Use Forgot PIN to get a code.", 423)
    claimed = _rows(db.table("staff_pins").update({"failed_count": used + 1}).eq("user_id", str(user_id)).eq("failed_count", used).execute())
    if not claimed:
        raise PinError("TRY_AGAIN", "Please try again.", 409)
    if not hmac.compare_digest(_hash_pin(str(pin or ""), row["salt"]), row["pin_hash"]):
        left = MAX_TRIES - used - 1
        raise PinError("WRONG_PIN", f"Wrong PIN. {left} {'try' if left == 1 else 'tries'} left." if left else
                       "Wrong PIN. It is now locked. Use Forgot PIN to get a code.")
    db.table("staff_pins").update({"failed_count": 0}).eq("user_id", str(user_id)).execute()


def mint_session(email: str) -> dict:
    """A normal Supabase session for this person, made by the server once the PIN has been checked. No email is sent."""
    base = settings.SUPABASE_URL.strip().rstrip("/")
    service, anon = settings.SUPABASE_SERVICE_KEY.strip(), settings.SUPABASE_ANON_KEY.strip()
    try:
        link = httpx.post(f"{base}/auth/v1/admin/generate_link", json={"type": "magiclink", "email": email},
                          headers={"Authorization": f"Bearer {service}", "apikey": service}, timeout=10.0)
        link.raise_for_status()
        body = link.json()
        hashed = body.get("hashed_token") or (body.get("properties") or {}).get("hashed_token")
        got = httpx.post(f"{base}/auth/v1/verify", json={"type": "email", "token_hash": hashed},
                         headers={"apikey": anon}, timeout=10.0)
        got.raise_for_status()
        s = got.json()
        return {"access_token": s["access_token"], "refresh_token": s["refresh_token"], "user": {"id": s["user"]["id"], "email": email}}
    except Exception as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        logger.error("staff pin: could not start a session status=%s kind=%s", status, type(exc).__name__)
        raise PinError("SIGN_IN_FAILED", "Could not sign you in just now. Try again, or use email and password.", 503)


def _signed_in(db, device: dict, user: dict) -> dict:
    session = mint_session(user["email"])
    now = _now().isoformat()
    db.table("staff_devices").update({"last_used_at": now}).eq("id", device["id"]).execute()
    db.table("users").update({"last_login_at": now}).eq("id", user["id"]).execute()
    return session


def login(db, token: str, user_id: str, pin: str) -> dict:
    device = device_from_token(db, token)
    user = _person(db, device, user_id)
    _try_pin(db, user["id"], pin)
    return _signed_in(db, device, user)


# ------------------------------------------------------------------ first or forgotten PIN
def forgot(db, token: str, user_id: str) -> dict:
    device = device_from_token(db, token)
    user = _person(db, device, user_id)
    open_ = _rows(db.table("staff_pin_resets").select("*").eq("org_id", device["org_id"]).eq("user_id", str(user["id"]))
                  .eq("device_id", device["id"]).eq("status", "waiting").limit(1).execute())
    if open_:
        return {"requested_at": open_[0].get("requested_at")}
    made = _rows(db.table("staff_pin_resets").insert({"org_id": device["org_id"], "user_id": user["id"], "device_id": device["id"],
                                                       "status": "waiting", "requested_at": _now().isoformat()}).execute())
    name = user.get("full_name") or user.get("email")
    owners = None
    if can_manage(user):   # only the owner or an admin can answer a manager, so only they are told
        owners = [u["id"] for u in _rows(db.table("users").select(_USER_COLS).eq("org_id", device["org_id"]).eq("is_active", True).execute())
                  if password_only(u)]
    hotel_alerts.tell(db, device["org_id"], (), f"{name} needs a PIN code",
                      f"{name} asked on {device['name']}. Open your name menu, then Staff PIN sign-in, to approve.",
                      "staff_pin_reset", "staff-pins", made[0]["id"] if made else None, with_manager=owners is None, only=owners)
    return {"requested_at": made[0].get("requested_at") if made else _now().isoformat()}


def set_pin(db, org_id: str, user_id: str, pin: str) -> None:
    salt = secrets.token_hex(16)
    db.table("staff_pins").upsert({"user_id": str(user_id), "org_id": org_id, "salt": salt, "pin_hash": _hash_pin(pin, salt),
                                   "failed_count": 0, "updated_at": _now().isoformat()}, on_conflict="user_id").execute()


def reset(db, token: str, user_id: str, code: str, pin: str) -> dict:
    device = device_from_token(db, token)
    user = _person(db, device, user_id)
    pin = check_new_pin(pin)
    found = _rows(db.table("staff_pin_resets").select("*").eq("org_id", device["org_id"]).eq("user_id", str(user["id"]))
                  .eq("device_id", device["id"]).eq("status", "approved").limit(1).execute())
    row = found[0] if found else None
    if not row or not row.get("expires_at") or datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00")) < _now():
        raise PinError("NO_CODE", "There is no code waiting, or it has expired. Ask for a new one.")
    used = int(row.get("attempts") or 0)
    if used >= MAX_TRIES:
        raise PinError("LOCKED", "Too many wrong codes. Ask for a new one.", 423)
    if not _rows(db.table("staff_pin_resets").update({"attempts": used + 1}).eq("id", row["id"]).eq("attempts", used).execute()):
        raise PinError("TRY_AGAIN", "Please try again.", 409)
    if not hmac.compare_digest(_hash_token(str(code or "")), str(row.get("code_hash") or "")):
        raise PinError("WRONG_CODE", "That code is not right.")
    if not _rows(db.table("staff_pin_resets").update({"status": "used"}).eq("id", row["id"]).eq("status", "approved").execute()):
        raise PinError("NO_CODE", "That code has already been used.")
    set_pin(db, device["org_id"], user["id"], pin)
    return _signed_in(db, device, user)


# ------------------------------------------------------------------ the manager, and a signed-in member of staff
def overview(db, org: dict) -> dict:
    out = {"can_manage": can_manage(org), "can_use_pin": can_use_pin(org), "has_pin": bool(_pin_row(db, org["id"])), "devices": [], "requests": []}
    if not out["can_manage"]:
        return out
    devices = [d for d in _rows(db.table("staff_devices").select("id, name, property_id, created_at, last_used_at, revoked_at")
                                .eq("org_id", org["org_id"]).execute()) if not d.get("revoked_at")]
    users = {str(u["id"]): u for u in _rows(db.table("users").select(_USER_COLS).eq("org_id", org["org_id"]).execute())}
    names = {i: u.get("full_name") or u.get("email") for i, u in users.items()}
    by_device = {str(d["id"]): d["name"] for d in devices}
    waiting = _rows(db.table("staff_pin_resets").select("*").eq("org_id", org["org_id"]).eq("status", "waiting").execute())
    out["devices"] = devices
    out["requests"] = [{"id": r["id"], "name": names.get(str(r["user_id"]), "Staff"), "device": by_device.get(str(r["device_id"]), ""),
                        "requested_at": r.get("requested_at")} for r in waiting if str(r["device_id"]) in by_device
                       and may_give_code(org, users.get(str(r["user_id"])))]
    return out


def approve(db, org: dict, request_id: str) -> dict:
    _need_manager(org)
    asked = _rows(db.table("staff_pin_resets").select("user_id").eq("org_id", org["org_id"]).eq("id", request_id).limit(1).execute())
    if asked:
        person = _rows(db.table("users").select(_USER_COLS).eq("org_id", org["org_id"]).eq("id", asked[0]["user_id"]).limit(1).execute())
        if person and not may_give_code(org, person[0]):
            raise PinError("FORBIDDEN", "Only the owner can give a manager a code.", 403)
    code = f"{secrets.randbelow(10000):04d}"
    done = _rows(db.table("staff_pin_resets").update({"status": "approved", "code_hash": _hash_token(code), "attempts": 0,
                 "approved_by": org["id"], "expires_at": (_now() + timedelta(minutes=CODE_MINUTES)).isoformat()})
                 .eq("org_id", org["org_id"]).eq("id", request_id).eq("status", "waiting").execute())
    if not done:
        raise PinError("NOT_FOUND", "This request has already been dealt with.", 409)
    return {"code": code, "minutes": CODE_MINUTES}


def cancel(db, org: dict, request_id: str) -> None:
    _need_manager(org)
    db.table("staff_pin_resets").update({"status": "cancelled"}).eq("org_id", org["org_id"]).eq("id", request_id) \
        .in_("status", ["waiting", "approved"]).execute()


def change_mine(db, org: dict, pin: str, current_pin: Optional[str]) -> None:
    if not can_use_pin(org):
        raise PinError("FORBIDDEN", "Your role signs in with a password.", 403)
    pin = check_new_pin(pin)
    if _pin_row(db, org["id"]):
        _try_pin(db, org["id"], current_pin or "")
    set_pin(db, org["org_id"], org["id"], pin)
