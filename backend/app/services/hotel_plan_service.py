"""
app/services/hotel_plan_service.py
----------------------------------
PLAN-HOTEL-1 - what an Opsra Hospitality plan (Starter / Operations / Complete) locks, in one place.

These rules apply ONLY to a business that (1) has plans switched on (organisations.plans_enforced) and (2) holds one of
the three hotel plans. state() answers None for everybody else, and every caller then behaves exactly as it did before.

  mode "live"      the plan is active or in its grace days: the plan's features decide.
  mode "read_only" the plan ran out (grace over) or staff paused it: the hotel can still open and read what its plan
                   covered, and can change nothing. Guest QR ordering and the online booking page are off.

required_key() says which feature a staff API call needs. A call that matches no rule needs whatever its router
already asked for (usually "hospitality").
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import account_entitlement_service as acc
from app.services import site_entitlement_service as ent
from app.services import site_feature_registry as reg

logger = logging.getLogger(__name__)

READ_ONLY_CODE = "PLAN_READ_ONLY"
READ_ONLY_MESSAGE = "Your subscription has ended. You can still see your records, but nothing can be changed until it's renewed."
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")


def state(db: Any, org_id: Any, now: Optional[datetime] = None) -> Optional[dict]:
    """None = the hotel rules don't apply to this business (or could not be read: a lookup problem never locks a hotel)."""
    try:
        if not org_id or not acc.is_enforced(db, str(org_id)):
            return None
        now = now or datetime.now(timezone.utc)
        c = acc._compute(db, str(org_id), now)
        tier = next((r for r in c["rows"] if r.get("kind") == "tier" and r.get("key") in reg.HOTEL_TIERS), None)
        if tier is None:
            return None
        eff = tier["effective_status"]
        if eff in acc.LIVE_STATES:
            return {"mode": "live", "tier": tier["key"], "features": set(c["features"]), "caps": dict(c["caps"])}
        features: set = set()
        caps: dict = {}
        if eff == "paused":            # "pending" (never paid, never given) opens nothing
            for r in c["rows"]:
                if r["effective_status"] in ("active", "grace", "paused"):
                    f, k = ent._row_grant(r, c["cfg"])
                    features |= f
                    for ck, cv in k.items():
                        caps[ck] = caps.get(ck, 0) + cv
        return {"mode": "read_only", "tier": tier["key"], "features": features, "caps": caps}
    except Exception as exc:
        logger.warning("hotel_plan.state failed org=%s - hotel rules not applied: %s", org_id, exc)
        return None


def allowed(db: Any, org_id: Any, key: str) -> bool:
    """For code that acts on its own or for a guest (QR pages, online booking). Off while the hotel is read-only.
    A business without a hotel plan is judged by the old single "hospitality" switch."""
    from app.services import hotel_approval_service as approval   # HOTEL-SIGNUP-1: no guest records before approval
    if approval.is_pending(db, org_id):
        return False
    st = state(db, org_id)
    if st is None:
        from app.services import plan_gate_service as gate
        return gate.allowed(db, org_id, "hospitality")
    return st["mode"] == "live" and key in st["features"]


_P = "/properties/[^/]+"
_RULES = [(re.compile(p), k) for p, k in (
    # housekeeping and mini-bar. Deliberately NOT here: the room board, mark dirty, mark clean, return to service and room
    # problems - every plan needs those to sell a room again after check-out.
    (r"^/hospitality/.*minibar", "hotel_housekeeping"),
    (rf"^/hospitality{_P}/supplies", "hotel_housekeeping"),
    (r"^/hospitality/units/[^/]+/(start|checklist|finish|approve|reject|assign)$", "hotel_housekeeping"),
    (r"^/hospitality/housekeeping/(staff|assign-many)$", "hotel_housekeeping"),
    # kitchen screen
    (rf"^/hospitality{_P}/(kitchen|live-orders)$", "hotel_kitchen_screen"),
    (rf"^/hospitality{_P}/kitchen/prep(-log)?(/|$)", "hotel_kitchen_screen"),
    # guest QR ordering. SERVICES-1: services (laundry) and their requests are NOT here - every plan can enter them at the desk;
    # the guest's own QR page is still checked with allowed("hotel_guest_qr").
    (rf"^/hospitality{_P}/(guest-orders|room-codes|table-codes|guest-calls|hotel-info)(/|$)", "hotel_guest_qr"),
    (r"^/hospitality/(guest-orders|guest-calls)/", "hotel_guest_qr"),
    (r"^/hospitality/(rooms/[^/]+/room-code|tables/[^/]+/table-code)/", "hotel_guest_qr"),
    # online booking page
    (rf"^/hospitality{_P}/(online|waitlist|media|branding|share)(/|$)", "hotel_online_booking"),
    (r"^/hospitality/media/", "hotel_online_booking"),
    # HR
    (r"^/hr(?!/me$)(/|$)", "hotel_hr"),   # /hr/me is read by the app on every load, so it stays open
    # accounting
    (r"^/expenses(/|$)", "hotel_accounting"),
    (r"^/accounts/(cash|bills)(/|$)", "hotel_accounting"),
    (r"^/accounts/reports/(end-of-day|money|spending)(/|$)", "hotel_accounting"),
    (r"^/accounts/reports/", "reports"),
    # Ask Opsra
    (r"^/assistant/(message|today|sales-check)$", "hotel_ask_opsra"),
)]


def required_key(path: str) -> Optional[str]:
    p = str(path or "")
    i = p.find("/api/v1/")
    if i >= 0:
        p = p[i + len("/api/v1"):]
    p = p.rstrip("/") or "/"
    for rx, key in _RULES:
        if rx.search(p):
            return key
    return None


def check_request(st: dict, method: str, path: str, default_key: Optional[str]) -> None:
    """Raises the 403 for a hotel-plan business, or returns. `st` is a non-None state()."""
    from fastapi import HTTPException, status
    from app.services import plan_gate_service as gate
    key = required_key(path) or default_key
    if key is not None and key not in st["features"]:
        raise gate.http_error()
    if st["mode"] == "read_only" and str(method or "").upper() not in SAFE_METHODS:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={"code": READ_ONLY_CODE, "message": READ_ONLY_MESSAGE})


# ---------------------------------------------------------------------------
# Rooms
# ---------------------------------------------------------------------------

def check_room_limit(db: Any, org_id: Any, adding: int = 1) -> None:
    """Raises HospError PLAN_ROOM_LIMIT if `adding` more active rooms would take a hotel over what its plan includes."""
    if adding <= 0:
        return
    st = state(db, org_id)
    if st is None:
        return
    from app.services import hospitality_service as hosp
    if st["mode"] == "read_only":
        raise hosp.HospError(READ_ONLY_CODE, READ_ONLY_MESSAGE, 403)
    limit = int(st["caps"].get("rooms") or 0)
    if limit <= 0:          # no limit configured for this plan
        return
    try:
        rows = (db.table("units").select("id, is_active").eq("org_id", str(org_id)).limit(5000).execute()).data or []
    except Exception as exc:
        logger.warning("hotel_plan: room count failed org=%s - allowing: %s", org_id, exc)
        return
    have = sum(1 for r in rows if r.get("is_active") is not False)
    if have + adding <= limit:
        return
    nxt = {"hotel_starter": " or move to Hotel Operations (40 rooms)", "hotel_operations": " or move to Hotel Complete (80 rooms)"}.get(st["tier"], "")
    more = f"You have {have}." if adding == 1 else f"You have {have} and are adding {adding}."
    raise hosp.HospError("PLAN_ROOM_LIMIT", f"Your plan includes {limit} rooms. {more} Add 10 more rooms for N15,000 a month{nxt}. Contact Opsra to upgrade.".replace("N15,000", "\u20a615,000"), 403)
