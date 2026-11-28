"""
app/services/stock_scope.py
---------------------------
SCOPE-1 - who sees every order's deliveries and held stock, and who sees only their own sales.

  All: owner, operations manager, admins (is_admin), the Inventory Manager, and anyone given the permission
       'view_all_deliveries' - on their role (Admin > Roles) or just for them (a user override in the same place).
       A user override set to 'not granted' takes it away even when the role has it.
  Own: everyone else (sales reps): only invoices they created; moves they asked for; nothing on the way.
"""
from __future__ import annotations

import logging
from typing import Optional

from app.services import inventory_service as stock

logger = logging.getLogger(__name__)

PERMISSION = "view_all_deliveries"


def _override(db, org_ctx: dict) -> Optional[bool]:
    uid = org_ctx.get("id")
    if not uid:
        return None
    try:
        res = db.table("user_permission_overrides").select("granted").eq("org_id", org_ctx["org_id"]) \
            .eq("user_id", uid).eq("permission_key", PERMISSION).limit(1).execute()
        rows = getattr(res, "data", None) or []
        return bool(rows[0].get("granted")) if rows else None
    except Exception as exc:
        logger.warning("stock_scope: override read failed org=%s: %s", org_ctx.get("org_id"), exc)
        return None


def sees_all(db, org_ctx: dict) -> bool:
    if stock.can_handle(org_ctx):                     # owner, ops manager, admins, Inventory Manager
        return True
    perms = ((org_ctx.get("roles") or {}).get("permissions") or {})
    if perms.get("is_admin") is True:
        return True
    o = _override(db, org_ctx)
    if o is not None:
        return o
    return perms.get(PERMISSION) is True


def own_uid(db, org_ctx: dict) -> Optional[str]:
    """None = sees everything; otherwise the user id whose sales they see."""
    return None if sees_all(db, org_ctx) else (org_ctx.get("id") or "-")
