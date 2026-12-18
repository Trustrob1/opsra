"""
MENU-1 - in a hotel, each job opens only its own screens, and the server refuses the rest.

Only hospitality businesses are affected, and only staff who are not managers (owner, operations manager, admin, or a role that
manages property settings). Every other business works as before.

  chats, leads, customers, broadcasts   front desk
  invoices, make a sale, day close      front desk, cashier, finance
  inventory                             storekeeper, Inventory Manager (front desk, cashier and finance may only look stock up)
  ARIA assistant                        managers only

The hotel screens themselves (bookings, housekeeping, restaurant) already check the job on every request.
"""
from __future__ import annotations

import logging
import time
from typing import Optional

logger = logging.getLogger(__name__)

HOTEL_JOB_KEYS = ("front_desk", "pos_cashier", "order_taker", "kitchen", "housekeeping", "hk_supervisor", "guest_services", "storekeeper")

_API = "/api/v1/"
_AREAS = {
    "chats": ("conversations", "messages", "contacts", "broadcasts", "templates", "outbox", "drip-sequences", "leads", "customers"),
    "money": ("invoices", "sales", "day-close", "receipts", "returns", "payments", "reports/sales", "reports/send-test"),
    "stock": ("inventory",),
    "assistant": ("assistant", "briefing"),
}
# what the selling screens look up from Inventory while making a sale or a bill
_STOCK_LOOKUPS = ("inventory/lookup", "inventory/availability", "inventory/availability-detail", "inventory/locations")

_VERTICAL_SECONDS = 60
_verticals: dict = {}


def _under(rest: str, prefix: str) -> bool:
    return rest == prefix or rest.startswith(prefix + "/")


def area_of(path: Optional[str]) -> Optional[str]:
    if not path or not path.startswith(_API):
        return None
    rest = path[len(_API):].split("?")[0].rstrip("/")
    for area, prefixes in _AREAS.items():
        if any(_under(rest, p) for p in prefixes):
            return area
    return None


def is_manager(db_user: Optional[dict]) -> bool:
    role = (db_user or {}).get("roles") or {}
    perms = role.get("permissions") or {}
    return (role.get("template") or "").lower() in ("owner", "ops_manager", "admin") or perms.get("is_admin") is True \
        or perms.get("manage_property_settings") is True


def job_allows(db_user: Optional[dict], path: str, method: str = "GET") -> bool:
    """Would a hotel let this person call this address? True for anything outside the areas above."""
    area = area_of(path)
    if area is None or is_manager(db_user):
        return True
    role = (db_user or {}).get("roles") or {}
    perms = role.get("permissions") or {}
    template = (role.get("template") or "").lower()
    front, cashier = perms.get("front_desk") is True, perms.get("pos_cashier") is True
    store = perms.get("storekeeper") is True or template == "inventory_manager"
    rest = path[len(_API):].split("?")[0].rstrip("/")
    reading = (method or "GET").upper() == "GET"
    if area == "chats":
        return front
    if area == "money":
        if front or cashier or template == "finance":
            return True
        return store and reading and rest == "invoices/settings"          # purchase orders print with the business details
    if area == "stock":
        if store:
            return True
        return reading and (front or cashier or template == "finance") and any(_under(rest, p) for p in _STOCK_LOOKUPS)
    return False


def _vertical(db, org_id: str) -> str:
    hit = _verticals.get(org_id)
    now = time.monotonic()
    if hit and now - hit[0] < _VERTICAL_SECONDS:
        return hit[1]
    from app.services import hospitality_service as hosp
    value = hosp.get_vertical(db, org_id)
    if len(_verticals) > 500:
        _verticals.clear()
    _verticals[org_id] = (now, value)
    return value


# SALES-LOGIN-1: what a cashier limited to one sales point's screens may not open, whatever their job says
_POINT_ONLY_BLOCKED = ("invoices", "sales", "inventory", "day-close")


def _point_only_blocked(db, db_user: Optional[dict], path: str) -> bool:
    if not path.startswith(_API):
        return False
    rest = path[len(_API):].split("?")[0].rstrip("/")
    if not any(_under(rest, p) for p in _POINT_ONLY_BLOCKED):
        return False
    perms = ((db_user or {}).get("roles") or {}).get("permissions") or {}
    org_id = (db_user or {}).get("org_id")
    if perms.get("pos_cashier") is not True or not org_id or _vertical(db, str(org_id)) != "hospitality":
        return False
    from app.services import sales_points_service as sp
    return sp.is_point_only(db, db_user)


def blocked(db, db_user: Optional[dict], path: Optional[str], method: str = "GET") -> bool:
    """True when a hotel staff member calls something their job does not open. The business is looked up only when it matters."""
    if not path:
        return False
    if job_allows(db_user, path, method):
        try:
            return _point_only_blocked(db, db_user, path)
        except Exception:
            logger.warning("point-only check failed", exc_info=True)
            return False
    org_id = (db_user or {}).get("org_id")
    return bool(org_id) and _vertical(db, str(org_id)) == "hospitality"
