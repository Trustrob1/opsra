"""
BRANCHES-3b - stock places per branch.

A place with a property_id belongs to that branch; without one it is shared by all branches. A person limited to some
branches (user_properties) does not see the other branches' places or their stock. They may still send stock TO them.
The hidden places are worked out once per request (get_current_org) and read by the stock screens' queries only: nothing
that works out totals for the website reads them.
"""
from __future__ import annotations

from contextvars import ContextVar
from typing import Any, Optional

from app.services import branch_access

_hidden: ContextVar[frozenset] = ContextVar("hidden_stock_places", default=frozenset())
PATHS = ("/api/v1/inventory", "/api/v1/invoices", "/api/v1/hospitality")


def hidden() -> frozenset:
    return _hidden.get()


def shown(location_id: Any) -> bool:
    return str(location_id) not in _hidden.get()


def keep(rows: list, key: str = "location_id") -> list:
    h = _hidden.get()
    return rows if not h else [r for r in rows if str(r.get(key)) not in h]


def without(query, column: str = "location_id"):
    """For paged database queries, where filtering afterwards would break the page counts."""
    h = _hidden.get()
    return query.not_.in_(column, sorted(h)) if h else query


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else []


def start(db, db_user: Optional[dict], path: str) -> frozenset:
    found: frozenset = frozenset()
    if isinstance(path, str) and path.startswith(PATHS):
        branches = branch_access.allowed(db, db_user)
        if branches is not None:
            places = _rows(db.table("stock_locations").select("id, property_id")
                           .eq("org_id", str(db_user["org_id"])).execute())
            found = frozenset(str(p["id"]) for p in places
                              if p.get("property_id") and str(p["property_id"]) not in branches)
    _hidden.set(found)
    return found


# address part -> (table, column that names the place the action works on)
_RECORDS = {"transfer_id": ("stock_transfers", "from_location_id"), "count_id": ("stock_counts", "location_id"),
            "po_id": ("purchase_orders", "location_id"), "request_id": ("stock_move_requests", "from_location_id")}


def _ids(value: Any):
    if isinstance(value, dict):
        for k, v in value.items():
            if isinstance(v, (dict, list)):
                yield from _ids(v)
            elif v and str(k).endswith("location_id"):
                yield str(k), v
    elif isinstance(value, list):
        for v in value:
            yield from _ids(v)


def refused(db, org_id: str, path: str, path_params: dict, query: dict, body: Any) -> bool:
    """True when the request works on another branch's stock."""
    h = _hidden.get()
    if not h:
        return False
    for name, value in [*_ids(path_params or {}), *_ids(query or {}), *_ids(body)]:
        if name != "to_location_id" and str(value) in h:
            return True
    for name, rid in (path_params or {}).items():
        target = _RECORDS.get(name)
        if not target or not path.startswith("/api/v1/inventory"):
            continue
        table, column = target
        if name == "transfer_id" and path.rstrip("/").endswith("/receive"):
            column = "to_location_id"   # the receiving branch confirms what arrived
        found = _rows(db.table(table).select("*").eq("org_id", org_id).eq("id", str(rid)).limit(1).execute())
        if found and str(found[0].get(column)) in h:
            return True
    return False
