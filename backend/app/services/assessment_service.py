"""
app/services/assessment_service.py
----------------------------------
ASSESS-1 — the Business Health Check lead magnet (trustrobert.com/assessment).

  submit()          a finished check from the public page → lead + saved result + report email + alert
  run_followups()   hourly: Day 1 WhatsApp nudge to the owner (a personal message, sent by them), Day 2 / 5 / 7 emails
  stop()            the visitor's Unsubscribe link

Rules
  * The server scores the answers itself (assessment_content.score); score, band and leaks sent by the page are ignored.
  * Emails only go to the address the visitor typed, after they ticked consent. Everything stops when they unsubscribe,
    take the check again (the newer one takes over), or book anything with the business (lead_demos).
  * Day 1 is NOT an automated WhatsApp send: a template send costs Meta fees and the doc calls it a personal note,
    so the owner gets a reminder with a ready-to-send wa.me link.
  * The Unsubscribe link is signed (SECRET_KEY), so one link works in every email of the sequence.
  * Sender: ASSESSMENT_FROM_EMAIL (default info@trustrobert.com), name "Trust Robert". The domain must be verified in Resend.
S14: nothing here raises out of submit() after the result is saved; a failed email never loses the lead.
"""
from __future__ import annotations

import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from urllib.parse import quote

from app.services import assessment_content as content

logger = logging.getLogger(__name__)

TABLE = "assessment_submissions"
CONSENT_VERSION = "assess-1"
PAGE_DEFAULT = "https://trustrobert.com/assessment/"
# step → (days after submission, what)
STEPS = {1: (1, "whatsapp_nudge"), 2: (2, "day2"), 3: (5, "day5"), 4: (7, "day7")}
LAST_STEP = 4
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,200}\.[^@\s]{2,}$")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat()


def _one(data) -> Optional[dict]:
    return data[0] if data else None


def _text(v: Any, n: int) -> str:
    return re.sub(r"[\u0000-\u001f\u007f<>]", "", str(v or "")).strip()[:n]


def sender() -> str:
    addr = os.environ.get("ASSESSMENT_FROM_EMAIL", "").strip() or "info@trustrobert.com"
    return f"Trust Robert <{addr}>"


def fallback_sender() -> Optional[str]:
    """Opsra's own verified address, still named Trust Robert. Used when Resend refuses the trustrobert.com address
    (domain not verified in this Resend account)."""
    addr = os.environ.get("RESEND_FROM_EMAIL", "").strip() or "reports@opsra.io"
    return f"Trust Robert <{addr}>"


def send_email(to: str, subject: str, html_body: str, text: str) -> bool:
    api_key = os.environ.get("RESEND_API_KEY", "")
    if not api_key or not to:
        return False
    try:
        import resend
        resend.api_key = api_key
    except Exception as exc:  # S14
        logger.warning("assessment email: resend unavailable: %s", exc)
        return False
    msg = {"to": [to], "subject": subject[:200], "html": html_body, "text": text,
           "reply_to": os.environ.get("ASSESSMENT_REPLY_TO", "").strip() or "info@trustrobert.com"}
    tried = []
    for frm in (sender(), fallback_sender()):
        if not frm or frm in tried:
            continue
        tried.append(frm)
        try:
            resend.Emails.send({"from": frm, **msg})
            if len(tried) > 1:
                logger.info("assessment email sent from fallback sender subject=%s", subject)
            return True
        except Exception as exc:  # S14
            logger.warning("assessment email failed from=%s subject=%s: %s", frm, subject, exc)
    return False


def stop_token(row_id: str) -> str:
    """'<id>.<signature>': the same link keeps working in every email of the sequence; nothing extra is stored."""
    import hashlib
    import hmac
    secret = (os.environ.get("SECRET_KEY", "") + ":assessment-stop").encode()
    return f"{row_id}.{hmac.new(secret, str(row_id).encode(), hashlib.sha256).hexdigest()[:32]}"


def check_stop_token(token: str) -> Optional[str]:
    import hmac
    rid = (token or "").split(".", 1)[0]
    return rid if rid and len(token) <= 100 and hmac.compare_digest(stop_token(rid), token) else None


def stop_url(key: str, token: str) -> str:
    base = os.environ.get("API_PUBLIC_URL", "").strip().rstrip("/") or "https://api.opsra.com.ng"
    return f"{base}/api/v1/public/assessment/{key}/stop?t={quote(token)}"


# ── Validation ─────────────────────────────────────────────────────────────

def validate(body: dict) -> tuple[Optional[dict], Optional[str]]:
    """(clean submission, error message). Server-side scoring happens here."""
    if not isinstance(body, dict):
        return None, "Something went wrong. Please try again."
    first = _text(body.get("first_name"), 60)
    email = _text(body.get("email"), 200).lower()
    if len(first) < 1:
        return None, "Please add your first name."
    if not EMAIL_RE.match(email):
        return None, "Please add an email address I can send your report to."
    if body.get("consent") is not True:
        return None, "Please tick the box so I can email your report."
    from app.services.webchat_service import normalise_phone
    wa_raw = _text(body.get("whatsapp"), 30)
    whatsapp = normalise_phone(wa_raw) if wa_raw else None
    btype = body.get("business_type") if body.get("business_type") in content.TYPES else "other"
    team = body.get("team_size") if body.get("team_size") in content.TEAMS else None
    timing = body.get("timing") if body.get("timing") in content.TIMINGS else None
    answers = content.clean_answers(body.get("answers"), team)
    if len(answers) < 10:
        return None, "Please answer the questions first."
    result = content.score(answers, btype)
    if not result:
        return None, "Please answer the questions first."
    src = body.get("source") if isinstance(body.get("source"), dict) else {}
    src = {_text(k, 30): _text(v, 80) for k, v in list(src.items())[:8] if isinstance(k, str)}
    page = PAGE_DEFAULT
    sub = {"first_name": first, "email": email, "whatsapp": whatsapp,
           "business_name": _text(body.get("business_name"), 120) or None,
           "business_type": btype, "team_size": team, "timing": timing, "answers": answers,
           "score": result["overall"], "pillars": result["pillars"], "band": result["band"]["key"],
           "top_leaks": [t["id"] for t in result["top"]],
           "priority": content.priority(result["overall"], team, timing), "source": src, "page": page}
    return {"sub": sub, "result": result}, None


# ── Lead ───────────────────────────────────────────────────────────────────

def _find_or_create_lead(db, org_id: str, sub: dict) -> tuple[Optional[str], bool]:
    lead_id = None
    try:
        if sub.get("whatsapp"):
            from app.services import funnel_service
            lead_id = funnel_service._find_org_lead(db, org_id, sub["whatsapp"])
        if not lead_id:
            row = _one((db.table("leads").select("id").eq("org_id", org_id).eq("email", sub["email"])
                        .is_("deleted_at", "null").limit(1).execute()).data)
            lead_id = row["id"] if row else None
        if lead_id:
            return lead_id, False
        from app.models.leads import LeadCreate, LeadSource
        from app.services import lead_service
        btype = content.TYPES.get(sub["business_type"]) or None
        payload = LeadCreate(full_name=sub["first_name"], email=sub["email"], phone=sub.get("whatsapp"),
                             whatsapp=sub.get("whatsapp"), business_name=sub.get("business_name"),
                             business_type=(btype.title() if btype else None), source=LeadSource.landing_page.value,
                             utm_source=(sub["source"].get("utm_source") or None),
                             utm_campaign=(sub["source"].get("utm_campaign") or None))
        lead = lead_service.create_lead(db=db, org_id=org_id, user_id=None, payload=payload, entry_path="assessment",
                                        utm_source=sub["source"].get("utm_source") or None)
        return lead.get("id"), True
    except Exception as exc:
        logger.warning("assessment lead failed org=%s: %s", org_id, exc)
        return lead_id, False


def _summary(sub: dict, result: dict) -> str:
    ps = result["pillars"]
    pl = ", ".join(f"{content.PILLAR[k]} {ps[k]}" for k in ("S", "T", "P") if ps[k] is not None)
    leaks = ", ".join(content.QMAP[i][3] for i in sub["top_leaks"]) or "none"
    timing = {"this_month": "this month", "three_months": "within 3 months", "exploring": "just exploring"}.get(sub.get("timing"), "not said")
    return (f"Business Health Check: {sub['score']}/100 ({result['band']['name']}). {pl}. Top leaks: {leaks}. "
            f"Type: {sub['business_type']}, team: {sub.get('team_size') or 'not said'}, wants to fix it: {timing}. "
            f"Priority: {sub['priority']}.")


# ── Submit ─────────────────────────────────────────────────────────────────

def submit(db, org_id: str, key: str, clean: dict, ip_hash: Optional[str]) -> dict:
    """Save, link the lead, email the report, alert on hot leads. Returns {id, emailed}."""
    sub, result = clean["sub"], clean["result"]
    now = _now()
    lead_id, created = _find_or_create_lead(db, org_id, sub)
    # A newer check takes over: older sequences for this email stop.
    try:
        db.table(TABLE).update({"stopped_at": _iso(now), "stop_reason": "retaken", "next_due_at": None}) \
            .eq("org_id", org_id).eq("email", sub["email"]).is_("stopped_at", "null").execute()
    except Exception as exc:
        logger.warning("assessment retake stop failed: %s", exc)
    first_step = 1 if sub.get("whatsapp") else 2
    row = {**{k: sub[k] for k in ("first_name", "email", "whatsapp", "business_name", "business_type", "team_size",
                                   "timing", "answers", "score", "pillars", "band", "top_leaks", "priority", "source", "page")},
           "org_id": org_id, "lead_id": lead_id, "ip_hash": ip_hash,
           "consent_at": _iso(now), "consent_version": CONSENT_VERSION,
           "next_step": first_step, "next_due_at": _iso(now + timedelta(days=STEPS[first_step][0])), "created_at": _iso(now)}
    saved = _one(db.table(TABLE).insert(row).execute().data) or row

    if lead_id:
        try:
            db.table("leads").update({"consent_at": _iso(now), "consent_version": CONSENT_VERSION, "last_activity_at": _iso(now),
                                      "source_detail": "assessment"}).eq("id", lead_id).eq("org_id", org_id).execute()
            db.table("leads").update({"email": sub["email"]}).eq("id", lead_id).eq("org_id", org_id).is_("email", "null").execute()
        except Exception as exc:
            logger.warning("assessment lead patch failed lead=%s: %s", lead_id, exc)
        try:
            from app.services import lead_service
            lead_service.write_timeline_event(db, org_id, lead_id, event_type="assessment_completed", actor_id=None,
                                              description=_summary(sub, result) + ("" if created else " (matched an existing lead)"),
                                              metadata={"assessment_id": saved.get("id"), "score": sub["score"],
                                                        "priority": sub["priority"], "top_leaks": sub["top_leaks"]})
        except Exception as exc:
            logger.warning("assessment timeline failed lead=%s: %s", lead_id, exc)

    subject, html_body, text = content.report_email(sub, result, sub["page"], stop_url(key, stop_token(saved.get("id"))))
    emailed = send_email(sub["email"], subject, html_body, text)
    try:
        db.table(TABLE).update({"report_sent_at": _iso(_now()) if emailed else None}).eq("id", saved.get("id")).execute()
    except Exception as exc:
        logger.warning("assessment report mark failed: %s", exc)

    alert(db, org_id, sub, result, lead_id)
    return {"id": saved.get("id"), "emailed": emailed}


def _wa_link(sub: dict) -> Optional[str]:
    return f"https://wa.me/{sub['whatsapp']}?text={quote(content.day1_whatsapp(sub))}" if sub.get("whatsapp") else None


def alert(db, org_id: str, sub: dict, result: dict, lead_id: Optional[str]) -> None:
    """Every finished check shows in Opsra; hot leads also email the owner(s) at once."""
    try:
        from app.services import funnel_service
        tag = {"hot": "Hot lead", "warm": "Warm lead"}.get(sub["priority"], "New lead")
        title = f"{tag}: {sub['first_name']} scored {sub['score']} on the Health Check"
        funnel_service.notify_managers(db, org_id, title, _summary(sub, result), "assessment", lead_id)
    except Exception as exc:
        logger.warning("assessment notify failed org=%s: %s", org_id, exc)
    if sub["priority"] != "hot":
        return
    try:
        from app.services import chat_pause_service as pause
        reach = " / ".join(x for x in (sub.get("whatsapp"), sub["email"]) if x)
        wa = _wa_link(sub)
        text = (f"{sub['first_name']}{' from ' + sub['business_name'] if sub.get('business_name') else ''} just took the "
                f"Business Health Check and is a hot lead. Reach out today.\n\n{_summary(sub, result)}\n\nHow to reach them: {reach}"
                + (f"\n\nWhatsApp them now (message ready to send): {wa}" if wa else ""))
        for to in pause._owner_emails(db, org_id):
            send_email(to, f"Hot lead: {sub['first_name']} scored {sub['score']}/100", "<pre style=\"font-family:Arial;white-space:pre-wrap\">"
                       + content._e(text) + "</pre>", text)
    except Exception as exc:
        logger.warning("assessment hot email failed org=%s: %s", org_id, exc)


# ── Follow-ups ─────────────────────────────────────────────────────────────

def _booked(db, s: dict) -> bool:
    if not s.get("lead_id"):
        return False
    try:
        rows = (db.table("lead_demos").select("status, created_at").eq("org_id", s["org_id"]).eq("lead_id", s["lead_id"])
                .gte("created_at", s["created_at"]).execute()).data or []
        return any(r.get("status") != "cancelled" for r in rows)
    except Exception as exc:
        logger.warning("assessment booked check failed: %s", exc)
        return False


def _key_for(db, org_id: str) -> Optional[str]:
    try:
        from app.services import webchat_service as wc
        return wc.get_or_create_key(db, org_id)
    except Exception:
        return None


def _do_step(db, s: dict, step: int) -> bool:
    """True when the step was handled (sent, or skipped on purpose)."""
    what = STEPS[step][1]
    if what == "whatsapp_nudge":
        wa = _wa_link(s)
        if not wa:
            return True
        try:
            from app.services import funnel_service
            funnel_service.notify_managers(db, s["org_id"], f"Day 1: send {s['first_name']} a WhatsApp",
                                           f"{s['first_name']} took the Health Check yesterday ({s['score']}/100). "
                                           f"A personal note works best. Ready-to-send message: {wa}", "assessment", s.get("lead_id"))
        except Exception as exc:
            logger.warning("assessment day1 notify failed: %s", exc)
        return True
    url = stop_url(_key_for(db, s["org_id"]) or "x", stop_token(s["id"]))
    page = s.get("page") or PAGE_DEFAULT
    built = {"day2": content.day2_email, "day5": content.day5_email, "day7": content.day7_email}[what](s, page, url)
    if not built:
        return True                    # nothing to say (no leaks): skip this one
    subject, html_body, text = built
    return send_email(s["email"], subject, html_body, text)


def run_followups(db, now: Optional[datetime] = None, dry_run: bool = False, limit: int = 200) -> dict:
    now = now or _now()
    out = {"due": 0, "sent": 0, "stopped": 0, "failed": 0}
    rows = (db.table(TABLE).select("*").is_("stopped_at", "null").lte("next_due_at", _iso(now))
            .order("next_due_at").limit(limit).execute()).data or []
    for s in rows:
        out["due"] += 1
        try:
            if _booked(db, s):
                out["stopped"] += 1
                if not dry_run:
                    db.table(TABLE).update({"stopped_at": _iso(now), "stop_reason": "booked", "next_due_at": None}).eq("id", s["id"]).execute()
                continue
            step = int(s.get("next_step") or 0)
            if step not in STEPS:
                if not dry_run:
                    db.table(TABLE).update({"next_due_at": None}).eq("id", s["id"]).execute()
                continue
            if dry_run:
                continue
            if _do_step(db, s, step):
                out["sent"] += 1
                nxt = step + 1
                created = datetime.fromisoformat(str(s["created_at"]).replace("Z", "+00:00"))
                patch = ({"next_step": nxt, "next_due_at": _iso(max(created + timedelta(days=STEPS[nxt][0]), now))}
                         if nxt in STEPS else {"next_step": nxt, "next_due_at": None, "stop_reason": "done"})
                db.table(TABLE).update(patch).eq("id", s["id"]).execute()
            else:
                out["failed"] += 1           # retried next hour; the row stays due
        except Exception as exc:             # S14: one row never stops the loop
            out["failed"] += 1
            logger.warning("assessment follow-up failed id=%s: %s", s.get("id"), exc)
    return out


def stop(db, org_id: str, token: str) -> bool:
    rid = check_stop_token(token)
    if not rid:
        return False
    row = _one((db.table(TABLE).select("id, email").eq("org_id", org_id).eq("id", rid).limit(1).execute()).data)
    if not row:
        return False
    db.table(TABLE).update({"stopped_at": _iso(_now()), "stop_reason": "unsubscribed", "next_due_at": None}) \
        .eq("org_id", org_id).eq("email", row["email"]).is_("stopped_at", "null").execute()
    return True


# ── Staff view (ASSESS-2) ──────────────────────────────────────────────────

_LIST_COLS = ("id, created_at, first_name, email, whatsapp, business_name, business_type, team_size, timing, score, band, "
              "priority, top_leaks, lead_id, report_sent_at, next_step, stopped_at, stop_reason")


def _status(r: dict) -> str:
    reason = r.get("stop_reason")
    if reason == "booked":
        return "Booked"
    if reason == "unsubscribed":
        return "Unsubscribed"
    if reason == "retaken":
        return "Took it again"
    if reason == "done" or int(r.get("next_step") or 0) > LAST_STEP:
        return "Follow-ups finished"
    return "In follow-ups"


def _view(r: dict) -> dict:
    band = next((b for b in content.BANDS if b[1] == r.get("band")), None)
    return {**r, "band_name": band[2] if band else r.get("band"),
            "leaks": [{"id": i, "name": content.QMAP[i][3]} for i in (r.get("top_leaks") or []) if i in content.QMAP],
            "status": _status(r), "emailed": bool(r.get("report_sent_at"))}


def list_results(db, org_id: str, days: int = 90, priority: Optional[str] = None, limit: int = 50, offset: int = 0) -> dict:
    since = _iso(_now() - timedelta(days=days))
    q = db.table(TABLE).select(_LIST_COLS).eq("org_id", org_id).gte("created_at", since)
    if priority in ("hot", "warm", "nurture"):
        q = q.eq("priority", priority)
    rows = (q.order("created_at", desc=True).limit(offset + limit + 1).execute()).data or []
    page = rows[offset: offset + limit]
    allr = (db.table(TABLE).select("score, priority").eq("org_id", org_id).gte("created_at", since).execute()).data or []
    counts = {"all": len(allr), "hot": 0, "warm": 0, "nurture": 0}
    for x in allr:
        if x.get("priority") in counts:
            counts[x["priority"]] += 1
    avg = round(sum(int(x.get("score") or 0) for x in allr) / len(allr)) if allr else None
    return {"results": [_view(r) for r in page], "counts": counts, "average_score": avg,
            "has_more": len(rows) > offset + limit}


def get_result(db, org_id: str, result_id: str) -> Optional[dict]:
    if not re.match(r"^[0-9a-fA-F-]{36}$", result_id or ""):
        return None
    r = _one((db.table(TABLE).select("*").eq("org_id", org_id).eq("id", result_id).limit(1).execute()).data)
    if not r:
        return None
    full = content.score(r.get("answers") or {}, r.get("business_type"))
    labels = {2: "Yes", 1: "Sometimes", 0: "No", "na": "No team yet"}
    answers = [{"id": q[0], "pillar": content.PILLAR[q[1]], "leak": q[3], "answer": labels.get((r.get("answers") or {}).get(q[0]), "Not answered")}
               for q in content.QUESTIONS]
    out = _view(r)
    out.pop("ip_hash", None)
    out.update({"answers_list": answers, "fixes": (full or {}).get("top", []), "pillar_names": content.PILLAR})
    return out
