"""
app/services/hotel_partner_service.py
-------------------------------------
PARTNER-SIGNUP-1: partners (laptop, door lock, POS sellers) who hand out the Opsra Setup Pack.
A partner has a code. A hotel that signs up with it gets a discount on its first payment, and the partner is recorded on it.
"""
from __future__ import annotations

import logging
import re
from typing import Any, Optional

from app.services.wa_signup_service import SignupError, _iso, _one

logger = logging.getLogger(__name__)

TERM_DEFAULTS = {"partner_discount_pct": 5, "partner_first_pct": 10, "partner_later_pct": 5}
_CODE = re.compile(r"^[A-Z0-9]{3,12}$")


def clean_code(value: Any) -> str:
    return re.sub(r"[\s-]", "", str(value or "")).upper()


def terms(db: Any) -> dict:
    try:
        row = _one((db.table("hotel_signup_settings").select("*").eq("id", 1).limit(1).execute()).data) or {}
    except Exception as exc:
        logger.warning("hotel_partner: terms unreadable: %s", exc)
        row = {}
    return {k: int(row[k] if row.get(k) is not None else v) for k, v in TERM_DEFAULTS.items()}


def save_terms(db: Any, data: dict) -> dict:
    clean = {}
    for key in TERM_DEFAULTS:
        if data.get(key) is None:
            continue
        try:
            v = int(data[key])
        except (TypeError, ValueError):
            raise SignupError("Percentages must be whole numbers.")
        if not 0 <= v <= 50:
            raise SignupError("Percentages must be between 0 and 50.")
        clean[key] = v
    if clean:
        db.table("hotel_signup_settings").upsert({"id": 1, **clean, "updated_at": _iso()}, on_conflict="id").execute()
    return terms(db)


def find(db: Any, code: Any) -> Optional[dict]:
    """The active partner for this code, or None."""
    code = clean_code(code)
    if not _CODE.match(code):
        return None
    try:
        row = _one((db.table("hotel_partners").select("*").eq("code", code).limit(1).execute()).data)
    except Exception as exc:
        logger.warning("hotel_partner: lookup failed: %s", exc)
        return None
    return row if row and row.get("active") is not False else None


def public(db: Any, code: Any) -> dict:
    """What anyone holding the code may see: the partner's name and the offer."""
    row = find(db, code)
    if not row:
        raise SignupError("That partner code isn't valid.", 404, "NOT_FOUND")
    return {"code": row["code"], "name": row["name"], "discount_pct": terms(db)["partner_discount_pct"]}


def listing(db: Any) -> dict:
    partners = db.table("hotel_partners").select("*").execute().data or []
    orgs = db.table("organisations").select("id, partner_id").execute().data or []
    paid = {str(o.get("org_id")) for o in (db.table("org_plan_orders").select("org_id").eq("status", "paid").execute().data or [])}
    out = []
    for p in sorted(partners, key=lambda r: str(r.get("created_at") or "")):
        mine = [str(o["id"]) for o in orgs if str(o.get("partner_id") or "") == str(p["id"])]
        out.append({**{k: p.get(k) for k in ("id", "code", "name", "kind", "phone", "email")}, "active": p.get("active") is not False,
                    "signups": len(mine), "paying": len([i for i in mine if i in paid])})
    return {"partners": out, "terms": terms(db)}


def add(db: Any, data: dict) -> dict:
    name = str(data.get("name") or "").strip()
    code = clean_code(data.get("code"))
    if len(name) < 2:
        raise SignupError("Enter the partner's name.")
    if not _CODE.match(code):
        raise SignupError("The code must be 3 to 12 letters or numbers.")
    if _one((db.table("hotel_partners").select("id").eq("code", code).limit(1).execute()).data):
        raise SignupError("That code is already used by another partner.", 409, "DUPLICATE")
    row = {"code": code, "name": name, "active": True}
    for key in ("kind", "phone", "email"):
        value = str(data.get(key) or "").strip()
        if value:
            row[key] = value
    made = db.table("hotel_partners").insert(row).execute().data or [row]
    return made[0]


def set_active(db: Any, partner_id: str, active: bool) -> dict:
    res = db.table("hotel_partners").update({"active": active is True}).eq("id", str(partner_id)).execute()
    if not res.data:
        raise SignupError("Partner not found.", 404, "NOT_FOUND")
    return res.data[0]


def names(db: Any, ids: list) -> dict:
    ids = [str(i) for i in ids if i]
    if not ids:
        return {}
    try:
        rows = db.table("hotel_partners").select("id, name, code").in_("id", ids).execute().data or []
    except Exception as exc:
        logger.warning("hotel_partner: names failed: %s", exc)
        return {}
    return {str(r["id"]): f"{r.get('name')} · {r.get('code')}" for r in rows}
