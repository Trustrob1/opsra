"""
BRANCHES-3a - staff limited to certain branches (properties) of a hotel.

A person with no rows in user_properties sees every branch, as before. The owner is never limited.
For a limited person every hotel request is checked here, from get_current_org: each id in the address, the query
and the body is traced back to its property. An address with an id this file does not know is refused, so a new
route stays closed to limited staff until it is listed below.
"""
from __future__ import annotations

from typing import Any, Optional

from cachetools import TTLCache

_API = "/api/v1/hospitality"
_cache: TTLCache = TTLCache(maxsize=1000, ttl=30)

# name of an id -> (table, how to reach the property). None = the row carries property_id itself.
_VIA_RESERVATION = ("reservation_id", "reservations")
_IDS = {
    "reservation_id": ("reservations", None), "reservation_ids": ("reservations", None),
    "unit_id": ("units", None), "unit_type_id": ("unit_types", None), "type_id": ("unit_types", None),
    "group_id": ("booking_groups", None), "issue_id": ("hk_issues", None), "check_id": ("minibar_checks", None),
    "call_id": ("hotel_guest_calls", None), "service_id": ("hotel_services", None), "plan_id": ("short_stay_plans", None),
    "table_id": ("dining_tables", None), "prep_id": ("prep_items", None),
    "section_id": ("hotel_sections", None), "point_id": ("hotel_sections", None), "food_point_id": ("hotel_sections", None),
    "drinks_point_id": ("hotel_sections", None), "sold_from_ids": ("hotel_sections", None),
    "item_id": ("menu_items", None), "menu_item_id": ("menu_items", None),
    "account_id": ("payment_accounts", None), "payment_account_id": ("payment_accounts", None),
    "guests_account_id": ("payment_accounts", None),
    "entry_id": ("folio_entries", _VIA_RESERVATION), "receipt_id": ("receipts", _VIA_RESERVATION),
    "payment_id": ("hotel_online_payments", None), "media_id": ("hotel_media", None),
    "block_id": ("unit_blocks", ("unit_id", "units")), "rate_id": ("rate_overrides", ("unit_type_id", "unit_types")),
    "order_id": ("pos_orders", None), "correction_id": ("order_corrections", None), "line_ids": ("pos_order_lines", ("order_id", "pos_orders")),
}
# stock is not split by branch yet (phase 3b): these are business-wide items
_STOCK_IDS = {"product_id", "batch_id", "count_id"}
_REQUESTS = (("discount-requests", "discount_requests"), ("complimentary", "comp_requests"),
             ("guest-requests", "hotel_guest_requests"), ("room-pin-requests", "hotel_pin_requests"))
_BODY_PROPERTY = ("property_id", "to_property_id")
_PATH_ONLY = {"order_id", "line_id", "request_id", "item_id", "type_id"}


def is_owner(db_user: Optional[dict]) -> bool:
    return (((db_user or {}).get("roles") or {}).get("template") or "").lower() == "owner"


def clear(user_id: Any) -> None:
    _cache.pop(str(user_id), None)


def allowed(db, db_user: Optional[dict]) -> Optional[frozenset]:
    """The properties this person is limited to, or None when they see everything."""
    uid = str((db_user or {}).get("id") or "")
    org_id = (db_user or {}).get("org_id")
    if not uid or not org_id or is_owner(db_user):
        return None
    if uid not in _cache:
        data = db.table("user_properties").select("property_id").eq("org_id", str(org_id)).eq("user_id", uid).execute().data
        rows = data if isinstance(data, list) else []
        _cache[uid] = frozenset(str(r["property_id"]) for r in rows if r.get("property_id")) or None
    return _cache[uid]


def _row(db, org_id: str, table: str, rid: Any) -> Optional[dict]:
    data = db.table(table).select("*").eq("org_id", org_id).eq("id", str(rid)).limit(1).execute().data
    return data[0] if isinstance(data, list) and data else None


def _property_of(db, org_id: str, table: str, via, rid: Any) -> Optional[str]:
    """The property a record belongs to. None when there is no such record (the route answers 404 itself)."""
    row = _row(db, org_id, table, rid)
    if row and via:
        column, parent = via
        row = _row(db, org_id, parent, row.get(column)) if row.get(column) else None
    value = (row or {}).get("property_id")
    return str(value) if value else None


def _path_target(template: str, name: str):
    """Ids whose meaning depends on the address they sit in."""
    if name == "request_id":
        return next(((t, None) for part, t in _REQUESTS if part in template), None)
    if name == "order_id" and "guest-orders" in template:
        return ("hotel_guest_orders", None)
    if name == "line_id":
        if "store-requests" in template:
            return ("store_request_lines", ("request_id", "store_requests"))
        return ("pos_order_lines", ("order_id", "pos_orders")) if "order-lines" in template else None
    return _IDS.get(name)


def _walk(value: Any):
    if isinstance(value, dict):
        for k, v in value.items():
            if isinstance(v, (dict, list)) and k not in _IDS:
                yield from _walk(v)
            elif v:
                yield k, v
    elif isinstance(value, list):
        for v in value:
            yield from _walk(v)


def refused(db, db_user: dict, branches: frozenset, path: str, template: str, method: str,
            path_params: dict, query: dict, body: Any) -> bool:
    """True when a limited person's request touches another branch."""
    org_id = str(db_user.get("org_id"))
    template = template or path
    rest = path[len(_API):].rstrip("/")
    # adding or setting up a property, and choosing who works where, are for people who see every branch
    if (method or "GET").upper() != "GET" and (rest == "/properties" or rest.startswith("/onboarding")):
        return True
    if rest.startswith("/staff-branches"):
        return True

    def outside(target, rid) -> bool:
        table, via = target
        for one in rid if isinstance(rid, list) else [rid]:
            found = _property_of(db, org_id, table, via, one)
            if found and found not in branches:
                return True
        return False

    for name, value in (path_params or {}).items():
        if name == "property_id":
            if str(value) not in branches:
                return True
        elif name not in _STOCK_IDS:
            target = _path_target(template, name)
            if target is None or outside(target, value):
                return True
    for name, value in list((query or {}).items()) + list(_walk(body)):
        if name in _BODY_PROPERTY:
            if str(value) not in branches:
                return True
        elif name in _IDS and name not in _PATH_ONLY and outside(_IDS[name], value):
            return True
    return False


async def check(db, db_user: Optional[dict], request) -> Optional[dict]:
    """
    For hotel addresses only. Returns db_user (with branch_ids added when limited), or None when the request must be refused.
    """
    path = getattr(getattr(request, "url", None), "path", None)
    if not isinstance(path, str) or db is None:
        return db_user
    hotel = path == _API or path.startswith(_API + "/")
    from app.services import stock_branches   # BRANCHES-3b
    if not hotel and not path.startswith(stock_branches.PATHS):
        return db_user
    stock_branches.start(db, db_user, path)
    branches = allowed(db, db_user)
    if branches is None:
        return db_user
    method = getattr(request, "method", "GET")
    body = None
    if method not in ("GET", "HEAD") and str(request.headers.get("content-type", "")).startswith("application/json"):
        try:
            body = await request.json()
        except ValueError:
            body = None
    route = request.scope.get("route")
    params, query = dict(request.path_params or {}), dict(request.query_params or {})
    if stock_branches.refused(db, str(db_user.get("org_id")), path, params, query, body):
        return None
    if hotel and refused(db, db_user, branches, path, getattr(route, "path", path), method, params, query, body):
        return None
    return {**db_user, "branch_ids": branches}


def only(org_ctx: Optional[dict], rows: list, key: str = "id") -> list:
    """Cut a list down to the person's branches."""
    branches = (org_ctx or {}).get("branch_ids")
    return rows if branches is None else [r for r in rows if str(r.get(key)) in branches]
