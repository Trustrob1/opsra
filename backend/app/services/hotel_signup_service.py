"""
app/services/hotel_signup_service.py
------------------------------------
HOTEL-SIGNUP-1 - public hotel sign-up (page /start/hotel), Opsra approval, and the free trial.

  1. start()   - hotel name, owner name, email, WhatsApp number, plan, terms. A 6-digit code is emailed. Nothing is created.
  2. verify()  - code + password. The hotel (vertical hospitality, plans enforced, approval_status 'pending') and the owner login
                 are created, with the chosen hotel plan (source 'free', no end date) so set-up screens work. While pending, no
                 live records can be made (hotel_approval_service).
  3. approve() - Superadmin. Daily work opens and the free trial starts (source 'trial', length from Superadmin, no grace days).
                 When it ends unpaid the hotel is read-only until the owner pays in Billing.

Sign-up is CLOSED until opened in Superadmin. Same safety as the other public sign-ups: honeypot, rate limits per IP, email and
phone, code stored hashed (15 minutes, 5 tries), same reply for an email that already has a login.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import builder_signup_service as bss
from app.services import hotel_consultant_service as consultants
from app.services import hotel_partner_service as partners
from app.services import org_provision_service as prov
from app.services.wa_signup_service import (
    CODE_MINUTES, MAX_ATTEMPTS, PER_EMAIL_HOUR, PER_IP_HOUR, PER_PHONE_HOUR, SignupError, _clean, _iso, _now, _one,
)

logger = logging.getLogger(__name__)

PLAN_KEYS = ("hotel_starter", "hotel_operations", "hotel_complete")
DEFAULTS = {"is_open": False, "trial_days": 14, "daily_cap": 20}
_LIMITS = (("trial_days", 1, 90, "Free trial length"), ("daily_cap", 0, 1000, "Sign-ups per day"))


def _code_hash(request_id: str, code: str) -> str:
    return hashlib.sha256(f"hotel-signup:{request_id}:{code}".encode("utf-8")).hexdigest()


# -- settings (Superadmin) -------------------------------------------------------------------------------------------
def get_settings(db: Any) -> dict:
    try:
        row = _one((db.table("hotel_signup_settings").select("*").eq("id", 1).limit(1).execute()).data) or {}
    except Exception as exc:
        logger.warning("hotel_signup: settings unreadable: %s", exc)
        row = {}
    return {k: (row.get(k) if row.get(k) is not None else v) for k, v in DEFAULTS.items()} | {"is_open": row.get("is_open") is True}


def save_settings(db: Any, data: dict) -> dict:
    clean = {}
    for key, lo, hi, label in _LIMITS:
        if data.get(key) is not None:
            try:
                v = int(data[key])
            except (TypeError, ValueError):
                raise SignupError(f"{label} must be a whole number.")
            if not lo <= v <= hi:
                raise SignupError(f"{label} must be between {lo} and {hi}.")
            clean[key] = v
    if data.get("is_open") is not None:
        clean["is_open"] = data["is_open"] is True
    if clean:
        clean["updated_at"] = _iso()
        db.table("hotel_signup_settings").upsert({"id": 1, **clean}, on_conflict="id").execute()
    return get_settings(db)


def plans(db: Any) -> list:
    """The three hotel plans as priced in Superadmin."""
    try:
        from app.services import account_entitlement_service as acc
        tiers = acc.plan_config(db)["tiers"]
    except Exception as exc:
        logger.warning("hotel_signup: plan prices unavailable: %s", exc)
        tiers = {}
    out = []
    for key in PLAN_KEYS:
        d = tiers.get(key) or {}
        out.append({"key": key, "label": d.get("label") or key.split("_")[1].title(), "monthly_ngn": int(d.get("monthly_ngn") or 0),
                    "caps": d.get("caps") or {}})
    return out


def info(db: Any) -> dict:
    s = get_settings(db)
    return {"open": s["is_open"], "trial_days": s["trial_days"], "plans": plans(db), "annual_months": _annual_months(db)}


def _annual_months(db: Any) -> int:
    """Months paid for a year, as billing charges it (10 = 2 months free). 0 hides the yearly price."""
    try:
        from app.services import account_entitlement_service as acc
        return int(acc.plan_config(db)["billing"].get("annual_months") or 0)
    except Exception as exc:
        logger.warning("hotel_signup: yearly price unavailable: %s", exc)
        return 0


# -- step 1 ------------------------------------------------------------------------------------------------------------
def _count_since(db: Any, column: str, value: str, since: datetime) -> int:
    return len(db.table("hotel_signup_requests").select("id").eq(column, value).gte("created_at", _iso(since)).execute().data or [])


def _send_email(email: str, subject: str, text: str) -> bool:
    api_key = os.environ.get("RESEND_API_KEY", "")
    if not api_key or not email:
        return False
    try:
        import resend
        resend.api_key = api_key
        resend.Emails.send({"from": os.environ.get("RESEND_FROM_EMAIL", "reports@opsra.io"), "to": [email],
                            "subject": subject, "text": text})
        return True
    except Exception:
        logger.exception("[HOTEL-SIGNUP-1] email failed")
        return False


def _send_code_email(email: str, first_name: str, code: str) -> bool:
    return _send_email(email, f"Your Opsra sign-up code: {code}",
                       f"Hi {first_name},\n\nYour code to create your Opsra hotel account is {code}.\n"
                       f"It works for {CODE_MINUTES} minutes.\n\nIf you didn't ask for this, you can ignore this email.")


def _send_have_account_email(email: str, first_name: str) -> bool:
    """HOTEL-SIGNUP-1a: only the inbox owner learns there is already a login; the page says the same thing either way."""
    return _send_email(email, "You already have an Opsra account",
                       f"Hi {first_name},\n\nSomeone, probably you, tried to set up a hotel on Opsra with this email. It already has an account, "
                       "so no code was sent.\n\nSign in: https://opsra.com.ng\nForgot your password? Use the link on the sign-in page.\n"
                       "To set up a separate hotel, sign up again with a different email.\n\nIf this wasn't you, you can ignore this email.")


def start(db: Any, payload: dict, ip: str, now: Optional[datetime] = None) -> dict:
    """Returns {"request_id", "email_hint"}."""
    now = now or _now()
    payload = payload or {}
    if payload.get("website"):                              # honeypot
        return {"request_id": str(uuid.uuid4()), "email_hint": "***"}
    data = _clean(payload)
    plan_key = str(payload.get("plan") or "")
    if plan_key not in PLAN_KEYS:
        raise SignupError("Please choose a plan.")
    extra = _partner_fields(db, payload)
    settings = get_settings(db)
    if not settings["is_open"]:
        raise SignupError("Sign-ups are not open yet.", 403, "SIGNUP_CLOSED")
    ip_hash = bss.hash_ip(ip or "unknown")
    hour = now - timedelta(hours=1)
    if (_count_since(db, "ip_hash", ip_hash, hour) >= PER_IP_HOUR or _count_since(db, "email", data["email"], hour) >= PER_EMAIL_HOUR
            or _count_since(db, "phone_number", data["phone"], hour) >= PER_PHONE_HOUR):
        raise SignupError("Too many attempts. Please try again in an hour.", 429, "RATE_LIMITED")
    today = len(db.table("hotel_signup_requests").select("id").eq("status", "verified")
                .gte("verified_at", _iso(now - timedelta(hours=24))).execute().data or [])
    if today >= settings["daily_cap"]:
        raise SignupError("We're at capacity for new sign-ups today. Please try again tomorrow.", 403, "SIGNUP_CLOSED")

    request_id = str(uuid.uuid4())
    row = {"id": request_id, "business_name": data["business_name"], "full_name": data["full_name"], "email": data["email"],
           "phone_number": data["phone"], "plan_key": plan_key, "ip_hash": ip_hash, "attempts": 0,
           "expires_at": _iso(now + timedelta(minutes=CODE_MINUTES)), "created_at": _iso(now), **extra}
    hint = bss.mask_email(data["email"])
    try:
        taken = prov.auth_email_exists(data["email"])
    except prov.ProvisionError as exc:
        raise SignupError(str(exc), 503, "SERVICE_UNAVAILABLE")
    if taken:                                               # same reply, no code: nothing is revealed on the page
        if not _send_have_account_email(data["email"], data["full_name"].split(" ")[0]):
            raise SignupError("We couldn't send your code right now. Please try again in a few minutes.", 503, "SERVICE_UNAVAILABLE")
        db.table("hotel_signup_requests").insert({**row, "code_hash": "-", "status": "blocked"}).execute()
        return {"request_id": request_id, "email_hint": hint}
    code = f"{secrets.randbelow(1_000_000):06d}"
    if not _send_code_email(data["email"], data["full_name"].split(" ")[0], code):
        raise SignupError("We couldn't send your code right now. Please try again in a few minutes.", 503, "SERVICE_UNAVAILABLE")
    db.table("hotel_signup_requests").insert({**row, "code_hash": _code_hash(request_id, code), "status": "pending"}).execute()
    return {"request_id": request_id, "email_hint": hint}


def _partner_fields(db: Any, payload: dict) -> dict:
    """PARTNER-SIGNUP-1/4: the partner code, if any, and how the hotel wants to be set up. Anyone may ask for a consultant."""
    out = {}
    if str(payload.get("partner_code") or "").strip():
        partner = partners.find(db, payload.get("partner_code"))
        if not partner:
            raise SignupError("That partner code isn't valid. Check it, or remove it to continue.")
        out = {"partner_id": partner["id"], "setup_choice": "self"}
    if payload.get("setup_choice") == "consultant":
        mode, area = str(payload.get("setup_mode") or ""), str(payload.get("area") or "").strip()
        if len(area) < 2:
            raise SignupError("Enter the town or area of the property, so we can find a consultant near you.")
        if mode not in ("remote", "onsite", "either"):
            raise SignupError("Choose how the consultant should help.")
        if payload.get("share_consent") is not True:
            raise SignupError("Tick the box to share your details with a consultant.")
        out.update(setup_choice="consultant", setup_mode=mode, area=area[:80], share_consent=True)
    return out


# -- step 2 ------------------------------------------------------------------------------------------------------------
def verify(db: Any, request_id: str, code: str, password: str, now: Optional[datetime] = None) -> dict:
    """Creates the hotel, waiting for approval. Returns {"email", "org_id"}."""
    now = now or _now()
    code = re.sub(r"\D", "", str(code or ""))
    password = str(password or "")
    bad = SignupError("That code isn't right. Check the email and try again.")
    if len(code) != 6 or not request_id:
        raise bad
    if len(password) < 8 or len(password) > 72:
        raise SignupError("Choose a password of 8 to 72 characters.")
    req = _one((db.table("hotel_signup_requests").select("*").eq("id", str(request_id)).limit(1).execute()).data)
    expired = SignupError("This code has expired. Please start again.")
    if not req or req.get("status") != "pending":
        raise expired
    exp = bss._parse(req.get("expires_at"))
    if not exp or exp < now:
        raise expired
    attempts = int(req.get("attempts") or 0) + 1
    if not hmac.compare_digest(_code_hash(req["id"], code), req.get("code_hash") or ""):
        update = {"attempts": attempts}
        if attempts >= MAX_ATTEMPTS:
            update["status"] = "blocked"
        db.table("hotel_signup_requests").update(update).eq("id", req["id"]).execute()
        if attempts >= MAX_ATTEMPTS:
            raise SignupError("Too many wrong codes. Please start again.")
        raise bad
    claim = db.table("hotel_signup_requests").update({"status": "verified", "verified_at": _iso(now), "attempts": attempts}) \
        .eq("id", req["id"]).eq("status", "pending").execute()
    if not claim.data:
        raise expired
    org_extra = {"vertical": "hospitality", "approval_status": "pending"}
    if req.get("partner_id"):                               # PARTNER-SIGNUP-1
        org_extra.update(partner_id=req["partner_id"], partner_discount_pct=partners.terms(db)["partner_discount_pct"])
    try:
        made = prov.provision_wa_org(db, business_name=req["business_name"], owner_name=req["full_name"], email=req["email"],
                                     password=password, whatsapp=req["phone_number"], product_mode="full",
                                     org_extra=org_extra)
    except prov.ProvisionError as exc:
        db.table("hotel_signup_requests").update({"status": "blocked"}).eq("id", req["id"]).execute()
        raise SignupError(str(exc), exc.status_code, exc.code)
    org_id = made["org_id"]
    try:
        db.table("hotel_signup_requests").update({"org_id": org_id}).eq("id", req["id"]).execute()
    except Exception as exc:
        logger.warning("hotel_signup: request not linked org=%s: %s", org_id, exc)
    _start_setup_plan(db, org_id, req["plan_key"], now)
    _tell_platform(db, org_id, req)
    return {"email": req["email"], "org_id": org_id}


def _start_setup_plan(db: Any, org_id: str, key: str, now: datetime) -> None:
    """The chosen plan, free with no end date, so set-up screens open. approve() turns it into the dated trial."""
    try:
        db.table("org_plans").insert({"org_id": org_id, "kind": "tier", "key": key, "status": "active", "source": "free", "price_ngn": 0,
                                      "paid_until": None, "config": {}, "created_at": _iso(now), "updated_at": _iso(now)}).execute()
        from app.services import account_entitlement_service as acc
        acc._log_event(db, org_id, "system", "hotel_setup_plan_started", {"key": key})
    except Exception as exc:
        logger.error("hotel_signup: set-up plan not started org=%s: %s", org_id, exc)


def _tell_platform(db: Any, org_id: str, req: dict) -> None:
    try:
        from app.services import platform_guard as pg
        pid = pg.platform_id(db)
        if not pid:
            return
        for u in db.table("users").select("id, roles(template)").eq("org_id", pid).execute().data or []:
            roles = u.get("roles") if isinstance(u.get("roles"), dict) else {}
            if (roles.get("template") or "") not in ("owner", "ops_manager"):
                continue
            db.table("notifications").insert({
                "org_id": pid, "user_id": u["id"], "title": f"Hotel waiting for approval: {req['business_name']}",
                "body": f"{req['full_name']}, {req['phone_number']}. Approve it in Superadmin > Hotel sign-ups."[:1000],
                "type": "hotel_signup", "resource_type": "organisation", "resource_id": org_id, "is_read": False, "created_at": _iso(),
            }).execute()
    except Exception as exc:
        logger.warning("hotel_signup: platform notification failed org=%s: %s", org_id, exc)


# -- approval ----------------------------------------------------------------------------------------------------------
def waiting(db: Any) -> list:
    orgs = db.table("organisations").select("id, name, created_at").eq("approval_status", "pending").execute().data or []
    out = []
    for o in sorted(orgs, key=lambda r: str(r.get("created_at") or "")):
        org_id = o["id"]
        req = _one((db.table("hotel_signup_requests").select("*").eq("org_id", org_id).limit(1).execute()).data) or {}
        setup = {}
        for label, table in (("properties", "properties"), ("rooms", "units"), ("menu_items", "menu_items"),
                             ("stock_items", "products"), ("staff", "users")):
            try:
                setup[label] = len(db.table(table).select("id").eq("org_id", org_id).execute().data or [])
            except Exception as exc:
                logger.warning("hotel_signup: count %s failed org=%s: %s", table, org_id, exc)
                setup[label] = None
        out.append({"org_id": org_id, "name": o.get("name"), "signed_up_at": o.get("created_at"), "owner": req.get("full_name"),
                    "email": req.get("email"), "phone": req.get("phone_number"), "plan_key": req.get("plan_key"), "setup": setup,
                    "partner_id": req.get("partner_id"), "setup_choice": req.get("setup_choice"), "setup_mode": req.get("setup_mode"),
                    "area": req.get("area"), "consultant_id": req.get("consultant_id"),
                    "setup_status": req.get("setup_status") or "not_connected"})
    found = partners.names(db, [h["partner_id"] for h in out])
    for h in out:
        h["partner"] = found.get(str(h.pop("partner_id") or ""))
    return out


def approve(db: Any, org_id: str, now: Optional[datetime] = None) -> dict:
    """Opens daily work and starts the free trial. Returns {"org_id", "trial_days", "trial_ends"}."""
    now = now or _now()
    days = get_settings(db)["trial_days"]
    org = _one((db.table("organisations").select("id, name, approval_status").eq("id", str(org_id)).limit(1).execute()).data)
    if not org or org.get("approval_status") != "pending":
        raise SignupError("That hotel isn't waiting for approval.", 404, "NOT_FOUND")
    # PARTNER-SIGNUP-2: with a consultant still at work, the trial can start as late as SETUP_WAIT_DAYS from now.
    held = consultants.waiting_for_setup(consultants._request(db, str(org_id)))
    ends = _iso(now + timedelta(days=days + (consultants.SETUP_WAIT_DAYS if held else 0)))
    # The trial is written first: if it fails the hotel stays waiting and Approve can be pressed again.
    row = _one((db.table("org_plans").select("id, source").eq("org_id", str(org_id)).eq("kind", "tier")
                .neq("status", "cancelled").limit(1).execute()).data)
    if not row:
        req = _one((db.table("hotel_signup_requests").select("plan_key").eq("org_id", str(org_id)).limit(1).execute()).data) or {}
        _start_setup_plan(db, str(org_id), req.get("plan_key") or PLAN_KEYS[0], now)
        row = _one((db.table("org_plans").select("id, source").eq("org_id", str(org_id)).eq("kind", "tier")
                    .neq("status", "cancelled").limit(1).execute()).data)
        if not row:
            raise SignupError("The plan could not be started. Please try again.", 503, "SERVICE_UNAVAILABLE")
    if row.get("source") in ("free", "trial"):       # never replace a plan that staff or a payment put there
        db.table("org_plans").update({"status": "active", "source": "trial", "paid_until": ends, "grace_until": ends,
                                      "updated_at": _iso(now)}).eq("id", row["id"]).eq("org_id", str(org_id)).execute()
    claimed = db.table("organisations").update({"approval_status": "approved", "approved_at": _iso(now), "is_live": True,
                                                "went_live_at": _iso(now), "onboarding_completed_at": _iso(now)}) \
        .eq("id", str(org_id)).eq("approval_status", "pending").execute()
    if not claimed.data:
        raise SignupError("That hotel isn't waiting for approval.", 404, "NOT_FOUND")
    try:
        from app.services import account_entitlement_service as acc
        acc._log_event(db, str(org_id), "staff", "hotel_approved", {"trial_days": days, "trial_ends": ends})
    except Exception:
        pass
    _tell_owner(db, str(org_id), org.get("name"), days, held)
    return {"org_id": str(org_id), "trial_days": days, "trial_ends": ends}


def _tell_owner(db: Any, org_id: str, name: Any, days: int, held: bool = False) -> None:
    title = "Your hotel is approved"
    started = (f"Your {days}-day free trial starts when your setup is done, or in {consultants.SETUP_WAIT_DAYS} days at the latest."
               if held else f"Your {days}-day free trial has started.")
    text = f"{name} is approved. Bookings, sales and stock are now open. {started}"
    try:
        for u in db.table("users").select("id, email, roles(template)").eq("org_id", org_id).execute().data or []:
            roles = u.get("roles") if isinstance(u.get("roles"), dict) else {}
            if (roles.get("template") or "") != "owner":
                continue
            db.table("notifications").insert({"org_id": org_id, "user_id": u["id"], "title": title, "body": text, "type": "hotel_signup",
                                              "resource_type": "organisation", "resource_id": org_id, "is_read": False,
                                              "created_at": _iso()}).execute()
            _send_email(u.get("email"), title, f"{text}\n\nSign in: https://opsra.com.ng")
    except Exception as exc:
        logger.warning("hotel_signup: owner not told org=%s: %s", org_id, exc)


def status(db: Any, org_id: str, now: Optional[datetime] = None) -> dict:
    """For the banner in the hotel's own screens."""
    now = now or _now()
    org = _one((db.table("organisations").select("approval_status").eq("id", org_id).limit(1).execute()).data) or {}
    if org.get("approval_status") == "pending":
        return {"approval": "pending", "trial_days": get_settings(db)["trial_days"], "trial": None}
    row = _one((db.table("org_plans").select("source, paid_until, key").eq("org_id", org_id).eq("kind", "tier")
                .neq("status", "cancelled").limit(1).execute()).data) or {}
    trial = None
    ends = bss._parse(row.get("paid_until")) if row.get("source") == "trial" else None
    if ends:
        left = (ends - now).total_seconds()
        days_left = max(int(-(-left // 86400)), 0)
        trial = {"ends": row.get("paid_until"), "ended": left <= 0, "days_left": days_left, "plan_key": row.get("key")}
        length = get_settings(db)["trial_days"]
        if days_left > length and consultants.waiting_for_setup(consultants._request(db, org_id)):
            trial.update(waiting_setup=True, days_left=length, starts_in=days_left - length)
    return {"approval": "approved", "trial_days": None, "trial": trial}
