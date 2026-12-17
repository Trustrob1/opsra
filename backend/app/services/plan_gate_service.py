"""
app/services/plan_gate_service.py
---------------------------------
ACCOUNT-PLANS AP-5: the ONE small door every automation and screen uses to ask "does this business's plan include X?"

  allowed(db, org_id, key)        True/False for a feature key from site_feature_registry
  use(db, org_id, key, n=1)       take n units from the feature's monthly allowance (True = go ahead)

Rules (all inherited from account_entitlement_service)
  * A business that has not been switched on (organisations.plans_enforced false) gets True and nothing is counted.
  * A switched-on business with no live plan, or whose plan lacks the feature, gets False.
  * If the check itself breaks, a live business keeps working (True) and the problem is logged.
  * Opsra's own billing, payment confirmations and anything already paid for never call this.
"""
from __future__ import annotations

import logging

from app.services import account_entitlement_service as acc

logger = logging.getLogger(__name__)

PLAN_MESSAGE = "Your plan doesn't include this. Open Billing to see the plans."
PLAN_CODE = "PLAN_REQUIRED"


def allowed(db, org_id, key: str) -> bool:
    try:
        return bool(acc.has_feature(db, key, org_id=org_id))
    except Exception as exc:
        logger.warning("plan_gate: check failed org=%s key=%s - allowing: %s", org_id, key, exc)
        return True


def use(db, org_id, key: str, n: int = 1) -> bool:
    try:
        return bool(acc.consume(db, key, org_id=org_id, n=n))
    except Exception as exc:
        logger.warning("plan_gate: allowance failed org=%s key=%s - allowing: %s", org_id, key, exc)
        return True


def http_error():
    """The 403 a screen or API call gets when the plan lacks the feature."""
    from fastapi import HTTPException, status
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={"code": PLAN_CODE, "message": PLAN_MESSAGE})


def require(key: str):
    """FastAPI dependency for a whole router: every call needs `key` in the caller's plan, else 403 PLAN_REQUIRED.
    Usage: router = APIRouter(dependencies=[Depends(plan_gate_service.require("team_tasks"))])
    PLAN-HOTEL-1: a business on a hotel plan is checked by hotel_plan_service (finer keys, read-only when unpaid)."""
    from fastapi import Depends, Request
    from app.database import get_supabase
    from app.dependencies import get_current_org

    async def _check(request: Request = None, org: dict = Depends(get_current_org), db=Depends(get_supabase)) -> None:
        org_id = (org or {}).get("org_id")
        if not org_id:
            return
        from app.services import hotel_plan_service as hotel
        st = hotel.state(db, org_id)
        if st is not None:
            hotel.check_request(st, request.method if request else "GET", request.url.path if request else "", key)
            return
        if not allowed(db, org_id, key):
            raise http_error()

    _check.__annotations__["request"] = Request
    return _check


def require_hotel():
    """PLAN-HOTEL-1: router dependency for areas that only a hotel plan locks (HR, accounting, Ask Opsra). Every other
    business passes untouched. Which feature a call needs comes from hotel_plan_service.required_key()."""
    from fastapi import Depends, Request
    from app.database import get_supabase
    from app.dependencies import get_current_org

    async def _check(request: Request = None, org: dict = Depends(get_current_org), db=Depends(get_supabase)) -> None:
        org_id = (org or {}).get("org_id")
        if not org_id:
            return
        from app.services import hotel_plan_service as hotel
        if hotel.required_key(request.url.path) is None:
            return
        st = hotel.state(db, org_id)
        if st is not None:
            hotel.check_request(st, request.method, request.url.path, None)

    _check.__annotations__["request"] = Request
    return _check


def check_can_add_user(db, org_id) -> None:
    """Adding a user is allowed while the active users (the AI agent's system user does not count) are fewer than the
    plan's included users plus the live seats the business has bought. Not switched on = no limit. If the check itself
    breaks the owner can still add people."""
    from fastapi import HTTPException, status
    try:
        if not acc.is_enforced(db, org_id):
            return
        from app.services import account_seat_service as seats
        from datetime import datetime, timezone
        cfg = acc.plan_config(db)
        now = datetime.now(timezone.utc)
        limit = seats.allowed_users(db, org_id, cfg, now)
        if seats.active_users(db, org_id) >= limit:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={
                "code": PLAN_CODE,
                "message": f"Your plan includes {limit} user{'s' if limit != 1 else ''}. Open Billing > Team to add more users."})
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning("plan_gate: user-limit check failed org=%s - allowing: %s", org_id, exc)


def tell_managers(db, org_id, title: str, body: str, kind: str = "plan_limit") -> None:
    """In-app note to the owners and managers. Never raises."""
    try:
        from app.services import funnel_service
        funnel_service.notify_managers(db, org_id, title, body, kind, None)
    except Exception as exc:
        logger.warning("plan_gate: tell_managers failed org=%s: %s", org_id, exc)
