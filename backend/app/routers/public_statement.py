"""
app/routers/public_statement.py
-------------------------------
LEDGER-2 - the guest's own statement page. No login: the private link is the only key, and it stops after 30 days.
Prefix /api/v1.

  GET /public/statements/{token}       the statement (no internal ids)
  GET /public/statements/{token}/pdf   the same as a PDF

Rate limited per IP (hashed), like the public invoice pages.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response

from app.database import get_supabase
from app.models.common import ok
from app.routers.hospitality import _fail
from app.routers.public_invoices import _limited
from app.services import hosp_statement_service as st
from app.services import hospitality_service as hosp

router = APIRouter()
_SLOW = hosp.HospError("RATE_LIMITED", "Too many requests. Please try again in a few minutes.", 429)
_PRIVATE = {"Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow"}


@router.get("/public/statements/{token}")
def view(token: str, request: Request, response: Response, db=Depends(get_supabase)):
    if _limited(request, "st-view", 60, 600):
        return _fail(_SLOW)
    try:
        response.headers.update(_PRIVATE)
        return ok(st.public_view(db, token))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/public/statements/{token}/pdf")
def view_pdf(token: str, request: Request, db=Depends(get_supabase)):
    if _limited(request, "st-pdf", 20, 600):
        return _fail(_SLOW)
    try:
        data, name = st.public_pdf(db, token)
    except hosp.HospError as e:
        return _fail(e)
    return Response(content=data, media_type="application/pdf",
                    headers={**_PRIVATE, "Content-Disposition": f'inline; filename="{name}"'})
