"""
app/services/product_audit_service.py
-------------------------------------
PRODUCT-HISTORY-3 - who changed a product's price, cost, name, reorder level, SKU, barcode or archived it, and when.

Uses the audit_logs table that already exists (resource_type = 'product', resource_id = the product, old_value / new_value
hold only the fields that changed, and 'size' names the size when the change was for one size). Nothing new in the database.
Writing is best effort: a failed audit write is logged and never stops the edit itself.
Reading hides cost changes from anyone who may not see cost prices (the Edits tab on the product history).
"""
from __future__ import annotations

import logging
from typing import Any, Optional

logger = logging.getLogger(__name__)

RESOURCE = "product"
COST_FIELDS = ("cost_price",)
LABELS = {
    "title": "Name", "price": "Selling price", "cost_price": "Cost price", "reorder_level": "Low stock level",
    "sku": "SKU", "barcode": "Barcode", "is_active": "In use", "catalog_visible": "Shown in catalog",
    "available": "Available to sell", "variants": "Sizes and prices",
}


def _norm(v: Any) -> Any:
    """Make 41500, 41500.0 and '41500.00' compare equal; keep everything else as it is."""
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        try:
            return float(v) if v.strip() and v.replace(".", "", 1).replace("-", "", 1).isdigit() else v
        except ValueError:
            return v
    return v


def _sizes(v: Any) -> Any:
    """Sizes list -> a short stable summary: [{'title': 'Single', 'price': 85000}, ...]."""
    if not isinstance(v, list):
        return v
    out = []
    for s in v:
        if isinstance(s, dict):
            out.append({"title": s.get("title") or s.get("name"), "price": _norm(s.get("price"))})
    return out


def diff(old: dict, new: dict, fields: tuple) -> tuple:
    """(old_changed, new_changed) for the fields present in `new` whose value differs from `old`."""
    o, n = {}, {}
    for f in fields:
        if f not in new:
            continue
        a, b = old.get(f), new.get(f)
        if f == "variants":
            a, b = _sizes(a), _sizes(b)
        else:
            a, b = _norm(a), _norm(b)
        if a != b:
            o[f], n[f] = a, b
    return o, n


def record(db, org_id: str, user_id: Optional[str], product_id: Any, action: str, old: dict, new: dict,
           size: Optional[str] = None) -> None:
    """Write one audit row when something changed. Never raises."""
    if not new:
        return
    try:
        nv = dict(new)
        if size:
            nv["size"] = size
        db.table("audit_logs").insert({"org_id": org_id, "user_id": user_id, "action": action, "resource_type": RESOURCE,
                                       "resource_id": str(product_id), "old_value": old, "new_value": nv}).execute()
    except Exception as exc:  # S14
        logger.warning("product audit write failed org=%s product=%s: %s", org_id, product_id, exc)


def record_diff(db, org_id: str, user_id: Optional[str], product_id: Any, action: str, before: dict, patch: dict,
                fields: tuple, size: Optional[str] = None) -> None:
    o, n = diff(before or {}, patch or {}, fields)
    record(db, org_id, user_id, product_id, action, o, n, size)


def history(db, org_id: str, product_id: Any, variant: Optional[str] = None, manager: bool = False, limit: int = 100) -> dict:
    """Newest first. A size filter keeps the product-wide changes and that size's changes."""
    try:
        res = (db.table("audit_logs").select("id, user_id, action, old_value, new_value, created_at")
               .eq("org_id", org_id).eq("resource_type", RESOURCE).eq("resource_id", str(product_id))
               .order("created_at", desc=True).limit(500).execute())
        data = getattr(res, "data", None)
        logs = data if isinstance(data, list) else []
    except Exception as exc:  # S14
        logger.warning("product audit read failed org=%s product=%s: %s", org_id, product_id, exc)
        return {"rows": [], "total": 0, "unavailable": True}
    uids = list({r["user_id"] for r in logs if r.get("user_id")})
    users = {}
    if uids:
        try:
            ur = db.table("users").select("id, full_name, email").eq("org_id", org_id).in_("id", uids).execute()
            users = {u["id"]: (u.get("full_name") or u.get("email")) for u in (getattr(ur, "data", None) or [])}
        except Exception:  # S14
            users = {}
    rows = []
    for r in logs:
        nv = dict(r.get("new_value") or {})
        ov = dict(r.get("old_value") or {})
        size = nv.pop("size", None)
        if variant is not None and size is not None and size != variant:
            continue
        changes = []
        for f, to in nv.items():
            if f in COST_FIELDS and not manager:
                continue
            changes.append({"field": f, "label": LABELS.get(f, f), "from": ov.get(f), "to": to})
        if not changes:
            continue
        rows.append({"id": r.get("id"), "created_at": r.get("created_at"), "by": users.get(r.get("user_id")),
                     "action": r.get("action"), "size": size, "changes": changes})
    return {"rows": rows[:limit], "total": len(rows)}
