"""
MENU-1 - tell the people whose job it is: in the app (tap to open the right screen) and on their phone.

Nothing here may break the action that caused the alert, so everything is caught and logged.
resource_type is the screen the alert opens (hosp-res, hosp-rb, hosp-hk).
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

logger = logging.getLogger(__name__)
MANAGERS = ("owner", "admin", "ops_manager")


def _people(db, org_id: str) -> list:
    got = db.table("users").select("id, org_id, is_active, roles(template, permissions)").eq("org_id", org_id).eq("is_active", True).execute()
    return [u for u in (getattr(got, "data", None) or []) if isinstance(u, dict) and u.get("id")]


def _has(user: dict, jobs: tuple) -> bool:
    perms = (user.get("roles") or {}).get("permissions") or {}
    return any(perms.get(j) is True for j in jobs)


def _managers(people: list) -> list:
    return [u for u in people if ((u.get("roles") or {}).get("template") or "").lower() in MANAGERS]


def tell(db, org_id: str, jobs: tuple, title: str, body: str, kind: str, screen: str, ref_id: Any = None,
         exclude: Optional[str] = None, with_manager: bool = False, only: Optional[list] = None, allow=None) -> int:
    """
    jobs: permission keys; everyone active who has one is told. with_manager: also every manager.
    only: send to these user ids instead of looking at jobs. allow(user) -> bool narrows by sales point.
    Returns how many were told.
    """
    try:
        people = _people(db, org_id)
        if only is not None:
            wanted = {str(x) for x in only if x}
            chosen = [u for u in people if str(u["id"]) in wanted]
        else:
            chosen = [u for u in people if _has(u, jobs)]
            if allow is not None:
                chosen = [u for u in chosen if allow(u)]
            if with_manager:
                for boss in _managers(people):            # every manager, not just the first one
                    if all(str(u["id"]) != str(boss["id"]) for u in chosen):
                        chosen.append(boss)
    except Exception:
        logger.warning("hotel alert: could not list staff org=%s", org_id, exc_info=True)
        return 0
    told = 0
    for u in chosen:
        if exclude and str(u["id"]) == str(exclude):
            continue
        try:
            db.table("notifications").insert({
                "id": str(uuid.uuid4()), "org_id": org_id, "user_id": u["id"], "type": kind, "title": str(title)[:200],
                "body": str(body)[:1000], "resource_type": screen, "resource_id": str(ref_id) if ref_id else None,
                "is_read": False, "created_at": datetime.now(timezone.utc).isoformat()}).execute()
            told += 1
            from app.routers.push_notifications import send_push_notification
            send_push_notification(db=db, user_id=u["id"], title=title, body=body, url=f"/?open={screen}")
        except Exception:
            logger.warning("hotel alert failed org=%s", org_id, exc_info=True)
    return told


# ───────────────────────────── orders ─────────────────────────────

def _where(order: dict) -> str:
    if order.get("table_name"):
        return str(order["table_name"])
    if order.get("room_number"):
        return f"Room {order['room_number']}"
    return f"Order #{order.get('number')}"


def _at_my_point(db, order: dict):
    from app.services import sales_points_service as sp

    def allow(user: dict) -> bool:
        return sp.order_allowed(sp.access(db, user, order.get("property_id")), order)
    return allow


def new_for_kitchen(db, org_id: str, order: dict, lines: list, sender: Optional[str]) -> None:
    try:
        count = sum(int(ln.get("quantity") or 1) for ln in lines)
        tell(db, org_id, ("kitchen",), f"New order: {_where(order)}", f"{count} item{'' if count == 1 else 's'} to make.",
             "hotel_kitchen_order", "hosp-rb", order.get("id"), exclude=sender, allow=_at_my_point(db, order))
    except Exception:
        logger.warning("kitchen alert failed org=%s", org_id, exc_info=True)


def ready_to_carry(db, org_id: str, order: dict, lines: list, actor: Optional[str]) -> None:
    """Told once, when nothing on the order is still waiting or cooking, to whoever took it."""
    try:
        if any(ln.get("status") in ("sent", "preparing") for ln in lines):
            return
        taker = order.get("opened_by")
        if not taker or str(taker) == str(actor):
            return
        tell(db, org_id, (), f"{_where(order)} is ready", "Ready to carry.", "hotel_order_ready", "hosp-rb", order.get("id"), only=[taker])
    except Exception:
        logger.warning("ready alert failed org=%s", org_id, exc_info=True)


# ───────────────────────────── guest messages ─────────────────────────────

def guest_needs_reply(db, org_id: str, title: str, body: str, ref_id: Any = None, exclude: Optional[str] = None) -> None:
    """Whatever alerts the managers about a guest's chat also reaches the front desk of a hotel (and nobody else's business)."""
    try:
        from app.services import hotel_access
        if hotel_access._vertical(db, org_id) != "hospitality":
            return
        people = [u for u in _people(db, org_id) if _has(u, ("front_desk",)) and ((u.get("roles") or {}).get("template") or "").lower() not in MANAGERS]
        if people:
            tell(db, org_id, (), title, body, "hotel_guest_message", "conversations", ref_id, exclude=exclude, only=[u["id"] for u in people])
    except Exception:
        logger.warning("guest message alert failed org=%s", org_id, exc_info=True)
