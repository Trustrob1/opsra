"""
app/routers/webhooks.py
Webhook handlers — Technical Spec Section 5.8 and 6.1.

Routes:
  GET  /webhooks/meta/verify         — Meta hub.challenge verification
  POST /webhooks/meta/lead-ads       — Meta Lead Ads handler (Section 6.1)
  POST /webhooks/meta/whatsapp       — WhatsApp inbound stub (Phase 3A)

Security:
  - X-Hub-Signature-256 verified on every incoming POST — Section 6
  - org_id derived from page_id → organisations.meta_page_id (never from body)
  - Graph API fetch uses the org's own access token
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
from typing import Optional

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from app.utils.phone import normalize_phone
from app.services.customer_inbound_service import (
    handle_lead_post_handoff_inbound,
)
from app.config import settings
from app.database import get_supabase
from app.models.common import ErrorCode
from app.models.leads import LeadSource, LeadCreate
from app.services import lead_service
from app.services import triage_service
from app.services import customer_inbound_service
from app.services.subscription_service import (
    process_paystack_webhook,
    process_flutterwave_webhook,
)
from app.services.whatsapp_service import (
    send_qualification_question,
    send_qualification_handoff_message,
    send_recommendation_message,
    send_outbound_image_url,
    send_pillow_upsell_prompt,
    send_pillow_recommendation_message,
    send_pillow_not_found_message,
    send_post_qual_cta,
)
from app.services.ai_service import (
    generate_qualification_summary,
    generate_product_recommendation,
    generate_pillow_recommendation,
)
from app.services import shopify_service
from app.services.returning_menu_service import (   # RETURN-MENU-1
    is_menu_request as _rm_is_menu_request, section_for as _rm_section_for, show as _rm_show,
)
from app.utils.opt_out import handle_opt_keywords
from app.services.monitoring_service import log_system_error


load_dotenv()  # Pattern 29 — required for os.getenv() in service files

router = APIRouter()
logger = logging.getLogger(__name__)

# SOCIAL-OFF-1: Opsra is WhatsApp-only for now. Instagram and Messenger DMs are acknowledged to
# Meta (so it stops retrying) but are not turned into leads or messages. Set True to restore.
SOCIAL_DM_INTAKE_ENABLED = False

GRAPH_API_BASE = "https://graph.facebook.com/v18.0"


def _parse_and_strip_ref_tag(text: str) -> tuple[str, dict]:
    """
    Extracts [ref:source·campaign·ad] from inbound message text.
    Returns (clean_text, attribution_dict).
    S14: never raises — returns original text and empty dict on any failure.
    """
    try:
        pattern = r'\[ref:([^\]]+)\]'
        match = re.search(pattern, text or '')
        if not match:
            return (text or '', {})
        ref_value = match.group(1)
        clean     = re.sub(pattern, '', text).strip()
        parts     = ref_value.split('\u00b7')
        attr = {}
        if len(parts) >= 1 and parts[0]: attr['utm_source']   = parts[0]
        if len(parts) >= 2 and parts[1]: attr['utm_campaign'] = parts[1]
        if len(parts) >= 3 and parts[2]: attr['utm_ad']       = parts[2]
        return (clean, attr)
    except Exception as exc:
        logger.warning('_parse_and_strip_ref_tag failed: %s', exc)
        return (text or '', {})

# ---------------------------------------------------------------------------
# SA-2A — webhook_request_log helper
# S14: never raises. DB write failure must not affect response code.
# ---------------------------------------------------------------------------
# OUTAGE-FIX 3 Oct 2026: Celery .delay() is a blocking network call (Upstash Redis over TLS).
# Called directly inside an async handler it froze the whole event loop whenever Redis was slow,
# so login and /health stopped answering and Render restarted the worker. Run it in a thread
# with a hard time limit; if Redis cannot be reached in time, answer 503 so Meta retries later.
_ENQUEUE_TIMEOUT_S = 5.0


async def _enqueue_webhook(task, payload: dict) -> None:
    import asyncio
    from starlette.concurrency import run_in_threadpool
    try:
        await asyncio.wait_for(run_in_threadpool(task.delay, payload), timeout=_ENQUEUE_TIMEOUT_S)
    except Exception as exc:
        logger.error("webhook enqueue failed (%s): %s", getattr(task, "name", task), exc)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Queue unavailable")



def _log_webhook(
    db,
    *,
    route: str,
    org_id: Optional[str] = None,
    topic: Optional[str] = None,
    response_status: int,
    processing_ms: Optional[int] = None,
    error_message: Optional[str] = None,
) -> None:
    """Write one row to webhook_request_log. S14: never raises."""
    try:
        from datetime import datetime, timezone as _tz
        db.table("webhook_request_log").insert({
            "org_id": org_id or None,
            "route": route[:200],
            "method": "POST",
            "topic": (topic or "")[:200] or None,
            "response_status": response_status,
            "processing_ms": processing_ms,
            "error_message": (error_message or "")[:2000] or None,
            "received_at": datetime.now(_tz.utc).isoformat(),
        }).execute()
    except Exception as exc:
        logger.warning("_log_webhook: failed to write webhook_request_log — %s", exc)

# COMM-1: Valid commerce flow states on whatsapp_sessions.commerce_state
COMMERCE_STATES = {
    "commerce_browsing",
    "commerce_variant_select",
    "commerce_cart",
    "commerce_checkout",
}


# ---------------------------------------------------------------------------
# Signature verification — Section 6
# ---------------------------------------------------------------------------

def _verify_meta_signature(payload_bytes: bytes, signature_header: Optional[str]) -> bool:
    if not signature_header or not signature_header.startswith("sha256="):
        return False
    expected = (
        "sha256="
        + hmac.new(
            settings.META_APP_SECRET.encode("utf-8"),
            payload_bytes,
            hashlib.sha256,
        ).hexdigest()
    )
    return hmac.compare_digest(expected, signature_header)

def _verify_instagram_signature(payload_bytes: bytes, signature_header: Optional[str]) -> bool:
    if not signature_header or not signature_header.startswith("sha256="):
        return False
    secret = getattr(settings, 'INSTAGRAM_APP_SECRET', None) or settings.META_APP_SECRET
    expected = (
        "sha256="
        + hmac.new(
            secret.encode("utf-8"),
            payload_bytes,
            hashlib.sha256,
        ).hexdigest()
    )
    return hmac.compare_digest(expected, signature_header)


def _verify_paystack_signature(payload_bytes: bytes, sig_header: Optional[str]) -> bool:
    secret = os.getenv("PAYSTACK_SECRET_KEY", "").strip()
    if not secret or not sig_header:
        return False
    expected = hmac.new(
        secret.encode("utf-8"),
        payload_bytes,
        hashlib.sha512,
    ).hexdigest()
    return hmac.compare_digest(expected, sig_header)


def _verify_flutterwave_hash(hash_header: Optional[str]) -> bool:
    secret = os.getenv("FLUTTERWAVE_SECRET_HASH", "").strip()
    if not secret or not hash_header:
        return False
    return hmac.compare_digest(secret, hash_header)


# ---------------------------------------------------------------------------
# Graph API fetch — Section 6.1
# ---------------------------------------------------------------------------

async def _fetch_meta_lead(leadgen_id: str, access_token: str) -> dict:
    url = f"{GRAPH_API_BASE}/{leadgen_id}"
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            url,
            params={"fields": "field_data,created_time", "access_token": access_token},
        )
    resp.raise_for_status()
    return resp.json()


def _parse_field_data(field_data: list[dict]) -> dict:
    return {
        item.get("name", ""): (item.get("values") or [None])[0]
        for item in field_data
    }


def _map_meta_fields_to_lead(fields: dict, meta_payload: dict) -> dict:
    full_name = fields.get("full_name") or fields.get("name")
    if fields.get("first_name") and fields.get("last_name"):
        full_name = f"{fields['first_name']} {fields['last_name']}".strip()
    source = LeadSource.facebook_ad.value
    if "instagram" in (fields.get("ad_name") or "").lower():
        source = LeadSource.instagram_ad.value
    return {
        "full_name": full_name or "Unknown",
        "phone": fields.get("phone_number") or fields.get("phone"),
        "email": fields.get("email"),
        "business_name": fields.get("business_name") or fields.get("company_name"),
        "business_type": fields.get("business_type"),
        "problem_stated": fields.get("problem_stated") or fields.get("message"),
        "location": fields.get("city") or fields.get("location"),
        "source": source,
        "campaign_id": meta_payload.get("campaign_id"),
        "ad_id": meta_payload.get("ad_id"),
        "utm_source": "instagram" if source == "instagram_ad" else "facebook",
    }


# ---------------------------------------------------------------------------
# GET /webhooks/meta/verify
# ---------------------------------------------------------------------------

@router.get("/meta/verify")
async def verify_meta_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
):
    if hub_mode == "subscribe" and hub_verify_token == settings.META_VERIFY_TOKEN:
        logger.info("Meta webhook verified successfully")
        if hub_challenge and hub_challenge.isdigit():
            return int(hub_challenge)
        return hub_challenge
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Webhook verification failed — token mismatch",
    )


# ---------------------------------------------------------------------------
# POST /webhooks/meta/lead-ads
# ---------------------------------------------------------------------------

@router.post("/meta/lead-ads", status_code=status.HTTP_200_OK)
async def receive_meta_lead_ad(
    request: Request,
    db=Depends(get_supabase),
):
    raw_body = await request.body()
    import time as _time
    _t0 = _time.monotonic()
    signature = request.headers.get("X-Hub-Signature-256")

    if not _verify_instagram_signature(raw_body, signature):
        logger.warning("Meta lead-ads webhook: invalid signature — rejecting")
        _log_webhook(db, route="/webhooks/meta/lead-ads", response_status=403, error_message="Invalid signature")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid webhook signature",
        )
    payload: dict = json.loads(raw_body)
    if payload.get("object") != "page":
        return {"status": "ignored", "reason": "not a page event"}
    processed = 0
    errors: list[str] = []
    for entry in payload.get("entry", []):
        page_id = entry.get("id", "")
        org_result = (
            db.table("organisations")
            .select("id, meta_page_id, whatsapp_phone_id")
            .eq("meta_page_id", page_id)
            .maybe_single()
            .execute()
        )
        org_data = org_result.data
        if isinstance(org_data, list):
            org_data = org_data[0] if org_data else None
        if not org_data:
            logger.info("No org found for page_id=%s — skipping", page_id)
            continue
        org_id = org_data["id"]
        from app.services import plan_gate_service as _plan_gate_ads
        if not _plan_gate_ads.allowed(db, org_id, "fb_ig_leads"):
            # AP-5b: the plan has no Facebook / Instagram lead ads. The lead stays in Meta's own lead centre.
            logger.warning("receive_meta_lead_ad: org %s plan has no lead ads — skipping", org_id)
            continue
        token_result = (
            db.table("integrations")
            .select("access_token")
            .eq("org_id", org_id)
            .eq("provider", "meta")
            .maybe_single()
            .execute()
        )
        token_data = token_result.data
        if isinstance(token_data, list):
            token_data = token_data[0] if token_data else None
        access_token = (token_data or {}).get("access_token")
        if not access_token:
            logger.warning(
                "receive_meta_lead_ad: no Meta access token in integrations "
                "table for org %s — skipping leadgen fetch for this entry",
                org_id,
            )
            continue
        for change in entry.get("changes", []):
            if change.get("field") != "leadgen":
                continue
            value = change.get("value", {})
            leadgen_id = value.get("leadgen_id")
            if not leadgen_id:
                continue
            meta_payload = {
                "ad_id":       value.get("ad_id"),
                "campaign_id": value.get("campaign_id"),
                "form_id":     value.get("form_id"),
            }
            try:
                graph_resp = await _fetch_meta_lead(leadgen_id, access_token)
                field_data = graph_resp.get("field_data", [])
                fields = _parse_field_data(field_data)
                mapped = _map_meta_fields_to_lead(fields, meta_payload)
                utm_source_val  = mapped.pop("utm_source", None)
                campaign_id_val = mapped.pop("campaign_id", None)
                payload_obj = LeadCreate(
                    **{k: v for k, v in mapped.items() if v is not None}
                )
                lead_service.create_lead(
                    db=db,
                    org_id=org_id,
                    user_id="system",
                    payload=payload_obj,
                    utm_source=utm_source_val or "facebook",
                    campaign_id=campaign_id_val,
                    entry_path="meta_lead_ad",
                    utm_ad=meta_payload.get("ad_id"),
                )
                processed += 1
            except HTTPException as exc:
                code = (exc.detail or {}).get("code", "")
                if code == ErrorCode.DUPLICATE_DETECTED:
                    logger.info("Duplicate lead from Meta webhook: %s", leadgen_id)
                else:
                    logger.error("Lead creation error leadgen=%s: %s", leadgen_id, exc.detail)
                errors.append(f"{leadgen_id}: {code or str(exc.detail)}")
            except Exception as exc:
                logger.error("Meta webhook processing error: %s", exc)
                errors.append(str(exc))
    _log_webhook(
        db,
        route="/webhooks/meta/lead-ads",
        response_status=200,
        topic="lead_ad",
        processing_ms=int((_time.monotonic() - _t0) * 1000),
    )
    return {"status": "ok", "processed": processed, "errors": errors}


# ---------------------------------------------------------------------------
# POST /webhooks/meta/whatsapp
# ---------------------------------------------------------------------------

def _now_iso() -> str:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()


def _fetch_and_store_media(db, org_id: str, media_id: str, mime_type: str, filename: Optional[str] = None,
                           access_token: Optional[str] = None) -> tuple[Optional[str], Optional[str]]:
    """
    Downloads a media file from Meta's media API and stores it in
    Supabase Storage bucket 'whatsapp-media'.
    Returns a long-lived signed URL, or None on any failure. S14.

    Used for inbound audio (voice notes) so reps can play them back
    in the Conversations thread.
    """
    try:
        if not access_token:
            from app.services.whatsapp_service import _get_org_wa_credentials
            _, access_token, _ = _get_org_wa_credentials(db, org_id)
        if not access_token:
            logger.warning("_fetch_and_store_media: no access token for org %s", org_id)
            return None, None

        # Step 1 — resolve the download URL from Meta's media endpoint
        url_resp = httpx.get(
            f"https://graph.facebook.com/v17.0/{media_id}",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=10,
        )
        url_resp.raise_for_status()
        download_url = url_resp.json().get("url")
        if not download_url:
            logger.warning("_fetch_and_store_media: no url in Meta response for %s", media_id)
            return None, None

        # Step 2 — download the binary file
        file_resp = httpx.get(
            download_url,
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=30,
        )
        file_resp.raise_for_status()
        file_bytes = file_resp.content

        # Step 3 — determine extension and storage folder from mime_type
        if "ogg" in mime_type:
            ext = "ogg"
        elif "mpeg" in mime_type or "mp3" in mime_type:
            ext = "mp3"
        elif "mp4" in mime_type:
            ext = "mp4"
        elif "3gpp" in mime_type:
            ext = "3gp"
        elif "webm" in mime_type:
            ext = "webm"
        elif "quicktime" in mime_type:
            ext = "mov"
        elif "aac" in mime_type:
            ext = "aac"
        elif "jpeg" in mime_type or "jpg" in mime_type:
            ext = "jpg"
        elif "png" in mime_type:
            ext = "png"
        elif "gif" in mime_type:
            ext = "gif"
        elif "webp" in mime_type:
            ext = "webp"
        elif "pdf" in mime_type:
            ext = "pdf"
        elif "msword" in mime_type or "wordprocessingml" in mime_type:
            ext = "docx"
        elif "spreadsheetml" in mime_type or "excel" in mime_type:
            ext = "xlsx"
        else:
            ext = "bin"

        if mime_type.startswith("image/"):
            folder = "images"
        elif mime_type.startswith("audio/"):
            folder = "audio"
        elif mime_type.startswith("video/"):
            folder = "video"
        else:
            folder = "documents"

        if filename:
            safe_fn = filename.replace("/", "_").replace("\\", "_").replace("'", "").replace('"', "")
            storage_path = f"{org_id}/{folder}/{media_id}_{safe_fn}"
        else:
            storage_path = f"{org_id}/{folder}/{media_id}.{ext}"

        # Step 4 — upload to Supabase Storage (private bucket 'whatsapp-media')
        db.storage.from_("whatsapp-media").upload(
            path=storage_path,
            file=file_bytes,
            file_options={"content-type": mime_type.split(";")[0].strip()},
        )

        # Step 5 — get a long-lived signed URL (1 year)
        # Handle both supabase-py v1 (object with .data) and v2 (dict) response shapes
        signed = db.storage.from_("whatsapp-media").create_signed_url(
            path=storage_path, expires_in=31_536_000
        )
        if hasattr(signed, "data"):
            d = signed.data or {}
            signed_url = d.get("signedUrl") or d.get("signedURL")
        elif isinstance(signed, dict):
            signed_url = (
                signed.get("signedUrl")
                or signed.get("signedURL")
                or (signed.get("data") or {}).get("signedUrl")
            )
        else:
            signed_url = None
        return signed_url, storage_path

    except Exception as exc:
        logger.warning(
            "_fetch_and_store_media failed for media_id=%s org=%s: %s",
            media_id, org_id, exc,
        )
        return None, None


def _inbound_media_for_message(db, org_id: str, message: dict, msg_type: str,
                               access_token: Optional[str] = None) -> dict:
    """Download an inbound image/audio/video/document and return the
    whatsapp_messages fields to save: message_type, media_url, storage_path,
    content. Empty dict when there is nothing to save. S14: never raises."""
    try:
        if msg_type not in ("image", "audio", "video", "document"):
            return {}
        m = message.get(msg_type) or {}
        media_id = m.get("id")
        if not media_id:
            return {}
        default_mime = {"image": "image/jpeg", "audio": "audio/ogg",
                        "video": "video/mp4", "document": "application/pdf"}[msg_type]
        mime = m.get("mime_type") or default_mime
        fname = (m.get("filename") or "document") if msg_type == "document" else None
        url, path = _fetch_and_store_media(db, org_id, media_id, mime, filename=fname,
                                           access_token=access_token)
        if not url:
            return {}
        out = {"message_type": msg_type, "media_url": url, "storage_path": path}
        if msg_type == "document":
            out["content"] = fname
        return out
    except Exception as exc:
        logger.warning("_inbound_media_for_message failed org=%s: %s", org_id, exc)
        return {}


def _lookup_record_by_phone(
    db, phone: str, org_id: Optional[str] = None,
) -> tuple[Optional[str], Optional[str], Optional[str], Optional[str]]:
    """
    XORG-1: when org_id is given (the org that owns the RECEIVING WhatsApp
    number), every query below is scoped with .eq("org_id", org_id) — a
    sender who happens to be a lead/customer of a DIFFERENT org can never
    be resolved into that other org here (spec F2). Scoping also bounds
    each query to one org's rows instead of scanning the whole table
    across every org (spec F10) — idx_customers_org_id, idx_leads_org_id
    and idx_customer_contacts_org_id (new, XORG-1 migration) cover the
    .eq("org_id", ...) filter.
    When org_id is None (the caller doesn't know the receiving org — should
    only happen for a very old number with no whatsapp_numbers row and no
    organisations.whatsapp_phone_id match), falls back to the previous
    unscoped global scan so that edge case's behaviour is unchanged.
    """
    clean = phone.replace(" ", "").replace("-", "")
    variants = {clean}
    if clean.startswith("+"):
        variants.add(clean[1:])
    else:
        variants.add("+" + clean)
    try:
        cust_q = (
            db.table("customers")
            .select("id, org_id, whatsapp, phone, assigned_to")
            .is_("deleted_at", "null")
        )
        if org_id:
            cust_q = cust_q.eq("org_id", org_id)
        cust_result = cust_q.execute()
        for row in (cust_result.data or []):
            wa = (row.get("whatsapp") or "").replace(" ", "").replace("-", "")
            ph = (row.get("phone") or "").replace(" ", "").replace("-", "")
            if wa in variants or ph in variants:
                # Skip system/test org — never route real inbound to it
                if row["org_id"] == "00000000-0000-0000-0000-000000000001":
                    continue
                return row["org_id"], row["id"], None, row.get("assigned_to")
    except Exception as exc:
        logger.warning("Customer phone lookup failed: %s", exc)
    try:
        cc_q = (
            db.table("customer_contacts")
            .select("org_id, customer_id, phone_number")
            .eq("status", "active")
        )
        if org_id:
            cc_q = cc_q.eq("org_id", org_id)
        cc_result = cc_q.execute()
        for row in (cc_result.data or []):
            cc_ph = (row.get("phone_number") or "").replace(" ", "").replace("-", "")
            if cc_ph in variants:
                cust_r = (
                    db.table("customers")
                    .select("assigned_to")
                    .eq("id", row["customer_id"])
                    .maybe_single()
                    .execute()
                )
                cust_d = cust_r.data
                if isinstance(cust_d, list):
                    cust_d = cust_d[0] if cust_d else None
                return (
                    row["org_id"], row["customer_id"], None,
                    (cust_d or {}).get("assigned_to"),
                )
    except Exception as exc:
        logger.warning("Customer contacts phone lookup failed: %s", exc)
    try:
        lead_q = (
            db.table("leads")
            .select("id, org_id, whatsapp, phone, assigned_to")
            .is_("deleted_at", "null")
        )
        if org_id:
            lead_q = lead_q.eq("org_id", org_id)
        lead_result = lead_q.execute()
        for row in (lead_result.data or []):
            wa = (row.get("whatsapp") or "").replace(" ", "").replace("-", "")
            ph = (row.get("phone") or "").replace(" ", "").replace("-", "")
            if wa in variants or ph in variants:
                # Skip system/test org — never route real inbound to it
                if row["org_id"] == "00000000-0000-0000-0000-000000000001":
                    continue
                return row["org_id"], None, row["id"], row.get("assigned_to")
    except Exception as exc:
        logger.warning("Lead phone lookup failed: %s", exc)
    return None, None, None, None


def _lookup_org_by_phone_number_id(db, phone_number_id: str) -> Optional[str]:
    if not phone_number_id:
        return None
    try:
        result = (
            db.table("organisations")
            .select("id, whatsapp_phone_id")
            .execute()
        )
        for row in (result.data or []):
            if (row.get("whatsapp_phone_id") or "").strip() == phone_number_id.strip():
                return row["id"]
    except Exception as exc:
        logger.warning("Org lookup by phone_number_id failed: %s", exc)
    # Fallback: secondary numbers (AI Agent / Event Funnel / extra numbers)
    # live only in whatsapp_numbers, not on organisations.whatsapp_phone_id.
    number_row = _lookup_whatsapp_number(db, phone_number_id)
    if number_row and number_row.get("org_id"):
        return number_row["org_id"]
    return None


def _lookup_whatsapp_number(db, phone_number_id: str) -> Optional[dict]:
    """
    AI-AGENT-1B: Resolve the whatsapp_numbers row for an inbound phone_number_id.
    This is the source of truth for wa_sales_mode per number — NOT the
    organisations table. A number not yet present here (e.g. pre-backfill)
    simply returns None and the caller falls through to existing behaviour.
    S14: never raises.
    """
    if not phone_number_id:
        return None
    try:
        result = (
            db.table("whatsapp_numbers")
            .select("*")
            .eq("phone_id", phone_number_id.strip())
            .maybe_single()
            .execute()
        )
        data = result.data
        if isinstance(data, list):
            data = data[0] if data else None
        return data or None
    except Exception as exc:
        logger.warning("_lookup_whatsapp_number failed phone_number_id=%s: %s", phone_number_id, exc)
        return None


_OPT_OUT_KEYWORDS: frozenset = frozenset({
    "unsubscribe", "optout", "opt out", "opt-out",
    "quit", "remove me",
})
_OPT_IN_KEYWORDS: frozenset = frozenset({
    "start", "subscribe", "optin", "opt in",
})

_OPT_OUT_REPLY = (
    "You've been unsubscribed from our WhatsApp messages. "
    "Reply START at any time to opt back in. "
    "No further messages will be sent to you."
)
_OPT_IN_REPLY = (
    "Welcome back! You're now subscribed to receive messages from us again. "
    "Reply STOP at any time to unsubscribe."
)


def _handle_opt_keywords(
    db,
    content: str,
    sender_phone: str,
    org_id: str,
    customer_id: Optional[str],
    lead_id: Optional[str],
) -> bool:
    normalised = content.strip().lower()
    is_opt_out = normalised in _OPT_OUT_KEYWORDS
    is_opt_in  = normalised in _OPT_IN_KEYWORDS
    if not is_opt_out and not is_opt_in:
        return False
    try:
        opted_out_flag = is_opt_out
        reply_msg      = _OPT_OUT_REPLY if is_opt_out else _OPT_IN_REPLY
        if customer_id:
            db.table("customers").update(
                {"whatsapp_opted_out": opted_out_flag}
            ).eq("id", customer_id).eq("org_id", org_id).execute()
            logger.info("_handle_opt_keywords: customer %s whatsapp_opted_out=%s", customer_id, opted_out_flag)
        elif lead_id:
            db.table("leads").update(
                {"whatsapp_opted_out": opted_out_flag}
            ).eq("id", lead_id).eq("org_id", org_id).execute()
            logger.info("_handle_opt_keywords: lead %s whatsapp_opted_out=%s", lead_id, opted_out_flag)
        else:
            logger.info(
                "_handle_opt_keywords: opt-%s from unknown contact %s (no record found)",
                "out" if is_opt_out else "in", sender_phone,
            )
        try:
            from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send
            phone_id, access_token, _ = _get_org_wa_credentials(db, org_id)
            if phone_id and access_token:
                _call_meta_send(phone_id, {
                    "messaging_product": "whatsapp",
                    "to":   sender_phone,
                    "type": "text",
                    "text": {"body": reply_msg},
                }, token=access_token)
        except Exception as send_exc:
            logger.warning("_handle_opt_keywords: failed to send reply to %s: %s", sender_phone, send_exc)
        return True
    except Exception as exc:
        logger.warning("_handle_opt_keywords: error processing keyword from %s: %s", sender_phone, exc)
        return False

def _is_org_owner(db, org_id: str, sender_phone: str) -> bool:
    """
    Returns True if sender_phone exactly matches
    organisations.org_business_contact_number for this org.
 
    Exact E.164 match only — no fuzzy matching.
    Verified live on every call — no caching.
    S14: returns False on any failure (safe default: fall through
    to normal lead/customer routing).
    Owner-only — ops managers are explicitly excluded.
    """
    try:
        result = (
            db.table("organisations")
            .select("org_business_contact_number")
            .eq("id", org_id)
            .maybe_single()
            .execute()
        )
        data = result.data
        if isinstance(data, list):
            data = data[0] if data else None
        stored = (data or {}).get("org_business_contact_number") or ""
        if not stored or not sender_phone:
            return False
        # Normalise both sides: strip spaces and dashes, ensure leading +
        def _norm(p: str) -> str:
            p = p.replace(" ", "").replace("-", "")
            if p and not p.startswith("+"):
                p = "+" + p
            return p
        return _norm(stored) == _norm(sender_phone)
    except Exception as exc:
        logger.warning("_is_org_owner failed org=%s: %s", org_id, exc)
        return False
 
 
def _is_lead_pre_qualified(db, org_id: str, lead_id: str) -> bool:
    """
    PRE-QUAL: Returns True if the lead already has qualification data populated.
    Reads the org's qualification_flow to find which lead fields it collects
    (via map_to_lead_field). If any of those fields are already populated on
    the lead, qualification bot is not needed.
    Returns True also if no flow is configured (nothing to collect).
    S14: returns False on any error — safe default is normal qualification.
    AP-5b: returns True (skip the bot, the team follows up) when the plan has no qualification.
    """
    try:
        from app.services import plan_gate_service as _plan_gate_q
        if not _plan_gate_q.allowed(db, org_id, "qualification"):
            return True
        org_r = (
            db.table("organisations")
            .select("qualification_flow")
            .eq("id", org_id)
            .maybe_single()
            .execute()
        )
        org_d = org_r.data
        if isinstance(org_d, list):
            org_d = org_d[0] if org_d else None

        qualification_flow = (org_d or {}).get("qualification_flow")

        # No flow configured → skip qualification
        if not qualification_flow:
            logger.info("[PRE-QUAL] no qualification_flow for org %s — skipping bot", org_id)
            return True

        questions = qualification_flow.get("questions") or []
        mapped_fields = [
            q.get("map_to_lead_field")
            for q in questions
            if q.get("map_to_lead_field")
        ]

        # No mapped fields → nothing to collect → skip qualification
        if not mapped_fields:
            logger.info("[PRE-QUAL] no mapped fields in flow for org %s — skipping bot", org_id)
            return True

        # Check lead — if any mapped field is already populated, pre-qualified
        select_fields = ", ".join(set(mapped_fields))
        lead_r = (
            db.table("leads")
            .select(select_fields)
            .eq("id", lead_id)
            .maybe_single()
            .execute()
        )
        lead_d = lead_r.data
        if isinstance(lead_d, list):
            lead_d = lead_d[0] if lead_d else None
        lead_d = lead_d or {}

        for field in mapped_fields:
            value = lead_d.get(field)
            if value and str(value).strip():
                logger.info(
                    "[PRE-QUAL] lead %s pre-qualified — field '%s' already populated",
                    lead_id, field,
                )
                return True

        logger.info(
            "[PRE-QUAL] lead %s NOT pre-qualified — none of %s populated",
            lead_id, mapped_fields,
        )
        return False

    except Exception as exc:
        logger.warning("_is_lead_pre_qualified failed lead=%s: %s", lead_id, exc)
        return False

def _handle_pre_qualified_lead(
    db,
    org_id: str,
    lead_id: str,
    phone_number: str,
    contact_name: Optional[str],
    assigned_to: Optional[str],
    now_ts: str,
) -> None:
    """
    PRE-QUAL: Handle a lead that is already pre-qualified.
    1. Send a warm greeting
    2. Notify assigned rep (owner fallback)
    3. If whatsapp_sales_mode == 'bot' → go straight to product list
    4. Mark qualification as complete so this doesn't fire again on repeat messages
    S14: never raises.
    """
    try:
        from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send

        phone_id, access_token, _ = _get_org_wa_credentials(db, org_id)
        phone_id = (phone_id or "").strip()

        # Fetch wa_sales_mode and shopify status
        org_r = (
            db.table("organisations")
            .select("whatsapp_sales_mode, shopify_connected")
            .eq("id", org_id)
            .maybe_single()
            .execute()
        )
        org_d = org_r.data
        if isinstance(org_d, list):
            org_d = org_d[0] if org_d else None
        org_d = org_d or {}

        wa_sales_mode = org_d.get("whatsapp_sales_mode", "human")
        shopify_connected = org_d.get("shopify_connected", False)

        # Get lead name for personalised greeting
        lead_name = contact_name
        if not lead_name:
            try:
                lead_r = (
                    db.table("leads")
                    .select("full_name")
                    .eq("id", lead_id)
                    .maybe_single()
                    .execute()
                )
                lead_d = lead_r.data
                if isinstance(lead_d, list):
                    lead_d = lead_d[0] if lead_d else None
                lead_name = (lead_d or {}).get("full_name") or phone_number
            except Exception:
                lead_name = phone_number

        first_name = (lead_name or "").split()[0] if lead_name else ""
        greeting = (
            f"Hi {first_name}! 👋 Thanks for reaching out. "
            "A member of our team will be in touch with you shortly."
            if first_name else
            "Hi there! 👋 Thanks for reaching out. "
            "A member of our team will be in touch with you shortly."
        )

        # 1 — Send warm greeting
        if phone_id:
            try:
                _call_meta_send(phone_id, {
                    "messaging_product": "whatsapp",
                    "to": phone_number,
                    "type": "text",
                    "text": {"body": greeting},
                }, token=access_token)
            except Exception as send_exc:
                logger.warning("_handle_pre_qualified_lead: greeting send failed: %s", send_exc)

        # 2 — Notify assigned rep (owner fallback)
        notify_user_id = assigned_to
        if not notify_user_id:
            try:
                users_r = (
                    db.table("users")
                    .select("id, roles(template)")
                    .eq("org_id", org_id)
                    .execute()
                )
                for u in (users_r.data or []):
                    if (u.get("roles") or {}).get("template", "").lower() == "owner":
                        notify_user_id = u["id"]
                        break
            except Exception:
                pass

        if notify_user_id:
            try:
                db.table("notifications").insert({
                    "org_id":        org_id,
                    "user_id":       notify_user_id,
                    "type":          "new_lead",
                    "title":         f"Pre-qualified lead messaged: {lead_name}",
                    "body":          (
                        f"{lead_name} came in via a Lead Ad and has now messaged on WhatsApp. "
                        "Their details are already on file — no qualification needed."
                    ),
                    "resource_type": "lead",
                    "resource_id":   lead_id,
                    "is_read":       False,
                    "created_at":    now_ts,
                }).execute()
            except Exception as notif_exc:
                logger.warning("_handle_pre_qualified_lead: notification failed: %s", notif_exc)

        # 3 — If bot mode and Shopify connected → go straight to product list
        if wa_sales_mode == "bot" and shopify_connected and phone_id:
            try:
                from app.services.commerce_service import get_or_create_commerce_session
                from app.services.whatsapp_service import send_product_list

                session = triage_service.get_or_create_session(db, org_id, phone_number)
                if session:
                    get_or_create_commerce_session(db, org_id, phone_number, lead_id=lead_id)
                    products_r = (
                        db.table("products")
                        .select("*")
                        .eq("org_id", org_id)
                        .eq("is_active", True)
                        .order("title")
                        .execute()
                    )
                    products = products_r.data if isinstance(products_r.data, list) else []
                    if products:
                        send_product_list(db, org_id, phone_number, products)
                        db.table("whatsapp_sessions").update(
                            {"commerce_state": "commerce_browsing"}
                        ).eq("id", session["id"]).execute()
            except Exception as commerce_exc:
                logger.warning(
                    "_handle_pre_qualified_lead: commerce entry failed org=%s phone=%s: %s",
                    org_id, phone_number, commerce_exc,
                )

        # 4 — Mark qualification complete so this doesn't fire again on repeat messages
        try:
            db.table("lead_qualification_sessions").insert({
                "org_id":                 org_id,
                "lead_id":                lead_id,
                "ai_active":              False,
                "stage":                  "handed_off",
                "current_question_index": 0,
                "answers":                {"pre_qualified": True},
                "created_at":             now_ts,
                "last_message_at":        now_ts,
                "handed_off_at":          now_ts,
                "handoff_summary":        "Lead pre-qualified via Lead Ad form — qualification bot skipped.",
            }).execute()
        except Exception as sess_exc:
            logger.warning("_handle_pre_qualified_lead: session mark failed: %s", sess_exc)

        logger.info(
            "[PRE-QUAL] handled pre-qualified lead=%s org=%s wa_sales_mode=%s",
            lead_id, org_id, wa_sales_mode,
        )

    except Exception as exc:
        logger.warning("_handle_pre_qualified_lead failed lead=%s: %s", lead_id, exc)

def _route_to_ai_agent(
    db,
    org_id: str,
    number_row: dict,
    sender_phone: str,
    contact_name: Optional[str],
    msg_type: str,
    content: Optional[str],
    msg_id: str,
    interactive_payload: Optional[dict],
    customer_id: Optional[str],
    lead_id: Optional[str],
    pilot: bool = False,
) -> None:
    """
    AI-AGENT-1B: entry point for any number running wa_sales_mode='ai_agent'.
    Owns the complete customer journey — triage, qualification, and (where
    configured) conversion — including leads that arrive pre-qualified via
    Lead Ads forms (Locked decision: AI Agent supersedes the dedicated
    pre-qualified-lead flow on these numbers too).
    S14: never raises.
    """
    from datetime import datetime, timezone, timedelta
    from app.services.ai_agent_service import (
        _get_or_create_ai_agent_user,
        run_agent_turn,
        _execute_agent_action,
        _escalate_to_rep,
        _handle_agent_confirmation,
    )

    try:
        # ── Resolve or create the lead ──────────────────────────────────
        if not lead_id and not customer_id:
            try:
                new_lead_payload = LeadCreate(
                    full_name=(contact_name or "").strip() or sender_phone,
                    phone=sender_phone, whatsapp=sender_phone,
                    source=LeadSource.whatsapp_inbound.value,
                    problem_stated=content if msg_type == "text" else None,
                )
                new_lead = lead_service.create_lead(
                    db=db, org_id=org_id, user_id=None, payload=new_lead_payload,
                    entry_path="whatsapp",
                )
                lead_id = new_lead["id"]
            except Exception as exc:
                detail = getattr(exc, "detail", {}) or {}
                code = detail.get("code", "") if isinstance(detail, dict) else str(detail)
                if code == ErrorCode.DUPLICATE_DETECTED:
                    # XORG-1: scope to this function's own org_id (the
                    # receiving number's org) — never an unscoped global scan.
                    _, _, lead_id, _ = _lookup_record_by_phone(db, sender_phone, org_id=org_id)
                else:
                    logger.error("_route_to_ai_agent: lead creation failed org=%s: %s", org_id, exc)
                    return
            if not lead_id:
                logger.warning(
                    "_route_to_ai_agent: no lead resolved org=%s phone=%s", org_id, sender_phone
                )
                return

            # First time under AI Agent — assign to the AI Agent system user
            # so assigned_to is a real UUID (not the old "system" string bug)
            # and ai_owned reflects that the agent currently owns this lead.
            agent_user_id = _get_or_create_ai_agent_user(db, org_id)
            try:
                updates = {"ai_owned": True}
                if pilot:        # AI-PILOT-1: tag for good, so the comparison still counts it after a handover
                    updates["ai_pilot"] = True
                if agent_user_id:
                    updates["assigned_to"] = agent_user_id
                db.table("leads").update(updates).eq("id", lead_id).eq("org_id", org_id).execute()
            except Exception as exc:
                logger.warning(
                    "_route_to_ai_agent: lead ai_owned/assign failed lead=%s: %s", lead_id, exc
                )

        # ── Save inbound message so it appears in the conversation thread ──
        try:
            _win_exp = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
            db.table("whatsapp_messages").insert({
                "org_id": org_id, "lead_id": lead_id,
                "direction": "inbound", "message_type": msg_type,
                "channel": "whatsapp", "content": content,
                "status": "delivered", "meta_message_id": msg_id or None,
                "window_open": True, "window_expires_at": _win_exp,
                "sent_by": None, "created_at": _now_iso(),
            }).execute()
        except Exception as exc:
            logger.warning("_route_to_ai_agent: message save failed org=%s: %s", org_id, exc)

        # Show the customer a live "typing..." signal before the (multi-second)
        # Claude call runs — reuses the exact same mechanism Bot mode already
        # uses in send_qualification_question(), not a new function.
        try:
            from app.services.whatsapp_service import _fire_typing_indicator, _get_last_inbound_msg_id
            _last_msg_id = _get_last_inbound_msg_id(db, org_id, sender_phone)
            if _last_msg_id:
                _fire_typing_indicator(number_row.get("phone_id"), _last_msg_id, number_row.get("access_token"))
        except Exception as exc:
            logger.warning("_route_to_ai_agent: typing indicator failed: %s", exc)

        # ── Get or create the whatsapp_sessions row for this conversation ──
        session = triage_service.get_or_create_session(db, org_id, sender_phone)
        if not session:
            session = triage_service.get_active_session(db, org_id, sender_phone)
        if not session:
            # Same pattern already proven in the hybrid-mode path above: a
            # stale row can block fresh creation at the DB level even when
            # get_active_session's own filters don't return it. Clear it and
            # retry once before giving up.
            logger.info(
                "_route_to_ai_agent: no usable session found — clearing any "
                "stale row and retrying org=%s phone=%s", org_id, sender_phone,
            )
            try:
                db.table("whatsapp_sessions").delete().eq("org_id", org_id).eq("phone_number", sender_phone).execute()
                session = triage_service.create_session(db=db, org_id=org_id, phone_number=sender_phone)
            except Exception as exc:
                logger.warning(
                    "_route_to_ai_agent: could not clear stale session for %s: %s", sender_phone, exc,
                )
        if not session:
            logger.warning(
                "_route_to_ai_agent: no session for org=%s phone=%s", org_id, sender_phone
            )
            return

        lead_result = (
            db.table("leads").select("*").eq("id", lead_id).eq("org_id", org_id)
            .maybe_single().execute()
        )
        lead = lead_result.data
        if isinstance(lead, list):
            lead = lead[0] if lead else None

        # ── If already escalated/paused, stay hands-off — a rep owns this now ──
        if session.get("ai_paused"):
            logger.info(
                "[AI-AGENT] session paused (escalated) — not running agent turn org=%s", org_id
            )
            return

        # ── Button tap on a pending agent confirmation? Separate branch ──
        btn_id = (interactive_payload or {}).get("button_reply", {}).get("id", "")
        if btn_id in ("agent_confirm", "agent_cancel"):
            _handle_agent_confirmation(
                db=db, org_id=org_id, number_row=number_row, session=session,
                lead=lead, confirmed=(btn_id == "agent_confirm"),
            )
            return

        # ── Run the agent turn ──────────────────────────────────────────
        action_dict = run_agent_turn(
            db=db, org_id=org_id, session=session, lead=lead,
            inbound_text=content or "",
        )

        if action_dict is None:
            # JSON parse / call failure — per Escalation Trigger Catalog
            from app.services.whatsapp_service import send_agent_text_message
            send_agent_text_message(
                db=db, org_id=org_id, phone_number=sender_phone, lead_id=lead_id,
                message="Our team will be in touch shortly.",
                phone_id=number_row.get("phone_id"),
                access_token=number_row.get("access_token"),
            )
            _escalate_to_rep(
                db=db, org_id=org_id, number_row=number_row, session=session,
                lead=lead, reason="parse_error", task_priority="low",
            )
            return

        _execute_agent_action(
            db=db, org_id=org_id, number_row=number_row, session=session,
            lead=lead, action_dict=action_dict,
        )

    except Exception as exc:
        logger.warning("_route_to_ai_agent failed org=%s: %s", org_id, exc)


def _handle_inbound_message(db, message: dict, contact_name: str, phone_number_id: str) -> None:
    from datetime import datetime, timezone, timedelta
    from app.services import plan_gate_service as _plan_gate

    sender_phone = normalize_phone(message.get("from", ""))
    msg_id       = message.get("id", "")
    # Reply context — when the customer used WhatsApp's native "reply" feature,
    # Meta includes context.id pointing at the original message's meta_message_id.
    # Applies to any message type (text, image, etc.) — the field lives at the
    # top level of the message object regardless of msg_type.
    _reply_to_id = (message.get("context") or {}).get("id")
    try:
        _dedup = (
            db.table("whatsapp_messages")
            .select("id")
            .eq("meta_message_id", msg_id)
            .limit(1)
            .execute()
        )
        if _dedup.data:
            logger.info("Duplicate message_id=%s — skipping", msg_id)
            return
    except Exception as _dedup_exc:
        logger.warning("Dedup check failed for msg_id=%s — proceeding: %s", msg_id, _dedup_exc)

    msg_type     = message.get("type", "text")
    content: Optional[str] = None
    _ref_attribution: dict = {}
    _order_tag: Optional[str] = None

    if msg_type == "text":
        content = (message.get("text") or {}).get("body")
        _ref_attribution: dict = {}
        if msg_type == "text" and content:
            content, _ref_attribution = _parse_and_strip_ref_tag(content)
            from app.services.order_request_service import parse_order_tag as _parse_order_tag   # ORDER-GATE-1
            content, _order_tag = _parse_order_tag(content)
    elif msg_type == "image":
        content = "[Image]"
        _image_media_id = (message.get("image") or {}).get("id")
        _image_mime     = (message.get("image") or {}).get("mime_type", "image/jpeg")
    elif msg_type == "video":
        content = "[Video]"
        _video_media_id = (message.get("video") or {}).get("id")
        _video_mime     = (message.get("video") or {}).get("mime_type", "video/mp4")
    elif msg_type == "audio":
        content = "[Voice note]"
        _audio_media_id = (message.get("audio") or {}).get("id")
        _audio_mime     = (message.get("audio") or {}).get("mime_type", "audio/ogg")
    elif msg_type == "document":
        _doc_filename   = (message.get("document") or {}).get("filename") or "document"
        _doc_media_id   = (message.get("document") or {}).get("id")
        _doc_mime       = (message.get("document") or {}).get("mime_type", "application/pdf")
        content = _doc_filename
    elif msg_type == "interactive":
        interactive_type = (message.get("interactive") or {}).get("type")
        if interactive_type == "list_reply":
            list_reply = (message.get("interactive") or {}).get("list_reply") or {}
            content = list_reply.get("title") or list_reply.get("id")
        elif interactive_type == "button_reply":
            button_reply = (message.get("interactive") or {}).get("button_reply") or {}
            content = button_reply.get("title") or button_reply.get("id")
        else:
            content = f"[interactive:{interactive_type}]"
    else:
        content = f"[{msg_type}]"

    interactive_payload = message.get("interactive") if msg_type == "interactive" else None
    logger.info("[WH] msg_type=%s content=%r from=%s", msg_type, content, sender_phone)

    # ── XORG-1: resolve the RECEIVING number's org before the sender lookup ──
    # The org that owns phone_number_id must be known first, so the
    # customers/leads/customer_contacts lookup below can be scoped to it
    # (spec F2): a sender who is already a lead/customer of a DIFFERENT org
    # must never be resolved into that other org just because their phone
    # number happens to also exist there.
    number_row = _lookup_whatsapp_number(db, phone_number_id)
    _receiving_org_id = (number_row or {}).get("org_id") or _lookup_org_by_phone_number_id(db, phone_number_id)

    org_id, customer_id, lead_id, assigned_to = _lookup_record_by_phone(
        db, sender_phone, org_id=_receiving_org_id,
    )
    logger.info("[WH] lookup result: org_id=%s customer_id=%s lead_id=%s", org_id, customer_id, lead_id)

    # ── BOOKING-2C: WhatsApp slot picker ────────────────────────────────
    # A tap on a picker list/button (reply id "bk:...") is handled here, before every number mode, and the
    # message is stored first so the 24h window and duplicate-delivery check keep working. Any other message
    # from a lead in the middle of a picker conversation simply ends that conversation (it never traps a chat).
    if org_id and lead_id:
        try:
            from app.services import booking_wa_service as _bkwa
            _bk_rid, _bk_title = _bkwa.reply_id_from_message(message)
            if _bkwa.is_picker_reply(_bk_rid):
                try:
                    db.table("whatsapp_messages").insert({
                        "org_id": org_id, "lead_id": lead_id, "direction": "inbound", "message_type": msg_type,
                        "channel": "whatsapp", "content": _bk_title or _bk_rid, "status": "delivered",
                        "meta_message_id": msg_id or None, "window_open": True,
                        "window_expires_at": (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat(),
                        "sent_by": None, "created_at": datetime.now(timezone.utc).isoformat(),
                    }).execute()
                except Exception as _bk_save_exc:
                    logger.warning("[BOOKING-2C] inbound save failed lead=%s: %s", lead_id, _bk_save_exc)
                if _bkwa.handle_reply(db, org_id, lead_id, _bk_rid, _bk_title):
                    return
            else:
                _bkwa.abandon_if_active(db, org_id, lead_id)
        except Exception as _bk_exc:
            logger.warning("[BOOKING-2C] picker hook failed lead=%s: %s", lead_id, _bk_exc)

    # ── AD-Q-1: the preset questions on a click-to-WhatsApp ad ───────────────────────────
    if msg_type == "text" and content and number_row and number_row.get("org_id") and not customer_id:
        try:
            from app.services import ad_question_service as _adq
            _adq_rule = _adq.match(_adq.load_rules(db, number_row.get("org_id")), content)
            if _adq_rule and not _is_org_owner(db, number_row.get("org_id"), sender_phone):
                if _adq.handle(db, number_row, sender_phone, contact_name, content, lead_id, msg_id, _adq_rule):
                    return
        except Exception:
            logger.exception("[AD-Q-1] ad question failed org=%s", number_row.get("org_id"))

    # ── AD-Q-2: the customer wrote back after the bot's catalogue answer ──────────────────
    # A real question (not "ok"/"thanks") gives the still-unassigned lead to the rep on shift. Never stops the flow.
    if lead_id and number_row and number_row.get("org_id") and not customer_id:
        try:
            if not _is_org_owner(db, number_row.get("org_id"), sender_phone):
                from app.services import ad_question_service as _adq2
                _adq2.follow_up(db, number_row, lead_id, msg_type, content)
        except Exception:
            logger.exception("[AD-Q-2] follow-up assign failed org=%s", number_row.get("org_id"))

    # ── ORDER-GATE-1: "Order via WhatsApp" from the catalogue = ready to buy ──────────────
    if _order_tag and number_row and number_row.get("org_id") and not customer_id:
        try:
            from app.services import order_request_service as _ors
            if _ors.enabled_for(db, number_row.get("org_id")) and not _is_org_owner(db, number_row.get("org_id"), sender_phone):
                if _ors.handle(db, number_row, sender_phone, contact_name, content or "", lead_id, msg_id):
                    return
        except Exception:
            logger.exception("[ORDER-GATE-1] order request failed org=%s", number_row.get("org_id"))

    # ── WA-BUDGET-1: WhatsApp budget used up ─────────────────────────────
    # WA-BUDGET-4: the same happens when the whole credit balance is used up (budget or not).
    # When the owner's monthly WhatsApp budget is spent (and they chose "switch to chat"), every
    # customer message gets the one-time web chat link and nothing else. The org is ALWAYS the
    # number's own org (XORG-safe). Never raises: any failure falls through to the normal flow.
    if number_row and number_row.get("org_id") and number_row.get("wa_sales_mode") != "webchat_redirect":
        try:
            from app.services import credit_service as _cs
            _wb_org_id = number_row.get("org_id")
            if _cs.wa_over_budget(db, _wb_org_id) and not _is_org_owner(db, _wb_org_id, sender_phone):
                if msg_type == "text" and content and _handle_opt_keywords(db, content, sender_phone, _wb_org_id, customer_id, lead_id):
                    return
                from app.services import webchat_redirect_service
                webchat_redirect_service.handle_inbound(
                    db=db, number_row=number_row, sender_phone=sender_phone,
                    contact_name=contact_name, msg_type=msg_type, content=content, msg_id=msg_id,
                )
                return
        except Exception:
            logger.exception("[WA-BUDGET-1] budget redirect failed org=%s", number_row.get("org_id"))

    # ── AI-AGENT-1B: per-number mode check ──────────────────────────────
    # wa_sales_mode lives on whatsapp_numbers (per-number), NOT organisations
    # (per-org) — this is the source of truth per the AI-AGENT-1 design.
    # Numbers still on 'human' or 'bot' mode fall through completely
    # unchanged below — this block only intercepts numbers explicitly set
    # to 'ai_agent', and returns early so none of the existing triage/
    # qualification/bot/pre-qualified-lead code paths run for them.
    # ── AI-PILOT-1: a share of brand-new enquiries goes to the AI rep while the number stays on human mode ──
    _ai_pilot = False
    if number_row and number_row.get("wa_sales_mode") != "ai_agent" and int(number_row.get("ai_pilot_pct") or 0) > 0:
        from app.services import ai_pilot_service as _pilot
        _ai_pilot = _pilot.takes(db, number_row, sender_phone, customer_id, lead_id)

    if number_row and (number_row.get("wa_sales_mode") == "ai_agent" or _ai_pilot) and _plan_gate.allowed(db, number_row.get("org_id"), "ai_assistant"):
        # AP-5b: without ai_assistant in the plan the number falls through to the normal flow below
        # XORG-1: always the RECEIVING number's org — never the sender's org
        # from the phone lookup (matches the Event Funnel block below, which
        # already got this right). The scoped lookup above means org_id can
        # no longer disagree with this, but this is the explicit, correct
        # source of truth per SITE-0 spec F2.
        _agent_org_id = number_row.get("org_id")
        if _agent_org_id:
            if _is_org_owner(db, _agent_org_id, sender_phone):
                logger.info(
                    "[OQ] owner message org=%s — routing to owner query handler (AI Agent number)",
                    _agent_org_id,
                )
                from app.services.owner_query_service import handle_owner_query
                handle_owner_query(
                    db=db, org_id=_agent_org_id,
                    message_text=(content or ""),
                    sender_number=sender_phone,
                )
                return
            if msg_type == "text" and content:
                if _handle_opt_keywords(db, content, sender_phone, _agent_org_id, customer_id, lead_id):
                    return
            if _plan_gate.use(db, _agent_org_id, "ai_assistant"):
                _route_to_ai_agent(
                    db=db, org_id=_agent_org_id, number_row=number_row,
                    sender_phone=sender_phone, contact_name=contact_name,
                    msg_type=msg_type, content=content, msg_id=msg_id,
                    interactive_payload=interactive_payload,
                    customer_id=customer_id, lead_id=lead_id, pilot=_ai_pilot,
                )
                return
            # AP-5b: this month's AI allowance is used up - the team replies as on a normal number (fall through)

    # ── SITE-1B: Site Builder numbers ────────────────────────────────────
    # Same early-return pattern as ai_agent/event_funnel above. The org is
    # ALWAYS the number's own org — never the sender-lookup org (XORG-safe,
    # spec F2). Member gate, menu, brief form links and chat questions all
    # live in site_chat_service — this block only routes and returns.
    if number_row and number_row.get("wa_sales_mode") == "site_builder":
        _site_org_id = number_row.get("org_id")
        if _site_org_id:
            if _is_org_owner(db, _site_org_id, sender_phone):
                logger.info("[OQ] owner message org=%s — owner query handler (Site Builder number)", _site_org_id)
                from app.services.owner_query_service import handle_owner_query
                handle_owner_query(
                    db=db, org_id=_site_org_id,
                    message_text=(content or ""),
                    sender_number=sender_phone,
                )
                return
            if msg_type == "text" and content:
                if _handle_opt_keywords(db, content, sender_phone, _site_org_id, customer_id, lead_id):
                    return
            try:
                from app.services import site_chat_service
                site_chat_service.handle_inbound(
                    db=db, number_row=number_row, sender_phone=sender_phone,
                    contact_name=contact_name, msg_type=msg_type, content=content,
                    msg_id=msg_id, interactive_payload=interactive_payload,
                    image_media_id=(locals().get("_image_media_id") if msg_type == "image" else None),
                    image_mime=(locals().get("_image_mime") if msg_type == "image" else None),
                )
            except Exception:
                # S14: never let a site-builder bot bug break the webhook itself.
                logger.exception("[SITE-1B] site_chat_service.handle_inbound failed org=%s phone=%s", _site_org_id, sender_phone)
                from app.services.whatsapp_service import send_agent_text_message
                send_agent_text_message(
                    db=db, org_id=_site_org_id, phone_number=sender_phone, lead_id=lead_id,
                    message="Sorry — something went wrong on our end. Please try again in a moment, or reply HUMAN to talk to someone.",
                    phone_id=number_row.get("phone_id"),
                    access_token=number_row.get("access_token"),
                )
            return

    # ── WEBCHAT-2: WhatsApp redirect numbers ────────────────────────────
    # Same early-return pattern as ai_agent / site_builder / event_funnel. The org is
    # ALWAYS the number's own org (XORG-safe). ONE reply with the web chat link, then no
    # automatic replies (so no Meta fee); the team is notified in-app.
    if number_row and number_row.get("wa_sales_mode") == "webchat_redirect":
        _wcr_org_id = number_row.get("org_id")
        if _wcr_org_id:
            if _is_org_owner(db, _wcr_org_id, sender_phone):
                logger.info("[OQ] owner message org=%s — owner query handler (Web chat redirect number)", _wcr_org_id)
                from app.services.owner_query_service import handle_owner_query
                handle_owner_query(
                    db=db, org_id=_wcr_org_id,
                    message_text=(content or ""),
                    sender_number=sender_phone,
                )
                return
            if msg_type == "text" and content:
                if _handle_opt_keywords(db, content, sender_phone, _wcr_org_id, customer_id, lead_id):
                    return
            try:
                from app.services import webchat_redirect_service
                webchat_redirect_service.handle_inbound(
                    db=db, number_row=number_row, sender_phone=sender_phone,
                    contact_name=contact_name, msg_type=msg_type, content=content, msg_id=msg_id,
                )
            except Exception:
                # S14: never let the redirect break the webhook itself.
                logger.exception("[WEBCHAT-2] handle_inbound failed org=%s", _wcr_org_id)
            return

    # ── FUNNEL-1A: Event Funnel numbers ─────────────────────────────────
    # Same early-return pattern as ai_agent above. The org is ALWAYS the
    # number's own org — never the sender-lookup org (XORG-safe, spec F2).
    if number_row and number_row.get("wa_sales_mode") == "event_funnel" and _plan_gate.allowed(db, number_row.get("org_id"), "event_funnel"):
        # AP-5c: without the event-funnel add-on the number falls through to the normal flow
        _funnel_org_id = number_row.get("org_id")
        if _funnel_org_id:
            if _is_org_owner(db, _funnel_org_id, sender_phone):
                logger.info("[OQ] owner message org=%s — owner query handler (Event Funnel number)", _funnel_org_id)
                from app.services.owner_query_service import handle_owner_query
                handle_owner_query(
                    db=db, org_id=_funnel_org_id,
                    message_text=(content or ""),
                    sender_number=sender_phone,
                )
                return
            from app.services import funnel_service
            _funnel_media = _inbound_media_for_message(
                db, _funnel_org_id, message, msg_type,
                access_token=(number_row.get("access_token") or "").strip() or None,
            )
            funnel_service.handle_inbound(
                db=db, number_row=number_row, sender_phone=sender_phone,
                contact_name=contact_name, msg_type=msg_type, content=content,
                msg_id=msg_id, interactive_payload=interactive_payload,
                referral=message.get("referral") or {},
                media=_funnel_media,
            )
            return
 
    # ── OWNER QUERY: check if sender is the org owner (path A — number in leads/customers) ──
    # Unlikely but safe: if owner's number happens to be in leads/customers table,
    # catch it here before opt-keyword handler fires.
    if org_id and _is_org_owner(db, org_id, sender_phone):
        logger.info("[OQ] owner message org=%s — routing to owner query handler (path A)", org_id)
        from app.services.owner_query_service import handle_owner_query
        handle_owner_query(
            db=db, org_id=org_id,
            message_text=(content or ""),
            sender_number=sender_phone,
        )
        return

    # REALTOR-LINE-1: a registered realtor (profile WhatsApp number, role sales_agent / affiliate_partner) gets the realtor menu
    # instead of the buyer flow. Only on organisations with whatsapp_triage_config.realtor_line.enabled; never raises.
    if org_id:
        from app.services import realtor_service
        if realtor_service.handle_inbound(db, org_id, sender_phone, contact_name, msg_type, content, interactive_payload):
            return

    if org_id and msg_type == "text" and content:
        if _handle_opt_keywords(db, content, sender_phone, org_id, customer_id, lead_id):
            return

    if not org_id:
        org_id = _lookup_org_by_phone_number_id(db, phone_number_id)
        logger.info("[WH] unknown number — org_id from phone_number_id=%s", org_id)
        if not org_id:
            logger.info("[WH] no org found — dropping message")
            return
 
        # ── OWNER QUERY: check if sender is the org owner (path B — main path) ──
        # Owner's number is not in leads/customers table; org_id is resolved
        # via phone_number_id. Check before unknown-contact message save and
        # before all triage/session routing.
        if _is_org_owner(db, org_id, sender_phone):
            logger.info("[OQ] owner message org=%s — routing to owner query handler (path B)", org_id)
            from app.services.owner_query_service import handle_owner_query
            handle_owner_query(
                db=db, org_id=org_id,
                message_text=(content or ""),
                sender_number=sender_phone,
            )
            return
 
        # REALTOR-LINE-1 (path B): the realtor's own number is not a lead, so the org came from the receiving number
        from app.services import realtor_service as _realtor_service
        if _realtor_service.handle_inbound(db, org_id, sender_phone, contact_name, msg_type, content, interactive_payload):
            return

        # ── OWNER NUMBER GUARD ────────────────────────────────────────────
        # Belt-and-suspenders: if _is_org_owner returns True here it means
        # the owner's number was not caught at path B above (e.g. number
        # format edge case). Skip all lead/contact creation for the owner.
        if _is_org_owner(db, org_id, sender_phone):
            logger.info(
                "[OQ] owner number guard fired org=%s — skipping lead creation",
                org_id,
            )
            from app.services.owner_query_service import handle_owner_query
            handle_owner_query(
                db=db, org_id=org_id,
                message_text=(content or ""),
                sender_number=sender_phone,
            )
            return
        # ── END OWNER NUMBER GUARD ────────────────────────────────────────

        # Save inbound message for unknown contacts — ensures all messages
        # appear in the conversation thread regardless of contact status.
        # S14: failure is non-blocking — triage routing continues regardless.
        try:
            from datetime import datetime, timezone, timedelta
            _now_unknown = _now_iso()
            _window_expires_unknown = (
                datetime.now(timezone.utc) + timedelta(hours=24)
            ).isoformat()
            db.table("whatsapp_messages").insert({
                "org_id":            org_id,
                "direction":         "inbound",
                "message_type":      msg_type,
                "channel":           "whatsapp",
                "content":           content,
                "status":            "delivered",
                "meta_message_id":   msg_id or None,
                "window_open":       True,
                "window_expires_at": _window_expires_unknown,
                "sent_by":           None,
                "created_at":        _now_unknown,
            }).execute()
        except Exception as _save_exc:
            logger.warning(
                "_handle_inbound_message: unknown contact message save failed "
                "org=%s phone=%s: %s", org_id, sender_phone, _save_exc,
            )

        active_session = triage_service.get_active_session(db, org_id, sender_phone)
        logger.info("[WH] active_session=%s", active_session)
        if active_session:
            # Only attempt commerce state restore for orgs actually in a commerce mode.
            # Fetching org mode here prevents _restore_commerce_state_if_open from
            # finding a stale open commerce_session on a consultative/human org and
            # hijacking what should be a triage qualification routing.
            try:
                _mode_r = (
                    db.table("organisations")
                    .select("sales_mode, whatsapp_sales_mode")
                    .eq("id", org_id).maybe_single().execute()
                )
                _mode_d = _mode_r.data
                if isinstance(_mode_d, list):
                    _mode_d = _mode_d[0] if _mode_d else None
                _is_commerce_mode = (
                    (_mode_d or {}).get("sales_mode") == "transactional"
                    or (_mode_d or {}).get("whatsapp_sales_mode") == "bot"
                )
            except Exception:
                _is_commerce_mode = False
            if not active_session.get("commerce_state") and _is_commerce_mode:
                _restore_commerce_state_if_open(db, org_id, sender_phone, active_session)
            if (active_session.get("commerce_state") or "") in COMMERCE_STATES:
                logger.info("[WH] routing to commerce handler state=%s", active_session.get('commerce_state'))
                _handle_commerce_message(
                    db=db, org_id=org_id, phone_number=sender_phone,
                    message=message, session=active_session,
                    msg_type=msg_type, content=content,
                    interactive_payload=interactive_payload, contact_name=contact_name,
                )
                return
            logger.info("[WH] routing to session handler")
            triage_service.handle_session_message(
                db=db, org_id=org_id, phone_number=sender_phone,
                session=active_session, msg_type=msg_type, content=content,
                interactive_payload=interactive_payload, contact_name=contact_name,
                now_ts=_now_iso(),
            )
            return

        org_behavior_result = (
            db.table("organisations")
            .select("unknown_contact_behavior, whatsapp_triage_config, whatsapp_phone_id, sales_mode, whatsapp_sales_mode, shopify_connected")
            .eq("id", org_id)
            .maybe_single()
            .execute()
        )
        org_behavior = org_behavior_result.data
        if isinstance(org_behavior, list):
            org_behavior = org_behavior[0] if org_behavior else None
        behavior = (org_behavior or {}).get("unknown_contact_behavior", "triage_first")
        triage_config = (org_behavior or {}).get("whatsapp_triage_config")
        sales_mode = (org_behavior or {}).get("sales_mode", "consultative")
        wa_sales_mode = (org_behavior or {}).get("whatsapp_sales_mode", "human")
        logger.info("[WH] behavior=%s sales_mode=%s wa_sales_mode=%s", behavior, sales_mode, wa_sales_mode)

        if sales_mode == "transactional" or wa_sales_mode == "bot":
            _shopify_ok = (org_behavior or {}).get("shopify_connected", False)
            if _shopify_ok:
                logger.info("[WH] transactional mode — sending to commerce entry")
                session = triage_service.get_or_create_session(db, org_id, sender_phone)
                if not session:
                    session = triage_service.get_active_session(db, org_id, sender_phone)
                    logger.info("[WH] transactional: reused existing session=%s", session and session.get("id"))
                if session:
                    triage_service._action_transactional_entry(db, org_id, sender_phone, session["id"], contact_name)
                return

        elif sales_mode == "hybrid":
            logger.info("[WH] hybrid mode — sending hybrid gate")
            session = triage_service.get_or_create_session(db, org_id, sender_phone)
            if not session:
                session = triage_service.get_active_session(db, org_id, sender_phone)
                logger.info("[WH] hybrid: reused existing session=%s", session and session.get("id"))
            if not session:
                logger.info("[WH] hybrid: expired session blocking creation — clearing for %s", sender_phone)
                try:
                    db.table("whatsapp_sessions").delete().eq("org_id", org_id).eq("phone_number", sender_phone).execute()
                    session = triage_service.create_session(db=db, org_id=org_id, phone_number=sender_phone)
                    logger.info("[WH] hybrid: fresh session created=%s", session and session.get("id"))
                except Exception as exc:
                    logger.warning("[WH] hybrid: could not clear expired session for %s: %s", sender_phone, exc)
            if session:
                triage_service.send_hybrid_entry_choice(
                    db, org_id, sender_phone, contact_name=contact_name, msg_id=msg_id,
                )
            else:
                logger.warning("[WH] hybrid: could not get or create session for %s", sender_phone)
            return

        if behavior == "qualify_immediately":
            logger.info("[WH] qualify_immediately path")
            from app.services import wa_plan_service as _wa_plan
            if not _wa_plan.leads_on(db, org_id):
                # AP-5a: the plan has no WhatsApp lead capture. The message is already saved in Conversations.
                logger.info("[WH] wa_leads off for org=%s - not creating a lead", org_id)
                _wa_plan.tell_team(db, org_id, sender_phone, contact_name, content)
                return
            provisional_name = (contact_name or "").strip() or sender_phone
            try:
                _referral = message.get("referral") or {}
                _wa_utm_source  = None
                _wa_campaign_id = None
                _wa_utm_ad      = None
                if _referral:
                    _wa_utm_source  = "facebook"
                    _wa_campaign_id = _referral.get("ctwa_clid") or _referral.get("ref")
                    _wa_utm_ad      = _referral.get("headline") or None
                # [ref:] tag overrides only if no Meta referral object present
                if _ref_attribution:
                    if not _wa_utm_source:
                        _wa_utm_source  = _ref_attribution.get("utm_source")
                    if not _wa_campaign_id:
                        _wa_campaign_id = _ref_attribution.get("utm_campaign")
                    if not _wa_utm_ad:
                        _wa_utm_ad      = _ref_attribution.get("utm_ad")
                new_lead_payload = LeadCreate(
                    full_name=provisional_name, phone=sender_phone, whatsapp=sender_phone,
                    source=LeadSource.whatsapp_inbound.value,
                    problem_stated=content if msg_type == "text" else None,
                )
                new_lead = lead_service.create_lead(
                    db=db, org_id=org_id, user_id="system", payload=new_lead_payload,
                    utm_source=_wa_utm_source, campaign_id=_wa_campaign_id,
                    entry_path="whatsapp", utm_ad=_wa_utm_ad,
                )
                lead_id     = new_lead["id"]
                assigned_to = new_lead.get("assigned_to")
                logger.info("Auto-created lead %s for inbound WhatsApp from %s (org=%s)", lead_id, sender_phone, org_id)
            except Exception as exc:
                detail = getattr(exc, "detail", {}) or {}
                code   = detail.get("code", "") if isinstance(detail, dict) else str(detail)
                if code == ErrorCode.DUPLICATE_DETECTED:
                    logger.info("Duplicate on auto-create for %s — re-looking up", sender_phone)
                    # XORG-1: scope to the already-resolved receiving org_id,
                    # never an unscoped global scan.
                    org_id, customer_id, lead_id, assigned_to = _lookup_record_by_phone(
                        db, sender_phone, org_id=org_id,
                    )
                    if not lead_id and not customer_id:
                        logger.warning("Re-lookup after duplicate also found nothing for %s", sender_phone)
                        return
                else:
                    logger.error("Failed to auto-create lead for %s: %s", sender_phone, exc)
                    return
        else:
            logger.info("[WH] triage_first path — creating lead then sending menu")
            from app.services import wa_plan_service as _wa_plan
            if not _wa_plan.leads_on(db, org_id):
                # AP-5a: the plan has no WhatsApp lead capture. The message is already saved in Conversations.
                logger.info("[WH] wa_leads off for org=%s - not creating a lead", org_id)
                _wa_plan.tell_team(db, org_id, sender_phone, contact_name, content)
                return
            # Create the lead immediately so it appears in the pipeline on first message.
            # If the lead already exists (repeat message), DUPLICATE_DETECTED is caught silently.
            # The triage action handlers (_action_qualify, _action_route_to_role) will
            # handle the lead record when the contact taps a menu option.
            try:
                _referral       = message.get("referral") or {}
                _wa_utm_source  = "facebook" if _referral else None
                _wa_campaign_id = (_referral.get("ctwa_clid") or _referral.get("ref")) if _referral else None
                _wa_utm_ad      = (_referral.get("headline") or None) if _referral else None
                # [ref:] tag overrides only if no Meta referral object present
                if _ref_attribution:
                    if not _wa_utm_source:
                        _wa_utm_source  = _ref_attribution.get("utm_source")
                    if not _wa_campaign_id:
                        _wa_campaign_id = _ref_attribution.get("utm_campaign")
                    if not _wa_utm_ad:
                        _wa_utm_ad      = _ref_attribution.get("utm_ad")
                _triage_lead_payload = LeadCreate(
                    full_name=(contact_name or "").strip() or sender_phone,
                    phone=sender_phone,
                    whatsapp=sender_phone,
                    source=LeadSource.whatsapp_inbound.value,
                    problem_stated=content if msg_type == "text" else None,
                )
                _triage_lead = lead_service.create_lead(
                    db=db, org_id=org_id, user_id=None,
                    payload=_triage_lead_payload,
                    utm_source=_wa_utm_source,
                    campaign_id=_wa_campaign_id,
                    entry_path="whatsapp",
                    utm_ad=_wa_utm_ad,
                )
                logger.info("[WH] triage_first: lead created %s for %s", _triage_lead.get("id"), sender_phone)
            except Exception as _lead_exc:
                _detail = getattr(_lead_exc, "detail", {}) or {}
                _code = _detail.get("code", "") if isinstance(_detail, dict) else str(_detail)
                if _code == ErrorCode.DUPLICATE_DETECTED:
                    logger.info("[WH] triage_first: lead already exists for %s — skipping creation", sender_phone)
                else:
                    logger.warning("[WH] triage_first: lead creation failed for %s: %s", sender_phone, _lead_exc)

            # CATALOG-5 / AD-INQUIRY: If the first message is a catalog product
            # intent or ad inquiry, skip the triage menu and route to the rep.
            if msg_type == "text" and content:
                _triage_ad_inquiry = _is_ad_inquiry_intent(content)
                if _triage_ad_inquiry:
                    _triage_lead_id = locals().get("_triage_lead", {}).get("id") if "_triage_lead" in locals() else None
                    logger.info("[AD-INQUIRY] ad inquiry on first message lead=%s — skipping triage menu", _triage_lead_id)
                    _now_triage_ad = _now_iso()
                    if _triage_lead_id:
                        try:
                            db.table("leads").update({
                                "problem_stated": "Saw an ad and wants to learn more",
                            }).eq("id", _triage_lead_id).eq("org_id", org_id).execute()
                        except Exception as _ad_pi_exc:
                            logger.warning("[AD-INQUIRY] triage: lead update failed: %s", _ad_pi_exc)
                        try:
                            from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send
                            from datetime import datetime, timezone, timedelta
                            _ad_phone_id, _ad_token, _ = _get_org_wa_credentials(db, org_id)
                            _ad_phone_id = (_ad_phone_id or "").strip()
                            _ad_first = ((contact_name or "").split() or [""])[0]
                            _ad_msg = (
                                f"Hi {_ad_first}! 👋 Thanks for reaching out. "
                                "One of our team will be in touch with you shortly to help."
                                if _ad_first else
                                "Hi there! 👋 Thanks for reaching out. "
                                "One of our team will be in touch with you shortly to help."
                            )
                            if _ad_phone_id and _ad_token:
                                _call_meta_send(_ad_phone_id, {
                                    "messaging_product": "whatsapp",
                                    "to": sender_phone,
                                    "type": "text",
                                    "text": {"body": _ad_msg},
                                }, token=_ad_token)
                                try:
                                    _ad_win = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
                                    db.table("whatsapp_messages").insert({
                                        "org_id":            org_id,
                                        "lead_id":           _triage_lead_id,
                                        "direction":         "outbound",
                                        "message_type":      "text",
                                        "content":           _ad_msg,
                                        "status":            "sent",
                                        "window_open":       True,
                                        "window_expires_at": _ad_win,
                                        "sent_by":           None,
                                        "created_at":        _now_triage_ad,
                                    }).execute()
                                except Exception as _ad_save_exc:
                                    logger.warning("[AD-INQUIRY] triage: msg save failed: %s", _ad_save_exc)
                        except Exception as _ad_conf_exc:
                            logger.warning("[AD-INQUIRY] triage: confirmation failed: %s", _ad_conf_exc)
                        try:
                            _ad_assigned = locals().get("_triage_lead", {}).get("assigned_to")
                            if not _ad_assigned:
                                _ad_ur = db.table("users").select("id, roles(template)").eq("org_id", org_id).execute()
                                for _ad_u in (_ad_ur.data or []):
                                    if (_ad_u.get("roles") or {}).get("template", "").lower() == "owner":
                                        _ad_assigned = _ad_u["id"]
                                        break
                            if _ad_assigned:
                                db.table("notifications").insert({
                                    "org_id":        org_id,
                                    "user_id":       _ad_assigned,
                                    "type":          "new_lead",
                                    "title":         f"New lead from ad: {contact_name or sender_phone}",
                                    "body":          "Came from an ad landing page — no qualification needed. Reach out now.",
                                    "resource_type": "lead",
                                    "resource_id":   _triage_lead_id,
                                    "is_read":       False,
                                    "created_at":    _now_triage_ad,
                                }).execute()
                        except Exception as _ad_notif_exc:
                            logger.warning("[AD-INQUIRY] triage: notification failed: %s", _ad_notif_exc)
                        try:
                            db.table("lead_qualification_sessions").insert({
                                "org_id":                 org_id,
                                "lead_id":                _triage_lead_id,
                                "ai_active":              False,
                                "stage":                  "handed_off",
                                "current_question_index": 0,
                                "answers":                {"ad_inquiry": True},
                                "created_at":             _now_triage_ad,
                                "last_message_at":        _now_triage_ad,
                                "handed_off_at":          _now_triage_ad,
                                "handoff_summary":        "Lead came from ad landing page. Qualification skipped.",
                            }).execute()
                        except Exception as _ad_sess_exc:
                            logger.warning("[AD-INQUIRY] triage: qual session mark failed: %s", _ad_sess_exc)
                    logger.info("[AD-INQUIRY] triage: ad inquiry handled lead=%s", _triage_lead_id)
                    if _triage_lead_id:
                        return
                    # _triage_lead_id is None (duplicate) — fall through to triage menu

                _triage_intent_title = _is_catalog_product_intent(content)
                if _triage_intent_title:
                    _triage_lead_id = locals().get("_triage_lead", {}).get("id") if "_triage_lead" in locals() else None
                    logger.info(
                        "[CATALOG-5] product intent on first message title=%r lead=%s — skipping triage menu",
                        _triage_intent_title, _triage_lead_id,
                    )
                    _now_triage = _now_iso()
                    # Store product intent on lead
                    if _triage_lead_id:
                        try:
                            db.table("leads").update({
                                "problem_stated": f"Interested in: {_triage_intent_title}",
                            }).eq("id", _triage_lead_id).eq("org_id", org_id).execute()
                        except Exception as _pi_exc:
                            logger.warning("[CATALOG-5] triage: lead update failed: %s", _pi_exc)
                        # Send confirmation
                        try:
                            from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send
                            from datetime import datetime, timezone, timedelta
                            _ti_phone_id, _ti_token, _ = _get_org_wa_credentials(db, org_id)
                            _ti_phone_id = (_ti_phone_id or "").strip()
                            _ti_first = ((contact_name or "").split() or [""])[0]
                            _ti_msg = (
                                f"Hi {_ti_first}! 👋 Thanks for your interest in the *{_triage_intent_title}*. "
                                "One of our team will be in touch with you shortly."
                                if _ti_first else
                                f"Thanks for your interest in the *{_triage_intent_title}*! 👋 "
                                "One of our team will be in touch with you shortly."
                            )
                            if _ti_phone_id and _ti_token:
                                _call_meta_send(_ti_phone_id, {
                                    "messaging_product": "whatsapp",
                                    "to": sender_phone,
                                    "type": "text",
                                    "text": {"body": _ti_msg},
                                }, token=_ti_token)
                                try:
                                    _ti_win = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
                                    db.table("whatsapp_messages").insert({
                                        "org_id":            org_id,
                                        "lead_id":           _triage_lead_id,
                                        "direction":         "outbound",
                                        "message_type":      "text",
                                        "content":           _ti_msg,
                                        "status":            "sent",
                                        "window_open":       True,
                                        "window_expires_at": _ti_win,
                                        "sent_by":           None,
                                        "created_at":        _now_triage,
                                    }).execute()
                                except Exception as _ti_save_exc:
                                    logger.warning("[CATALOG-5] triage: msg save failed: %s", _ti_save_exc)
                        except Exception as _ti_conf_exc:
                            logger.warning("[CATALOG-5] triage: confirmation failed: %s", _ti_conf_exc)
                        # Notify rep
                        try:
                            _ti_assigned = (_triage_lead or {}).get("assigned_to")
                            if not _ti_assigned:
                                _ti_ur = db.table("users").select("id, roles(template)").eq("org_id", org_id).execute()
                                for _ti_u in (_ti_ur.data or []):
                                    if (_ti_u.get("roles") or {}).get("template", "").lower() == "owner":
                                        _ti_assigned = _ti_u["id"]
                                        break
                            if _ti_assigned:
                                db.table("notifications").insert({
                                    "org_id":        org_id,
                                    "user_id":       _ti_assigned,
                                    "type":          "new_lead",
                                    "title":         f"Lead wants to buy: {contact_name or sender_phone}",
                                    "body":          f"Interested in: {_triage_intent_title}. Came from the product catalog — no qualification needed.",
                                    "resource_type": "lead",
                                    "resource_id":   _triage_lead_id,
                                    "is_read":       False,
                                    "created_at":    _now_triage,
                                }).execute()
                        except Exception as _ti_notif_exc:
                            logger.warning("[CATALOG-5] triage: notification failed: %s", _ti_notif_exc)
                        # Mark qual session as handed_off
                        try:
                            db.table("lead_qualification_sessions").insert({
                                "org_id":                 org_id,
                                "lead_id":                _triage_lead_id,
                                "ai_active":              False,
                                "stage":                  "handed_off",
                                "current_question_index": 0,
                                "answers":                {"catalog_product_intent": _triage_intent_title},
                                "created_at":             _now_triage,
                                "last_message_at":        _now_triage,
                                "handed_off_at":          _now_triage,
                                "handoff_summary":        f"Lead came from catalog page and chose: {_triage_intent_title}. Qualification bot skipped.",
                            }).execute()
                        except Exception as _ti_sess_exc:
                            logger.warning("[CATALOG-5] triage: qual session mark failed: %s", _ti_sess_exc)
                    logger.info("[CATALOG-5] triage: catalog intent handled lead=%s", _triage_lead_id)
                    if _triage_lead_id:
                        return
                    # _triage_lead_id is None (duplicate lead) — fall through to triage menu

            from app.services import wa_plan_service as _wa_plan
            if not _wa_plan.menu_on(db, org_id):
                # AP-5a: the plan has no WhatsApp menu. The lead already exists and the team sees it as usual.
                logger.info("[WH] wa_menu off for org=%s - not sending the menu", org_id)
                return
            from app.services.whatsapp_service import send_triage_menu
            try:
                send_triage_menu(db=db, org_id=org_id, phone_number=sender_phone, section="unknown", contact_name=contact_name)
                logger.info("[WH] triage menu sent successfully")
                _new_session = triage_service.get_or_create_session(db=db, org_id=org_id, phone_number=sender_phone)
                # Store first message content in session_data for source attribution
                if _new_session and content:
                    try:
                        db.table("whatsapp_sessions").update({
                            "session_data": {"first_message": content}
                        }).eq("id", _new_session["id"]).execute()
                    except Exception as _sd_exc:
                        logger.warning("[WH] session_data first_message save failed: %s", _sd_exc)
                logger.info("[WH] session created or retrieved")
            except Exception as exc:
                logger.warning("[WH] triage menu FAILED: %s", exc)
            return

    now_ts = _now_iso()
    window_expires = (
        datetime.now(timezone.utc) + timedelta(hours=24)
    ).isoformat()

    # For inbound voice notes — download from Meta and store in Supabase Storage
    # so reps can play audio back in the Conversations thread.
    # S14: failure returns None, message is still saved without media_url.
    # NEW — also handles document, and captures storage_path
    _inbound_media_url: Optional[str] = None
    _inbound_storage_path: Optional[str] = None
    if msg_type == "audio" and locals().get("_audio_media_id") and org_id:
        _inbound_media_url, _inbound_storage_path = _fetch_and_store_media(
            db, org_id, _audio_media_id, _audio_mime
        )
    elif msg_type == "image" and locals().get("_image_media_id") and org_id:
        _inbound_media_url, _inbound_storage_path = _fetch_and_store_media(
            db, org_id, _image_media_id, _image_mime
        )
    elif msg_type == "video" and locals().get("_video_media_id") and org_id:
        _inbound_media_url, _inbound_storage_path = _fetch_and_store_media(
            db, org_id, _video_media_id, _video_mime
        )
    elif msg_type == "document" and org_id:
        _doc_media_id = (message.get("document") or {}).get("id")
        _doc_mime     = (message.get("document") or {}).get("mime_type", "application/pdf")
        _doc_filename = (message.get("document") or {}).get("filename") or "document"
        if _doc_media_id:
            _inbound_media_url, _inbound_storage_path = _fetch_and_store_media(
                db, org_id, _doc_media_id, _doc_mime, filename=_doc_filename
            )
            # Use the actual filename as content so the bubble can display it
            content = _doc_filename

    row: dict = {
        "org_id":          org_id,
        "direction":       "inbound",
        "message_type":    msg_type,
        "content":         content,
        "media_url":       _inbound_media_url,
        "storage_path":    _inbound_storage_path,
        "status":          "delivered",
        "meta_message_id": msg_id,
        "reply_to_message_id": _reply_to_id,
        "window_open":     True,
        "window_expires_at": window_expires,
        "sent_by":         None,
        "created_at":      now_ts,
    }
    if customer_id:
        row["customer_id"] = customer_id
    if lead_id:
        row["lead_id"] = lead_id

    try:
        db.table("whatsapp_messages").insert(row).execute()
    except Exception as exc:
        logger.error("Failed to save inbound WhatsApp message: %s", exc)
        return

    # ── Post-save: last_activity_at + smart re-engagement notification ──────────
    # Placed here — before any early returns — so bubbling and notifications
    # are never skipped regardless of which handler path exits next.
    if lead_id and org_id:
        # 1. Bubble lead to top of pipeline list
        try:
            db.table("leads").update({"last_activity_at": now_ts}) \
              .eq("id", lead_id).eq("org_id", org_id).execute()
        except Exception as _act_exc:
            logger.warning("last_activity_at update failed lead=%s: %s", lead_id, _act_exc)

        # 2. Smart notification — only fire if 4+ hour gap since last inbound.
        #    Keeps active conversations quiet; catches next-day re-engagement.
        if assigned_to:
            try:
                _prev_r = (
                    db.table("whatsapp_messages")
                    .select("created_at")
                    .eq("org_id", org_id)
                    .eq("lead_id", lead_id)
                    .eq("direction", "inbound")
                    .neq("meta_message_id", msg_id)
                    .order("created_at", desc=True)
                    .limit(1)
                    .execute()
                )
                _prev_rows = _prev_r.data or []
                _prev_row  = (_prev_rows[0] if isinstance(_prev_rows, list) and _prev_rows
                              else _prev_rows if isinstance(_prev_rows, dict) else {})
                _last_ts   = _prev_row.get("created_at") if _prev_row else None

                _should_notify = True
                if _last_ts:
                    try:
                        _gap_h = (
                            datetime.now(timezone.utc)
                            - datetime.fromisoformat(_last_ts.replace("Z", "+00:00"))
                        ).total_seconds() / 3600
                        _should_notify = _gap_h >= 4.0
                    except Exception:
                        _should_notify = True  # fail-open

                if _should_notify:
                    _display = contact_name or sender_phone
                    db.table("notifications").insert({
                        "org_id":        org_id,
                        "user_id":       assigned_to,
                        "title":         f"New WhatsApp message from {_display}",
                        "body":          content or f"[{msg_type}]",
                        "type":          "whatsapp_reply",
                        "resource_type": "lead",
                        "resource_id":   lead_id,
                        "is_read":       False,
                        "created_at":    now_ts,
                    }).execute()
            except Exception as _notif_exc:
                logger.warning(
                    "Smart re-engagement notification failed lead=%s: %s", lead_id, _notif_exc
                )

    # ── Post-save: customer bubbling + smart re-engagement notification ──────────
    # Mirror of the lead block above — fires for every inbound message from a known
    # customer. Updates last_activity_at so the customer bubbles to the top of the
    # CustomerList, and notifies the assigned rep + all ops managers.
    if customer_id and org_id:
        # 1. Bubble customer to top of list
        try:
            db.table("customers").update({"last_activity_at": now_ts}) \
              .eq("id", customer_id).eq("org_id", org_id).execute()
        except Exception as _cact_exc:
            logger.warning("last_activity_at update failed customer=%s: %s", customer_id, _cact_exc)

        # 2. Smart notification — only fire if 4+ hour gap since last inbound.
        if assigned_to:
            try:
                _cprev_r = (
                    db.table("whatsapp_messages")
                    .select("created_at")
                    .eq("org_id", org_id)
                    .eq("customer_id", customer_id)
                    .eq("direction", "inbound")
                    .neq("meta_message_id", msg_id)
                    .order("created_at", desc=True)
                    .limit(1)
                    .execute()
                )
                _cprev_rows = _cprev_r.data or []
                _cprev_row  = (_cprev_rows[0] if isinstance(_cprev_rows, list) and _cprev_rows
                               else _cprev_rows if isinstance(_cprev_rows, dict) else {})
                _clast_ts   = _cprev_row.get("created_at") if _cprev_row else None

                _cshould_notify = True
                if _clast_ts:
                    try:
                        _cgap_h = (
                            datetime.now(timezone.utc)
                            - datetime.fromisoformat(_clast_ts.replace("Z", "+00:00"))
                        ).total_seconds() / 3600
                        _cshould_notify = _cgap_h >= 4.0
                    except Exception:
                        _cshould_notify = True  # fail-open

                if _cshould_notify:
                    _cdisplay = contact_name or sender_phone
                    # Notify assigned rep
                    db.table("notifications").insert({
                        "org_id":        org_id,
                        "user_id":       assigned_to,
                        "title":         f"Customer messaged: {_cdisplay}",
                        "body":          content or f"[{msg_type}]",
                        "type":          "whatsapp_reply",
                        "resource_type": "customer",
                        "resource_id":   customer_id,
                        "is_read":       False,
                        "created_at":    now_ts,
                    }).execute()
                    # Also notify all ops managers (who may not be the assigned rep)
                    try:
                        _mgr_r = (
                            db.table("users")
                            .select("id, roles(template)")
                            .eq("org_id", org_id)
                            .eq("is_active", True)
                            .execute()
                        )
                        for _mgr in (_mgr_r.data or []):
                            _tmpl = ((_mgr.get("roles") or {}).get("template") or "").lower()
                            if _tmpl in ("owner", "ops_manager") and _mgr["id"] != assigned_to:
                                db.table("notifications").insert({
                                    "org_id":        org_id,
                                    "user_id":       _mgr["id"],
                                    "title":         f"Customer messaged: {_cdisplay}",
                                    "body":          content or f"[{msg_type}]",
                                    "type":          "whatsapp_reply",
                                    "resource_type": "customer",
                                    "resource_id":   customer_id,
                                    "is_read":       False,
                                    "created_at":    now_ts,
                                }).execute()
                    except Exception as _mgr_exc:
                        logger.warning(
                            "Ops manager notification failed customer=%s: %s",
                            customer_id, _mgr_exc,
                        )
            except Exception as _cnotif_exc:
                logger.warning(
                    "Customer re-engagement notification failed customer=%s: %s",
                    customer_id, _cnotif_exc,
                )

    reengaged_from_nurture = False
    if lead_id and not customer_id:
        try:
            nurture_check = (
                db.table("leads").select("nurture_track").eq("id", lead_id).maybe_single().execute()
            )
            nurture_data = nurture_check.data
            if isinstance(nurture_data, list):
                nurture_data = nurture_data[0] if nurture_data else None
            if (nurture_data or {}).get("nurture_track"):
                if msg_type == "text" and content:
                    from app.services.nurture_service import is_unsubscribe_signal, mark_lead_unsubscribed
                    if is_unsubscribe_signal(content):
                        mark_lead_unsubscribed(db=db, org_id=org_id, lead_id=lead_id, now_ts=now_ts)
                        logger.info("Lead %s opted out of nurture via unsubscribe signal", lead_id)
                        return
                from app.services.nurture_service import handle_re_engagement
                handle_re_engagement(db=db, org_id=org_id, lead_id=lead_id, assigned_to=assigned_to, now_ts=now_ts)
                reengaged_from_nurture = True
        except Exception as exc:
            logger.warning("Re-engagement check failed for lead %s — continuing: %s", lead_id, exc)

    if lead_id and not customer_id and not reengaged_from_nurture and msg_type == "text":
        try:
            _has_active_session = False
            try:
                _sess = (
                    db.table("lead_qualification_sessions")
                    .select("id").eq("lead_id", lead_id).eq("org_id", org_id).eq("ai_active", True).execute()
                )
                _has_active_session = bool(_sess.data)
            except Exception:
                _has_active_session = True
            if not _has_active_session:
                from app.services.nurture_service import is_not_ready_signal, graduate_lead_self_identified
                if content and is_not_ready_signal(content):
                    lead_status = (
                        db.table("leads").select("nurture_track, stage").eq("id", lead_id).maybe_single().execute()
                    )
                    lead_status_data = lead_status.data or {}
                    if isinstance(lead_status_data, list):
                        lead_status_data = lead_status_data[0] if lead_status_data else {}
                    if not (lead_status_data or {}).get("nurture_track"):
                        graduate_lead_self_identified(
                            db=db, org_id=org_id, lead_id=lead_id, assigned_to=assigned_to, now_ts=now_ts,
                        )
                        logger.info("Lead %s self-identified as not ready — graduated to nurture", lead_id)
        except Exception as exc:
            logger.warning("Not-ready detection failed for lead %s — continuing: %s", lead_id, exc)

    ai_is_paused = False
    if lead_id or customer_id:
        try:
            _ai_table = "leads" if lead_id else "customers"
            _ai_id    = lead_id or customer_id
            _paused_r = (
                db.table(_ai_table).select("ai_paused")
                .eq("id", _ai_id).eq("org_id", org_id).maybe_single().execute()
            )
            _pd = _paused_r.data
            if isinstance(_pd, list):
                _pd = _pd[0] if _pd else None
            ai_is_paused = bool((_pd or {}).get("ai_paused", False))
            if ai_is_paused:
                logger.info("[WH] AI paused for %s=%s — routing to rep notification only", _ai_table.rstrip("s"), _ai_id)
        except Exception as _pause_exc:
            logger.warning("ai_paused check failed for %s — defaulting to AI active: %s", lead_id or customer_id, _pause_exc)
            ai_is_paused = False

    if lead_id and not customer_id and not ai_is_paused:
        # Check for active triage session first — lead may be mid-triage (triage_first
        # path creates the lead on first message, option tap arrives as second message).
        # If a triage session is active, route there before attempting qualification.
        _lead_triage_session = triage_service.get_active_session(db, org_id, sender_phone)
        if _lead_triage_session:
            _triage_state = _lead_triage_session.get("session_state", "")
            if _triage_state in ("triage_sent", "awaiting_identifier"):
                logger.info(
                    "[WH] known lead %s has active triage session (state=%s) — routing to triage handler",
                    lead_id, _triage_state,
                )
                triage_service.handle_session_message(
                    db=db, org_id=org_id, phone_number=sender_phone,
                    session=_lead_triage_session, msg_type=msg_type, content=content,
                    interactive_payload=interactive_payload, contact_name=contact_name,
                    now_ts=now_ts, section=_rm_section_for(_lead_triage_session, "unknown"),
                )
                return
            # Session exists but state is "active" or beyond — fall through to qualification handler

        # PRE-QUAL: Skip qualification bot if lead already has data from a Lead Ad form
        try:
            _any_qual = (
                db.table("lead_qualification_sessions")
                .select("id")
                .eq("lead_id", lead_id)
                .eq("org_id", org_id)
                .limit(1)
                .execute()
            )
            _has_any_qual_session = bool(_any_qual.data)
        except Exception:
            _has_any_qual_session = False

        if not _has_any_qual_session and _is_lead_pre_qualified(db, org_id, lead_id):
            _handle_pre_qualified_lead(
                db=db, org_id=org_id, lead_id=lead_id,
                phone_number=sender_phone, contact_name=contact_name,
                assigned_to=assigned_to, now_ts=now_ts,
            )
            return

        # QUAL-RECOMMEND: Intercept post-qualification CTA stages before
        # running the standard qualification turn handler. These stages keep
        # ai_active=True so the session is still found, but must be handled
        # by dedicated reply handlers — not the qualification question loop.
        try:
            _pqs_result = (
                db.table("lead_qualification_sessions")
                .select("id, stage, answers")
                .eq("lead_id", lead_id)
                .eq("org_id", org_id)
                .eq("ai_active", True)
                .order("created_at", desc=True)
                .limit(1)
                .execute()
            )
            _pqs_rows = (
                _pqs_result.data if isinstance(_pqs_result.data, list) else []
            )
            _pqs       = _pqs_rows[0] if _pqs_rows else None
            _pqs_stage = (_pqs or {}).get("stage")

            if _pqs_stage == "awaiting_pillow_upsell":
                _handle_pillow_upsell_reply(
                    db=db, org_id=org_id, lead_id=lead_id,
                    assigned_to=assigned_to,
                    interactive_payload=interactive_payload,
                    session=_pqs, now_ts=now_ts,
                )
                return

            if _pqs_stage == "awaiting_post_qual_cta":
                _handle_post_qual_cta_reply(
                    db=db, org_id=org_id, lead_id=lead_id,
                    assigned_to=assigned_to,
                    interactive_payload=interactive_payload,
                    session=_pqs, now_ts=now_ts,
                    msg_type=msg_type, content=content or "",
                )
                return

        except Exception as _pqs_exc:
            logger.warning(
                "_handle_inbound_message: post-qual stage check failed "
                "lead=%s — continuing to qualification turn: %s",
                lead_id, _pqs_exc,
            )

        # AD-INQUIRY: Ad landing page CTA — skip qualification, route to rep.
        if msg_type == "text" and content and _is_ad_inquiry_intent(content):
            logger.info("[AD-INQUIRY] known lead=%s — skipping qualification", lead_id)
            try:
                db.table("leads").update({
                    "problem_stated": "Saw an ad and wants to learn more",
                }).eq("id", lead_id).eq("org_id", org_id).execute()
            except Exception as _kl_ad_pi_exc:
                logger.warning("[AD-INQUIRY] known lead update failed: %s", _kl_ad_pi_exc)
            try:
                from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send
                from datetime import datetime, timezone, timedelta
                _kl_ad_phone_id, _kl_ad_token, _ = _get_org_wa_credentials(db, org_id)
                _kl_ad_phone_id = (_kl_ad_phone_id or "").strip()
                _kl_ad_first = ((contact_name or "").split() or [""])[0]
                _kl_ad_msg = (
                    f"Hi {_kl_ad_first}! 👋 Thanks for reaching out. "
                    "One of our team will be in touch with you shortly to help."
                    if _kl_ad_first else
                    "Hi there! 👋 Thanks for reaching out. "
                    "One of our team will be in touch with you shortly to help."
                )
                if _kl_ad_phone_id and _kl_ad_token:
                    _call_meta_send(_kl_ad_phone_id, {
                        "messaging_product": "whatsapp",
                        "to": sender_phone,
                        "type": "text",
                        "text": {"body": _kl_ad_msg},
                    }, token=_kl_ad_token)
                    try:
                        _kl_ad_win = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
                        db.table("whatsapp_messages").insert({
                            "org_id":            org_id,
                            "lead_id":           lead_id,
                            "direction":         "outbound",
                            "message_type":      "text",
                            "content":           _kl_ad_msg,
                            "status":            "sent",
                            "window_open":       True,
                            "window_expires_at": _kl_ad_win,
                            "sent_by":           None,
                            "created_at":        now_ts,
                        }).execute()
                    except Exception as _kl_ad_save_exc:
                        logger.warning("[AD-INQUIRY] known: msg save failed: %s", _kl_ad_save_exc)
            except Exception as _kl_ad_conf_exc:
                logger.warning("[AD-INQUIRY] known: confirmation failed: %s", _kl_ad_conf_exc)
            try:
                _kl_ad_notify = assigned_to
                if not _kl_ad_notify:
                    _kl_ur = db.table("users").select("id, roles(template)").eq("org_id", org_id).execute()
                    for _kl_u in (_kl_ur.data or []):
                        if (_kl_u.get("roles") or {}).get("template", "").lower() == "owner":
                            _kl_ad_notify = _kl_u["id"]
                            break
                if _kl_ad_notify:
                    db.table("notifications").insert({
                        "org_id":        org_id,
                        "user_id":       _kl_ad_notify,
                        "type":          "new_lead",
                        "title":         f"New lead from ad: {contact_name or sender_phone}",
                        "body":          "Came from an ad landing page — no qualification needed. Reach out now.",
                        "resource_type": "lead",
                        "resource_id":   lead_id,
                        "is_read":       False,
                        "created_at":    now_ts,
                    }).execute()
            except Exception as _kl_ad_notif_exc:
                logger.warning("[AD-INQUIRY] known: notification failed: %s", _kl_ad_notif_exc)
            try:
                db.table("lead_qualification_sessions").insert({
                    "org_id":                 org_id,
                    "lead_id":                lead_id,
                    "ai_active":              False,
                    "stage":                  "handed_off",
                    "current_question_index": 0,
                    "answers":                {"ad_inquiry": True},
                    "created_at":             now_ts,
                    "last_message_at":        now_ts,
                    "handed_off_at":          now_ts,
                    "handoff_summary":        "Lead came from ad landing page. Qualification skipped.",
                }).execute()
            except Exception as _kl_ad_sess_exc:
                logger.warning("[AD-INQUIRY] known: qual session mark failed: %s", _kl_ad_sess_exc)
            logger.info("[AD-INQUIRY] known lead handled lead=%s", lead_id)
            return

        # CATALOG-5: Product-intent classifier — matches the Variant A CTA pre-fill
        # pattern "Hi, I'm interested in the {title}" from the public catalog.
        # The lead has already chosen a specific product, so qualification is skipped.
        # Behaviour mirrors "I know what I want" → route_to_role (speak to sales rep).
        if msg_type == "text" and content:
            _intent_title = _is_catalog_product_intent(content)
            if _intent_title:
                logger.info(
                    "[CATALOG-5] product intent detected title=%r lead=%s — skipping qualification",
                    _intent_title, lead_id,
                )
                # 1. Store product intent on the lead record
                try:
                    db.table("leads").update({
                        "problem_stated": f"Interested in: {_intent_title}",
                    }).eq("id", lead_id).eq("org_id", org_id).execute()
                except Exception as _pi_exc:
                    logger.warning(
                        "[CATALOG-5] product intent lead update failed lead=%s: %s",
                        lead_id, _pi_exc,
                    )

                # 2. Send confirmation to the lead
                _lead_name_d = None  # initialised here so step 3 can safely reference it
                try:
                    from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send
                    from datetime import datetime, timezone, timedelta
                    _phone_id, _token, _ = _get_org_wa_credentials(db, org_id)
                    _phone_id = (_phone_id or "").strip()
                    _lead_name_r = db.table("leads").select("full_name").eq("id", lead_id).maybe_single().execute()
                    _lead_name_d = _lead_name_r.data
                    if isinstance(_lead_name_d, list):
                        _lead_name_d = _lead_name_d[0] if _lead_name_d else None
                    _lead_first = (((_lead_name_d or {}).get("full_name") or contact_name or "").split() or [""])[0]
                    _catalog_confirmation = (
                        f"Hi {_lead_first}! 👋 Thanks for your interest in the *{_intent_title}*. "
                        "One of our team will be in touch with you shortly."
                        if _lead_first else
                        f"Thanks for your interest in the *{_intent_title}*! 👋 "
                        "One of our team will be in touch with you shortly."
                    )
                    if _phone_id and _token:
                        _call_meta_send(_phone_id, {
                            "messaging_product": "whatsapp",
                            "to": sender_phone,
                            "type": "text",
                            "text": {"body": _catalog_confirmation},
                        }, token=_token)
                        try:
                            _win_exp = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
                            db.table("whatsapp_messages").insert({
                                "org_id":            org_id,
                                "lead_id":           lead_id,
                                "direction":         "outbound",
                                "message_type":      "text",
                                "content":           _catalog_confirmation,
                                "status":            "sent",
                                "window_open":       True,
                                "window_expires_at": _win_exp,
                                "sent_by":           None,
                                "created_at":        now_ts,
                            }).execute()
                        except Exception as _msg_save_exc:
                            logger.warning("[CATALOG-5] confirmation message save failed: %s", _msg_save_exc)
                except Exception as _conf_exc:
                    logger.warning("[CATALOG-5] confirmation send failed lead=%s: %s", lead_id, _conf_exc)

                # 3. Notify the assigned rep (or owner fallback)
                try:
                    _notify_uid = assigned_to
                    if not _notify_uid:
                        _users_r = db.table("users").select("id, roles(template)").eq("org_id", org_id).execute()
                        for _u in (_users_r.data or []):
                            if (_u.get("roles") or {}).get("template", "").lower() == "owner":
                                _notify_uid = _u["id"]
                                break
                    if _notify_uid:
                        _notif_lead_name = ((_lead_name_d or {}).get("full_name") or contact_name or sender_phone)
                        db.table("notifications").insert({
                            "org_id":        org_id,
                            "user_id":       _notify_uid,
                            "type":          "new_lead",
                            "title":         f"Lead wants to buy: {_notif_lead_name}",
                            "body":          f"Interested in: {_intent_title}. Came from the product catalog — no qualification needed.",
                            "resource_type": "lead",
                            "resource_id":   lead_id,
                            "is_read":       False,
                            "created_at":    now_ts,
                        }).execute()
                except Exception as _notif_exc:
                    logger.warning("[CATALOG-5] rep notification failed lead=%s: %s", lead_id, _notif_exc)

                # 4. Mark a qualification session as handed_off so qualification
                #    bot never fires on subsequent messages from this lead.
                try:
                    db.table("lead_qualification_sessions").insert({
                        "org_id":                 org_id,
                        "lead_id":                lead_id,
                        "ai_active":              False,
                        "stage":                  "handed_off",
                        "current_question_index": 0,
                        "answers":                {"catalog_product_intent": _intent_title},
                        "created_at":             now_ts,
                        "last_message_at":        now_ts,
                        "handed_off_at":          now_ts,
                        "handoff_summary":        f"Lead came from catalog page and chose: {_intent_title}. Qualification bot skipped.",
                    }).execute()
                except Exception as _sess_exc:
                    logger.warning("[CATALOG-5] qual session mark failed lead=%s: %s", lead_id, _sess_exc)

                logger.info("[CATALOG-5] catalog intent handled — routed to rep, qual skipped lead=%s", lead_id)
                return  # Do NOT fall through to qualification

        try:
            _handle_structured_qualification_turn(
                db=db, org_id=org_id, lead_id=lead_id,
                assigned_to=assigned_to, content=content or f"[{msg_type}]",
                interactive_payload=interactive_payload, now_ts=now_ts,
            )
            return
        except Exception as exc:
            logger.warning(
                "Qualification turn failed for lead %s — checking post-handoff path: %s",
                lead_id, exc,
            )
            # Commerce routing — if lead is currently in a commerce flow (e.g. was
            # sent a product list via the post-handoff path), route interactive
            # messages (product selections, Speak to Sales) to the commerce handler
            # before falling through to the text-only post-handoff handler.
            try:
                # Post-handoff leads may not have a whatsapp_session row.
                # Check for an open commerce_session directly — if one exists,
                # the lead is mid-commerce-flow and the message must go there.
                _ph_session = triage_service.get_active_session(db, org_id, sender_phone)
                _open_cs = (
                    db.table("commerce_sessions")
                    .select("id")
                    .eq("org_id", org_id)
                    .eq("phone_number", sender_phone)
                    .in_("status", ["open", "checkout_sent"])
                    .limit(1)
                    .execute()
                )
                _has_open_commerce = bool((_open_cs.data or []))
                if _has_open_commerce or (
                    _ph_session and (_ph_session.get("commerce_state") or "") in COMMERCE_STATES
                ):
                    if not _ph_session:
                        _ph_session = triage_service.get_or_create_session(db, org_id, sender_phone)
                    if _ph_session:
                        if not _ph_session.get("commerce_state") and _has_open_commerce:
                            _restore_commerce_state_if_open(db, org_id, sender_phone, _ph_session)
                        _handle_commerce_message(
                            db=db, org_id=org_id, phone_number=sender_phone,
                            message=message, session=_ph_session,
                            msg_type=msg_type, content=content,
                            interactive_payload=interactive_payload, contact_name=contact_name,
                        )
                        return
            except Exception as _ce:
                logger.warning("Commerce routing in post-handoff path failed lead=%s: %s", lead_id, _ce)
            if content:
                _lead_name = "Lead"
                try:
                    _ln = (
                        db.table("leads").select("full_name").eq("id", lead_id).maybe_single().execute()
                    )
                    _ld = _ln.data
                    if isinstance(_ld, list):
                        _ld = _ld[0] if _ld else None
                    _lead_name = (_ld or {}).get("full_name") or "Lead"
                except Exception:
                    pass
                # RETURN-MENU-1: a greeting / "menu" from an existing lead gets the menu again
                if msg_type == "text" and _rm_is_menu_request(content) and not ai_is_paused and _rm_show(
                        db, org_id, sender_phone, _lead_name, "lead", lead_id=lead_id):
                    return
                handled = handle_lead_post_handoff_inbound(
                    db=db, org_id=org_id, lead_id=lead_id, lead_name=_lead_name,
                    content=content, msg_type=msg_type, assigned_to=assigned_to,
                    now_ts=now_ts, phone_number=sender_phone,
                )
                if handled:
                    return

    try:
        _known_wa_session = triage_service.get_active_session(db, org_id, sender_phone)
        if _known_wa_session and not ai_is_paused:
            if not _known_wa_session.get("commerce_state"):
                _restore_commerce_state_if_open(db, org_id, sender_phone, _known_wa_session)
            if (_known_wa_session.get("commerce_state") or "") in COMMERCE_STATES:
                _handle_commerce_message(
                    db=db, org_id=org_id, phone_number=sender_phone,
                    message=message, session=_known_wa_session,
                    msg_type=msg_type, content=content,
                    interactive_payload=interactive_payload, contact_name=contact_name,
                )
                return
    except Exception as _comm_exc:
        logger.warning("Commerce routing (known contact) failed org=%s phone=%s: %s", org_id, sender_phone, _comm_exc)

    if customer_id and not lead_id:
        active_customer_session = triage_service.get_active_session(db, org_id, sender_phone)
        if active_customer_session and not ai_is_paused:
            triage_service.handle_session_message(
                db=db, org_id=org_id, phone_number=sender_phone,
                session=active_customer_session, msg_type=msg_type, content=content,
                interactive_payload=interactive_payload, contact_name=contact_name,
                now_ts=now_ts, section=_rm_section_for(active_customer_session, "customer"),
            )
            return
        try:
            org_triage_r = (
                db.table("organisations").select("whatsapp_triage_config")
                .eq("id", org_id).maybe_single().execute()
            )
            org_triage_d = org_triage_r.data
            if isinstance(org_triage_d, list):
                org_triage_d = org_triage_d[0] if org_triage_d else None
            triage_cfg = (org_triage_d or {}).get("whatsapp_triage_config") or {}
            customer_menu = triage_cfg.get("customer") or {}
            from app.services import wa_plan_service as _wa_plan_c
            if customer_menu.get("items") and not ai_is_paused and _wa_plan_c.menu_on(db, org_id):
                from app.services import whatsapp_service as _wa_svc
                _wa_svc.send_triage_menu(
                    db=db, org_id=org_id, phone_number=sender_phone,
                    section="customer", contact_name=contact_name,
                )
                triage_service.create_customer_session(
                    db=db, org_id=org_id, phone_number=sender_phone, customer_id=customer_id,
                )
                return
        except Exception as exc:
            logger.warning(
                "Customer triage menu check failed for %s — falling through to intent classifier: %s",
                sender_phone, exc,
            )
        if not ai_is_paused and msg_type == "text" and _rm_is_menu_request(content) and _rm_show(
                db, org_id, sender_phone, contact_name, "customer", customer_id=customer_id):
            return   # RETURN-MENU-1: greeting / "menu" -> their menu
        if not ai_is_paused:
            handled = customer_inbound_service.handle_customer_inbound(
                db=db, org_id=org_id, customer_id=customer_id,
                content=content, msg_type=msg_type, assigned_to=assigned_to,
                now_ts=now_ts, phone_number=sender_phone,
            )
            if handled:
                return

    if lead_id and not customer_id and msg_type == "text" and content and not ai_is_paused:
        try:
            stage_check = (
                db.table("leads").select("stage").eq("id", lead_id).maybe_single().execute()
            )
            stage_data = stage_check.data
            if isinstance(stage_data, list):
                stage_data = stage_data[0] if stage_data else None
            lead_stage = (stage_data or {}).get("stage", "")
            if lead_stage in ("contacted", "meeting_done", "proposal_sent"):
                customer_inbound_service.handle_lead_stage_signal(
                    db=db, org_id=org_id, lead_id=lead_id, stage=lead_stage,
                    content=content, assigned_to=assigned_to, now_ts=now_ts,
                )
        except Exception as exc:
            logger.warning("Lead stage signal check failed for lead %s — continuing: %s", lead_id, exc)

    # Lead notifications are handled earlier (smart re-engagement block above).
    # This block handles customers only.
    if not assigned_to or not customer_id:
        return
    try:
        resource_id   = customer_id
        resource_type = "customer"
        display_name  = contact_name or sender_phone
        try:
            name_table  = "customers" if customer_id else "leads"
            name_id     = customer_id or lead_id
            name_result = (
                db.table(name_table).select("full_name").eq("id", name_id).maybe_single().execute()
            )
            name_data = name_result.data
            if isinstance(name_data, list):
                name_data = name_data[0] if name_data else None
            if name_data and name_data.get("full_name"):
                display_name = name_data["full_name"]
        except Exception:
            pass
        is_new_lead = (lead_id is not None and customer_id is None)
        notif_title = (
            f"New lead via WhatsApp: {display_name}" if is_new_lead
            else f"New WhatsApp reply from {display_name}"
        )
        notif_type = "whatsapp_new_lead" if is_new_lead else "whatsapp_reply"
        db.table("notifications").insert({
            "org_id":         org_id,
            "user_id":        assigned_to,
            "title":          notif_title,
            "body":           content or f"[{msg_type}]",
            "type":           notif_type,
            "resource_type":  resource_type,
            "resource_id":    resource_id,
            "is_read":        False,
            "created_at":     now_ts,
        }).execute()
    except Exception as exc:
        logger.warning("Failed to insert reply notification for user %s: %s", assigned_to, exc)

def _is_catalog_product_intent(content: str) -> Optional[str]:
    """
    CATALOG-5: Returns the product title if the message matches the Variant A
    catalog CTA pre-fill pattern: "Hi, I'm interested in the {title}".
    Case-insensitive prefix match. Returns None if no match.
    S14: never raises.
    """
    try:
        PREFIX = "hi, i'm interested in the "
        normalised = (content or "").strip().lower()
        if normalised.startswith(PREFIX):
            title = content.strip()[len(PREFIX):].strip()
            return title if title else None
        return None
    except Exception as exc:
        logger.warning("_is_catalog_product_intent failed: %s", exc)
        return None


def _is_ad_inquiry_intent(content: str) -> bool:
    """
    AD-INQUIRY: Returns True if the message matches the ad landing page CTA
    pre-fill pattern: "Hi, I saw your ad and would like to learn more".
    Skips qualification — routes directly to sales rep, same as triage "Speak to Sales".
    S14: never raises.
    """
    try:
        PHRASE = "hi, i saw your ad and would like to learn more"
        return (content or "").strip().lower() == PHRASE
    except Exception as exc:
        logger.warning("_is_ad_inquiry_intent failed: %s", exc)
        return False


def _handle_structured_qualification_turn(
    db,
    org_id: str,
    lead_id: str,
    assigned_to,
    content: str,
    interactive_payload,
    now_ts: str,
) -> None:
    session_result = (
        db.table("lead_qualification_sessions")
        .select("*").eq("lead_id", lead_id).eq("ai_active", True)
        .order("created_at", desc=True).limit(1).execute()
    )
    session_rows = session_result.data if isinstance(session_result.data, list) else []
    if not session_rows:
        raise ValueError(f"No active qualification session for lead {lead_id}")
    session = session_rows[0]
    session_id = session["id"]

    # QUAL-RECOMMEND: Safety guard — post-qualification CTA stages must be
    # handled by their dedicated reply handlers, never the question loop.
    # This guard prevents double-send in the edge case where the Edit B
    # intercept fails and falls through to this function.
    _guard_stage = (session.get("stage") or "")
    if _guard_stage in ("awaiting_pillow_upsert", "awaiting_post_qual_cta"):
        raise ValueError(
            f"qualification session {session_id} is in post-qual stage "
            f"'{_guard_stage}' — must be handled by dedicated reply handler"
        )

    org_result = (
        db.table("organisations")
        .select("id, name, qualification_flow, whatsapp_phone_id")
        .eq("id", org_id).maybe_single().execute()
    )
    org_data = org_result.data
    if isinstance(org_data, list):
        org_data = org_data[0] if org_data else None
    if not org_data:
        raise ValueError(f"Org {org_id} not found")
    qualification_flow = (org_data or {}).get("qualification_flow")
    if not qualification_flow:
        raise ValueError(f"qualification_flow not configured for org {org_id}")
    questions = qualification_flow.get("questions") or []
    if not questions:
        raise ValueError(f"qualification_flow has no questions for org {org_id}")

    current_index = session.get("current_question_index") or 0
    if current_index >= len(questions):
        raise ValueError(f"qualification session {session_id} already past last question")

    # ── Escape button handler ─────────────────────────────────────────────
    # Lead tapped "Speak to someone" — close qualification, route to human.
    _escape_id = None
    if interactive_payload:
        _escape_id = (
            (interactive_payload.get("button_reply") or {}).get("id")
            or (interactive_payload.get("list_reply") or {}).get("id")
        )
    if _escape_id == "qual_escape_human":
        # Close the qualification session
        db.table("lead_qualification_sessions").update({
            "ai_active":      False,
            "stage":          "handed_off",
            "handed_off_at":  now_ts,
            "handoff_summary": "Lead requested human assistance during qualification.",
            "last_message_at": now_ts,
        }).eq("id", session_id).execute()

        # Send confirmation to lead
        try:
            from app.services.whatsapp_service import (
                _get_org_wa_credentials, _call_meta_send,
            )
            _phone_id, _token, _ = _get_org_wa_credentials(db, org_id)
            _lead_phone = _get_lead_phone(db, lead_id)
            if _phone_id and _lead_phone:
                _call_meta_send(_phone_id, {
                    "messaging_product": "whatsapp",
                    "to": _lead_phone,
                    "type": "text",
                    "text": {"body": "No problem! 😊 One of our team will be in touch with you shortly."},
                }, token=_token)
        except Exception as _conf_exc:
            logger.warning(
                "_handle_structured_qualification_turn: escape confirmation failed lead=%s: %s",
                lead_id, _conf_exc,
            )

        # Notify assigned rep or owner
        if assigned_to:
            try:
                db.table("notifications").insert({
                    "org_id":        org_id,
                    "user_id":       assigned_to,
                    "type":          "qualification_complete",
                    "title":         "Lead requested human assistance 👋",
                    "body":          "A lead exited the qualification flow and asked to speak with someone directly.",
                    "resource_type": "lead",
                    "resource_id":   lead_id,
                    "is_read":       False,
                    "created_at":    now_ts,
                }).execute()
            except Exception as _notif_exc:
                logger.warning(
                    "_handle_structured_qualification_turn: escape notification failed: %s",
                    _notif_exc,
                )
        return
    # ── End escape button handler ─────────────────────────────────────────

    current_question = questions[current_index]
    answer_key = current_question.get("answer_key", f"q{current_index}")
    q_type = current_question.get("type", "free_text")

    existing_answers = dict(session.get("answers") or {})
    if interactive_payload and q_type in ("multiple_choice", "yes_no", "list_select"):
        button_reply = interactive_payload.get("button_reply") or {}
        list_reply = interactive_payload.get("list_reply") or {}
        selected_id = button_reply.get("id") or list_reply.get("id") or content
        options = current_question.get("options") or []
        selected_label = selected_id
        for opt in options:
            if opt.get("id") == selected_id:
                selected_label = opt.get("label", selected_id)
                break
        answer_value = selected_label
    else:
        answer_value = content
    existing_answers[answer_key] = answer_value

    map_to = current_question.get("map_to_lead_field")
    _VALID_LEAD_FIELDS = {"business_name", "business_type", "location", "problem_stated", "branches"}
    if map_to and map_to in _VALID_LEAD_FIELDS:
        try:
            db.table("leads").update({map_to: answer_value}).eq("id", lead_id).execute()
        except Exception as exc:
            logger.warning(
                "_handle_structured_qualification_turn: failed to map field %s for lead %s: %s",
                map_to, lead_id, exc,
            )

    next_index = current_index + 1
    if next_index < len(questions):
        db.table("lead_qualification_sessions").update({
            "current_question_index": next_index,
            "answers": existing_answers,
            "last_message_at": now_ts,
        }).eq("id", session_id).execute()
        send_qualification_question(
            db=db, org_id=org_id,
            phone_number=_get_lead_phone(db, lead_id),
            question=questions[next_index],
            question_index=next_index,
            total=len(questions),
            opening_message=None,
        )
        return

    org_name = (org_data or {}).get("name", "")
    handoff_message = qualification_flow.get(
        "handoff_message",
        "Thanks so much! A member of our team will reach out to you shortly. 🙏",
    )
    lead_data = _get_lead_basic(db, lead_id)
    summary = generate_qualification_summary(answers=existing_answers, lead=lead_data, org_name=org_name)
    lead_phone = _get_lead_phone(db, lead_id)
    send_qualification_handoff_message(db=db, org_id=org_id, phone_number=lead_phone, handoff_message=handoff_message)

    # QUAL-RECOMMEND: Launch AI recommendation flow.
    # Returns True if products exist (flow sent), False if no products (skip).
    # S14: failure inside the helper never reaches here — it returns False.
    _rec_flow_launched = _launch_post_qual_recommendation_flow(
        db=db, org_id=org_id, lead_id=lead_id,
        lead_phone=lead_phone, answers=existing_answers, org_name=org_name,
        qual_flow=qualification_flow,
    )

    if _rec_flow_launched:
        # Keep session open — lead still needs to reply to pillow upsell + CTA.
        # Fully closes to handed_off only after _handle_post_qual_cta_reply runs.
        db.table("lead_qualification_sessions").update({
            "ai_active":       True,
            "stage":           "awaiting_pillow_upsell",
            "answers":         existing_answers,
            "handed_off_at":   now_ts,
            "handoff_summary": summary,
            "last_message_at": now_ts,
        }).eq("id", session_id).execute()
    else:
        # No products configured for this org — original handed_off behaviour.
        db.table("lead_qualification_sessions").update({
            "ai_active":       False,
            "stage":           "handed_off",
            "answers":         existing_answers,
            "handed_off_at":   now_ts,
            "handoff_summary": summary,
            "last_message_at": now_ts,
        }).eq("id", session_id).execute()

    if assigned_to:
        try:
            db.table("notifications").insert({
                "org_id": org_id, "user_id": assigned_to,
                "title": "Lead ready for follow-up 🎯", "body": summary,
                "type": "qualification_complete", "resource_type": "lead",
                "resource_id": lead_id, "is_read": False, "created_at": now_ts,
            }).execute()
        except Exception as exc:
            logger.warning(
                "_handle_structured_qualification_turn: handoff notification failed for user %s: %s",
                assigned_to, exc,
            )

    try:
        from app.services import lead_service
        from app.services import plan_gate_service as _plan_gate_s
        if _plan_gate_s.allowed(db, org_id, "qualification"):   # AP-5b: scoring is part of qualification
            lead_service.score_lead(db=db, org_id=org_id, lead_id=lead_id, user_id=assigned_to)
            logger.info("AI scoring triggered at structured qualification handoff for lead %s", lead_id)
    except Exception as exc:
        logger.warning(
            "_handle_structured_qualification_turn: scoring failed for lead %s: %s", lead_id, exc,
        )

    # BOOKING-2A: optionally send the booking link once, right after qualification (off by default, per org).
    try:
        from app.services import booking_service as _bk
        _bk.auto_send_link_for_lead(db, org_id, lead_id)
    except Exception as exc:
        logger.warning(
            "_handle_structured_qualification_turn: booking auto-send failed lead=%s: %s", lead_id, exc,
        )

    try:
        _post_qual_session = triage_service.get_active_session(db, org_id, lead_phone)
        _prior_action = (_post_qual_session or {}).get("selected_action", "")
        if _prior_action == "transactional_entry":
            _post_qual_session_id = (_post_qual_session or {}).get("id") or ""
            triage_service._action_transactional_entry(db, org_id, lead_phone, _post_qual_session_id, None)
    except Exception as exc:
        logger.warning(
            "_handle_structured_qualification_turn: post-qual transactional entry failed lead=%s: %s",
            lead_id, exc,
        )


def _get_lead_phone(db, lead_id: str) -> str:
    try:
        r = (
            db.table("leads").select("phone, whatsapp").eq("id", lead_id).maybe_single().execute()
        )
        d = r.data
        if isinstance(d, list):
            d = d[0] if d else None
        return (d or {}).get("whatsapp") or (d or {}).get("phone") or ""
    except Exception as exc:
        logger.warning("_get_lead_phone failed for lead %s: %s", lead_id, exc)
        return ""


def _get_lead_basic(db, lead_id: str) -> dict:
    try:
        r = (
            db.table("leads").select("full_name, phone, whatsapp").eq("id", lead_id).maybe_single().execute()
        )
        d = r.data
        if isinstance(d, list):
            d = d[0] if d else None
        return d or {}
    except Exception as exc:
        logger.warning("_get_lead_basic failed for lead %s: %s", lead_id, exc)
        return {}


def _launch_post_qual_recommendation_flow(
    db,
    org_id: str,
    lead_id: str,
    lead_phone: str,
    answers: dict,
    org_name: str,
    qual_flow: dict = None,
) -> bool:
    """
    CATALOG-4: Tag-filtered AI recommendation flow after qualification handoff.

    Flow:
      1. Fetch org slug + catalog config (for CATALOG_BASE_URL + org_slug).
      2. Resolve tag filters from lead's answers via catalog_service.
      3. Filter products by tags with progressive relaxation.
      4. Three-tier out-of-stock handling:
           Tier 1 — matched products in stock → AI picks best → send rec + image.
           Tier 2 — best match out of stock but alternatives exist → AI picks
                    best in-stock → send rec with alternative copy.
           Tier 3 — ALL products out of stock → send no_products_message,
                    create rep task, return False.
      5. Send pillow upsell prompt (always, when Tier 1 or 2).

    Returns True if recommendation flow launched, False if skipped (Tier 3
    or no products at all).
    S14 — never raises.
    """
    from app.services.catalog_service import (
        _resolve_tag_filters_from_answers,
        filter_catalog_items_by_tags,
    )

    try:
        # ── Fetch org slug for catalog URL construction ───────────────────
        org_slug: Optional[str] = None
        try:
            _org_r = (
                db.table("organisations")
                .select("slug")
                .eq("id", org_id)
                .maybe_single()
                .execute()
            )
            _org_d = _org_r.data
            if isinstance(_org_d, list):
                _org_d = _org_d[0] if _org_d else None
            org_slug = (_org_d or {}).get("slug") or None
        except Exception as _slug_exc:
            logger.warning(
                "_launch_post_qual_recommendation_flow: org slug fetch failed "
                "org=%s: %s", org_id, _slug_exc,
            )

        # ── Resolve tag filters from lead's answers ───────────────────────
        tag_filters = _resolve_tag_filters_from_answers(
            qual_flow=qual_flow, answers=answers,
        )

        # ── Fetch all active products (available + unavailable) ───────────
        # We fetch both so we can detect Tier 2 (best match out of stock).
        all_active, applied_filters = filter_catalog_items_by_tags(
            db=db, org_id=org_id, tag_filters=tag_filters, available_only=False,
        )
        in_stock = [p for p in all_active if p.get("available", False)]

        # Detect which preferences were relaxed away
        relaxed_away = {
            k: v for k, v in tag_filters.items()
            if k not in applied_filters
        }

        # ── Tier 3: nothing in stock at all ──────────────────────────────
        if not in_stock:
            logger.info(
                "_launch_post_qual_recommendation_flow: Tier 3 — no products "
                "in stock for org %s", org_id,
            )
            _no_stock_msg = (
                (qual_flow or {}).get("no_products_message")
                or "Based on your answers, I have a specific recommendation for you. "
                   "Our team will reach out shortly to confirm what's available and advise you."
            )
            try:
                from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send
                _ph_id, _tok, _ = _get_org_wa_credentials(db, org_id)
                if _ph_id:
                    _call_meta_send(_ph_id, {
                        "messaging_product": "whatsapp",
                        "to": lead_phone,
                        "type": "text",
                        "text": {"body": _no_stock_msg},
                    }, token=_tok)
            except Exception as _ns_exc:
                logger.warning(
                    "_launch_post_qual_recommendation_flow: Tier 3 message "
                    "send failed lead=%s: %s", lead_id, _ns_exc,
                )

            # Create high-priority rep task
            try:
                from datetime import datetime as _dt, timezone as _tz, timedelta as _td
                _lead_d = _get_lead_basic(db, lead_id)
                _lead_name = _lead_d.get("full_name") or "Lead"
                _top_title = (all_active[0].get("title") or "product") if all_active else "product"
                _due = (_dt.now(_tz.utc) + _td(hours=2)).isoformat()
                _now_t = _dt.now(_tz.utc).isoformat()

                # Fetch assigned_to separately — _get_lead_basic does not select it
                _assigned_to = None
                try:
                    _asgn_r = (
                        db.table("leads")
                        .select("assigned_to")
                        .eq("id", lead_id)
                        .maybe_single()
                        .execute()
                    )
                    _asgn_d = _asgn_r.data
                    if isinstance(_asgn_d, list):
                        _asgn_d = _asgn_d[0] if _asgn_d else None
                    _assigned_to = (_asgn_d or {}).get("assigned_to")
                except Exception:
                    pass

                _task_row = {
                    "org_id":           org_id,
                    "title":            f"All products out of stock — recommend {_top_title} to {_lead_name} pending stock check",
                    "task_type":        "system_event",
                    "source_module":    "qualification",
                    "source_record_id": lead_id,
                    "status":           "pending",
                    "priority":         "high",
                    "due_at":           _due,
                    "created_at":       _now_t,
                }
                if _assigned_to:
                    _task_row["assigned_to"] = _assigned_to

                db.table("tasks").insert(_task_row).execute()
                logger.info(
                    "_launch_post_qual_recommendation_flow: Tier 3 rep task "
                    "created for lead=%s", lead_id,
                )
            except Exception as _task_exc:
                logger.warning(
                    "_launch_post_qual_recommendation_flow: Tier 3 task "
                    "creation failed lead=%s: %s", lead_id, _task_exc,
                )

            return False  # ← outside the task try/except — always executes

        # ── Split primary (non-pillow) products ───────────────────────────
        primary_in_stock = [
            p for p in in_stock
            if "pillow" not in (p.get("title") or "").lower()
        ]
        primary_all = [
            p for p in all_active
            if "pillow" not in (p.get("title") or "").lower()
        ]

        if primary_in_stock:
            # ── Tier 1: best match is in stock ────────────────────────────
            # Cap at 5 candidates for AI to keep prompt concise.
            ai_candidates = primary_in_stock[:5]
            rec = generate_product_recommendation(
                answers=tag_filters,
                mattress_products=ai_candidates,
                org_name=org_name,
                org_slug=org_slug,
            )

            # ── Option 3: detect requested size or preference unavailable ──
            requested_size = tag_filters.get("sizes") or tag_filters.get("size") or ""
            rec_variant_title = rec.get("variant_title") or ""
            size_mismatch = (
                requested_size
                and rec_variant_title
                and rec_variant_title.strip().lower() != requested_size.strip().lower()
            )

            # Build relaxation notice for any non-size preferences that were dropped
            relaxation_notices = []
            feel_relaxed = "mattress_feel" in relaxed_away
            if feel_relaxed:
                relaxation_notices.append(
                    f"a *{relaxed_away['mattress_feel']}* feel preference"
                )

            if size_mismatch and relaxation_notices:
                size_rationale = (
                    f"The *{requested_size}* size isn't currently available in your "
                    f"ideal mattress. We also couldn't find an exact match for "
                    f"{', '.join(relaxation_notices)}. We recommend the *{rec['title']}* "
                    f"in *{rec_variant_title}* as the closest match in stock — "
                    f"{rec['rationale']} Our team can advise on availability."
                )
            elif size_mismatch:
                size_rationale = (
                    f"The *{requested_size}* size isn't currently available in your "
                    f"ideal mattress. We recommend the *{rec['title']}* in "
                    f"*{rec_variant_title}* as the closest match in stock — "
                    f"{rec['rationale']} Our team can advise on {requested_size} "
                    f"availability."
                )
            elif relaxation_notices:
                size_rationale = (
                    f"We couldn't find an exact match for "
                    f"{', '.join(relaxation_notices)} — this is the closest "
                    f"available option. {rec['rationale']} Our team can advise "
                    f"on alternatives."
                )
            else:
                size_rationale = rec["rationale"]

            send_recommendation_message(
                db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
                title=rec["title"], price=rec["price"], rationale=size_rationale,
                config=qual_flow, catalog_url=rec.get("catalog_url"),
            )
            if rec.get("image_url"):
                send_outbound_image_url(
                    db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
                    image_url=rec["image_url"], caption=rec["title"],
                )

        elif primary_all:
            # ── Tier 2: best tag-match is out of stock ────────────────────
            # Top result from full (including unavailable) list is the ideal.
            # Pick best in-stock alternative from in_stock pool.
            top_match_title = (primary_all[0].get("title") or "our top recommendation")
            alt_candidates = in_stock[:5]  # in_stock already excludes pillows check skipped here intentionally — send whatever is available
            rec = generate_product_recommendation(
                answers=tag_filters,
                mattress_products=alt_candidates,
                org_name=org_name,
                org_slug=org_slug,
            )
            # Override rationale with Tier 2 copy
            tier2_rationale = (
                f"Based on your needs, *{top_match_title}* would be our top recommendation, "
                f"but it's currently unavailable. *{rec['title']}* is the closest match "
                f"in stock — {rec['rationale']}"
            )
            send_recommendation_message(
                db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
                title=rec["title"], price=rec["price"], rationale=tier2_rationale,
                config=qual_flow, catalog_url=rec.get("catalog_url"),
            )
            if rec.get("image_url"):
                send_outbound_image_url(
                    db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
                    image_url=rec["image_url"], caption=rec["title"],
                )
        else:
            logger.warning(
                "_launch_post_qual_recommendation_flow: no primary products "
                "for org %s — skipping primary recommendation",
                org_id,
            )

        send_pillow_upsell_prompt(
            db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
            config=qual_flow,
        )
        return True

    except Exception as exc:
        logger.warning(
            "_launch_post_qual_recommendation_flow failed lead=%s org=%s: %s",
            lead_id, org_id, exc,
        )
        return False

def _handle_pillow_upsell_reply(
    db,
    org_id: str,
    lead_id: str,
    assigned_to,
    interactive_payload,
    session: dict,
    now_ts: str,
) -> None:
    """
    QUAL-RECOMMEND: Handle the lead's Yes/No response to the pillow upsell.
    Fetches qual_flow from DB for configurable copy.
    S14 — never raises.
    """
    try:
        session_id = session["id"]
        lead_phone = _get_lead_phone(db, lead_id)

        # Fetch qual_flow for configurable copy
        qual_flow = {}
        try:
            _qf_r = (
                db.table("organisations")
                .select("qualification_flow")
                .eq("id", org_id)
                .maybe_single()
                .execute()
            )
            _qf_d = _qf_r.data
            if isinstance(_qf_d, list):
                _qf_d = _qf_d[0] if _qf_d else None
            qual_flow = (_qf_d or {}).get("qualification_flow") or {}
        except Exception as _qf_exc:
            logger.warning(
                "_handle_pillow_upsell_reply: qual_flow fetch failed org=%s: %s",
                org_id, _qf_exc,
            )

        button_reply = (interactive_payload or {}).get("button_reply") or {}
        selected_id  = button_reply.get("id") or ""

        if selected_id == "pillow_yes":
            try:
                _prod_r     = (
                    db.table("products")
                    .select("id, title, price, image_url")
                    .eq("org_id", org_id)
                    .eq("is_active", True)
                    .execute()
                )
                _all        = _prod_r.data if isinstance(_prod_r.data, list) else []
                pillow_products = [
                    p for p in _all
                    if "pillow" in (p.get("title") or "").lower()
                ]
            except Exception as _pp_exc:
                logger.warning(
                    "_handle_pillow_upsell_reply: pillow fetch failed org=%s: %s",
                    org_id, _pp_exc,
                )
                pillow_products = []

            if pillow_products:
                _org_name = ""
                try:
                    _org_r = (
                        db.table("organisations")
                        .select("name")
                        .eq("id", org_id)
                        .maybe_single()
                        .execute()
                    )
                    _org_d = _org_r.data
                    if isinstance(_org_d, list):
                        _org_d = _org_d[0] if _org_d else None
                    _org_name = (_org_d or {}).get("name") or ""
                except Exception:
                    pass

                pillow_rec = generate_pillow_recommendation(
                    pillow_products=pillow_products,
                    org_name=_org_name,
                )
                send_pillow_recommendation_message(
                    db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
                    title=pillow_rec["title"], price=pillow_rec["price"],
                    config=qual_flow,
                )
                if pillow_rec.get("image_url"):
                    send_outbound_image_url(
                        db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
                        image_url=pillow_rec["image_url"], caption=pillow_rec["title"],
                    )
            else:
                send_pillow_not_found_message(
                    db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
                    config=qual_flow,
                )

        send_post_qual_cta(
            db=db, org_id=org_id, phone_number=lead_phone, lead_id=lead_id,
            config=qual_flow,
        )

        db.table("lead_qualification_sessions").update({
            "stage":           "awaiting_post_qual_cta",
            "last_message_at": now_ts,
        }).eq("id", session_id).execute()

    except Exception as exc:
        logger.warning(
            "_handle_pillow_upsell_reply failed lead=%s org=%s: %s",
            lead_id, org_id, exc,
        )


def _handle_post_qual_cta_reply(
    db,
    org_id: str,
    lead_id: str,
    assigned_to,
    interactive_payload,
    session: dict,
    now_ts: str,
    msg_type: str = "interactive",
    content: str = "",
) -> None:
    """
    QUAL-RECOMMEND: Handle the lead's CTA selection.
    Options: showroom_visit | get_invoice | talk_to_sales
    Fetches qual_flow from DB for configurable confirmation copy.
    Creates a rep task and closes the qualification session.
    CATALOG-5: Also accepts plain-text matches when msg_type == "text"
    and content matches a cta_button.id from org catalog_config.
    S14 — never raises.
    """
    from datetime import datetime as _dt, timezone as _tz, timedelta as _td
    from app.services.whatsapp_service import (
        _get_org_wa_credentials,
        _call_meta_send,
    )

    try:
        session_id = session["id"]
        lead_phone = _get_lead_phone(db, lead_id)
        lead_data  = _get_lead_basic(db, lead_id)
        lead_name  = lead_data.get("full_name") or "Lead"

        # Fetch qual_flow for configurable confirmation copy
        qual_flow = {}
        try:
            _qf_r = (
                db.table("organisations")
                .select("qualification_flow")
                .eq("id", org_id)
                .maybe_single()
                .execute()
            )
            _qf_d = _qf_r.data
            if isinstance(_qf_d, list):
                _qf_d = _qf_d[0] if _qf_d else None
            qual_flow = (_qf_d or {}).get("qualification_flow") or {}
        except Exception as _qf_exc:
            logger.warning(
                "_handle_post_qual_cta_reply: qual_flow fetch failed org=%s: %s",
                org_id, _qf_exc,
            )

        button_reply = (interactive_payload or {}).get("button_reply") or {}
        selected_id  = button_reply.get("id") or ""

        # CATALOG-5: Plain text fallback — when a catalog page CTA button sends
        # a pre-filled WhatsApp text (e.g. "get_invoice"), match it against
        # the org's cta_button IDs and treat it as if the button was tapped.
        # NOTE: catalog_config is a JSONB column on organisations, not a separate table.
        if not selected_id and msg_type == "text" and content:
            try:
                _cc_r = (
                    db.table("organisations")
                    .select("catalog_config")
                    .eq("id", org_id)
                    .maybe_single()
                    .execute()
                )
                _cc_d = _cc_r.data
                if isinstance(_cc_d, list):
                    _cc_d = _cc_d[0] if _cc_d else None
                _cta_buttons = ((_cc_d or {}).get("catalog_config") or {}).get("cta_buttons") or []
                _stripped = content.strip()
                for _btn in _cta_buttons:
                    if (_btn.get("id") or "") == _stripped:
                        selected_id = _stripped
                        logger.info(
                            "_handle_post_qual_cta_reply: plain text CTA match "
                            "id=%r lead=%s", selected_id, lead_id,
                        )
                        break
                if not selected_id:
                    logger.info(
                        "_handle_post_qual_cta_reply: no plain text CTA match for %r "
                        "— available ids=%r lead=%s",
                        _stripped, [b.get("id") for b in _cta_buttons], lead_id,
                    )
            except Exception as _pt_exc:
                logger.warning(
                    "_handle_post_qual_cta_reply: plain text CTA lookup failed "
                    "org=%s: %s", org_id, _pt_exc,
                )

        if selected_id == "showroom_visit":
            confirmation = (
                qual_flow.get("showroom_confirmation")
                or "Perfect! Our team will be in touch shortly to confirm "
                   "your showroom visit. We look forward to seeing you! 🏡"
            )
            task_title = f"Arrange showroom visit for {lead_name}"

        elif selected_id == "get_invoice":
            confirmation = (
                qual_flow.get("invoice_confirmation")
                or "Great choice! Our team will send your invoice and "
                   "payment details shortly. 💳"
            )
            task_title = f"Send invoice to {lead_name}"
            # INV-3: start a draft invoice for this lead so the team only has to add the lines and send it
            try:
                from app.services import invoice_delivery_service as _inv_delivery
                if _inv_delivery.draft_for_lead(db, org_id, lead_id):
                    task_title = f"Send invoice to {lead_name} (draft ready in Invoices)"
            except Exception as _inv_exc:  # S14
                logger.warning("_handle_post_qual_cta_reply: invoice draft failed lead=%s: %s", lead_id, _inv_exc)

        elif selected_id == "talk_to_sales":
            confirmation = (
                qual_flow.get("talk_to_sales_confirmation")
                or "Our team will be in touch with you shortly! 😊"
            )
            task_title = f"Lead wants to speak with sales — {lead_name}"

        else:
            # Unknown input — generic fallback
            confirmation = (
                qual_flow.get("talk_to_sales_confirmation")
                or "Our team will be in touch with you shortly! 😊"
            )
            task_title = f"Follow up with {lead_name}"

        # Send confirmation to lead
        try:
            _phone_id, _token, _ = _get_org_wa_credentials(db, org_id)
            _phone_id = (_phone_id or "").strip()
            if _phone_id and _token and lead_phone:
                _call_meta_send(_phone_id, {
                    "messaging_product": "whatsapp",
                    "to":   lead_phone,
                    "type": "text",
                    "text": {"body": confirmation},
                }, token=_token)

            try:
                _win_exp = (_dt.now(_tz.utc) + _td(hours=24)).isoformat()
                db.table("whatsapp_messages").insert({
                    "org_id":            org_id,
                    "lead_id":           lead_id,
                    "direction":         "outbound",
                    "message_type":      "text",
                    "content":           confirmation,
                    "status":            "sent",
                    "window_open":       True,
                    "window_expires_at": _win_exp,
                    "sent_by":           None,
                    "created_at":        now_ts,
                }).execute()
            except Exception as _db_exc:
                logger.warning(
                    "_handle_post_qual_cta_reply: message insert failed: %s", _db_exc
                )
        except Exception as _send_exc:
            logger.warning(
                "_handle_post_qual_cta_reply: confirmation send failed lead=%s: %s",
                lead_id, _send_exc,
            )

        # Resolve rep — two-step lookup via roles table
        _task_rep = assigned_to
        if not _task_rep:
            try:
                _role_r = (
                    db.table("roles")
                    .select("id")
                    .eq("org_id", org_id)
                    .in_("name", ["Owner", "Operations Manager"])
                    .execute()
                )
                _role_rows  = _role_r.data if isinstance(_role_r.data, list) else []
                _mgr_role_ids = [r["id"] for r in _role_rows if r.get("id")]
                if _mgr_role_ids:
                    _mgr_r = (
                        db.table("users")
                        .select("id")
                        .eq("org_id", org_id)
                        .in_("role_id", _mgr_role_ids)
                        .eq("is_active", True)
                        .limit(1)
                        .execute()
                    )
                    _mgr_rows = _mgr_r.data if isinstance(_mgr_r.data, list) else []
                    _task_rep = (_mgr_rows[0] if _mgr_rows else {}).get("id")
            except Exception as _mgr_exc:
                logger.warning(
                    "_handle_post_qual_cta_reply: manager fallback failed org=%s: %s",
                    org_id, _mgr_exc,
                )

        # Create rep task — Pattern 79: source_record_id not lead_id
        if _task_rep:
            try:
                _due_at = (_dt.now(_tz.utc) + _td(hours=1)).isoformat()
                db.table("tasks").insert({
                    "org_id":           org_id,
                    "title":            task_title,
                    "task_type":        "system_event",
                    "source_module":    "leads",
                    "source_record_id": lead_id,
                    "assigned_to":      _task_rep,
                    "priority":         "high",
                    "status":           "pending",
                    "due_at":           _due_at,
                    "created_at":       now_ts,
                }).execute()
                logger.info(
                    "QUAL-RECOMMEND: task created '%s' assigned=%s lead=%s",
                    task_title, _task_rep, lead_id,
                )
            except Exception as _task_exc:
                logger.warning(
                    "_handle_post_qual_cta_reply: task insert failed lead=%s: %s",
                    lead_id, _task_exc,
                )

        # Close qualification session
        db.table("lead_qualification_sessions").update({
            "ai_active":       False,
            "stage":           "handed_off",
            "last_message_at": now_ts,
        }).eq("id", session_id).execute()

    except Exception as exc:
        logger.warning(
            "_handle_post_qual_cta_reply failed lead=%s org=%s: %s",
            lead_id, org_id, exc,
        )

def _send_qualification_reply(db, org_id: str, lead_id: str, org_data: dict, reply: str, now_ts: str) -> None:
    from app.services.whatsapp_service import _call_meta_send, _now_iso, _get_org_wa_credentials
    from datetime import datetime, timezone, timedelta
    phone_id, access_token, _ = _get_org_wa_credentials(db, org_id)
    phone_id = (phone_id or "").strip()
    window_expires = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
    try:
        db.table("whatsapp_messages").insert({
            "org_id": org_id, "lead_id": lead_id, "direction": "outbound",
            "message_type": "text", "content": reply, "status": "sent",
            "window_open": True, "window_expires_at": window_expires,
            "sent_by": None, "created_at": now_ts,
        }).execute()
    except Exception as exc:
        logger.warning("Failed to save qualification reply to DB: %s", exc)
    if not phone_id:
        logger.warning("No whatsapp_phone_id configured for org %s — reply saved but not sent", org_id)
        return
    try:
        lead_result = (
            db.table("leads").select("phone, whatsapp").eq("id", lead_id).maybe_single().execute()
        )
        lead_data = lead_result.data
        if isinstance(lead_data, list):
            lead_data = lead_data[0] if lead_data else None
        to_number = (lead_data or {}).get("whatsapp") or (lead_data or {}).get("phone")
        if not to_number:
            logger.warning("No phone/whatsapp on lead %s — cannot send reply", lead_id)
            return
        _call_meta_send(phone_id, {
            "messaging_product": "whatsapp", "to": to_number,
            "type": "text", "text": {"body": reply},
        }, token=access_token)
    except Exception as exc:
        logger.warning("Failed to send qualification reply via Meta API: %s", exc)


def _handle_status_update(db, status_update: dict) -> None:
    meta_msg_id = status_update.get("id")
    new_status  = status_update.get("status")
    if not meta_msg_id or not new_status:
        return
    updates: dict = {"status": new_status}
    now_ts = _now_iso()
    if new_status == "delivered":
        updates["delivered_at"] = now_ts
    elif new_status == "read":
        updates["read_at"] = now_ts
    try:
        db.table("whatsapp_messages").update(updates).eq("meta_message_id", meta_msg_id).execute()
    except Exception as exc:
        logger.warning("Status update failed for meta_message_id=%s: %s", meta_msg_id, exc)
    _capture_meta_pricing(db, meta_msg_id, status_update)


_META_CATEGORIES = {"service", "utility", "marketing", "authentication", "referral_conversion"}


def _capture_meta_pricing(db, meta_msg_id: str, status_update: dict) -> None:
    """
    CREDITS-1: Meta's status webhook carries a `pricing` object
    ({billable, pricing_model, category}). Store category + billable on the
    message and let the credit service meter it. Kept separate from the status
    update above so a missing column or any failure here can never lose a
    delivery/read status. S14: never raises.
    """
    try:
        pricing = status_update.get("pricing")
        if not isinstance(pricing, dict) or not pricing:
            return
        category = str(pricing.get("category") or "").lower()
        if category not in _META_CATEGORIES:
            return
        billable = bool(pricing.get("billable"))
        rows = (
            db.table("whatsapp_messages").select("org_id, meta_category")
            .eq("meta_message_id", meta_msg_id).limit(1).execute()
        )
        data = rows.data if isinstance(rows.data, list) else []
        if not data or data[0].get("meta_category") == category:
            return  # unknown message, or already captured from an earlier status
        org_id = data[0].get("org_id")
        db.table("whatsapp_messages").update(
            {"meta_category": category, "meta_billable": billable}
        ).eq("meta_message_id", meta_msg_id).execute()
        if org_id:
            from app.services import credit_service
            credit_service.meter_meta_message(
                db, org_id, category=category, billable=billable, meta_message_id=meta_msg_id,
            )
    except Exception as exc:
        logger.warning("Meta pricing capture failed for meta_message_id=%s: %s", meta_msg_id, exc)


def _handle_template_status_update(db, value: dict) -> None:
    try:
        meta_id  = str(value.get("message_template_id", ""))
        name     = value.get("message_template_name", "")
        event    = (value.get("event") or "").upper()
        new_cat  = (value.get("new_message_template_category") or "").lower()
        status_map = {
            "APPROVED": "approved", "REJECTED": "rejected", "DISABLED": "rejected",
            "PAUSED": "rejected", "FLAGGED": "rejected", "PENDING_DELETION": "rejected",
        }
        new_status = status_map.get(event)
        if not new_status:
            logger.info("_handle_template_status_update: unhandled event '%s' for template '%s' — ignoring", event, name)
            return
        updates: dict = {"meta_status": new_status}
        if new_cat and new_cat in ("marketing", "utility", "authentication"):
            updates["category"] = new_cat
        matched = False
        if meta_id:
            result = db.table("whatsapp_templates").update(updates).eq("meta_template_id", meta_id).execute()
            rows = result.data if isinstance(result.data, list) else []
            if rows:
                matched = True
                logger.info(
                    "_handle_template_status_update: template '%s' (meta_id=%s) updated to status=%s category=%s",
                    name, meta_id, new_status, new_cat or "unchanged",
                )
        if not matched and name:
            result = (
                db.table("whatsapp_templates").update(updates)
                .eq("name", name).eq("meta_status", "pending").execute()
            )
            rows = result.data if isinstance(result.data, list) else []
            if rows:
                logger.info(
                    "_handle_template_status_update: template '%s' matched by name — updated to status=%s category=%s",
                    name, new_status, new_cat or "unchanged",
                )
            else:
                logger.warning(
                    "_handle_template_status_update: no template found for name='%s' meta_id='%s' — update skipped",
                    name, meta_id,
                )
        if new_status == "rejected":
            _cancel_broadcasts_for_rejected_template(db, meta_id, name)
    except Exception as exc:
        logger.warning("_handle_template_status_update failed: %s", exc)


def _cancel_broadcasts_for_rejected_template(db, meta_template_id: str, template_name: str) -> None:
    try:
        from datetime import datetime, timezone
        now = datetime.now(timezone.utc).isoformat()
        template_rows = []
        if meta_template_id:
            res = db.table("whatsapp_templates").select("id, org_id, name").eq("meta_template_id", meta_template_id).execute()
            template_rows = res.data if isinstance(res.data, list) else []
        if not template_rows and template_name:
            res = db.table("whatsapp_templates").select("id, org_id, name").eq("name", template_name).execute()
            template_rows = res.data if isinstance(res.data, list) else []
        if not template_rows:
            logger.info(
                "_cancel_broadcasts_for_rejected_template: no template rows found for meta_id=%s name=%s — nothing to cancel",
                meta_template_id, template_name,
            )
            return
        for tmpl in template_rows:
            tmpl_id   = tmpl.get("id")
            org_id    = tmpl.get("org_id")
            tmpl_name = tmpl.get("name", template_name)
            if not tmpl_id or not org_id:
                continue
            try:
                bc_res = (
                    db.table("broadcasts").select("id, name")
                    .eq("org_id", org_id).eq("template_id", tmpl_id)
                    .in_("status", ["scheduled", "sending"]).execute()
                )
                broadcasts = bc_res.data if isinstance(bc_res.data, list) else []
                if not broadcasts:
                    continue
                bc_ids = [b["id"] for b in broadcasts]
                db.table("broadcasts").update({"status": "cancelled", "updated_at": now}).eq("org_id", org_id).in_("id", bc_ids).execute()
                logger.info("G4: cancelled %d broadcast(s) for rejected template '%s' org=%s", len(bc_ids), tmpl_name, org_id)
                _notify_owner_template_rejected(db, org_id, tmpl_name, len(bc_ids), now)
            except Exception as inner_exc:
                logger.warning(
                    "_cancel_broadcasts_for_rejected_template: failed for template %s org=%s — %s",
                    tmpl_id, org_id, inner_exc,
                )
    except Exception as exc:
        logger.warning("_cancel_broadcasts_for_rejected_template failed: %s", exc)


def _notify_owner_template_rejected(db, org_id: str, template_name: str, cancelled_count: int, now: str) -> None:
    try:
        users_res = db.table("users").select("id, roles(template)").eq("org_id", org_id).execute()
        users = users_res.data if isinstance(users_res.data, list) else []
        for user in users:
            template = ((user.get("roles") or {}).get("template") or "").lower()
            if template != "owner":
                continue
            plural = "broadcasts" if cancelled_count > 1 else "broadcast"
            db.table("notifications").insert({
                "org_id": org_id, "user_id": user["id"],
                "type": "broadcast_cancelled",
                "title": "Broadcast Cancelled — Template Rejected",
                "body": (
                    f"Meta rejected your WhatsApp template '{template_name}'. "
                    f"{cancelled_count} {plural} using this template "
                    f"{'have' if cancelled_count > 1 else 'has'} been cancelled. "
                    "Please review your template and resubmit."
                ),
                "resource_type": "broadcast", "is_read": False, "created_at": now,
            }).execute()
    except Exception as exc:
        logger.warning("_notify_owner_template_rejected failed org=%s: %s", org_id, exc)


@router.post("/meta/whatsapp", status_code=status.HTTP_200_OK)
async def receive_whatsapp_message(request: Request, db=Depends(get_supabase)):
    import time as _time
    _t0 = _time.monotonic()
    raw_body  = await request.body()
    signature = request.headers.get("X-Hub-Signature-256")
    if not _verify_meta_signature(raw_body, signature):
        _log_webhook(db, route="/webhooks/meta/whatsapp", response_status=403, error_message="Invalid signature")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid webhook signature")
    payload: dict = json.loads(raw_body)
    from app.workers.webhook_worker import process_inbound_webhook
    await _enqueue_webhook(process_inbound_webhook, payload)
    _log_webhook(
        db, route="/webhooks/meta/whatsapp", response_status=200,
        topic="whatsapp_inbound", processing_ms=int((_time.monotonic() - _t0) * 1000),
    )
    return Response(status_code=200)


# ---------------------------------------------------------------------------
# GET /webhooks/instagram — Meta verification challenge
# POST /webhooks/instagram — Instagram DM inbound
# UNIFIED-INBOX-1A
# ---------------------------------------------------------------------------

@router.get("/instagram")
async def verify_instagram_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
):
    """Meta hub.challenge verification for Instagram webhook."""
    if hub_mode == "subscribe" and hub_verify_token == settings.META_VERIFY_TOKEN:
        logger.info("Instagram webhook verified successfully")
        if hub_challenge and hub_challenge.isdigit():
            return int(hub_challenge)
        return hub_challenge
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Instagram webhook verification failed — token mismatch",
    )


@router.post("/instagram", status_code=status.HTTP_200_OK)
async def receive_instagram_message(request: Request, db=Depends(get_supabase)):
    """
    Receive Instagram DM inbound events from Meta.
    Returns 200 immediately — processing dispatched to Celery (9E-B pattern).
    Signature verified against META_APP_SECRET (same Meta App as WhatsApp).
    """
    import time as _time
    _t0 = _time.monotonic()

    raw_body  = await request.body()
    signature = request.headers.get("X-Hub-Signature-256")

    logger.info("INSTAGRAM_SIG_DEBUG secret_len=%d sig=%s computed=%s",
        len(settings.INSTAGRAM_APP_SECRET),
        signature,
        "sha256=" + hmac.new(
            settings.INSTAGRAM_APP_SECRET.encode("utf-8"),
            raw_body,
            hashlib.sha256,
        ).hexdigest()
    )

    if not _verify_instagram_signature(raw_body, signature):
        _log_webhook(
            db,
            route="/webhooks/instagram",
            response_status=403,
            error_message="Invalid signature",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid webhook signature",
        )

    if not SOCIAL_DM_INTAKE_ENABLED:
        _log_webhook(db, route="/webhooks/instagram", response_status=200, topic="instagram_ignored")
        return Response(status_code=200)

    payload: dict = json.loads(raw_body)

    from app.workers.instagram_worker import process_instagram_webhook
    await _enqueue_webhook(process_instagram_webhook, payload)

    _log_webhook(
        db,
        route="/webhooks/instagram",
        response_status=200,
        topic="instagram_inbound",
        processing_ms=int((_time.monotonic() - _t0) * 1000),
    )
    return Response(status_code=200)


@router.get("/meta/whatsapp")
async def verify_whatsapp_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
):
    if hub_mode == "subscribe" and hub_verify_token == settings.META_VERIFY_TOKEN:
        logger.info("WhatsApp webhook verified successfully")
        if hub_challenge and hub_challenge.isdigit():
            return int(hub_challenge)
        return hub_challenge
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Webhook verification failed — token mismatch")


# ---------------------------------------------------------------------------
# POST /webhooks/payment/paystack
# ---------------------------------------------------------------------------

@router.post("/payment/paystack", status_code=status.HTTP_200_OK)
async def receive_paystack_webhook(request: Request, db=Depends(get_supabase)):
    raw_body = await request.body()
    import time as _time
    _t0 = _time.monotonic()
    sig = request.headers.get("X-Paystack-Signature")
    if not _verify_paystack_signature(raw_body, sig):
        logger.warning("Paystack webhook: invalid signature — rejecting")
        _log_webhook(db, route="/webhooks/payment/paystack", response_status=403, error_message="Invalid signature")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid Paystack signature")
    payload: dict = json.loads(raw_body)
    _err = None
    try:
        _pd = payload.get("data") or {}
        if payload.get("event") == "charge.success" and (_pd.get("metadata") or {}).get("kind") == "credit_topup":
            # CREDITS-2: a credit top-up paid on Opsra's own Paystack account
            from app.services import credit_order_service
            credit_order_service.mark_paid(db, _pd.get("reference"), int(_pd.get("amount") or 0))
        else:
            process_paystack_webhook(db=db, payload=payload)
    except Exception as exc:
        logger.error("Paystack webhook processing error: %s", exc)
        _err = str(exc)[:500]
    _log_webhook(
        db, route="/webhooks/payment/paystack", response_status=200,
        topic=json.loads(raw_body).get("event") if not _err else None,
        processing_ms=int((_time.monotonic() - _t0) * 1000), error_message=_err,
    )
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# POST /webhooks/payment/paystack-storefront
# PAY-LINK-1 — separate from the route above. That route uses the global
# PAYSTACK_SECRET_KEY env var for Opsra's own subscription billing. This one
# resolves the org from the payment_links.reference lookup (mirrors the
# Shopify shop_domain lookup pattern in this file) and verifies against
# THAT org's own paystack_storefront secret_key. No org_id in the URL.
# ---------------------------------------------------------------------------

@router.post("/payment/paystack-storefront", status_code=status.HTTP_200_OK)
async def receive_paystack_storefront_webhook(request: Request, db=Depends(get_supabase)):
    raw_body = await request.body()
    import time as _time
    _t0 = _time.monotonic()

    try:
        payload = json.loads(raw_body)
    except Exception:
        return {"status": "ok"}

    reference = (payload.get("data") or {}).get("reference")
    if not reference:
        return {"status": "ok"}

    # CREDITS-2: a credit top-up (reference cr_...) is paid to OPSRA, not to a business, so it is verified with
    # Opsra's own key (env PAYSTACK_SECRET_KEY) instead of the business keys below. This lets one Paystack
    # webhook URL (this one) serve both a business's payment links and credit top-ups.
    if str(reference).startswith("cr_"):
        if not _verify_paystack_signature(raw_body, request.headers.get("X-Paystack-Signature")):
            logger.warning("[PAYSTACK-STOREFRONT] credit top-up invalid signature ref=%s", reference)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Paystack signature")
        _cd = payload.get("data") or {}
        if payload.get("event") == "charge.success" and (_cd.get("metadata") or {}).get("kind") == "credit_topup":
            try:
                from app.services import credit_order_service
                credit_order_service.mark_paid(db, reference, int(_cd.get("amount") or 0))
            except Exception as exc:
                logger.error("[PAYSTACK-STOREFRONT] credit top-up failed ref=%s: %s", reference, exc)
        return {"status": "ok"}

    # ACCOUNT-PLANS AP-2: an organisation paying for its own plan (reference ap_...) is paid to OPSRA, so it is
    # verified with Opsra's own key, exactly like a credit top-up.
    if str(reference).startswith("ap_"):
        if not _verify_paystack_signature(raw_body, request.headers.get("X-Paystack-Signature")):
            logger.warning("[PAYSTACK-STOREFRONT] plan payment invalid signature ref=%s", reference)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Paystack signature")
        _pd2 = payload.get("data") or {}
        if payload.get("event") == "charge.success" and (_pd2.get("metadata") or {}).get("kind") == "account_plan":
            try:
                from app.services import account_plan_billing_service
                _pres = account_plan_billing_service.mark_paid(db, reference, int(_pd2.get("amount") or 0))
            except Exception as exc:
                logger.error("[PAYSTACK-STOREFRONT] plan payment failed ref=%s: %s", reference, exc)
                raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="retry")
            if _pres.get("reason") == "apply_failed":      # ask Paystack to send it again
                raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="retry")
        return {"status": "ok"}

    link_r = (
        db.table("payment_links").select("org_id")
        .eq("reference", reference).maybe_single().execute()
    )
    link_d = link_r.data
    if isinstance(link_d, list):
        link_d = link_d[0] if link_d else None
    if not link_d:
        logger.warning("[PAYSTACK-STOREFRONT] unknown reference=%s — dropping", reference)
        return {"status": "ok"}
    org_id = link_d["org_id"]

    creds_r = (
        db.table("integrations").select("credentials")
        .eq("org_id", org_id).eq("provider", "paystack_storefront")
        .maybe_single().execute()
    )
    creds_d = creds_r.data
    if isinstance(creds_d, list):
        creds_d = creds_d[0] if creds_d else None
    secret_key = ((creds_d or {}).get("credentials") or {}).get("secret_key", "")

    sig = request.headers.get("X-Paystack-Signature")
    expected = hmac.new(secret_key.encode("utf-8"), raw_body, hashlib.sha512).hexdigest()
    if not secret_key or not sig or not hmac.compare_digest(expected, sig):
        logger.warning("[PAYSTACK-STOREFRONT] invalid signature org=%s ref=%s", org_id, reference)
        _log_webhook(db, route="/webhooks/payment/paystack-storefront", org_id=org_id,
                     response_status=401, error_message="Invalid signature")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Paystack signature")

    _err = None
    if payload.get("event") == "charge.success":
        try:
            from app.services import paystack_storefront_service
            paystack_storefront_service.mark_paid(db=db, org_id=org_id, reference=reference)
        except Exception as exc:
            logger.error("[PAYSTACK-STOREFRONT] mark_paid failed org=%s ref=%s: %s", org_id, reference, exc)
            _err = str(exc)[:500]
        # FUNNEL-1A: seat the webinar buyer (no-op for non-funnel references). S14.
        try:
            from app.services import funnel_service
            funnel_service.on_payment_confirmed(db=db, org_id=org_id, reference=reference)
        except Exception as exc:
            logger.error("[PAYSTACK-STOREFRONT] funnel hook failed org=%s ref=%s: %s", org_id, reference, exc)
        # WEBCHAT-5b: count a paid web chat order in the funnel (no-op for other references). S14.
        try:
            from app.services import webchat_service as _wc
            _wc.on_payment_confirmed(db, org_id, reference)
        except Exception as exc:
            logger.error("[PAYSTACK-STOREFRONT] web chat hook failed org=%s ref=%s: %s", org_id, reference, exc)
        # SITE-3: move a site order to awaiting_approval/fulfilling and start the
        # SLA clock (no-op for non-site-order references). S14.
        try:
            from app.services import site_order_service
            site_order_service.on_payment_confirmed(db=db, org_id=org_id, reference=reference)
        except Exception as exc:
            logger.error("[PAYSTACK-STOREFRONT] site order hook failed org=%s ref=%s: %s", org_id, reference, exc)
        # INV-4: an invoice paid online gets its receipt (no-op for other references). S14.
        try:
            from app.services import invoice_payment_service as _inv_pay
            _inv_pay.on_payment_confirmed(db, org_id, reference)
        except Exception as exc:
            logger.error("[PAYSTACK-STOREFRONT] invoice hook failed org=%s ref=%s: %s", org_id, reference, exc)
        # STOCK-3: a website order paid: its invoice gets a number and the payment (no-op for other references). S14.
        try:
            from app.services import web_order_stock_service as _web_orders
            _web_orders.on_web_payment(db, org_id, reference)
        except Exception as exc:
            logger.error("[PAYSTACK-STOREFRONT] web order hook failed org=%s ref=%s: %s", org_id, reference, exc)

    _log_webhook(
        db, route="/webhooks/payment/paystack-storefront", org_id=org_id,
        response_status=200, topic=payload.get("event"),
        processing_ms=int((_time.monotonic() - _t0) * 1000), error_message=_err,
    )
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# POST /webhooks/payment/flutterwave
# ---------------------------------------------------------------------------

@router.post("/payment/flutterwave", status_code=status.HTTP_200_OK)
async def receive_flutterwave_webhook(request: Request, db=Depends(get_supabase)):
    raw_body = await request.body()
    import time as _time
    _t0 = _time.monotonic()
    hash_header = request.headers.get("verif-hash")
    if not _verify_flutterwave_hash(hash_header):
        logger.warning("Flutterwave webhook: invalid hash — rejecting")
        _log_webhook(db, route="/webhooks/payment/flutterwave", response_status=403, error_message="Invalid hash")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid Flutterwave hash")
    payload: dict = json.loads(raw_body)
    _err = None
    try:
        process_flutterwave_webhook(db=db, payload=payload)
    except Exception as exc:
        logger.error("Flutterwave webhook processing error: %s", exc)
        _err = str(exc)[:500]
    _log_webhook(
        db, route="/webhooks/payment/flutterwave", response_status=200,
        topic=payload.get("event", {}).get("type") if not _err else None,
        processing_ms=int((_time.monotonic() - _t0) * 1000), error_message=_err,
    )
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# GET /webhooks/messenger — Meta verification challenge
# POST /webhooks/messenger — Facebook Messenger DM inbound
# UNIFIED-INBOX-1B
# ---------------------------------------------------------------------------

def _verify_messenger_signature(payload_bytes: bytes, signature_header: Optional[str]) -> bool:
    secret = getattr(settings, 'MESSENGER_APP_SECRET', None) or settings.META_APP_SECRET
    if not signature_header or not signature_header.startswith("sha256="):
        return False
    expected = (
        "sha256="
        + hmac.new(
            secret.encode("utf-8"),
            payload_bytes,
            hashlib.sha256,
        ).hexdigest()
    )
    return hmac.compare_digest(expected, signature_header)


@router.get("/messenger")
async def verify_messenger_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
):
    """Meta hub.challenge verification for Messenger webhook."""
    if hub_mode == "subscribe" and hub_verify_token == settings.META_VERIFY_TOKEN:
        logger.info("Messenger webhook verified successfully")
        if hub_challenge and hub_challenge.isdigit():
            return int(hub_challenge)
        return hub_challenge
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Messenger webhook verification failed — token mismatch",
    )


@router.post("/messenger", status_code=status.HTTP_200_OK)
async def receive_messenger_message(request: Request, db=Depends(get_supabase)):
    """
    Receive Facebook Messenger inbound events from Meta.
    Returns 200 immediately — processing dispatched to Celery (9E-B pattern).
    Signature verified against META_APP_SECRET (same Meta App as WhatsApp).
    """
    import time as _time
    _t0 = _time.monotonic()

    raw_body  = await request.body()
    signature = request.headers.get("X-Hub-Signature-256")

    if not _verify_messenger_signature(raw_body, signature):
        _log_webhook(
            db,
            route="/webhooks/messenger",
            response_status=403,
            error_message="Invalid signature",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid webhook signature",
        )

    if not SOCIAL_DM_INTAKE_ENABLED:
        _log_webhook(db, route="/webhooks/messenger", response_status=200, topic="messenger_ignored")
        return Response(status_code=200)

    payload: dict = json.loads(raw_body)

    from app.workers.messenger_worker import process_messenger_webhook
    await _enqueue_webhook(process_messenger_webhook, payload)

    _log_webhook(
        db,
        route="/webhooks/messenger",
        response_status=200,
        topic="messenger_inbound",
        processing_ms=int((_time.monotonic() - _t0) * 1000),
    )
    return Response(status_code=200)

# ---------------------------------------------------------------------------
# POST /webhooks/shopify
# ---------------------------------------------------------------------------

@router.post("/shopify", status_code=status.HTTP_200_OK)
async def receive_shopify_webhook(request: Request, db=Depends(get_supabase)):
    raw_body = await request.body()
    import time as _time
    _t0 = _time.monotonic()
    topic = request.headers.get("X-Shopify-Topic") or ""
    shop_domain = request.headers.get("X-Shopify-Shop-Domain") or ""
    hmac_header = request.headers.get("X-Shopify-Hmac-Sha256") or ""
    logger.info("[SHOPIFY] topic=%s shop=%s", topic, shop_domain)
    if not shop_domain:
        logger.warning("[SHOPIFY] missing X-Shopify-Shop-Domain header — dropping")
        return {"status": "ok"}
    org_r = (
        db.table("organisations").select("id, shopify_webhook_secret, shopify_connected")
        .eq("shopify_shop_domain", shop_domain).maybe_single().execute()
    )
    org_d = org_r.data
    if isinstance(org_d, list):
        org_d = org_d[0] if org_d else None
    if not org_d:
        logger.warning("[SHOPIFY] no org found for shop_domain=%s — dropping", shop_domain)
        return {"status": "ok"}
    org_id = org_d["id"]
    webhook_secret = (org_d.get("shopify_webhook_secret") or "").strip()
    if webhook_secret:
        if not shopify_service.verify_webhook(raw_body, hmac_header, webhook_secret):
            logger.warning("[SHOPIFY] invalid HMAC for org=%s topic=%s", org_id, topic)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Shopify webhook signature")
    try:
        payload = json.loads(raw_body)
    except Exception as exc:
        logger.warning("[SHOPIFY] invalid JSON for org=%s: %s", org_id, exc)
        return {"status": "ok"}
    try:
        if topic in ("products/create", "products/update"):
            shopify_service.sync_product(db=db, org_id=org_id, shopify_product=payload)
        elif topic == "products/delete":
            shopify_service.handle_product_deleted(db=db, org_id=org_id, shopify_product_id=payload.get("id"))
        elif topic == "checkouts/update":
            shopify_service.handle_abandoned_cart(db=db, org_id=org_id, checkout=payload)
        elif topic == "orders/create":
            shopify_service.handle_order_created(db=db, org_id=org_id, order=payload)
        elif topic == "fulfillments/create":
            shopify_service.handle_fulfillment_created(db=db, org_id=org_id, fulfillment=payload)
        else:
            logger.info("[SHOPIFY] unhandled topic=%s org=%s — ignoring", topic, org_id)
    except Exception as exc:
        logger.error("[SHOPIFY] handler error org=%s topic=%s: %s", org_id, topic, exc)
        _log_webhook(
            db, route="/webhooks/shopify", org_id=org_id, topic=topic,
            response_status=200, processing_ms=int((_time.monotonic() - _t0) * 1000),
            error_message=str(exc)[:500],
        )
        return {"status": "ok"}
    _log_webhook(
        db, route="/webhooks/shopify", org_id=org_id, topic=topic,
        response_status=200, processing_ms=int((_time.monotonic() - _t0) * 1000),
    )
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# COMM-1 — Commerce Helper Functions
# ---------------------------------------------------------------------------

def _restore_commerce_state_if_open(db, org_id: str, phone_number: str, session: dict) -> None:
    try:
        open_cs = (
            db.table("commerce_sessions").select("*")
            .eq("org_id", org_id).eq("phone_number", phone_number)
            .in_("status", ["open", "checkout_sent"])
            .order("created_at", desc=True).limit(1).execute()
        )
        cs_rows = open_cs.data if isinstance(open_cs.data, list) else []
        if not cs_rows:
            return
        cs = cs_rows[0]
        if cs.get("status") == "checkout_sent":
            restored_state = "commerce_checkout"
        elif cs.get("cart") and len(cs["cart"]) > 0:
            restored_state = "commerce_cart"
        else:
            restored_state = "commerce_browsing"
        triage_service.update_session(db, session["id"], "active", selected_action="commerce_entry")
        db.table("whatsapp_sessions").update({"commerce_state": restored_state}).eq("id", session["id"]).execute()
        session["commerce_state"] = restored_state
    except Exception as exc:
        logger.warning("_restore_commerce_state_if_open failed org=%s phone=%s: %s", org_id, phone_number, exc)


def _extract_interactive_id(message: dict) -> Optional[str]:
    interactive = message.get("interactive") or {}
    reply = interactive.get("button_reply") or interactive.get("list_reply") or {}
    return reply.get("id")


def _extract_list_selection(message: dict) -> Optional[str]:
    interactive = message.get("interactive") or {}
    reply = interactive.get("list_reply") or {}
    return reply.get("id") or None


def _is_cancel_intent(message: dict, content: Optional[str]) -> bool:
    text = (content or "").lower().strip()
    iid = (_extract_interactive_id(message) or "").lower()
    return any(k in text for k in ("cancel", "stop", "clear", "nevermind")) or iid == "cancel"


def _is_resend_intent(message: dict, content: Optional[str]) -> bool:
    text = (content or "").lower().strip()
    iid = (_extract_interactive_id(message) or "").lower()
    return any(k in text for k in ("resend", "send again", "checkout")) or iid == "resend"


def _is_checkout_intent(message: dict, content: Optional[str]) -> bool:
    text = (content or "").lower().strip()
    iid = (_extract_interactive_id(message) or "").lower()
    return iid == "checkout" or any(k in text for k in ("checkout", "pay", "buy now"))


def _is_add_more_intent(message: dict, content: Optional[str]) -> bool:
    text = (content or "").lower().strip()
    iid = (_extract_interactive_id(message) or "").lower()
    return iid == "add_more" or any(k in text for k in ("add more", "more", "continue"))


def _fetch_product(db, org_id: str, product_id: str) -> dict:
    try:
        r = (
            db.table("products").select("*")
            .eq("id", product_id).eq("org_id", org_id).eq("is_active", True)
            .maybe_single().execute()
        )
        d = r.data
        if isinstance(d, list):
            d = d[0] if d else None
        if d:
            from app.services import product_category_service as pcats
            if pcats.not_sold(d, pcats.hidden_ids(db, org_id)):
                return {}      # hotel stock, and anything marked not for sale (or in such a category), is never sold
        return d or {}
    except Exception as exc:
        logger.warning("_fetch_product failed org=%s product=%s: %s", org_id, product_id, exc)
        return {}


def _fetch_products(db, org_id: str) -> list:
    try:
        r = (
            db.table("products").select("*")
            .eq("org_id", org_id).eq("is_active", True).order("title").execute()
        )
        if not isinstance(r.data, list):
            return []
        from app.services import product_category_service as pcats
        hidden = pcats.hidden_ids(db, org_id)
        return [p for p in r.data if not pcats.not_sold(p, hidden)]
    except Exception as exc:
        logger.warning("_fetch_products failed org=%s: %s", org_id, exc)
        return []


def _find_variant(product: dict, variant_id: str) -> dict:
    for v in (product.get("variants") or []):
        vid = str(v.get("id") or v.get("variant_id") or "")
        if vid and vid == str(variant_id):
            return v
    return {}


# ---------------------------------------------------------------------------
# COMM-1 — Core Commerce Message Handler
# ---------------------------------------------------------------------------

def _handle_commerce_message(
    db,
    org_id: str,
    phone_number: str,
    message: dict,
    session: dict,
    msg_type: str,
    content: Optional[str],
    interactive_payload: Optional[dict],
    contact_name: Optional[str] = None,
) -> None:
    from app.services.commerce_service import (
        get_or_create_commerce_session,
        add_to_cart,
        mark_cart_abandoned,
        generate_shopify_checkout,
    )
    from app.services.whatsapp_service import (
        send_product_list,
        send_variant_selection,
        send_cart_summary,
        send_checkout_link,
    )

    try:
        # ── Talk to Sales escape — fires before any state routing ────────────
        _btn_id = (interactive_payload or {}).get("button_reply", {}).get("id", "")
        _list_id = (interactive_payload or {}).get("list_reply", {}).get("id", "")
        if _btn_id == "talk_sales" or _list_id == "talk_sales":
            from app.services.whatsapp_service import _call_meta_send, _get_org_wa_credentials

            # 1. Leave the commerce_session open — do NOT abandon it.
            # If the user changes their mind and goes back to browse products,
            # _restore_commerce_state_if_open will find this session and
            # re-enter the commerce flow seamlessly. The session will be
            # abandoned naturally if the rep closes it or the user checks out.

            # 2. Clear commerce_state on whatsapp_session
            db.table("whatsapp_sessions").update(
                {"commerce_state": None}
            ).eq("id", session["id"]).execute()

            # 3. Find or create a lead for this phone number
            lead_id = (session.get("session_data") or {}).get("lead_id")
            assigned_to = None
            _lead_was_preexisting = False
            if not lead_id:
                try:
                    lead_r = (
                        db.table("leads").select("id, assigned_to")
                        .eq("org_id", org_id).eq("whatsapp", phone_number)
                        .is_("deleted_at", "null").limit(1).execute()
                    )
                    lead_rows = lead_r.data if isinstance(lead_r.data, list) else []
                    if lead_rows:
                        lead_id = lead_rows[0]["id"]
                        assigned_to = lead_rows[0].get("assigned_to")
                        _lead_was_preexisting = True
                except Exception:
                    pass

            if not lead_id:
                from app.models.leads import LeadCreate, LeadSource
                from app.services import lead_service
                new_lead = lead_service.create_lead(
                    db, org_id, None,
                    LeadCreate(
                        full_name=contact_name or phone_number,
                        phone=phone_number, whatsapp=phone_number,
                        source=LeadSource.whatsapp_inbound.value,
                        contact_type="sales_lead",
                    ),
                )
                if new_lead:
                    lead_id = new_lead["id"]
                    assigned_to = new_lead.get("assigned_to")

            # 4. Notify assigned rep
            if not assigned_to:
                try:
                    users_r = db.table("users").select("id, roles(template)").eq("org_id", org_id).execute()
                    for u in (users_r.data or []):
                        if (u.get("roles") or {}).get("template", "").lower() == "owner":
                            assigned_to = u["id"]
                            break
                except Exception:
                    pass

            if assigned_to and lead_id:
                display_name = contact_name or phone_number
                try:
                    db.table("notifications").insert({
                        "org_id": org_id, "user_id": assigned_to,
                        "type": "new_lead",
                        "title": "Contact switched from shopping to sales",
                        "body": f"{display_name} was browsing products and asked to speak with someone.",
                        "is_read": False, "channel": "inapp",
                    }).execute()
                except Exception as _notif_exc:
                    logger.warning("_handle_commerce_message talk_sales: notification failed: %s", _notif_exc)

            # 5. Confirm to the user — fetch credentials first so a missing
            # phone_id is surfaced as a warning, not a silent no-op.
            phone_id, access_token, _ = _get_org_wa_credentials(db, org_id)
            if not phone_id:
                logger.warning(
                    "_handle_commerce_message talk_sales: no whatsapp_phone_id "
                    "for org %s — confirmation not sent to %s", org_id, phone_number,
                )
            else:
                # If they already had an assigned rep, they're in the queue —
                # send reassurance rather than a generic handoff message.
                if _lead_was_preexisting and assigned_to:
                    reply_body = (
                        "You're already in our queue! 😊 A member of our team "
                        "will be with you shortly — no need to worry."
                    )
                else:
                    reply_body = (
                        "No problem! One of our team will be in touch with you shortly. 😊"
                    )
                _call_meta_send(phone_id, {
                    "messaging_product": "whatsapp",
                    "to": phone_number,
                    "type": "text",
                    "text": {"body": reply_body},
                }, token=access_token)

                # ── Backfill whatsapp_messages so the 24-hour window is recorded ──
                if lead_id:
                    try:
                        from datetime import datetime, timezone, timedelta
                        _window_expires = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
                        _now = _now_iso()
                        db.table("whatsapp_messages").insert({
                            "org_id": org_id, "lead_id": lead_id,
                            "direction": "inbound", "message_type": "text",
                            "content": "Speak to Sales", "status": "delivered",
                            "window_open": True, "window_expires_at": _window_expires,
                            "created_at": _now,
                        }).execute()
                        db.table("whatsapp_messages").insert({
                            "org_id": org_id, "lead_id": lead_id,
                            "direction": "outbound", "message_type": "text",
                            "content": reply_body, "status": "sent",
                            "window_open": True, "window_expires_at": _window_expires,
                            "sent_by": None, "created_at": _now,
                        }).execute()
                    except Exception as _wm_exc:
                        logger.warning(
                            "_handle_commerce_message talk_sales: whatsapp_messages "
                            "backfill failed for lead %s: %s", lead_id, _wm_exc,
                        )

            logger.info("[WH] talk_sales escape from commerce — org=%s phone=%s lead=%s", org_id, phone_number, lead_id)
            return
        # ── End Talk to Sales escape ─────────────────────────────────────────

        state = session.get("commerce_state", "")

        cs_result = (
            db.table("commerce_sessions").select("*")
            .eq("org_id", org_id).eq("phone_number", phone_number)
            .in_("status", ["open", "checkout_sent"])
            .order("created_at", desc=True).limit(1).execute()
        )
        cs_rows = cs_result.data if isinstance(cs_result.data, list) else []
        commerce_session = cs_rows[0] if cs_rows else {}

        org_cfg_r = (
            db.table("organisations").select("commerce_config")
            .eq("id", org_id).maybe_single().execute()
        )
        org_cfg_d = org_cfg_r.data
        if isinstance(org_cfg_d, list):
            org_cfg_d = org_cfg_d[0] if org_cfg_d else None
        commerce_config = (org_cfg_d or {}).get("commerce_config") or {}

        if state == "commerce_browsing":
            product_id = _extract_list_selection(message)
            if not product_id:
                # Check if user asked to see the full catalog
                _browse_text = (content or "").lower().strip()
                _full_catalog_keywords = (
                    "all products", "full catalog", "see all",
                    "more products", "all items", "everything",
                )
                if any(k in _browse_text for k in _full_catalog_keywords):
                    try:
                        from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send
                        _cat_phone_id, _cat_token, _ = _get_org_wa_credentials(db, org_id)
                        _shop_r = (
                            db.table("organisations").select("shopify_shop_domain")
                            .eq("id", org_id).maybe_single().execute()
                        )
                        _shop_d = _shop_r.data
                        if isinstance(_shop_d, list):
                            _shop_d = _shop_d[0] if _shop_d else None
                        _shop_domain = (_shop_d or {}).get("shopify_shop_domain") or None
                        if _cat_phone_id and _cat_token:
                            if _shop_domain:
                                _catalog_url = (
                                    f"https://{_shop_domain}"
                                    f"?utm_source=whatsapp&utm_medium=chat"
                                    f"&utm_campaign=product_browse"
                                )
                                _catalog_body = (
                                    f"Here's our full product catalog \U0001f6cd\ufe0f\n\n"
                                    f"{_catalog_url}\n\n"
                                    "Feel free to come back here to place your order on WhatsApp!"
                                )
                            else:
                                _catalog_body = (
                                    "Our product selection is shown in the list above. "
                                    "Tap any item to add it to your cart, or tap "
                                    "*Speak to Sales* and our team will help you find "
                                    "what you need."
                                )
                            _call_meta_send(_cat_phone_id, {
                                "messaging_product": "whatsapp",
                                "to": phone_number,
                                "type": "text",
                                "text": {"body": _catalog_body},
                            }, token=_cat_token)
                    except Exception as _cat_exc:
                        logger.warning(
                            "_handle_commerce_message: full catalog reply failed "
                            "org=%s phone=%s: %s", org_id, phone_number, _cat_exc,
                        )
                    return

                # No product selected and no catalog request — show product list
                products = _fetch_products(db, org_id)
                send_product_list(db, org_id, phone_number, products)
                return

            product = _fetch_product(db, org_id, product_id)
            if not product:
                logger.warning("_handle_commerce_message: product %s not found org=%s", product_id, org_id)
                products = _fetch_products(db, org_id)
                send_product_list(db, org_id, phone_number, products)
                return

            variants = product.get("variants") or []
            if len(variants) <= 1:
                variant = variants[0] if variants else {}
                variant_id = str(variant.get("id") or variant.get("variant_id") or "")
                if not commerce_session:
                    lead_id = session.get("session_data", {}).get("lead_id")
                    commerce_session = get_or_create_commerce_session(db, org_id, phone_number, lead_id=lead_id)
                commerce_session = add_to_cart(db, commerce_session, product, variant_id, quantity=1)
                db.table("whatsapp_sessions").update({"commerce_state": "commerce_cart"}).eq("id", session["id"]).execute()
                session["commerce_state"] = "commerce_cart"
                send_cart_summary(db, org_id, phone_number, commerce_session)
            else:
                db.table("whatsapp_sessions").update({
                    "commerce_state": "commerce_variant_select",
                    "pending_product_id": product_id,
                }).eq("id", session["id"]).execute()
                send_variant_selection(db, org_id, phone_number, product)

        elif state == "commerce_variant_select":
            raw_id = _extract_interactive_id(message) or ""
            variant_id = raw_id.removeprefix("variant_") if raw_id.startswith("variant_") else raw_id
            product_id = session.get("pending_product_id") or ""
            product = _fetch_product(db, org_id, product_id) if product_id else {}
            if not product or not variant_id:
                logger.warning(
                    "_handle_commerce_message: variant_select missing product or variant "
                    "org=%s phone=%s product=%s variant=%s",
                    org_id, phone_number, product_id, variant_id,
                )
                products = _fetch_products(db, org_id)
                send_product_list(db, org_id, phone_number, products)
                db.table("whatsapp_sessions").update(
                    {"commerce_state": "commerce_browsing", "pending_product_id": None}
                ).eq("id", session["id"]).execute()
                return
            if not commerce_session:
                lead_id = session.get("session_data", {}).get("lead_id")
                commerce_session = get_or_create_commerce_session(db, org_id, phone_number, lead_id=lead_id)
            commerce_session = add_to_cart(db, commerce_session, product, variant_id, quantity=1)
            db.table("whatsapp_sessions").update({
                "commerce_state": "commerce_cart", "pending_product_id": None,
            }).eq("id", session["id"]).execute()
            send_cart_summary(db, org_id, phone_number, commerce_session)

        elif state == "commerce_cart":
            if _is_checkout_intent(message, content):
                if not commerce_session:
                    lead_id = session.get("session_data", {}).get("lead_id")
                    commerce_session = get_or_create_commerce_session(db, org_id, phone_number, lead_id=lead_id)
                checkout_url = generate_shopify_checkout(db, org_id, commerce_session)
                db.table("whatsapp_sessions").update({"commerce_state": "commerce_checkout"}).eq("id", session["id"]).execute()
                send_checkout_link(db, org_id, phone_number, checkout_url, commerce_config)
            elif _is_add_more_intent(message, content):
                products = _fetch_products(db, org_id)
                db.table("whatsapp_sessions").update({"commerce_state": "commerce_browsing"}).eq("id", session["id"]).execute()
                # Build a context-aware message so the user knows they're adding
                # to an existing cart, not starting from scratch.
                _cart_items = (commerce_session or {}).get("cart") or []
                _item_count = len(_cart_items)
                _add_more_body = (
                    f"You have {_item_count} item{'s' if _item_count != 1 else ''} in your cart. "
                    f"What else would you like to add? \ud83d\uded2"
                )
                send_product_list(db, org_id, phone_number, products, add_more_context=_add_more_body)
            else:
                if commerce_session:
                    send_cart_summary(db, org_id, phone_number, commerce_session)

        elif state == "commerce_checkout":
            if _is_cancel_intent(message, content):
                if commerce_session:
                    mark_cart_abandoned(db, commerce_session["id"])
                db.table("whatsapp_sessions").update({"commerce_state": None}).eq("id", session["id"]).execute()
                from app.services.whatsapp_service import _get_org_wa_credentials, _call_meta_send
                try:
                    phone_id, access_token, _ = _get_org_wa_credentials(db, org_id)
                    if phone_id:
                        _call_meta_send(phone_id, {
                            "messaging_product": "whatsapp", "to": phone_number,
                            "type": "text",
                            "text": {"body": "Your cart has been cleared. Feel free to browse again anytime."},
                        }, token=access_token)
                except Exception:
                    pass
            elif _is_resend_intent(message, content):
                if commerce_session:
                    checkout_url = generate_shopify_checkout(db, org_id, commerce_session)
                    send_checkout_link(db, org_id, phone_number, checkout_url, commerce_config)
            else:
                # Any other message — resend existing link as reminder
                existing_url = (commerce_session or {}).get("checkout_url") or ""
                if existing_url:
                    _reminder_config = {
                        **(commerce_config or {}),
                        "checkout_message": "You have a pending checkout! Complete your order here 👇",
                    }
                    send_checkout_link(db, org_id, phone_number, existing_url, _reminder_config)

    except Exception as exc:
        logger.warning(
            "_handle_commerce_message failed org=%s phone=%s state=%s: %s",
            org_id, phone_number, session.get("commerce_state"), exc,
        )