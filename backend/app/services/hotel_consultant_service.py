"""
app/services/hotel_consultant_service.py
----------------------------------------
PARTNER-SIGNUP-2: independent consultants who help a hotel set up, and the free trial of a hotel that asked for one.

The trial of a consultant hotel starts when its setup is marked done, or SETUP_WAIT_DAYS after approval, whichever
comes first. It needs no timer: approval writes the latest possible end date, and "setup done" brings it forward.
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta
from typing import Any, Optional
from urllib.parse import quote

from app.services import builder_signup_service as bss
from app.services.wa_signup_service import SignupError, _iso, _now, _one

logger = logging.getLogger(__name__)

SETUP_WAIT_DAYS = 30
STATUSES = ("not_connected", "connected", "price_agreed", "done")
MODES = {"remote": "Remote", "onsite": "On-site", "either": "Remote or on-site"}


def wa_number(phone: Any) -> str:
    digits = re.sub(r"\D", "", str(phone or ""))
    if len(digits) == 11 and digits.startswith("0"):
        digits = "234" + digits[1:]
    return digits


def _request(db: Any, org_id: str) -> dict:
    return _one((db.table("hotel_signup_requests").select("*").eq("org_id", str(org_id)).limit(1).execute()).data) or {}


def waiting_for_setup(req: dict) -> bool:
    return req.get("setup_choice") == "consultant" and not req.get("setup_done_at")


# -- consultants ---------------------------------------------------------------------------------------------------
def listing(db: Any) -> list:
    rows = db.table("hotel_consultants").select("*").execute().data or []
    done = db.table("hotel_signup_requests").select("consultant_id").eq("setup_status", "done").execute().data or []
    out = []
    for c in sorted(rows, key=lambda r: str(r.get("created_at") or "")):
        out.append({**{k: c.get(k) for k in ("id", "name", "phone", "areas", "works")}, "available": c.get("available") is not False,
                    "active": c.get("active") is not False,
                    "setups": len([d for d in done if str(d.get("consultant_id") or "") == str(c["id"])])})
    return out


def add(db: Any, data: dict) -> dict:
    name, phone = str(data.get("name") or "").strip(), str(data.get("phone") or "").strip()
    works = str(data.get("works") or "either")
    if len(name) < 2:
        raise SignupError("Enter the consultant's name.")
    if len(wa_number(phone)) < 10:
        raise SignupError("Enter the consultant's WhatsApp number.")
    if works not in MODES:
        raise SignupError("Choose how the consultant works.")
    row = {"name": name, "phone": phone, "areas": str(data.get("areas") or "").strip() or None, "works": works,
           "available": True, "active": True}
    made = db.table("hotel_consultants").insert(row).execute().data or [row]
    return made[0]


def change(db: Any, consultant_id: str, data: dict) -> dict:
    patch = {k: data[k] is True for k in ("available", "active") if data.get(k) is not None}
    if not patch:
        raise SignupError("Nothing to change.")
    res = db.table("hotel_consultants").update(patch).eq("id", str(consultant_id)).execute()
    if not res.data:
        raise SignupError("Consultant not found.", 404, "NOT_FOUND")
    return res.data[0]


# -- the hotels that asked for one ---------------------------------------------------------------------------------
def setups(db: Any) -> list:
    """Approved consultant hotels whose setup is not done yet. Waiting hotels are shown on the approval list."""
    reqs = db.table("hotel_signup_requests").select("*").eq("setup_choice", "consultant").execute().data or []
    out = []
    for r in reqs:
        if not r.get("org_id") or r.get("setup_done_at"):
            continue
        org = _one((db.table("organisations").select("name, approval_status, approved_at").eq("id", r["org_id"]).limit(1).execute()).data)
        if not org or org.get("approval_status") != "approved":
            continue
        approved = bss._parse(org.get("approved_at"))
        out.append({"org_id": r["org_id"], "name": org.get("name"), "owner": r.get("full_name"), "phone": r.get("phone_number"),
                    "area": r.get("area"), "setup_mode": r.get("setup_mode"), "consultant_id": r.get("consultant_id"),
                    "setup_status": r.get("setup_status") or "not_connected",
                    "trial_starts_by": _iso(approved + timedelta(days=SETUP_WAIT_DAYS)) if approved else None})
    return out


def introduce(db: Any, org_id: str, consultant_id: str, send_email) -> dict:
    """Emails the owner the consultant's details and returns a WhatsApp link to the consultant with the hotel's."""
    req = _request(db, org_id)
    if req.get("setup_choice") != "consultant":
        raise SignupError("This hotel did not ask for a consultant.", 409, "INVALID_STATE")
    c = _one((db.table("hotel_consultants").select("*").eq("id", str(consultant_id)).limit(1).execute()).data)
    if not c or c.get("active") is False:
        raise SignupError("Choose a consultant.", 404, "NOT_FOUND")
    patch = {"consultant_id": c["id"], "intro_sent_at": _iso()}
    if (req.get("setup_status") or "not_connected") == "not_connected":
        patch["setup_status"] = "connected"
    db.table("hotel_signup_requests").update(patch).eq("id", req["id"]).execute()
    first = str(req.get("full_name") or "").split(" ")[0]
    emailed = send_email(req.get("email"), "Your Opsra setup consultant",
                         f"Hi {first},\n\n{c['name']} will help you set up {req.get('business_name')}.\n"
                         f"WhatsApp: {c['phone']}\n\nAgree the price and date with them and pay them directly. "
                         "Consultants are independent; Opsra only connects you.")
    message = (f"Hello {c['name']}, a hotel on Opsra asked for setup help.\n{req.get('business_name')}, {req.get('area') or ''}\n"
               f"Owner: {req.get('full_name')}, {req.get('phone_number')}\nHelp wanted: {MODES.get(req.get('setup_mode'), '')}")
    return {"emailed": bool(emailed), "whatsapp_link": f"https://wa.me/{wa_number(c['phone'])}?text={quote(message)}",
            "setup_status": patch.get("setup_status") or req.get("setup_status")}


def set_status(db: Any, org_id: str, status: str, trial_days: int, now: Optional[datetime] = None) -> dict:
    now = now or _now()
    req = _request(db, org_id)
    if req.get("setup_choice") != "consultant":
        raise SignupError("This hotel did not ask for a consultant.", 409, "INVALID_STATE")
    if status not in STATUSES:
        raise SignupError("Unknown setup status.")
    if req.get("setup_done_at"):
        raise SignupError("Setup is already marked done.", 409, "INVALID_STATE")
    if status != "not_connected" and not req.get("consultant_id"):
        raise SignupError("Send the introduction to a consultant first.", 409, "INVALID_STATE")
    patch = {"setup_status": status}
    if status == "done":
        patch["setup_done_at"] = _iso(now)
    db.table("hotel_signup_requests").update(patch).eq("id", req["id"]).execute()
    if status == "done":
        _start_trial_now(db, str(org_id), trial_days, now)
    return {"setup_status": status}


def _start_trial_now(db: Any, org_id: str, trial_days: int, now: datetime) -> None:
    """An approved hotel's trial end comes forward to today + the trial length. It never moves later, and a paid plan
    is left alone. Before approval there is nothing to move: approval starts the trial as usual."""
    row = _one((db.table("org_plans").select("id, source, paid_until").eq("org_id", org_id).eq("kind", "tier")
                .neq("status", "cancelled").limit(1).execute()).data)
    if not row or row.get("source") != "trial":
        return
    ends, current = now + timedelta(days=trial_days), bss._parse(row.get("paid_until"))
    if current and current <= ends:
        return
    db.table("org_plans").update({"paid_until": _iso(ends), "grace_until": _iso(ends), "updated_at": _iso(now)}) \
        .eq("id", row["id"]).eq("org_id", org_id).execute()
