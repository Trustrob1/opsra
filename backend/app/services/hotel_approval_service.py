"""
app/services/hotel_approval_service.py
--------------------------------------
HOTEL-SIGNUP-1: a hotel that signed itself up can only do SET-UP until Opsra approves it. No live records, by staff or guests.

The rule is "refused unless listed": every staff write is refused while a hotel waits, except the set-up calls in _SETUP.
A new route is therefore closed to waiting hotels until someone adds it here. Guest QR ordering and the online booking
page are closed by hotel_plan_service.allowed(); opening stock is closed by refuse_stock().

A business is "waiting" only when organisations.approval_status is 'pending'. Every other business is 'approved'. If the
status cannot be read the business is treated as approved (a lookup problem never locks a working hotel).
"""
from __future__ import annotations

import logging
import re
from typing import Any

logger = logging.getLogger(__name__)

PENDING_CODE = "AWAITING_APPROVAL"
PENDING_MESSAGE = "Your hotel is waiting for Opsra approval. You can finish your set-up now; daily work opens once we approve it."
STOCK_MESSAGE = "Leave the quantity empty for now. Stock can be received once Opsra has approved your hotel."

_ID = r"[^/]+"
_P = rf"/hospitality/properties/{_ID}"
_SETUP = [re.compile(p) for p in (
    r"^/auth/", r"^/notifications(/|$)", r"^/push(/|$)", r"^/hotel-signup(/|$)",
    r"^/hospitality/properties$", rf"^{_P}$",
    rf"^{_P}/(settings|unit-types|units|stock-items|menu|tables|sections|services|hotel-info|add-item)$",
    rf"^{_P}/stock-import/(read|check|commit)$",
    rf"^{_P}/(media|branding)(/.*)?$", r"^/hospitality/media/",
    rf"^/hospitality/unit-types/{_ID}(/rates)?$",
    rf"^/hospitality/(rates|units|tables|sections|services)/{_ID}$",
    r"^/hospitality/onboarding(/apply)?$", r"^/hospitality/setup-plan(/apply|/read|/update)?$",   # HOTEL-SETUP-PLAN-1
    r"^/hospitality/checks/practice$",                                                    # HOTEL-CHECKS-1: saves only that it was done
    # HOTEL-SETUP-FIX-1: the rest of the Setup screens. Guest booking and ordering stay closed until approval.
    rf"^{_P}/(payment-accounts|online|room-orders|caution-rules|long-stay-rules|minibar/items)$",
    rf"^{_P}/minibar/items/{_ID}$",
    rf"^{_P}/short-stay/(settings|copy|plans)$",
    rf"^/hospitality/short-stay/plans/{_ID}(/prices)?$",
    rf"^/hospitality/payment-accounts/{_ID}$",
    rf"^/hospitality/rooms/{_ID}/room-code/new$",
    rf"^/hospitality/stock-items/(low-level|{_ID}(/(archive|restore))?)$",
    rf"^/hospitality/menu/{_ID}(/(photo|section-prices))?$",
    rf"^/hospitality/sales-points/{_ID}/people$",
    rf"^/hospitality/staff-branches/{_ID}$",
    rf"^(/admin)?/(users|roles)(/{_ID}(/force-logout)?)?$",
)]


def is_pending(db: Any, org_id: Any) -> bool:
    if not org_id:
        return False
    try:
        data = db.table("organisations").select("approval_status").eq("id", str(org_id)).limit(1).execute().data
        row = data[0] if isinstance(data, list) and data else data
        return isinstance(row, dict) and row.get("approval_status") == "pending"
    except Exception as exc:
        logger.warning("hotel_approval: status unreadable org=%s: %s", org_id, exc)
        return False


def is_setup_call(path: str) -> bool:
    p = str(path or "")
    i = p.find("/api/v1/")
    if i >= 0:
        p = p[i + len("/api/v1"):]
    p = p.rstrip("/") or "/"
    return any(rx.search(p) for rx in _SETUP)


def blocked(db: Any, org_id: Any, path: str, method: str) -> bool:
    """True = refuse this staff call. Reading is always allowed."""
    if str(method or "GET").upper() in ("GET", "HEAD", "OPTIONS") or is_setup_call(path):
        return False
    return is_pending(db, org_id)


def refuse_stock(db: Any, org_id: Any, has_quantity: Any) -> None:
    """Set-up may create items, never put stock on them."""
    if has_quantity and is_pending(db, org_id):
        from app.services import hospitality_service as hosp
        raise hosp.HospError(PENDING_CODE, STOCK_MESSAGE, 403)
