"""
app/services/hotel_partner_service.py
-------------------------------------
PARTNER-SIGNUP-1: partners (laptop, door lock, POS sellers) who hand out the Opsra Setup Pack.
A partner has a code. A hotel that signs up with it gets a discount on its first payment, and the partner is recorded on it.
"""
from __future__ import annotations

import logging
import re
from datetime import date, datetime, timedelta, timezone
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
    orgs = db.table("organisations").select("id, partner_id, name").execute().data or []
    paid = {str(o.get("org_id")) for o in (db.table("org_plan_orders").select("org_id").eq("status", "paid").execute().data or [])}
    rates = terms(db)
    owing, ready = _earnings(db, orgs, rates)
    out = []
    for p in sorted(partners, key=lambda r: str(r.get("created_at") or "")):
        mine = [str(o["id"]) for o in orgs if str(o.get("partner_id") or "") == str(p["id"])]
        rows = owing.get(str(p["id"]), [])
        out.append({**{k: p.get(k) for k in ("id", "code", "name", "kind", "phone", "email")}, "active": p.get("active") is not False,
                    "signups": len(mine), "paying": len([i for i in mine if i in paid]),
                    "owed_kobo": sum(r["earned_kobo"] for r in rows if not r["paid_on"]),
                    "paid_kobo": sum(r["earned_kobo"] for r in rows if r["paid_on"]), "earnings": rows})
    return {"partners": out, "terms": rates, "payouts_ready": ready}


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


# ───────────────────────────── PARTNER-SIGNUP-3: what partners are owed ─────────────────────────────

def _earnings(db: Any, orgs: list, rates: dict) -> tuple:
    """(partner id -> one row per payment its hotels have made, newest first; False if the payouts table is missing).
    The first payment of a hotel earns the first rate, every later one the later rate, on what the hotel actually paid.
    A payment already settled with the partner keeps the amount that was paid out."""
    mine = {str(o["id"]): o for o in orgs if o.get("partner_id")}
    if not mine:
        return {}, True
    orders = db.table("org_plan_orders").select("id, org_id, paid_kobo, amount_kobo, paid_at, created_at") \
        .eq("status", "paid").execute().data or []
    ready = True
    try:
        payouts = db.table("hotel_partner_payouts").select("*").execute().data or []
    except Exception as exc:
        logger.warning("hotel_partner: payouts unreadable: %s", exc)
        payouts, ready = [], False
    settled = {str(r["order_id"]): r for r in payouts}
    out: dict = {}
    seen: set = set()
    for o in sorted((o for o in orders if str(o["org_id"]) in mine), key=lambda r: str(r.get("paid_at") or r.get("created_at") or "")):
        org = mine[str(o["org_id"])]
        first = str(o["org_id"]) not in seen
        seen.add(str(o["org_id"]))
        paid = int(o["paid_kobo"] if o.get("paid_kobo") is not None else o.get("amount_kobo") or 0)
        done = settled.get(str(o["id"]))
        pct = int(done["rate_pct"]) if done else rates["partner_first_pct" if first else "partner_later_pct"]
        earned = int(done["amount_kobo"]) if done else (paid * pct + 50) // 100
        if earned <= 0:
            continue
        out.setdefault(str(org["partner_id"]), []).append({
            "order_id": str(o["id"]), "date": str(o.get("paid_at") or o.get("created_at") or "")[:10], "hotel": org.get("name") or "Hotel",
            "hotel_paid_kobo": paid, "first": first, "rate_pct": pct, "earned_kobo": earned,
            "paid_on": str(done.get("paid_on"))[:10] if done else None, "method": done.get("method") if done else None})
    for rows in out.values():
        rows.reverse()
    return out, ready


def mark_paid(db: Any, partner_id: str, data: dict) -> dict:
    """Record that the partner has been paid for these payments. Moves no money."""
    wanted = {str(i) for i in (data.get("order_ids") or [])}
    method = str(data.get("method") or "").strip()
    try:
        paid_on = date.fromisoformat(str(data.get("paid_on") or ""))
    except ValueError:
        raise SignupError("Enter the date you paid.")
    if paid_on > (datetime.now(timezone.utc) + timedelta(hours=1)).date():
        raise SignupError("The payment date can't be in the future.")
    if len(method) < 2:
        raise SignupError("Say how you paid.")
    if not wanted:
        raise SignupError("Pick at least one payment.")
    orgs = db.table("organisations").select("id, partner_id, name").execute().data or []
    owing, ready = _earnings(db, orgs, terms(db))
    if not ready:
        raise SignupError("Run the PARTNER-SIGNUP-3 database script first.", 503, "NOT_READY")
    rows = [r for r in owing.get(str(partner_id), []) if r["order_id"] in wanted and not r["paid_on"]]
    if len(rows) != len(wanted):
        raise SignupError("Some of these are already paid or have changed. Refresh and try again.", 409, "CHANGED")
    note = str(data.get("note") or "").strip() or None
    db.table("hotel_partner_payouts").insert([{
        "partner_id": str(partner_id), "order_id": r["order_id"], "amount_kobo": r["earned_kobo"], "rate_pct": r["rate_pct"],
        "paid_on": paid_on.isoformat(), "method": method, "note": note} for r in rows]).execute()
    return {"count": len(rows), "amount_kobo": sum(r["earned_kobo"] for r in rows)}


def qr(db: Any, partner_id: str) -> dict:
    """The partner's link and its QR code."""
    from app.services import catalog_share_service as share
    row = _one(db.table("hotel_partners").select("code, name").eq("id", str(partner_id)).limit(1).execute().data)
    if not row:
        raise SignupError("Partner not found.", 404, "NOT_FOUND")
    base = share.base_url()
    if not base:
        raise SignupError("The website address is not set on the server.", 503, "NOT_READY")
    link = f"{base}/go/{row['code']}"
    return {"link": link, "svg": share.qr_svg(link).decode("utf-8")}
