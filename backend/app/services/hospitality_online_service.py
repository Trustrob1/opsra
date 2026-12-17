"""
backend/app/services/hospitality_online_service.py
HOSP-3 - the public booking page for a hotel or shortlet: search, hold, pay (Paystack, the business's own keys), manage, cancel, waitlist.

The flow:  search dates -> pick a room type -> guest details + pay deposit or in full -> the room is HELD (status 'held', hold_expires_at)
           -> Paystack -> paid = 'confirmed' and a receipt on the folio; not paid in time = the hold is released (sweep) -> the waitlist is told.
The guest's private link holds a random token; only its sha256 is stored. Every public response is built here from a short list of
fields: never a room number, staff, ID or internal id. Money is kobo.
"""
from __future__ import annotations

import hashlib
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
RESERVED = {"manage", "api", "admin", "new", "demo", "test"}
MAX_STAY = 30
MAX_AHEAD_DAYS = 540
WAITLIST_PER_PHONE = 5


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


def _hash(token: str) -> str:
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


def public_base() -> str:
    from app.services import booking_service as bk
    return bk.public_base()


# ---------------------------------------------------------------- staff: the Online booking switch
def _secret(db, org_id: str) -> str:
    from app.services import booking_deposit_service as dep
    return dep._secret(db, org_id)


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
            "waiting": len([w for w in rs._rows(db.table("hotel_waitlist").select("id, status").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()) if w.get("status") == "waiting"])}


def update_online(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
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
    if body.get("enabled") is not None:
        enabled = bool(body["enabled"])
        slug = patch.get("public_slug") or prop.get("public_slug")
        if enabled:
            if not slug:
                raise hosp._bad("Choose a web address first.", "slug")
            if not _secret(db, org_id):
                raise hosp._bad("Connect your Paystack keys first (Integrations, Paystack storefront), so guests can pay.", "enabled")
            if not [u for u in hosp.list_unit_types(db, org_id, prop["id"])]:
                raise hosp._bad("Add at least one room type with rooms first.", "enabled")
        patch["online_booking_enabled"] = enabled
    if patch:
        patch["updated_at"] = rs._now()
        db.table("properties").update(patch).eq("org_id", org_id).eq("id", str(prop["id"])).execute()
    if body.get("hold_minutes") is not None:
        mins = hosp._int(body["hold_minutes"], "hold_minutes", 10, 1440)
        hosp.ensure_settings(db, org_id, prop["id"])
        db.table("hospitality_settings").update({"online_hold_minutes": mins, "updated_at": rs._now()}).eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()
    return get_online(db, org_id, property_id)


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
            "available": ok, "few_left": ok and ready <= 2, "per_night_kobo": _int(t.get("avg_rate_kobo")), "total_kobo": _int(t.get("total_kobo")),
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
    pay_kind = body.get("pay") or "deposit"
    if pay_kind not in ("deposit", "full"):
        raise hosp._bad("Choose to pay the deposit or the full amount.", "pay")
    guest = rs._clean_guest({"guest_name": body.get("name"), "guest_phone": body.get("phone"), "guest_email": body.get("email")})
    if not guest["guest_phone"]:
        raise hosp._bad("Enter a phone number we can reach you on.", "phone")
    if not guest["guest_email"]:
        raise hosp._bad("Enter your email address so we can send your confirmation.", "email")
    if not _secret(db, org_id):
        raise _err(422, "PAYMENT_UNAVAILABLE", "Online payment is not available right now. Please contact the property.")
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
    mins = max(10, min(_int(st.get("online_hold_minutes")) or 30, 1440))
    expires = _now() + timedelta(minutes=mins)
    total = _int(r.get("total_kobo"))
    amount = total if pay_kind == "full" else min(total, _int(r.get("deposit_due_kobo")) or (total + 1) // 2)
    try:
        db.table("reservations").update({"status": "held", "hold_expires_at": _iso(expires), "online_token_hash": _hash(token), "online_source": _source(body.get("src")), "updated_at": rs._now()}) \
            .eq("org_id", org_id).eq("id", r["id"]).execute()
        ref = f"hotel_{uuid.uuid4().hex[:20]}"
        pay_url = _init_paystack(db, org_id, r, pay_kind, amount, ref, f"{public_base()}/stay/manage/{token}?paid=1")
        db.table("hotel_online_payments").insert({"org_id": org_id, "property_id": str(prop["id"]), "reservation_id": r["id"], "kind": pay_kind, "reference": ref,
                                                  "amount_kobo": amount, "status": "pending", "pay_url": pay_url, "hold_expires_at": _iso(expires),
                                                  "created_at": rs._now(), "updated_at": rs._now()}).execute()
    except Exception:
        _take_back(db, org_id, r["id"])
        raise
    rs._event(db, org_id, r["id"], "online_hold", None, {"pay": pay_kind, "amount_kobo": amount})
    return {"token": token, "pay_url": pay_url, "hold_expires_at": _iso(expires), "amount_kobo": amount, "total_kobo": total, "pay": pay_kind}


# ---------------------------------------------------------------- pay: verify and settle
def _by_token(db, token: str) -> tuple:
    rows = rs._rows(db.table("reservations").select("*").eq("online_token_hash", _hash(token)).limit(1).execute()) if token and 16 <= len(str(token)) <= 80 else []
    if not rows:
        raise _err(404, "NOT_FOUND", "We couldn't find this booking.")
    return rows[0], str(rows[0]["org_id"])


def _payment(db, org_id: str, rid: str) -> Optional[dict]:
    rows = rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("reservation_id", str(rid)).execute())
    rows.sort(key=lambda p: str(p.get("created_at") or ""), reverse=True)
    return rows[0] if rows else None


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


def _tell_manager(db, org_id: str, text: str, ref_id: Any = None) -> None:
    try:
        from app.services import demo_service as ds
        mgr = ds._get_manager_id(db, org_id)
        if mgr:
            ds._insert_notification(db, org_id, mgr, "hotel_online_refund", "Online booking needs your attention", text, ref_id)
    except Exception as exc:
        logger.warning("hotel notify failed: %s", exc)


def settle(db, org_id: str, p: dict) -> bool:
    """pending -> paid exactly once, then confirm the booking and put the money on the folio. False if it was already settled."""
    now = rs._now()
    got = rs._rows(db.table("hotel_online_payments").update({"status": "paid", "paid_at": now, "updated_at": now}).eq("id", p["id"]).eq("org_id", org_id).eq("status", "pending").execute())
    if not got:
        return False
    r = rs._reservation(db, org_id, p["reservation_id"])
    if r.get("status") != "held":
        db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": now}).eq("id", p["id"]).execute()
        _tell_manager(db, org_id, f"A payment of {folio._money(_int(p['amount_kobo']))} arrived for {r.get('guest_name')} after the booking was released. Please refund it.", r["id"])
        return True
    db.table("reservations").update({"status": "confirmed", "hold_expires_at": None, "updated_at": now}).eq("org_id", org_id).eq("id", r["id"]).execute()
    try:
        folio.record_payment(db, org_id, None, r["id"], _int(p["amount_kobo"]), "other", reference=p.get("reference"), note=f"Online payment (Paystack), room {r.get('check_in')} to {r.get('check_out')}")
    except Exception:
        logger.error("online booking: money could not be put on the folio res=%s", r["id"], exc_info=True)
        _tell_manager(db, org_id, f"An online payment for {r.get('guest_name')} was taken but could not be recorded on the bill. Please add it by hand.", r["id"])
    rs._event(db, org_id, r["id"], "online_paid", None, {"amount_kobo": _int(p["amount_kobo"]), "kind": p.get("kind")})
    _confirmation_email(db, org_id, r)
    _confirmation_whatsapp(db, org_id, r)
    return True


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
        _email(r.get("guest_email"), prop.get("name"), f"Your booking at {prop.get('name')} is confirmed", text.split("\n") + ["", "You can see or cancel your booking from the link on the page you paid on."])
    except Exception:
        logger.warning("online booking: confirmation email failed", exc_info=True)


def verify(db, token: str) -> dict:
    r, org_id = _by_token(db, token)
    p = _payment(db, org_id, r["id"])
    if p and p["status"] == "pending" and _paystack_paid(db, org_id, p):
        settle(db, org_id, p)
    elif p and p["status"] == "expired" and _paystack_paid(db, org_id, p):      # paid after the hold ran out and the room was released
        now = rs._now()
        if rs._rows(db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": now}).eq("id", p["id"]).eq("status", "expired").execute()):
            _tell_manager(db, org_id, f"A payment of {folio._money(_int(p['amount_kobo']))} arrived for {r.get('guest_name')} after the booking was released. Please refund it.", r["id"])
    return view(db, token)


# ---------------------------------------------------------------- the guest's own page
def _before_cutoff(prop: dict, st: dict, r: dict, now: Optional[datetime] = None) -> bool:
    ci = rs._date(r["check_in"], "check_in")
    hh, mm = [int(x) for x in str(st.get("check_in_time") or "14:00").split(":")]
    arrival = datetime.combine(ci, datetime.min.time()).replace(hour=hh, minute=mm)
    return (arrival - rs._local_now(prop)).total_seconds() / 3600 >= _int(st.get("cancel_cutoff_hours"))


def view(db, token: str) -> dict:
    r, org_id = _by_token(db, token)
    prop = rs._property(db, org_id, r["property_id"])
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    ut = next((t for t in hosp.list_unit_types(db, org_id, r["property_id"]) if str(t["id"]) == str(r.get("unit_type_id"))), {})
    f = folio._view(db, org_id, r)
    p = _payment(db, org_id, r["id"])
    status = r.get("status")
    live = status in ("held", "confirmed")
    return {"status": status, "guest_name": r.get("guest_name"), "property": {"name": prop.get("name"), "address": prop.get("address"), "phone": prop.get("phone"), "slug": prop.get("public_slug")},
            "room_type": ut.get("name"), "check_in": r["check_in"], "check_out": r["check_out"], "nights": r.get("nights"), "adults": r.get("adults"), "children": r.get("children"),
            "check_in_time": st["check_in_time"], "check_out_time": st["check_out_time"],
            "total_kobo": f["charges_kobo"], "paid_kobo": f["net_paid_kobo"], "balance_kobo": max(0, f["balance_kobo"]),
            "payment": {"status": p["status"], "amount_kobo": p["amount_kobo"], "pay_url": p.get("pay_url") if p["status"] == "pending" else None,
                        "hold_expires_at": p.get("hold_expires_at") if p["status"] == "pending" else None} if p else None,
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


def cancel(db, token: str) -> dict:
    r, org_id = _by_token(db, token)
    prop = rs._property(db, org_id, r["property_id"])
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    if r.get("status") not in ("held", "confirmed"):
        raise _err(409, "NOT_CANCELLABLE", "This booking can't be cancelled.")
    if rs._date(r["check_in"], "x") < rs.today_for(prop):
        raise _err(409, "NOT_CANCELLABLE", "This booking has already started.")
    p = _payment(db, org_id, r["id"])
    f = folio._view(db, org_id, r)
    refund = _refund_amount(st, f, r, _before_cutoff(prop, st, r))
    outcome = "none"
    if refund > 0:
        if p and p.get("status") == "paid" and _paystack_refund(db, org_id, p["reference"], refund):
            try:
                folio.refund(db, org_id, None, r["id"], refund, "other", "Cancelled online by the guest (Paystack refund)")
            except Exception:
                logger.warning("online cancel: refund not recorded on folio res=%s", r["id"], exc_info=True)
            db.table("hotel_online_payments").update({"status": "refunded", "refunded_kobo": refund, "updated_at": rs._now()}).eq("id", p["id"]).execute()
            outcome = "refunded"
        else:
            if p:
                db.table("hotel_online_payments").update({"status": "refund_due", "updated_at": rs._now()}).eq("id", p["id"]).execute()
            _tell_manager(db, org_id, f"{r.get('guest_name')} cancelled an online booking. Refund {folio._money(refund)} by hand.", r["id"])
            outcome = "refund_due"
    elif p and p.get("status") == "pending":
        db.table("hotel_online_payments").update({"status": "cancelled", "updated_at": rs._now()}).eq("id", p["id"]).execute()
    rs.cancel(db, org_id, None, r["id"], "Cancelled online by the guest")
    try:
        money = ("Your refund of " + folio._money(refund) + (" is on its way." if outcome == "refunded" else " will be sent to you by the hotel.")) if outcome in ("refunded", "refund_due") else "No refund is due under the cancellation policy."
        _whatsapp(db, org_id, r.get("guest_phone"), f"Hello {_first(r.get('guest_name'))}, your booking at {prop.get('name')} for {_nice(r['check_in'])} is cancelled. {money}",
                  CANCEL_TEMPLATE, [_first(r.get("guest_name")), prop.get("name") or "the hotel", _nice(r["check_in"]), money])
    except Exception:
        logger.warning("online cancel: whatsapp failed", exc_info=True)
    return {"cancelled": True, "refund": outcome, "refund_kobo": refund if outcome in ("refunded", "refund_due") else 0}


# ---------------------------------------------------------------- the sweep: expire holds, settle late payments, tell the waitlist
def sweep(db, limit: int = 100) -> dict:
    out = {"settled": 0, "expired": 0, "notified": 0}
    now = _now()
    props = set()
    for p in rs._rows(db.table("hotel_online_payments").select("*").eq("status", "pending").limit(limit).execute()):
        try:
            org_id = str(p["org_id"])
            if _paystack_paid(db, org_id, p):
                if settle(db, org_id, p):
                    out["settled"] += 1
                continue
            exp = _when(p.get("hold_expires_at"))
            if not exp or exp > now:
                continue
            got = rs._rows(db.table("hotel_online_payments").update({"status": "expired", "updated_at": rs._now()}).eq("id", p["id"]).eq("status", "pending").execute())
            if not got:
                continue
            r = rs._reservation(db, org_id, p["reservation_id"])
            if r.get("status") == "held":
                db.table("reservations").update({"status": "cancelled", "cancelled_at": rs._now(), "cancel_reason": "Online payment not completed in time", "hold_expires_at": None, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", r["id"]).execute()
                rs._event(db, org_id, r["id"], "hold_expired", None, {})
            props.add((org_id, str(p["property_id"])))
            out["expired"] += 1
        except Exception:
            logger.warning("hotel sweep item failed id=%s", p.get("id"), exc_info=True)
    for org_id, pid in props:
        out["notified"] += notify_waitlist(db, org_id, pid)
    return out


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
