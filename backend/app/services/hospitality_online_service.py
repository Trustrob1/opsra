"""
backend/app/services/hospitality_online_service.py
ONLINE-GROUP-1: several rooms in one online booking (see hospitality_online_group_service.py); a group payment is settled, released and refunded here.
HOSP-3 - the public booking page for a hotel or shortlet: search, hold, pay (Paystack, the business's own keys), manage, cancel, waitlist.

The flow:  search dates -> pick a room type -> guest details + pay deposit or in full -> the room is HELD (status 'held', hold_expires_at)
           -> Paystack -> paid = 'confirmed' and a receipt on the folio; not paid in time = the hold is released (sweep) -> the waitlist is told.
The guest's private link holds a random token; only its sha256 is stored. Every public response is built here from a short list of
fields: never a room number, staff, ID or internal id. Money is kobo.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import html
import logging
import re
import secrets
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

import httpx

from app.services import folio_service as folio
from app.services import hospitality_media_service as media_svc
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
_API = "https://api.paystack.co"
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$")
RESERVED = {"manage", "group", "api", "admin", "new", "demo", "test"}
MAX_STAY = 30
MAX_AHEAD_DAYS = 540
WAITLIST_PER_PHONE = 5

# HOSP-BANK-1: pay by bank transfer instead of Paystack
BANK_HOLD_MIN, BANK_HOLD_MAX, BANK_HOLD_DEFAULT = 60, 1440, 240     # minutes a room is held for a guest who will transfer
BANK_REVIEW_HOURS = 24         # once the guest says "I have paid", the room stays held at least this long while staff check
BANK_OPEN_PER_GUEST = 2        # unpaid transfer holds one phone number or email may have at the same time
PAY_OPTIONS = ("deposit", "full", "both")
PROOF_BUCKET = "hotel-transfer-proof"
PROOF_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic"}
PROOF_MAX = 5 * 1024 * 1024
_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"      # no 0, O, 1, I: easy to read out and type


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


def _err(status: int, code: str, message: str, field: Optional[str] = None) -> hosp.HospError:
    return hosp.HospError(code, message, status, field)


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def derived_token(kind: str, ident: Any) -> str:
    """ONLINE-GROUP-1: a group's page link and each room's own link are made from the server key, so the booker's page can show them again
    later. Only the sha256 of each is stored, exactly like the single-room link."""
    from app.config import settings
    mac = hmac.new(str(settings.SECRET_KEY).encode(), f"online:{kind}:{ident}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode().rstrip("=")


def _hash(token: str) -> str:
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


def public_base() -> str:
    from app.services import booking_service as bk
    return bk.public_base()


# ---------------------------------------------------------------- staff: the Online booking switch
def _secret(db, org_id: str) -> str:
    from app.services import booking_deposit_service as dep
    return dep._secret(db, org_id)


def _bank_accounts(db, org_id: str, property_id: Any) -> list:
    return [a for a in folio.list_accounts(db, org_id, property_id, active_only=True) if a.get("kind") == "bank"]


def _bank_account(db, org_id: str, property_id: Any, st: dict) -> Optional[dict]:
    """The bank account this property's guests pay into: the one the manager chose, else the property's first active bank account."""
    accts = _bank_accounts(db, org_id, property_id)
    want = st.get("online_bank_account_id")
    if want:
        for a in accts:
            if str(a["id"]) == str(want):
                return a
    return accts[0] if accts else None


def _bank_ready(db, org_id: str, prop: dict, st: dict) -> bool:
    return bool(st.get("online_bank_transfer")) and _bank_account(db, org_id, prop["id"], st) is not None


def _methods(db, org_id: str, prop: dict, st: dict) -> list:
    out = []
    if _secret(db, org_id):
        out.append("paystack")
    if _bank_ready(db, org_id, prop, st):
        out.append("bank_transfer")
    return out


def _pay_options(st: dict) -> str:
    v = st.get("online_bank_pay_options")
    return v if v in PAY_OPTIONS else "both"


def _slug_from(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")[:38].strip("-")
    return s if len(s) >= 3 else (s + "-stay").strip("-")


def _slug_taken(db, slug: str, skip_id: Optional[str] = None) -> bool:
    return any(str(p["id"]) != str(skip_id) for p in rs._rows(db.table("properties").select("id, public_slug").eq("public_slug", slug).execute()))


def get_online(db, org_id: str, property_id: Any) -> dict:
    prop = hosp._property(db, org_id, property_id)
    st = hosp.ensure_settings(db, org_id, prop["id"])
    slug = prop.get("public_slug")
    return {"enabled": bool(prop.get("online_booking_enabled")), "slug": slug, "description": prop.get("public_description") or "",
            "hold_minutes": _int(st.get("online_hold_minutes")) or 30, "url": f"{public_base()}/stay/{slug}" if slug else None,
            "suggested_slug": _slug_from(prop.get("name")), "payments_ready": bool(_secret(db, org_id)),
            "waiting": len([w for w in rs._rows(db.table("hotel_waitlist").select("id, status").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()) if w.get("status") == "waiting"]),
            **_bank_settings_view(db, org_id, prop, st), **_group_settings_view(st)}


def _group_settings_view(st: dict) -> dict:
    """ONLINE-GROUP-1: several rooms in one online booking."""
    return {"multi_room": bool(st.get("online_multi_room")), "max_rooms": max(2, min(_int(st.get("online_max_rooms")) or 5, 20)),
            "each_guest_pays": bool(st.get("online_each_guest_pays")), "group_hold_hours": max(1, min(_int(st.get("online_group_hold_hours")) or 48, 168)),
            "guest_remove_room": st.get("online_guest_remove_room") is not False,
            "room_link": st.get("online_send_room_link") is not False, "topup": bool(st.get("online_topup")), "topup_min_kobo": max(10000, _int(st.get("online_topup_min_kobo")) or 500000),
            "topup_max_kobo": _int(st.get("online_topup_max_kobo")) or None, "topup_quick": [q for q in (st.get("online_topup_quick") or [2000000, 5000000, 10000000]) if isinstance(q, int)][:4]}


def _clean_group_settings(body: dict) -> dict:
    out: dict = {}
    for key, col in (("multi_room", "online_multi_room"), ("each_guest_pays", "online_each_guest_pays"), ("guest_remove_room", "online_guest_remove_room")):
        if body.get(key) is not None:
            out[col] = bool(body[key])
    if body.get("room_link") is not None:
        out["online_send_room_link"] = bool(body["room_link"])
    if body.get("topup") is not None:
        out["online_topup"] = bool(body["topup"])
    if body.get("topup_min_kobo") is not None:
        out["online_topup_min_kobo"] = hosp._int(body["topup_min_kobo"], "topup_min_kobo", 10000, 100_000_000_00)
    if "topup_max_kobo" in body:                      # empty means no limit: the hotel decides, we never set one
        mx = body.get("topup_max_kobo")
        out["online_topup_max_kobo"] = None if mx in (None, "", 0) else hosp._int(mx, "topup_max_kobo", 10000, 1_000_000_000_00)
    if body.get("topup_quick") is not None:
        q = body["topup_quick"]
        if not isinstance(q, list) or not 1 <= len(q) <= 4:
            raise hosp._bad("Give between one and four quick amounts.", "topup_quick")
        out["online_topup_quick"] = [hosp._int(x, "topup_quick", 10000, 1_000_000_000_00) for x in q]
    if body.get("max_rooms") is not None:
        out["online_max_rooms"] = hosp._int(body["max_rooms"], "max_rooms", 2, 20)
    if body.get("group_hold_hours") is not None:
        out["online_group_hold_hours"] = hosp._int(body["group_hold_hours"], "group_hold_hours", 1, 168)
    return out


def _bank_settings_view(db, org_id: str, prop: dict, st: dict) -> dict:
    accts = _bank_accounts(db, org_id, prop["id"])
    chosen = _bank_account(db, org_id, prop["id"], st)
    return {"bank_transfer": bool(st.get("online_bank_transfer")), "bank_hold_minutes": _int(st.get("online_bank_hold_minutes")) or BANK_HOLD_DEFAULT,
            "bank_pay_options": _pay_options(st), "bank_account_id": str(chosen["id"]) if chosen else None,
            "bank_accounts": [{"id": str(a["id"]), "label": a.get("label"), "bank_name": a.get("bank_name"), "account_name": a.get("account_name"),
                               "account_number": a.get("account_number")} for a in accts],
            "bank_ready": bool(st.get("online_bank_transfer")) and chosen is not None}


def update_online(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    st = hosp.ensure_settings(db, org_id, prop["id"])
    patch: dict = {}
    if body.get("slug") is not None:
        slug = str(body["slug"]).strip().lower()
        if not SLUG_RE.match(slug) or slug in RESERVED:
            raise hosp._bad("Use 3 to 40 letters, numbers or dashes for the web address.", "slug")
        if _slug_taken(db, slug, prop["id"]):
            raise hosp._bad("That web address is taken. Try another.", "slug")
        patch["public_slug"] = slug
    if "description" in body:
        patch["public_description"] = hosp._text(body.get("description"), "description", 1000)
    bank = _clean_bank(db, org_id, prop, body)
    bank_ok = bool({**st, **bank}.get("online_bank_transfer")) and _bank_account(db, org_id, prop["id"], {**st, **bank}) is not None
    if bank.get("online_bank_transfer") and not bank_ok:
        raise hosp._bad("Add a bank account for this property first (Payment accounts), so guests know where to pay.", "bank_transfer")
    can_pay = bool(_secret(db, org_id)) or bank_ok
    if body.get("enabled") is not None:
        enabled = bool(body["enabled"])
        slug = patch.get("public_slug") or prop.get("public_slug")
        if enabled:
            if not slug:
                raise hosp._bad("Choose a web address first.", "slug")
            if not can_pay:
                raise hosp._bad("Turn on bank transfer (with a bank account) or connect your Paystack keys (Integrations), so guests can pay.", "enabled")
            if not [u for u in hosp.list_unit_types(db, org_id, prop["id"])]:
                raise hosp._bad("Add at least one room type with rooms first.", "enabled")
        patch["online_booking_enabled"] = enabled
    elif prop.get("online_booking_enabled") and bank and not can_pay:
        raise hosp._bad("Online booking is on and needs at least one way to pay. Keep bank transfer on, or connect Paystack first.", "bank_transfer")
    if patch:
        patch["updated_at"] = rs._now()
        db.table("properties").update(patch).eq("org_id", org_id).eq("id", str(prop["id"])).execute()
    upd: dict = dict(bank)
    if body.get("hold_minutes") is not None:
        upd["online_hold_minutes"] = hosp._int(body["hold_minutes"], "hold_minutes", 10, 1440)
    upd.update(_clean_group_settings(body))
    if upd:
        db.table("hospitality_settings").update({**upd, "updated_at": rs._now()}).eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()
    return get_online(db, org_id, property_id)


def _clean_bank(db, org_id: str, prop: dict, body: dict) -> dict:
    """The bank-transfer fields of a settings change, checked. Only what was sent comes back."""
    out: dict = {}
    if body.get("bank_transfer") is not None:
        out["online_bank_transfer"] = bool(body["bank_transfer"])
    if body.get("bank_hold_minutes") is not None:
        out["online_bank_hold_minutes"] = hosp._int(body["bank_hold_minutes"], "bank_hold_minutes", BANK_HOLD_MIN, BANK_HOLD_MAX)
    if body.get("bank_pay_options") is not None:
        if str(body["bank_pay_options"]) not in PAY_OPTIONS:
            raise hosp._bad("Choose deposit only, full amount only, or let the guest choose.", "bank_pay_options")
        out["online_bank_pay_options"] = str(body["bank_pay_options"])
    if "bank_account_id" in body:
        aid = body.get("bank_account_id")
        if aid in (None, ""):
            out["online_bank_account_id"] = None
        else:
            if not any(str(a["id"]) == str(aid) for a in _bank_accounts(db, org_id, prop["id"])):
                raise hosp._bad("Choose one of this property's own bank accounts.", "bank_account_id")
            out["online_bank_account_id"] = str(aid)
    return out


def list_waitlist(db, org_id: str, property_id: Any) -> list:
    hosp._property(db, org_id, property_id)
    types = {str(t["id"]): t["name"] for t in hosp.list_unit_types(db, org_id, property_id)}
    rows = [w for w in rs._rows(db.table("hotel_waitlist").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).execute()) if w.get("status") in ("waiting", "notified")]
    rows.sort(key=lambda w: str(w.get("created_at") or ""))
    return [{"id": w["id"], "name": w["name"], "phone": w.get("phone"), "email": w.get("email"), "type": types.get(str(w["unit_type_id"])), "check_in": w["check_in"],
             "check_out": w["check_out"], "guests": w["guests"], "status": w["status"], "notified_at": w.get("notified_at")} for w in rows]


# ---------------------------------------------------------------- public: find the property
def _public_property(db, slug: str) -> tuple:
    s = str(slug or "").strip().lower()
    rows = rs._rows(db.table("properties").select("*").eq("public_slug", s).limit(1).execute()) if SLUG_RE.match(s) else []
    prop = rows[0] if rows else None
    if not prop or not prop.get("online_booking_enabled") or prop.get("is_active") is False:
        raise _err(404, "NOT_FOUND", "This booking page is not available.")
    org_id = str(prop["org_id"])
    from app.services import hotel_plan_service as hotel_plan   # PLAN-HOTEL-1
    if not hotel_plan.allowed(db, org_id, "hotel_online_booking"):
        raise _err(404, "NOT_FOUND", "This booking page is not available.")
    return prop, org_id, {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, prop["id"])}


def _nice(v: Any) -> str:
    try:
        return date.fromisoformat(str(v)[:10]).strftime("%a %d %b %Y")
    except ValueError:
        return str(v)


def _policy_text(st: dict) -> str:
    rule, hrs = st.get("refund_rule"), _int(st.get("cancel_cutoff_hours"))
    if rule == "no_refund":
        return "Payments are not refundable."
    if rule == "deposit_kept":
        return f"Cancel up to {hrs} hours before check-in and you are refunded everything except the deposit."
    return f"Cancel up to {hrs} hours before check-in for a full refund. After that, nothing is refunded."


def _brand(db, org_id: str, prop: dict) -> dict:
    from app.services import hospitality_share_service as share
    return share.brand_view(db, org_id, prop)


def public_property(db, slug: str) -> dict:
    prop, org_id, st = _public_property(db, slug)
    gallery = media_svc.public_media(db, org_id, prop["id"])["property"]
    return {"name": prop.get("name"), "kind": prop.get("kind"), "city": prop.get("city"), "address": prop.get("address"), "phone": prop.get("phone"),
            "description": prop.get("public_description") or "", "check_in_time": st["check_in_time"], "check_out_time": st["check_out_time"],
            "policy": _policy_text(st), "hold_minutes": _int(st.get("online_hold_minutes")) or 30, "slug": prop.get("public_slug"),
            "methods": _methods(db, org_id, prop, st), "bank_hold_minutes": _int(st.get("online_bank_hold_minutes")) or BANK_HOLD_DEFAULT,
            "bank_pay_options": _pay_options(st),
            "group": {"enabled": bool(st.get("online_multi_room")), "max_rooms": _group_settings_view(st)["max_rooms"], "each_guest_pays": bool(st.get("online_each_guest_pays")), "hold_hours": _group_settings_view(st)["group_hold_hours"]},
            "photos": gallery["photos"], "video": gallery["video"],
            "brand": _brand(db, org_id, prop)}


def _dates(check_in: Any, check_out: Any, prop: dict) -> tuple:
    ci, co = rs._date(check_in, "check_in"), rs._date(check_out, "check_out")
    n = rs._stay(ci, co)
    today = rs.today_for(prop)
    if ci < today:
        raise hosp._bad("Check-in can't be in the past.", "check_in")
    if n > MAX_STAY:
        raise hosp._bad(f"For stays longer than {MAX_STAY} nights, please contact the property.", "check_out")
    if (ci - today).days > MAX_AHEAD_DAYS:
        raise hosp._bad("That date is too far ahead.", "check_in")
    return ci, co, n, today


def _same_day_ok(st: dict, ci: date, today: date, ready: int) -> bool:
    if ci != today:
        return True
    mode = st.get("same_day_online")
    return mode == "always" or (mode == "ready_by_arrival" and ready > 0)


def _pub_type(t: dict, st: dict, ci: date, today: date, guests: int, ut: dict, rates_total: int) -> dict:
    ready = _int(t.get("available"))
    ok = ready > 0 and _same_day_ok(st, ci, today, ready) and guests <= _int(t.get("max_guests") or 50)
    dep = _int(t.get("deposit_due_kobo")) or (rates_total + 1) // 2
    return {"id": str(t["unit_type_id"]), "name": t["name"], "description": ut.get("description") or "", "max_guests": t.get("max_guests"),
            "available": ok, "few_left": ok and ready <= 2, "left": min(ready, 20) if ok else 0, "per_night_kobo": _int(t.get("avg_rate_kobo")), "total_kobo": _int(t.get("total_kobo")),
            "deposit_kobo": dep, "next_available": None if ok else t.get("next_available"), "can_wait": not ok}


def search(db, slug: str, check_in: Any, check_out: Any, adults: Any = 1, children: Any = 0) -> dict:
    prop, org_id, st = _public_property(db, slug)
    ci, co, n, today = _dates(check_in, check_out, prop)
    guests = hosp._int(adults, "adults", 1, 50) + hosp._int(children, "children", 0, 50)
    av = rs.availability(db, org_id, prop["id"], ci, co, today=today)
    uts = {str(u["id"]): u for u in hosp.list_unit_types(db, org_id, prop["id"])}
    types = [_pub_type(t, st, ci, today, guests, uts.get(str(t["unit_type_id"]), {}), _int(t.get("total_kobo"))) for t in av["types"]]
    pics = media_svc.public_media(db, org_id, prop["id"])["types"]
    for t in types:
        m = pics.get(t["id"]) or {}
        t["photos"], t["video"] = m.get("photos", []), m.get("video")
    return {"check_in": ci.isoformat(), "check_out": co.isoformat(), "nights": n, "guests": guests, "types": types, "policy": _policy_text(st)}


# ---------------------------------------------------------------- email (the booking page confirms on screen; WhatsApp needs an approved template, so email here)
def _email(to: Optional[str], business: str, subject: str, lines: list) -> bool:
    import os
    key = os.environ.get("RESEND_API_KEY", "")
    if not key or not to or "@" not in to:
        return False
    sender = os.environ.get("RESEND_FROM_EMAIL", "reports@opsra.io")
    clean = re.sub(r"[^\w .&'-]", "", business or "")[:60].strip() or "Opsra"
    body = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">' + "".join(f'<p style="margin:4px 0">{html.escape(x)}</p>' for x in lines) + "</div>"
    try:
        import resend
        resend.api_key = key
        resend.Emails.send({"from": f"{clean} <{sender}>", "to": [to], "subject": subject[:200], "text": "\n".join(lines), "html": body})
        return True
    except Exception as exc:
        logger.warning("online booking email failed: %s", exc)
        return False


# ---------------------------------------------------------------- hold + pay
def _init_paystack(db, org_id: str, r: dict, kind: str, amount: int, ref: str, return_url: str) -> str:
    secret = _secret(db, org_id)
    if not secret:
        raise _err(422, "PAYMENT_UNAVAILABLE", "Online payment is not available right now. Please contact the property.")
    email = (r.get("guest_email") or "").strip()
    body = {"email": email, "amount": int(amount), "currency": "NGN", "reference": ref, "callback_url": return_url,
            "metadata": {"kind": "hotel_booking", "org_id": org_id, "reservation_id": str(r["id"]), "pay": kind}}
    try:
        with httpx.Client(timeout=15) as c:
            res = c.post(f"{_API}/transaction/initialize", headers={"Authorization": f"Bearer {secret}"}, json=body)
        data = res.json() if res.content else {}
    except Exception as exc:
        logger.error("hotel pay init failed org=%s: %s", org_id, exc)
        raise _err(502, "PAYMENT_UNAVAILABLE", "We couldn't start the payment. Please try again.")
    url = (data.get("data") or {}).get("authorization_url")
    if res.status_code >= 400 or not url:
        logger.error("hotel pay init refused org=%s status=%s", org_id, res.status_code)
        raise _err(502, "PAYMENT_UNAVAILABLE", "We couldn't start the payment. Please try again.")
    return url


def _take_back(db, org_id: str, rid: str) -> None:
    try:
        db.table("reservation_events").delete().eq("org_id", org_id).eq("reservation_id", rid).execute()
        db.table("reservations").delete().eq("org_id", org_id).eq("id", rid).execute()
    except Exception:
        logger.warning("could not take back online booking %s", rid, exc_info=True)


def _source(v: Any) -> Optional[str]:
    import re
    s = re.sub(r"[^a-z0-9_-]", "", str(v or "").lower())[:30]
    return s or None


def hold(db, slug: str, body: dict) -> dict:
    prop, org_id, st = _public_property(db, slug)
    ci, co, n, today = _dates(body.get("check_in"), body.get("check_out"), prop)
    adults, children = hosp._int(body.get("adults", 1), "adults", 1, 50), hosp._int(body.get("children", 0), "children", 0, 50)
    method = body.get("method") or "paystack"
    if method not in ("paystack", "bank_transfer"):
        raise hosp._bad("Choose how you want to pay.", "method")
    opts = _pay_options(st)
    pay_kind = body.get("pay") or ("full" if method == "bank_transfer" and opts == "full" else "deposit")
    if pay_kind not in ("deposit", "full"):
        raise hosp._bad("Choose to pay the deposit or the full amount.", "pay")
    bank_acct = None
    if method == "bank_transfer":
        bank_acct = _bank_account(db, org_id, prop["id"], st) if st.get("online_bank_transfer") else None
        if not bank_acct:
            raise _err(422, "PAYMENT_UNAVAILABLE", "Bank transfer is not available right now. Please contact the property.")
        if opts != "both" and pay_kind != opts:
            raise hosp._bad("This property takes the deposit only by bank transfer." if opts == "deposit" else "This property takes the full amount only by bank transfer.", "pay")
    guest = rs._clean_guest({"guest_name": body.get("name"), "guest_phone": body.get("phone"), "guest_email": body.get("email")})
    if not guest["guest_phone"]:
        raise hosp._bad("Enter a phone number we can reach you on.", "phone")
    if not guest["guest_email"]:
        raise hosp._bad("Enter your email address so we can send your confirmation.", "email")
    if method == "paystack" and not _secret(db, org_id):
        raise _err(422, "PAYMENT_UNAVAILABLE", "Online payment is not available right now. Please contact the property.")
    if method == "bank_transfer" and _open_bank_holds(db, org_id, prop["id"], guest) >= BANK_OPEN_PER_GUEST:
        raise _err(429, "TOO_MANY_HOLDS", "You already have rooms waiting for your transfer. Please pay for those first, or wait until they are released.")
    ut_id = str(body.get("room_type") or "")
    av = rs.availability(db, org_id, prop["id"], ci, co, today=today)
    entry = next((t for t in av["types"] if str(t["unit_type_id"]) == ut_id), None)
    if not entry:
        raise hosp._bad("Choose a room type.", "room_type")
    if adults + children > _int(entry.get("max_guests") or 50):
        raise hosp._bad(f"This room sleeps up to {entry.get('max_guests')}.", "adults")
    if _int(entry.get("available")) < 1 or not _same_day_ok(st, ci, today, _int(entry.get("available"))):
        raise _err(409, "SOLD_OUT", "Sorry, this room type was just taken for these dates.")
    r = rs.create_reservation(db, org_id, None, {"property_id": prop["id"], "unit_type_id": ut_id, "check_in": ci.isoformat(), "check_out": co.isoformat(),
                                                "adults": adults, "children": children, "source": "online", "notes": hosp._text(body.get("note"), "note", 500),
                                                **guest}, today=today, online=True)
    token = secrets.token_urlsafe(24)
    if method == "bank_transfer":
        mins = max(BANK_HOLD_MIN, min(_int(st.get("online_bank_hold_minutes")) or BANK_HOLD_DEFAULT, BANK_HOLD_MAX))
    else:
        mins = max(10, min(_int(st.get("online_hold_minutes")) or 30, 1440))
    expires = _now() + timedelta(minutes=mins)
    total = _int(r.get("total_kobo"))
    amount = total if pay_kind == "full" else min(total, _int(r.get("deposit_due_kobo")) or (total + 1) // 2)
    try:
        db.table("reservations").update({"status": "held", "hold_expires_at": _iso(expires), "online_token_hash": _hash(token), "online_source": _source(body.get("src")), "updated_at": rs._now()}) \
            .eq("org_id", org_id).eq("id", r["id"]).execute()
        manage_url = f"{public_base()}/stay/manage/{token}"
        row = {"org_id": org_id, "property_id": str(prop["id"]), "reservation_id": r["id"], "kind": pay_kind, "amount_kobo": amount, "status": "pending",
               "hold_expires_at": _iso(expires), "created_at": rs._now(), "updated_at": rs._now()}
        if method == "bank_transfer":
            ref, pay_url = _bank_code(db), None
            row.update({"reference": ref, "pay_url": None, "method": "bank_transfer", "payment_account_id": str(bank_acct["id"])})
        else:
            ref = f"hotel_{uuid.uuid4().hex[:20]}"
            pay_url = _init_paystack(db, org_id, r, pay_kind, amount, ref, f"{manage_url}?paid=1")
            row.update({"reference": ref, "pay_url": pay_url})
        db.table("hotel_online_payments").insert(row).execute()
    except Exception:
        _take_back(db, org_id, r["id"])
        raise
    rs._event(db, org_id, r["id"], "online_hold", None, {"pay": pay_kind, "amount_kobo": amount, "method": method})
    out = {"token": token, "pay_url": pay_url, "hold_expires_at": _iso(expires), "amount_kobo": amount, "total_kobo": total, "pay": pay_kind, "method": method}
    if method == "bank_transfer":
        out["bank"] = _bank_block(bank_acct, ref, amount)
        _bank_details_email(db, org_id, prop, r, out["bank"], expires, manage_url)
    return out


# ---------------------------------------------------------------- pay: verify and settle
def _by_token(db, token: str) -> tuple:
    rows = rs._rows(db.table("reservations").select("*").eq("online_token_hash", _hash(token)).limit(1).execute()) if token and 16 <= len(str(token)) <= 80 else []
    if not rows:
        raise _err(404, "NOT_FOUND", "We couldn't find this booking.")
    return rows[0], str(rows[0]["org_id"])


def _payment(db, org_id: str, rid: str) -> Optional[dict]:
    rows = [p for p in rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("reservation_id", str(rid)).execute()) if p.get("kind") != "topup"]
    rows.sort(key=lambda p: str(p.get("created_at") or ""), reverse=True)
    return rows[0] if rows else None


def _payment_for(db, org_id: str, r: dict) -> Optional[dict]:
    """The payment for this room: its own, or the one payment that covers the whole group (ONLINE-GROUP-1)."""
    own = _payment(db, org_id, r["id"])
    if own or not r.get("group_id"):
        return own
    rows = rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("group_id", str(r["group_id"])).execute())
    rows.sort(key=lambda p: str(p.get("created_at") or ""), reverse=True)
    return rows[0] if rows else None


def _payment_rooms(db, org_id: str, p: dict, r: Optional[dict] = None) -> list:
    """The rooms a payment covers: every room named in a group payment's split, otherwise just its own room."""
    if p.get("group_id"):
        split = p.get("split") or {}
        return [x for x in rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("group_id", str(p["group_id"])).execute()) if str(x["id"]) in split]
    return [r or rs._reservation(db, org_id, p["reservation_id"])]


def _release_rooms(db, org_id: str, p: dict, why: str, detail: dict) -> dict:
    """The hold ran out: release every room still held under this payment. Returns the first room (for the guest's message)."""
    rooms = _payment_rooms(db, org_id, p)
    for x in rooms:
        if x.get("status") == "held":
            db.table("reservations").update({"status": "cancelled", "cancelled_at": rs._now(), "cancel_reason": why, "hold_expires_at": None,
                                             "updated_at": rs._now()}).eq("org_id", org_id).eq("id", x["id"]).execute()
            rs._event(db, org_id, x["id"], "hold_expired", None, detail)
    return rooms[0]


def _paystack_paid(db, org_id: str, p: dict) -> bool:
    secret = _secret(db, org_id)
    if not secret:
        return False
    try:
        with httpx.Client(timeout=15) as c:
            res = c.get(f"{_API}/transaction/verify/{p['reference']}", headers={"Authorization": f"Bearer {secret}"})
        d = (res.json() or {}).get("data") or {}
        return d.get("status") == "success" and _int(d.get("amount")) >= _int(p["amount_kobo"]) and str(d.get("currency") or "NGN").upper() == "NGN"
    except Exception as exc:
        logger.warning("hotel pay verify failed ref=%s: %s", p.get("reference"), exc)
        return False


def _tell_manager(db, org_id: str, text: str, ref_id: Any = None, kind: str = "hotel_online_refund", title: str = "Online booking needs your attention") -> None:
    try:
        from app.services import demo_service as ds
        mgr = ds._get_manager_id(db, org_id)
        if mgr:
            ds._insert_notification(db, org_id, mgr, kind, title, text, ref_id)
    except Exception as exc:
        logger.warning("hotel notify failed: %s", exc)


def settle(db, org_id: str, p: dict, user_id: Optional[str] = None) -> bool:
    """pending -> paid exactly once, then confirm the booking and put the money on the folio. False if it was already settled."""
    now = rs._now()
    done = {"status": "paid", "paid_at": now, "updated_at": now}
    if p.get("method") == "bank_transfer":
        done["confirmed_at"] = now
        if user_id:
            done["confirmed_by"] = str(user_id)
    got = rs._rows(db.table("hotel_online_payments").update(done).eq("id", p["id"]).eq("org_id", org_id).eq("status", "pending").execute())
    if not got:
        return False
    if p.get("kind") == "topup":
        return _settle_topup(db, org_id, p, user_id)
    if p.get("group_id"):
        return _settle_group(db, org_id, p, user_id, now)
    r = rs._reservation(db, org_id, p["reservation_id"])
    if r.get("status") != "held":
        db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": now}).eq("id", p["id"]).execute()
        _tell_manager(db, org_id, f"A payment of {folio._money(_int(p['amount_kobo']))} arrived for {r.get('guest_name')} after the booking was released. Please refund it.", r["id"])
        return True
    db.table("reservations").update({"status": "confirmed", "hold_expires_at": None, "updated_at": now}).eq("org_id", org_id).eq("id", r["id"]).execute()
    try:
        if p.get("method") == "bank_transfer":
            folio.record_payment(db, org_id, user_id, r["id"], _int(p["amount_kobo"]), "bank_transfer", reference=p.get("reference"),
                                 note=f"Online bank transfer, room {r.get('check_in')} to {r.get('check_out')}", payment_account_id=p.get("payment_account_id"))
        else:
            folio.record_payment(db, org_id, None, r["id"], _int(p["amount_kobo"]), "other", reference=p.get("reference"), note=f"Online payment (Paystack), room {r.get('check_in')} to {r.get('check_out')}")
    except Exception:
        logger.error("online booking: money could not be put on the folio res=%s", r["id"], exc_info=True)
        _tell_manager(db, org_id, f"An online payment for {r.get('guest_name')} was taken but could not be recorded on the bill. Please add it by hand.", r["id"])
    rs._event(db, org_id, r["id"], "online_paid", None, {"amount_kobo": _int(p["amount_kobo"]), "kind": p.get("kind")})
    _confirmation_email(db, org_id, r)
    _confirmation_whatsapp(db, org_id, r)
    return True


def _settle_topup(db, org_id: str, p: dict, user_id: Optional[str]) -> bool:
    """ONLINE-TOPUP-1: money a guest added for spending. It goes onto the stay as an advance (LEDGER-1), like one taken at the front desk."""
    r = rs._reservation(db, org_id, p["reservation_id"])
    amt = _int(p["amount_kobo"])
    if r.get("status") not in ("confirmed", "checked_in"):
        db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": rs._now()}).eq("id", p["id"]).execute()
        _tell_manager(db, org_id, f"A top-up of {folio._money(amt)} arrived for {r.get('guest_name')} but the stay is no longer open. Please refund it.", r["id"])
        return True
    try:
        if p.get("method") == "bank_transfer":
            folio.record_payment(db, org_id, user_id, r["id"], amt, "bank_transfer", reference=p.get("reference"), note="Advance: online top-up (bank transfer)",
                                 payment_account_id=p.get("payment_account_id"), advance=True)
        else:
            folio.record_payment(db, org_id, None, r["id"], amt, "other", reference=p.get("reference"), note="Advance: online top-up (card)", advance=True)
    except Exception:
        logger.error("online top-up: money could not be put on the folio res=%s", r["id"], exc_info=True)
        _tell_manager(db, org_id, f"An online top-up of {folio._money(amt)} for {r.get('guest_name')} was taken but could not be recorded on the bill. Please add it by hand.", r["id"])
    rs._event(db, org_id, r["id"], "online_topup", None, {"amount_kobo": amt, "method": p.get("method")})
    try:
        prop = rs._property(db, org_id, r["property_id"])
        _email(r.get("guest_email"), prop.get("name"), f"We received your {folio._money(amt)} at {prop.get('name')}", [
            f"Hello {_first(r.get('guest_name'))}, {prop.get('name')} has received your {folio._money(amt)}.",
            "It is on your stay as spending money. You can spend it on services, and whatever you do not use is returned or taken off your bill at check-out."])
    except Exception:
        logger.warning("online top-up: email failed", exc_info=True)
    return True


def _expire_topup(db, org_id: str, p: dict, now: datetime) -> bool:
    """A top-up nobody paid for in a day: it just lapses. The room and the booking are not touched."""
    exp = _when(p.get("hold_expires_at"))
    if not exp or exp > now:
        return False
    got = rs._rows(db.table("hotel_online_payments").update({"status": "expired", "updated_at": rs._now()}).eq("id", p["id"]).eq("status", "pending").execute())
    if got and p.get("guest_paid_at"):
        r = rs._reservation(db, org_id, p["reservation_id"])
        _tell_manager(db, org_id, f"{r.get('guest_name')} said they sent a top-up of {folio._money(_int(p['amount_kobo']))} by transfer (code {p['reference']}) but it was never confirmed. Please check your bank.",
                      r["id"], "hotel_bank_transfer", "Top-up transfer was not confirmed")
    return False


def _topup_rows(db, org_id: str, rid: Any) -> list:
    rows = [p for p in rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("reservation_id", str(rid)).execute()) if p.get("kind") == "topup"]
    rows.sort(key=lambda p: str(p.get("created_at") or ""), reverse=True)
    return rows


def _topup_block(db, org_id: str, r: dict, st: dict, f: dict) -> dict:
    """What the booking page needs for Add money: the hotel's rules, what has been added, and any top-up still waiting."""
    rows = _topup_rows(db, org_id, r["id"])
    paid = sum(max(0, _int(p["amount_kobo"]) - _int(p.get("refunded_kobo"))) for p in rows if p.get("status") == "paid")
    items = []
    for p in rows[:5]:
        v = _payment_view(db, org_id, p)
        v.pop("hold_expires_at", None)
        items.append({"reference": p["reference"], "created_at": p.get("created_at"), **v})
    quick = [q for q in (st.get("online_topup_quick") or []) if isinstance(q, int) and q > 0][:4]
    mx = st.get("online_topup_max_kobo")
    return {"enabled": bool(st.get("online_topup")), "can": bool(st.get("online_topup")) and r.get("status") in ("confirmed", "checked_in"),
            "min_kobo": max(10000, _int(st.get("online_topup_min_kobo")) or 500000), "max_kobo": _int(mx) if mx else None, "quick": quick or [2000000, 5000000, 10000000],
            "paid_kobo": paid, "credit_kobo": max(0, _int(f["net_paid_kobo"]) - _int(f["charges_kobo"])), "items": items}


def _refund_topups(db, org_id: str, r: dict, rows: list) -> tuple:
    """A cancelled stay gives every top-up back in full. Card top-ups go back to the card; bank transfers are for the hotel to return by hand.
    Returns (kobo refunded now, kobo the hotel must return)."""
    done = due = 0
    for p in rows:
        left = _int(p["amount_kobo"]) - _int(p.get("refunded_kobo"))
        if p.get("status") != "paid" or left <= 0:
            continue
        if p.get("method") != "bank_transfer" and _paystack_refund(db, org_id, p["reference"], left):
            try:
                folio.refund(db, org_id, None, r["id"], left, "other", "Stay cancelled online: top-up returned (Paystack refund)")
            except Exception:
                logger.warning("online cancel: top-up refund not recorded on folio res=%s", r["id"], exc_info=True)
            db.table("hotel_online_payments").update({"status": "refunded", "refunded_kobo": _int(p["amount_kobo"]), "updated_at": rs._now()}).eq("id", p["id"]).execute()
            done += left
        else:
            db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": rs._now()}).eq("id", p["id"]).execute()
            _tell_manager(db, org_id, f"{r.get('guest_name')} cancelled the stay. Return their top-up of {folio._money(left)} by hand.", r["id"])
            due += left
    return done, due


def _settle_group(db, org_id: str, p: dict, user_id: Optional[str], now: str) -> bool:
    """ONLINE-GROUP-1: one payment for several rooms. Each room still held is confirmed and gets its own share on its own bill;
    a room that was released before the money arrived has its share flagged for a refund."""
    split = p.get("split") or {}
    rooms = _payment_rooms(db, org_id, p)
    held = [x for x in rooms if x.get("status") == "held"]
    lost = [x for x in rooms if x.get("status") != "held"]
    for n, x in enumerate(held, start=1):
        db.table("reservations").update({"status": "confirmed", "hold_expires_at": None, "updated_at": now}).eq("org_id", org_id).eq("id", x["id"]).execute()
        share = _int(split.get(str(x["id"])))
        try:
            if p.get("method") == "bank_transfer":
                folio.record_payment(db, org_id, user_id, x["id"], share, "bank_transfer", reference=f"{p.get('reference')}-{n}",
                                     note=f"Online bank transfer for {len(rooms)} rooms, room {x.get('check_in')} to {x.get('check_out')}", payment_account_id=p.get("payment_account_id"))
            else:
                folio.record_payment(db, org_id, None, x["id"], share, "other", reference=f"{p.get('reference')}-{n}",
                                     note=f"Online payment (Paystack) for {len(rooms)} rooms, room {x.get('check_in')} to {x.get('check_out')}")
        except Exception:
            logger.error("online group: money could not be put on the folio res=%s", x["id"], exc_info=True)
            _tell_manager(db, org_id, f"An online payment for {x.get('guest_name')} was taken but could not be recorded on the bill. Please add it by hand.", x["id"])
        rs._event(db, org_id, x["id"], "online_paid", None, {"amount_kobo": share, "kind": p.get("kind"), "group": True})
    if lost:
        back = sum(_int(split.get(str(x["id"]))) for x in lost)
        if not held:
            db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": now}).eq("id", p["id"]).execute()
        _tell_manager(db, org_id, f"A group payment arrived after {len(lost)} room(s) were released. Please refund {folio._money(back)} to {lost[0].get('guest_name')}.", lost[0]["id"])
    if held:
        _group_confirmation(db, org_id, held, p)
    return True


def _group_confirmation(db, org_id: str, rooms: list, p: dict) -> None:
    try:
        lead = rooms[0]
        prop = rs._property(db, org_id, lead["property_id"])
        types = {t["id"]: t["name"] for t in hosp.list_unit_types(db, org_id, lead["property_id"])}
        link = ""
        if lead.get("group_id"):
            link = f"{public_base()}/stay/group/{derived_token('g', lead['group_id'])}"
        lines = [f"Hello {_first(lead.get('guest_name'))}, your booking at {prop.get('name')} is confirmed: {len(rooms)} rooms, {_nice(lead['check_in'])} to {_nice(lead['check_out'])}.", ""]
        lines += [f"{i}. {types.get(x.get('unit_type_id'), 'Room')}{f' (room {no})' if (no := rs.unit_number(db, org_id, x)) else ''} for {x.get('guest_name')}" for i, x in enumerate(rooms, start=1)]
        lines += ["", f"Paid: {folio._money(_int(p['amount_kobo']))}.", "When each guest checks in, we email them a link for food and drinks, other services and calling reception (if their email is on the booking).", f"See every room, share each guest's link or change your booking here: {link}" if link else ""]
        from app.services import hospitality_roompin_service as roompin      # ROOMPIN-1: one PIN for each room, in the booker's email
        made = []
        for x in rooms:
            pin = roompin.for_booking_email(db, org_id, x, email=lead.get("guest_email"))
            if pin:
                made.append((x, pin))
        if made:
            lines += ["", "ROOM PINS (give each guest their own):"] + [f"Room {rs.unit_number(db, org_id, x) or '?'}: {roompin.spaced(pin)}" for x, pin in made]
            lines += ["A PIN puts food and drinks on that room's bill, and works once the guest has checked in. Keep it to yourselves. Lost one? Ask reception for a new one."]
        sent = _email(lead.get("guest_email"), prop.get("name"), f"Your booking at {prop.get('name')} is confirmed", [x for x in lines if x is not None])
        if made and not sent:
            for x, _pin in made:
                roompin.undo_booking_email(db, org_id, x)
        ref = str(lead.get("group_id") or lead["id"])[:8].upper()
        text = f"Hello {_first(lead.get('guest_name'))}, your booking at {prop.get('name')} is confirmed. {len(rooms)} rooms, {_nice(lead['check_in'])} to {_nice(lead['check_out'])}. Reference {ref}. We look forward to hosting you."
        _whatsapp(db, org_id, lead.get("guest_phone"), text, CONFIRM_TEMPLATE,
                  [_first(lead.get("guest_name")), prop.get("name") or "the hotel", _nice(lead["check_in"]), _nice(lead["check_out"]), f"{len(rooms)} rooms", ref])
    except Exception:
        logger.warning("online group: confirmation message failed", exc_info=True)


# ---------------------------------------------------------------- WhatsApp (HOSP-3j): approved templates, because the guest has not messaged us first
CONFIRM_TEMPLATE = "hotel_booking_confirmed"     # {{1}} first name, {{2}} hotel, {{3}} check-in, {{4}} check-out, {{5}} room type, {{6}} reference
CANCEL_TEMPLATE = "hotel_booking_cancelled"      # {{1}} first name, {{2}} hotel, {{3}} check-in, {{4}} what happens to the money
FREE_TEMPLATE = "hotel_room_available"           # {{1}} first name, {{2}} hotel, {{3}} dates, {{4}} booking link


def _first(name: Any) -> str:
    return (str(name or "").strip().split(" ")[0] or "there")[:40]


def _whatsapp(db, org_id: str, phone: Optional[str], text: str, template: str, variables: list) -> bool:
    """Send one WhatsApp message with the business's own number; True when Meta accepted it. Never raises, never blocks a booking.
    The guest is not a lead, so there is no 24-hour window to use: the approved template goes."""
    digits = folio._digits(phone)
    if not digits:
        return False
    try:
        from app.services.whatsapp_service import send_booking_message
        res = send_booking_message(db, org_id, {"id": None, "whatsapp": digits, "phone": digits}, text, template, [str(v)[:200] for v in variables])
        return bool(res.get("sent"))
    except Exception:
        logger.warning("hotel whatsapp failed org=%s", org_id, exc_info=True)
        return False


def _confirmation_whatsapp(db, org_id: str, r: dict) -> None:
    try:
        prop = rs._property(db, org_id, r["property_id"])
        types = {t["id"]: t["name"] for t in hosp.list_unit_types(db, org_id, r["property_id"])}
        t = types.get(r.get("unit_type_id"), "Room")
        ref = str(r["id"])[:8].upper()
        text = (f"Hello {_first(r.get('guest_name'))}, your booking at {prop.get('name')} is confirmed. {t}, {_nice(r['check_in'])} to {_nice(r['check_out'])}. "
                f"Reference {ref}. We look forward to hosting you.")
        _whatsapp(db, org_id, r.get("guest_phone"), text, CONFIRM_TEMPLATE,
                  [_first(r.get("guest_name")), prop.get("name") or "the hotel", _nice(r["check_in"]), _nice(r["check_out"]), t, ref])
    except Exception:
        logger.warning("online booking: confirmation whatsapp failed", exc_info=True)


def _confirmation_email(db, org_id: str, r: dict) -> None:
    try:
        text = folio.confirmation_text(db, org_id, r["id"])["text"]
        prop = rs._property(db, org_id, r["property_id"])
        from app.services import hospitality_roompin_service as roompin      # ROOMPIN-1: the room PIN goes in the confirmation email
        pin = roompin.for_booking_email(db, org_id, r)
        sent = _email(r.get("guest_email"), prop.get("name"), f"Your booking at {prop.get('name')} is confirmed", text.split("\n") + (roompin.pin_lines(pin) if pin else []) + ["", "When you check in, we will email you a link for food and drinks, other services and calling reception.", "You can see or cancel your booking from the link on the page you paid on."])
        if pin and not sent:
            roompin.undo_booking_email(db, org_id, r)
    except Exception:
        logger.warning("online booking: confirmation email failed", exc_info=True)


def verify(db, token: str) -> dict:
    r, org_id = _by_token(db, token)
    p = _payment_for(db, org_id, r)
    if p and p.get("method") != "bank_transfer" and p["status"] == "pending" and _paystack_paid(db, org_id, p):
        settle(db, org_id, p)
    elif p and p.get("method") != "bank_transfer" and p["status"] == "expired" and _paystack_paid(db, org_id, p):      # paid after the hold ran out and the room was released
        now = rs._now()
        if rs._rows(db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": now}).eq("id", p["id"]).eq("status", "expired").execute()):
            _tell_manager(db, org_id, f"A payment of {folio._money(_int(p['amount_kobo']))} arrived for {r.get('guest_name')} after the booking was released. Please refund it.", r["id"])
    for t in _topup_rows(db, org_id, r["id"]):
        if t.get("status") == "pending" and t.get("method") != "bank_transfer" and _paystack_paid(db, org_id, t):
            settle(db, org_id, t)
    return view(db, token)


# ---------------------------------------------------------------- the guest's own page
def _before_cutoff(prop: dict, st: dict, r: dict, now: Optional[datetime] = None) -> bool:
    ci = rs._date(r["check_in"], "check_in")
    hh, mm = [int(x) for x in str(st.get("check_in_time") or "14:00").split(":")]
    arrival = datetime.combine(ci, datetime.min.time()).replace(hour=hh, minute=mm)
    return (arrival - rs._local_now(prop)).total_seconds() / 3600 >= _int(st.get("cancel_cutoff_hours"))


def _group_brief(db, org_id: str, r: dict) -> Optional[dict]:
    if not r.get("group_id"):
        return None
    rows = rs._rows(db.table("booking_groups").select("*").eq("org_id", org_id).eq("id", str(r["group_id"])).limit(1).execute())
    if not rows:
        return None
    mates = rs._rows(db.table("reservations").select("id,status").eq("org_id", org_id).eq("group_id", str(r["group_id"])).execute())
    return {"rooms": len([m for m in mates if m.get("status") in ("held", "confirmed")]), "booker": rows[0].get("lead_name"), "pays": rows[0].get("payment_mode"),
            "reference": str(r["group_id"])[:8].upper()}


def view(db, token: str) -> dict:
    r, org_id = _by_token(db, token)
    prop = rs._property(db, org_id, r["property_id"])
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    ut = next((t for t in hosp.list_unit_types(db, org_id, r["property_id"]) if str(t["id"]) == str(r.get("unit_type_id"))), {})
    f = folio._view(db, org_id, r)
    p = _payment_for(db, org_id, r)
    status = r.get("status")
    live = status in ("held", "confirmed")
    return {"group": _group_brief(db, org_id, r), "status": status, "guest_name": r.get("guest_name"), "property": {"name": prop.get("name"), "address": prop.get("address"), "phone": prop.get("phone"), "slug": prop.get("public_slug")},
            "room_type": ut.get("name"), "room_number": rs.unit_number(db, org_id, r), "check_in": r["check_in"], "check_out": r["check_out"], "nights": r.get("nights"), "adults": r.get("adults"), "children": r.get("children"),
            "check_in_time": st["check_in_time"], "check_out_time": st["check_out_time"],
            "total_kobo": f["charges_kobo"], "paid_kobo": f["net_paid_kobo"], "balance_kobo": max(0, f["balance_kobo"]),
            "payment": _payment_view(db, org_id, p) if p else None, "topup": _topup_block(db, org_id, r, st, f),
            "can_cancel": live and rs._date(r["check_in"], "x") >= rs.today_for(prop), "will_refund": live and _before_cutoff(prop, st, r), "policy": _policy_text(st),
            "reference": str(r["id"])[:8].upper()}


def _refund_amount(st: dict, f: dict, r: dict, before_cutoff: bool) -> int:
    paid = max(0, _int(f["net_paid_kobo"]))
    rule = st.get("refund_rule")
    if rule == "no_refund" or not paid:
        return 0
    if rule == "deposit_kept":
        return max(0, paid - _int(r.get("deposit_due_kobo")))
    return paid if before_cutoff else 0


def _paystack_refund(db, org_id: str, ref: str, amount: int) -> bool:
    secret = _secret(db, org_id)
    if not secret or not ref:
        return False
    try:
        with httpx.Client(timeout=20) as c:
            res = c.post(f"{_API}/refund", headers={"Authorization": f"Bearer {secret}"}, json={"transaction": ref, "amount": int(amount)})
        return res.status_code < 400 and bool((res.json() or {}).get("status"))
    except Exception as exc:
        logger.warning("hotel refund failed ref=%s: %s", ref, exc)
        return False


def _cancel_pending_group(db, org_id: str, p: dict, why: str) -> None:
    """Nobody has paid for the group yet: the one payment is cancelled and every held room goes back on sale."""
    db.table("hotel_online_payments").update({"status": "cancelled", "updated_at": rs._now()}).eq("id", p["id"]).eq("status", "pending").execute()
    for x in _payment_rooms(db, org_id, p):
        if x.get("status") == "held":
            rs.cancel(db, org_id, None, x["id"], why)


def _cancel_room(db, org_id: str, prop: dict, st: dict, r: dict, notify: bool = True) -> dict:
    p = _payment_for(db, org_id, r)
    f = folio._view(db, org_id, r)
    tops = _topup_rows(db, org_id, r["id"])
    top_paid = sum(_int(t["amount_kobo"]) - _int(t.get("refunded_kobo")) for t in tops if t.get("status") == "paid")
    refund = _refund_amount(st, {**f, "net_paid_kobo": max(0, _int(f["net_paid_kobo"]) - top_paid)}, r, _before_cutoff(prop, st, r))     # top-ups come back in full, below
    outcome = "none"
    if refund > 0:
        if p and p.get("status") == "paid" and p.get("method") != "bank_transfer" and _paystack_refund(db, org_id, p["reference"], refund):
            try:
                folio.refund(db, org_id, None, r["id"], refund, "other", "Cancelled online by the guest (Paystack refund)")
            except Exception:
                logger.warning("online cancel: refund not recorded on folio res=%s", r["id"], exc_info=True)
            done = _int(p.get("refunded_kobo")) + refund
            whole = not p.get("group_id") or done >= _int(p["amount_kobo"])
            db.table("hotel_online_payments").update({"status": "refunded" if whole else "paid", "refunded_kobo": done, "updated_at": rs._now()}).eq("id", p["id"]).execute()
            outcome = "refunded"
        else:
            if p and not p.get("group_id"):
                db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": rs._now()}).eq("id", p["id"]).execute()
            _tell_manager(db, org_id, f"{r.get('guest_name')} cancelled an online booking. Refund {folio._money(refund)} by hand.", r["id"])
            outcome = "refund_due"
    elif p and p.get("status") == "pending" and not p.get("group_id"):
        db.table("hotel_online_payments").update({"status": "cancelled", "updated_at": rs._now()}).eq("id", p["id"]).execute()
    t_done, t_due = _refund_topups(db, org_id, r, tops) if top_paid else (0, 0)
    if t_due or (t_done and outcome != "refund_due"):
        outcome = "refund_due" if t_due else "refunded"
    refund += t_done + t_due
    rs.cancel(db, org_id, None, r["id"], "Cancelled online by the guest")
    if notify:
        try:
            money = ("Your refund of " + folio._money(refund) + (" is on its way." if outcome == "refunded" else " will be sent to you by the hotel.")) if outcome in ("refunded", "refund_due") else "No refund is due under the cancellation policy."
            _whatsapp(db, org_id, r.get("guest_phone"), f"Hello {_first(r.get('guest_name'))}, your booking at {prop.get('name')} for {_nice(r['check_in'])} is cancelled. {money}",
                      CANCEL_TEMPLATE, [_first(r.get("guest_name")), prop.get("name") or "the hotel", _nice(r["check_in"]), money])
        except Exception:
            logger.warning("online cancel: whatsapp failed", exc_info=True)
    return {"cancelled": True, "refund": outcome, "refund_kobo": refund if outcome in ("refunded", "refund_due") else 0}


def _can_cancel_now(prop: dict, r: dict) -> None:
    if r.get("status") not in ("held", "confirmed"):
        raise _err(409, "NOT_CANCELLABLE", "This booking can't be cancelled.")
    if rs._date(r["check_in"], "x") < rs.today_for(prop):
        raise _err(409, "NOT_CANCELLABLE", "This booking has already started.")


def cancel(db, token: str) -> dict:
    r, org_id = _by_token(db, token)
    prop = rs._property(db, org_id, r["property_id"])
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    _can_cancel_now(prop, r)
    p = _payment_for(db, org_id, r)
    if p and p.get("group_id") and p.get("status") == "pending":      # one payment still covers every room: it can only be cancelled as a whole
        _cancel_pending_group(db, org_id, p, "Cancelled online by the guest")
        return {"cancelled": True, "refund": "none", "refund_kobo": 0, "whole": True}
    if r.get("group_id") and st.get("online_guest_remove_room") is False:
        others = [m for m in rs._rows(db.table("reservations").select("id,status").eq("org_id", org_id).eq("group_id", str(r["group_id"])).execute())
                  if str(m["id"]) != str(r["id"]) and m.get("status") in ("held", "confirmed")]
        if others:
            raise _err(409, "NOT_CANCELLABLE", "To remove one room, please contact the hotel.")
    return _cancel_room(db, org_id, prop, st, r)


# ---------------------------------------------------------------- the sweep: expire holds, settle late payments, tell the waitlist
def sweep(db, limit: int = 100) -> dict:
    out = {"settled": 0, "expired": 0, "notified": 0}
    now = _now()
    props = set()
    for p in rs._rows(db.table("hotel_online_payments").select("*").eq("status", "pending").limit(limit).execute()):
        try:
            org_id = str(p["org_id"])
            if p.get("method") == "bank_transfer" and p.get("kind") == "topup":
                _expire_topup(db, org_id, p, now)
                continue
            if p.get("method") == "bank_transfer":
                if _sweep_bank(db, org_id, p, now):
                    out["expired"] += 1
                    props.add((org_id, str(p["property_id"])))
                continue
            if _paystack_paid(db, org_id, p):
                if settle(db, org_id, p):
                    out["settled"] += 1
                continue
            if p.get("kind") == "topup":
                _expire_topup(db, org_id, p, now)
                continue
            exp = _when(p.get("hold_expires_at"))
            if not exp or exp > now:
                continue
            got = rs._rows(db.table("hotel_online_payments").update({"status": "expired", "updated_at": rs._now()}).eq("id", p["id"]).eq("status", "pending").execute())
            if not got:
                continue
            _release_rooms(db, org_id, p, "Online payment not completed in time", {})
            props.add((org_id, str(p["property_id"])))
            out["expired"] += 1
        except Exception:
            logger.warning("hotel sweep item failed id=%s", p.get("id"), exc_info=True)
    for org_id, pid in props:
        out["notified"] += notify_waitlist(db, org_id, pid)
    return out


# ---------------------------------------------------------------- HOSP-BANK-1: pay by bank transfer
def _bank_code(db) -> str:
    """The short code the guest puts in the transfer description. Stored as the payment's reference, which is unique."""
    for _ in range(6):
        code = "BK-" + "".join(secrets.choice(_CODE_CHARS) for _ in range(6))
        if not rs._rows(db.table("hotel_online_payments").select("id").eq("reference", code).limit(1).execute()):
            return code
    return "BK-" + "".join(secrets.choice(_CODE_CHARS) for _ in range(10))


def _bank_block(acct: Optional[dict], code: str, amount: Any) -> dict:
    a = acct or {}
    return {"bank_name": a.get("bank_name"), "account_name": a.get("account_name"), "account_number": a.get("account_number"),
            "reference": code, "amount_kobo": _int(amount)}


def _account_by_id(db, org_id: str, account_id: Any) -> Optional[dict]:
    if not account_id:
        return None
    rows = rs._rows(db.table("payment_accounts").select(folio.ACCOUNT_COLS).eq("org_id", org_id).eq("id", str(account_id)).limit(1).execute())
    return rows[0] if rows else None


def _open_bank_holds(db, org_id: str, property_id: Any, guest: dict) -> int:
    """Transfer holds this phone number or email already has waiting (stops one person tying up many rooms)."""
    pays = rs._rows(db.table("hotel_online_payments").select("reservation_id, kind").eq("org_id", org_id).eq("property_id", str(property_id))
                    .eq("method", "bank_transfer").eq("status", "pending").limit(500).execute())
    ids = [str(p["reservation_id"]) for p in pays if p.get("kind") != "topup"]
    if not ids:
        return 0
    phone, email = guest.get("guest_phone"), str(guest.get("guest_email") or "").lower()
    rows = rs._rows(db.table("reservations").select("id, group_id, guest_phone, guest_email").eq("org_id", org_id).in_("id", ids).execute())
    return len({str(r.get("group_id") or r["id"]) for r in rows if (phone and r.get("guest_phone") == phone) or (email and str(r.get("guest_email") or "").lower() == email)})


def _payment_view(db, org_id: str, p: dict) -> dict:
    pending = p["status"] == "pending"
    out = {"status": p["status"], "amount_kobo": p["amount_kobo"], "pay_url": p.get("pay_url") if pending else None,
           "hold_expires_at": p.get("hold_expires_at") if pending else None, "method": p.get("method") or "paystack"}
    if pending:                                                       # PAYPAGE-1: how long the hold was in all, for the bar on the guest page
        a, z = _when(p.get("created_at")), _when(p.get("hold_expires_at"))
        out["hold_seconds"] = int((z - a).total_seconds()) if a and z and z > a else None
    if out["method"] == "bank_transfer":
        out["claimed"] = bool(p.get("guest_paid_at"))
        out["has_proof"] = bool(p.get("proof_path"))
        out["rejected"] = p["status"] == "cancelled" and bool(p.get("rejected_reason"))
        if pending:
            acct = _account_by_id(db, org_id, p.get("payment_account_id"))
            out["bank"] = _bank_block(acct, p["reference"], p["amount_kobo"]) if acct else None
    return out


def _local_text(prop: dict, dt: datetime) -> str:
    try:
        return dt.astimezone(rs._zone(prop)).strftime("%a %d %b, %I:%M %p")
    except Exception:
        return dt.strftime("%a %d %b, %H:%M UTC")


def _stay_line(db, org_id: str, r: dict) -> str:
    types = {t["id"]: t["name"] for t in hosp.list_unit_types(db, org_id, r["property_id"])}
    no = rs.unit_number(db, org_id, r)
    return f"{types.get(r.get('unit_type_id'), 'Room')}{f' (room {no})' if no else ''}, {_nice(r['check_in'])} to {_nice(r['check_out'])}"


def _bank_details_email(db, org_id: str, prop: dict, r: dict, bank: dict, expires: datetime, manage_url: str) -> None:
    try:
        _email(r.get("guest_email"), prop.get("name"), f"Your room at {prop.get('name')} is held: pay by bank transfer", [
            f"Hello {_first(r.get('guest_name'))}, a room is held for you at {prop.get('name')}: {_stay_line(db, org_id, r)}.",
            f"Please transfer {folio._money(bank['amount_kobo'])} to {bank.get('bank_name')}, account name {bank.get('account_name')}, account number {bank.get('account_number')}.",
            f"Put this code in the transfer description: {bank['reference']}.",
            f"Please pay by {_local_text(prop, expires)} or the room is released.",
            f"After you pay, open this page and tap I have paid: {manage_url}"])
    except Exception:
        logger.warning("online booking: bank details email failed", exc_info=True)


def _bank_checking_email(db, org_id: str, prop: dict, r: dict) -> None:
    try:
        _email(r.get("guest_email"), prop.get("name"), f"{prop.get('name')} is checking your payment", [
            f"Hello {_first(r.get('guest_name'))}, thank you. {prop.get('name')} knows you have sent your transfer and is checking it.",
            f"Your room stays held while they check: {_stay_line(db, org_id, r)}.", "You will get another email as soon as your booking is confirmed."])
    except Exception:
        logger.warning("online booking: checking email failed", exc_info=True)


def _bank_released_email(db, org_id: str, prop: dict, r: dict, why: str) -> None:
    try:
        call = f" Please call {prop.get('phone')} if you have already paid." if prop.get("phone") else " Please contact the property if you have already paid."
        _email(r.get("guest_email"), prop.get("name"), f"Your booking at {prop.get('name')} was not confirmed", [
            f"Hello {_first(r.get('guest_name'))}, {why}", f"The room ({_stay_line(db, org_id, r)}) has been released.{call}"])
    except Exception:
        logger.warning("online booking: released email failed", exc_info=True)


def _looks_like(ext: str, data: bytes) -> bool:
    if ext == "jpg":
        return data[:2] == b"\xff\xd8"
    if ext == "png":
        return data[:8] == b"\x89PNG\r\n\x1a\n"
    if ext == "webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return data[4:8] == b"ftyp"      # heic


def _save_proof(db, org_id: str, rid: Any, data: bytes, mime: Optional[str]) -> str:
    ext = PROOF_TYPES.get(str(mime or "").lower())
    if not ext or not _looks_like(ext, data):
        raise hosp._bad("Use a photo (JPG, PNG, WEBP or HEIC).", "file")
    if len(data) > PROOF_MAX:
        raise hosp._bad("The photo must be under 5 MB.", "file")
    path = f"{org_id}/{rid}/{secrets.token_hex(6)}.{ext}"
    try:
        db.storage.from_(PROOF_BUCKET).upload(path=path, file=data, file_options={"content-type": mime, "upsert": "true"})
    except Exception as exc:
        logger.error("hotel transfer proof upload failed org=%s: %s", org_id, exc)
        raise _err(503, "UPLOAD_FAILED", "We could not save the photo. You can still tell the hotel you have paid, without it.")
    return path


def _drop_proof(db, path: Optional[str]) -> None:
    if path:
        try:
            db.storage.from_(PROOF_BUCKET).remove([path])
        except Exception:
            logger.warning("could not remove old transfer proof", exc_info=True)


def claim_paid(db, token: str, data: Optional[bytes] = None, mime: Optional[str] = None) -> dict:
    """The guest says they have transferred (a receipt photo is optional). The room stays held while the hotel checks, and the desk is told."""
    r, org_id = _by_token(db, token)
    p = _payment_for(db, org_id, r)
    if not p or p.get("method") != "bank_transfer":
        raise _err(409, "NOT_BANK_TRANSFER", "This booking is not waiting for a bank transfer.")
    if p["status"] != "pending" or r.get("status") != "held":
        raise _err(409, "NOT_PENDING", "This booking is no longer waiting for payment.")
    proof = _save_proof(db, org_id, r["id"], data, mime) if data else None
    first = not p.get("guest_paid_at")
    now = _now()
    patch: dict = {"updated_at": rs._now()}
    if first:
        keep = max(_when(p.get("hold_expires_at")) or now, now + timedelta(hours=BANK_REVIEW_HOURS))
        patch.update({"guest_paid_at": _iso(now), "hold_expires_at": _iso(keep)})
    if proof:
        patch["proof_path"] = proof
    db.table("hotel_online_payments").update(patch).eq("id", p["id"]).execute()
    if proof:
        _drop_proof(db, p.get("proof_path"))
    if first:
        for x in _payment_rooms(db, org_id, p, r):
            db.table("reservations").update({"hold_expires_at": patch["hold_expires_at"], "updated_at": rs._now()}).eq("org_id", org_id).eq("id", x["id"]).execute()
        rs._event(db, org_id, r["id"], "online_claimed_paid", None, {"amount_kobo": _int(p["amount_kobo"]), "has_proof": bool(proof or p.get("proof_path"))})
        prop = rs._property(db, org_id, r["property_id"])
        _tell_manager(db, org_id, f"{r.get('guest_name')} says they have paid {folio._money(_int(p['amount_kobo']))} by transfer (code {p['reference']}). Check your bank, then confirm it.",
                      r["id"], "hotel_bank_transfer", "Bank transfer to confirm")
        _bank_checking_email(db, org_id, prop, r)
    return view(db, token)


def _transfer(db, org_id: str, payment_id: Any) -> dict:
    rows = rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("id", str(payment_id)).limit(1).execute())
    if not rows or rows[0].get("method") != "bank_transfer":
        raise _err(404, "NOT_FOUND", "We couldn't find this transfer.")
    return rows[0]


def list_transfers(db, org_id: str, property_id: Any) -> dict:
    """Staff: transfers waiting to be confirmed for one property, the ones the guest says are paid first."""
    prop = hosp._property(db, org_id, property_id)
    pays = rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                    .eq("method", "bank_transfer").eq("status", "pending").limit(200).execute())
    res = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).in_("id", [str(p["reservation_id"]) for p in pays]).execute()) if pays else []
    dec = {str(x["id"]): x for x in rs._decorate(res, rs._all_units(db, org_id, prop["id"]), hosp.list_unit_types(db, org_id, prop["id"]), False)} if res else {}
    out = []
    for p in pays:
        r = dec.get(str(p["reservation_id"]))
        if not r:
            continue
        acct = _account_by_id(db, org_id, p.get("payment_account_id")) or {}
        out.append({"id": p["id"], "reservation_id": r["id"], "rooms": len(p.get("split") or {}) or 1, "guest_name": r.get("guest_name"), "guest_phone": r.get("guest_phone"), "unit_number": r.get("unit_number"),
                    "type_name": r.get("type_name"), "check_in": r["check_in"], "check_out": r["check_out"], "nights": r.get("nights"),
                    "amount_kobo": _int(p["amount_kobo"]), "pay": p.get("kind"), "reference": p["reference"], "claimed": bool(p.get("guest_paid_at")),
                    "guest_paid_at": p.get("guest_paid_at"), "has_proof": bool(p.get("proof_path")), "hold_expires_at": p.get("hold_expires_at"),
                    "created_at": p.get("created_at"), "account": acct.get("label"), "topup": p.get("kind") == "topup"})
    out.sort(key=lambda x: (0 if x["claimed"] else 1, str(x.get("hold_expires_at") or "")))
    return {"rows": out, "count": len(out), "claimed": len([x for x in out if x["claimed"]])}


def transfer_proof_url(db, org_id: str, payment_id: Any) -> dict:
    p = _transfer(db, org_id, payment_id)
    if not p.get("proof_path"):
        raise _err(404, "NOT_FOUND", "There is no receipt photo for this transfer.")
    try:
        res = db.storage.from_(PROOF_BUCKET).create_signed_url(p["proof_path"], 600)
    except Exception as exc:
        logger.error("hotel transfer proof link failed org=%s: %s", org_id, exc)
        raise _err(503, "UPLOAD_FAILED", "Could not open the photo. Please try again.")
    url = (res or {}).get("signedURL") or (res or {}).get("signedUrl") or (res or {}).get("signed_url")
    if not url:
        raise _err(503, "UPLOAD_FAILED", "Could not open the photo. Please try again.")
    return {"url": url}


def confirm_transfer(db, org_id: str, user_id: Optional[str], payment_id: Any) -> dict:
    """Staff checked the bank: the booking is confirmed and the money goes on the guest's bill as a bank transfer."""
    p = _transfer(db, org_id, payment_id)
    if p["status"] != "pending":
        raise _err(409, "NOT_PENDING", "This transfer was already dealt with, or the hold has ended.")
    r = rs._reservation(db, org_id, p["reservation_id"])
    if p.get("kind") != "topup" and not any(x.get("status") == "held" for x in _payment_rooms(db, org_id, p, r)):
        raise _err(409, "RELEASED", "The room was released. Check it is still free, then book it by hand and record the payment on the bill.")
    settle(db, org_id, p, user_id)
    return {"confirmed": True, "reservation_id": r["id"]}


def reject_transfer(db, org_id: str, user_id: Optional[str], payment_id: Any, reason: Any) -> dict:
    """Staff did not find the money: the room is released and the guest is told."""
    why = str(reason or "").strip()[:300]
    if len(why) < 3:
        raise hosp._bad("Say why you are rejecting this transfer.", "reason")
    p = _transfer(db, org_id, payment_id)
    got = rs._rows(db.table("hotel_online_payments").update({"status": "cancelled", "rejected_reason": why, "updated_at": rs._now()})
                   .eq("id", p["id"]).eq("org_id", org_id).eq("status", "pending").execute())
    if not got:
        raise _err(409, "NOT_PENDING", "This transfer was already dealt with, or the hold has ended.")
    r = rs._reservation(db, org_id, p["reservation_id"])
    for x in _payment_rooms(db, org_id, p, r):
        if x.get("status") == "held":
            rs.cancel(db, org_id, user_id, x["id"], f"Bank transfer not received: {why}")
    prop = rs._property(db, org_id, r["property_id"])
    if p.get("kind") == "topup":
        _email(r.get("guest_email"), prop.get("name"), f"{prop.get('name')} could not confirm your top-up", [
            f"Hello {_first(r.get('guest_name'))}, we could not find your top-up transfer of {folio._money(_int(p['amount_kobo']))}.",
            f"Your booking is not affected. Please call {prop.get('phone')} if you have already paid." if prop.get("phone") else "Your booking is not affected. Please contact the property if you have already paid."])
        return {"rejected": True, "reservation_id": r["id"]}
    _bank_released_email(db, org_id, prop, r, "we could not confirm your bank transfer.")
    notify_waitlist(db, org_id, r["property_id"])
    return {"rejected": True, "reservation_id": r["id"]}


def _sweep_bank(db, org_id: str, p: dict, now: datetime) -> bool:
    """A transfer hold that ran out: release the room. If the guest had said they paid, the manager is told to check the bank."""
    exp = _when(p.get("hold_expires_at"))
    if not exp or exp > now:
        return False
    got = rs._rows(db.table("hotel_online_payments").update({"status": "expired", "updated_at": rs._now()}).eq("id", p["id"]).eq("status", "pending").execute())
    if not got:
        return False
    r = _release_rooms(db, org_id, p, "Bank transfer not confirmed in time", {"method": "bank_transfer"})
    if p.get("guest_paid_at"):
        _tell_manager(db, org_id, f"{r.get('guest_name')} said they paid {folio._money(_int(p['amount_kobo']))} by transfer (code {p['reference']}) but it was never confirmed, so the room was released. "
                                  "Please check your bank and call the guest.", r["id"], "hotel_bank_transfer", "Bank transfer was not confirmed")
    prop = rs._property(db, org_id, r["property_id"])
    _bank_released_email(db, org_id, prop, r, "we did not receive your bank transfer in time.")
    return True


# ---------------------------------------------------------------- waitlist
def join_waitlist(db, slug: str, body: dict) -> dict:
    prop, org_id, st = _public_property(db, slug)
    ci, co, n, today = _dates(body.get("check_in"), body.get("check_out"), prop)
    ut_id = str(body.get("room_type") or "")
    if not any(str(t["id"]) == ut_id for t in hosp.list_unit_types(db, org_id, prop["id"])):
        raise hosp._bad("Choose a room type.", "room_type")
    guest = rs._clean_guest({"guest_name": body.get("name"), "guest_phone": body.get("phone"), "guest_email": body.get("email")})
    if not guest["guest_phone"] and not guest["guest_email"]:
        raise hosp._bad("Give a phone number or an email so we can tell you.", "phone")
    mine = [w for w in rs._rows(db.table("hotel_waitlist").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
            if w.get("status") == "waiting" and (guest["guest_phone"] and w.get("phone") == guest["guest_phone"] or guest["guest_email"] and w.get("email") == guest["guest_email"])]
    if any(str(w["unit_type_id"]) == ut_id and str(w["check_in"]) == ci.isoformat() and str(w["check_out"]) == co.isoformat() for w in mine):
        return {"joined": True}
    if len(mine) >= WAITLIST_PER_PHONE:
        raise _err(429, "RATE_LIMITED", "You are already on several waiting lists. We will be in touch.")
    db.table("hotel_waitlist").insert({"org_id": org_id, "property_id": str(prop["id"]), "unit_type_id": ut_id, "check_in": ci.isoformat(), "check_out": co.isoformat(),
                                       "guests": hosp._int(body.get("guests", 1), "guests", 1, 50), "name": guest["guest_name"], "phone": guest["guest_phone"], "email": guest["guest_email"],
                                       "status": "waiting", "created_at": rs._now()}).execute()
    return {"joined": True}


def notify_waitlist(db, org_id: str, property_id: Any) -> int:
    """A room may have freed: tell the oldest matching waiting guests, one per room that is free. Never raises."""
    try:
        prop = rs._property(db, org_id, property_id)
        today = rs.today_for(prop)
        base = f"{public_base()}/stay/{prop.get('public_slug')}" if prop.get("public_slug") else None
        left: dict = {}
        sent = 0
        waiting = [w for w in rs._rows(db.table("hotel_waitlist").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()) if w.get("status") == "waiting"]
        waiting.sort(key=lambda w: str(w.get("created_at") or ""))
        for w in waiting:
            ci, co = rs._date(w["check_in"], "x"), rs._date(w["check_out"], "x")
            if ci < today:
                db.table("hotel_waitlist").update({"status": "expired"}).eq("id", w["id"]).execute()
                continue
            key = (str(w["unit_type_id"]), ci, co)
            if key not in left:
                av = rs.availability(db, org_id, prop["id"], ci, co, today=today)
                left[key] = _int(next((t for t in av["types"] if str(t["unit_type_id"]) == str(w["unit_type_id"])), {}).get("available"))
            if left[key] < 1:
                continue
            left[key] -= 1
            link = f"{base}?check_in={ci.isoformat()}&check_out={co.isoformat()}" if base else ""
            mailed = _email(w.get("email"), prop.get("name"), f"A room is free at {prop.get('name')}",
                            [f"Hello {w.get('name')}, a room has become free at {prop.get('name')} for {ci.isoformat()} to {co.isoformat()}.", "Book it before someone else does:", link])
            texted = False
            if w.get("phone"):
                dates = f"{_nice(ci)} to {_nice(co)}"
                texted = _whatsapp(db, org_id, w.get("phone"), f"Hello {_first(w.get('name'))}, a room has become free at {prop.get('name')} for {dates}. Book it before someone else does: {link}",
                                   FREE_TEMPLATE, [_first(w.get("name")), prop.get("name") or "the hotel", dates, link or "the booking page"])
            db.table("hotel_waitlist").update({"status": "notified", "notified_at": rs._now()}).eq("id", w["id"]).execute()
            sent += 1
            mailed = mailed or texted
            if not mailed:
                _tell_manager(db, org_id, f"A room is free for {w.get('name')} ({w.get('phone') or w.get('email')}), who is on the waiting list. Please let them know.", w["id"])
        return sent
    except Exception:
        logger.warning("waitlist notifier failed org=%s", org_id, exc_info=True)
        return 0
