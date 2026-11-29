"""
app/routers/public_assessment.py
--------------------------------
ASSESS-1 — public (no login) routes for the Business Health Check page. Prefix: /api/v1/public/assessment

  POST /{key}         a finished check (name, email, consent, answers) → lead + report email
  GET  /{key}/stop    the Unsubscribe link in the emails

The page posts from the business's own website. To skip the CORS preflight (the global CORS middleware only knows
Opsra's own sites) it sends a "simple" request: Content-Type text/plain with a JSON body. This route then answers
with Access-Control-Allow-Origin for that origin only if it is one of the business's allowed web chat domains.
Honeypot field: `website`. Rate limited per address and per email.
"""
from __future__ import annotations

import json
import logging
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse

from app.database import get_supabase
from app.services import assessment_service as svc
from app.services import webchat_embed_service as embed
from app.services import webchat_service as wc
from app.services.site_capture_service import ip_hash

logger = logging.getLogger(__name__)
router = APIRouter()

MAX_BODY = 20_000


def _client_ip(request: Request) -> Optional[str]:
    fwd = request.headers.get("x-forwarded-for")
    return (fwd.split(",")[0].strip() if fwd else None) or (request.client.host if request.client else None)


def _reply(status: int, origin: Optional[str], data=None, code: Optional[str] = None, message: Optional[str] = None) -> JSONResponse:
    headers = {"Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Vary": "Origin"}
    if origin:
        headers["Access-Control-Allow-Origin"] = origin
    body = {"success": status < 400, "data": data, "message": None,
            "error": ({"code": code, "message": message} if status >= 400 else None)}
    return JSONResponse(status_code=status, content=body, headers=headers)


@router.post("/public/assessment/{key}")
async def submit(key: str, request: Request, db=Depends(get_supabase)):
    origin = request.headers.get("origin")
    found = wc.resolve_key(db, key)
    if not found:
        return _reply(404, None, code="NOT_FOUND", message="This check is not available.")
    cfg = found["config"]
    allowed = origin if (origin and embed.origin_allowed(cfg.get("allowed_domains"), origin)) else None
    if origin and not allowed:
        return _reply(403, None, code="FORBIDDEN", message="This website may not send checks for this business.")
    raw = await request.body()
    if len(raw) > MAX_BODY:
        return _reply(413, allowed, code="TOO_LARGE", message="That was too much to send.")
    try:
        body = json.loads(raw.decode("utf-8") or "{}")
    except Exception:
        return _reply(400, allowed, code="BAD_REQUEST", message="Something went wrong. Please try again.")
    if not isinstance(body, dict):
        return _reply(400, allowed, code="BAD_REQUEST", message="Something went wrong. Please try again.")
    if (body.get("website") or "").strip():                      # honeypot: look successful, do nothing
        return _reply(200, allowed, data={"emailed": True})
    iph = ip_hash(_client_ip(request))
    if wc.rate_limited(f"assess:{key}:{iph}", 8, 3600):
        return _reply(429, allowed, code="RATE_LIMITED", message="Too many checks sent. Please try again later.")
    clean, err = svc.validate(body)
    if err:
        return _reply(422, allowed, code="VALIDATION_ERROR", message=err)
    if wc.rate_limited(f"assessmail:{found['org_id']}:{clean['sub']['email']}", 3, 86400):
        return _reply(429, allowed, code="RATE_LIMITED", message="You've already sent a few checks today. Please check your inbox.")
    try:
        res = svc.submit(db, found["org_id"], key, clean, iph)
    except Exception as exc:
        logger.error("assessment submit failed org=%s: %s", found["org_id"], exc)
        return _reply(500, allowed, code="SERVER_ERROR", message="Sorry, I couldn't send your report just now.")
    return _reply(200, allowed, data={"emailed": res["emailed"], "score": clean["sub"]["score"]})


_PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>{title}</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;color:#1d2433;line-height:1.55">
<h1 style="font-size:22px">{title}</h1><p>{text}</p><p><a href="https://trustrobert.com/" style="color:#1F3FD6">Back to trustrobert.com</a></p></body></html>"""


@router.get("/public/assessment/{key}/stop", response_class=HTMLResponse)
def stop(key: str, t: str = Query(default="", max_length=100), db=Depends(get_supabase)):
    found = wc.resolve_key(db, key)
    done = bool(found) and svc.stop(db, found["org_id"], t)
    if done:
        page = _PAGE.format(title="You're unsubscribed", text="You won't get any more Business Health Check emails. "
                                                              "Thanks for taking the check.")
    else:
        page = _PAGE.format(title="This link didn't work", text="It may be incomplete. Reply to any of the emails with "
                                                                "\"stop\" and I'll take you off the list.")
    return HTMLResponse(page, headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow"})
