"""
app/services/inventory_service.py
---------------------------------
STOCK-1 - inventory: Opsra holds the true stock number, per product + size + location.

Buckets per product + size + location (table stock_levels):
  on_hand        physically in that location
  held           on an issued invoice that is not fully paid yet (STOCK-2)
  sold_pending   paid but not delivered yet; can't be sold again (STOCK-2)
  in_transit_in  being moved into this location (STOCK-3)
  available      on_hand - held - sold_pending  <- the only number a new sale can use

Every change goes through the Postgres function stock_apply() (one row lock, the checks, the new numbers and the
history row in one step), so two people can never take the same last unit. This module never reads-then-writes a level.

  get_settings / save_settings   the switch (turning it on the first time makes a default location and copies today's
                                 numbers in once: Shopify per-size quantities, else products.inventory_count)
  stock_on                       is stock switched on (Shopify sync stops writing inventory_count when it is)
  list_locations / create_location / update_location
  overview                       one row per product + size: totals and per-location numbers, low-stock flag
  history                        stock_moves, newest first
  receive / adjust / update_item managers only (owner, ops_manager, or a role with is_admin)

STOCK-3 - the website, web chat shop and AI keep reading each product's size fields (variants[].inventory_quantity /
available, products.available), but while stock is on Opsra writes them: what is available at the ONLINE location
(settings.online_location_id, else the main location). refresh_product() runs after every stock change; refresh_all()
after the switch or the online location changes. So every channel follows Opsra without its own stock rule.

ONLINE-ALL - settings.online_all (default on): the website sells from every active location. Channels see the total
across locations, and a website order holds each line wherever the stock is (web_order_stock_service.plan_sources).

S1/S2: org_id always comes from the caller's token; every id is checked against the org (in here and in stock_apply).
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Optional

from app.services import stock_branches   # BRANCHES-3b
from app.services import invoice_sales_service as sales
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)

StockError = inv.InvoiceError
MANAGER_TEMPLATES = ("owner", "ops_manager")
MAX_QTY = 1_000_000
ADJUST_REASONS = {
    "recount": "Stock count",
    "damaged": "Damaged",
    "lost": "Lost or stolen",
    "found": "Found",
    "returned": "Returned by customer",
    "sold_before": "Sold before Opsra (delivered)",   # ADJUST-MULTI-1: sales recorded before stock tracking, going out now
    "other": "Other",
}
KIND_LABEL = {
    "import": "Starting stock", "receive": "Received", "adjust": "Adjusted", "return": "Returned",
    "hold": "Held", "release": "Hold released", "paid": "Paid, to deliver", "deliver": "Delivered",
    "transfer_out": "Sent to another location", "transfer_in": "Received from another location",
    "transfer_cancel": "Move cancelled",
}
_ERR = re.compile(r"(STOCK_[A-Z_]+)(?:\|([a-z_]+))?(?:\|(-?\d+))?")


def _rows(res) -> list:
    data = getattr(res, "data", None)
    if data is None:
        return []
    return data if isinstance(data, list) else [data]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def is_manager(org_ctx: Optional[dict]) -> bool:
    role = (org_ctx or {}).get("roles") or {}
    return role.get("template") in MANAGER_TEMPLATES or (role.get("permissions") or {}).get("is_admin") is True


def is_owner(org_ctx: Optional[dict]) -> bool:
    """STOCK-4: the business owner - the only one who approves stock leaving a warehouse."""
    return ((org_ctx or {}).get("roles") or {}).get("template") == "owner"


def is_inventory_manager(org_ctx: Optional[dict]) -> bool:
    """STOCK-4: the Inventory Manager role - sees only Inventory, receives, counts, sends and delivers stock."""
    return ((org_ctx or {}).get("roles") or {}).get("template") == "inventory_manager"


def is_storekeeper(org_ctx: Optional[dict]) -> bool:
    """MENU-1 fix: the hotel storekeeper job works the stock like the Inventory Manager does."""
    return (((org_ctx or {}).get("roles") or {}).get("permissions") or {}).get("storekeeper") is True


def can_handle(org_ctx: Optional[dict]) -> bool:
    """STOCK-4: who works the stock day to day (receive, adjust, move, deliver): managers, the Inventory Manager and the
    hotel storekeeper. Settings and locations stay with managers."""
    return is_manager(org_ctx) or is_inventory_manager(org_ctx) or is_storekeeper(org_ctx)


def _qty(value: Any, field: str = "quantity", allow_zero: bool = False) -> int:
    try:
        d = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        raise StockError("VALIDATION_ERROR", "Enter a whole number.", 422, field)
    if d != d.to_integral_value():
        raise StockError("VALIDATION_ERROR", "Stock is counted in whole units.", 422, field)
    n = int(d)
    if n < 0 or (n == 0 and not allow_zero) or n > MAX_QTY:
        raise StockError("VALIDATION_ERROR", "Enter a number from 1 to 1,000,000." if not allow_zero
                         else "Enter a number from 0 to 1,000,000.", 422, field)
    return n


def _money(value: Any, field: str) -> Optional[Decimal]:
    if value in (None, ""):
        return None
    try:
        d = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        raise StockError("VALIDATION_ERROR", "Enter an amount.", 422, field)
    if d < 0 or d > Decimal("100000000000") or d != d.quantize(Decimal("0.01")):
        raise StockError("VALIDATION_ERROR", "Enter an amount with at most 2 decimal places.", 422, field)
    return d


# ───────────────────────────── settings ─────────────────────────────

DEFAULTS = {"enabled": False, "enabled_at": None, "imported_at": None, "default_reorder_level": 5,
            "online_location_id": None, "low_stock_alerts": True, "low_stock_alerted_at": None,   # STOCK-3
            "online_all": True,   # ONLINE-ALL: the website sells from every location
            "pay_on_delivery": False,   # DELIVERY-1: unpaid orders can go out, the driver collects
            "delivery_summary": True}   # DELIVERY-2: morning email to owners


def get_settings(db, org_id: str) -> dict:
    rows = _rows(db.table("stock_settings").select("*").eq("org_id", org_id).limit(1).execute())
    s = {**DEFAULTS, **{k: v for k, v in (rows[0] if rows else {}).items() if k in DEFAULTS}}
    s["enabled"] = bool(s["enabled"])
    s["low_stock_alerts"] = s["low_stock_alerts"] is not False
    s["online_all"] = s["online_all"] is not False
    s["pay_on_delivery"] = s["pay_on_delivery"] is True
    s["delivery_summary"] = s.get("delivery_summary") is not False
    return s


def stock_on(db, org_id: str) -> bool:
    """Used by Shopify sync. If the check itself fails, say 'off' so sync behaves as before."""
    try:
        return bool(get_settings(db, org_id)["enabled"])
    except Exception as exc:
        logger.warning("inventory: stock_on check failed org=%s: %s", org_id, exc)
        return False


def save_settings(db, org_id: str, user_id: Optional[str], body: dict) -> dict:
    current = get_settings(db, org_id)
    patch: dict = {"updated_at": _now()}
    if "default_reorder_level" in body and body["default_reorder_level"] is not None:
        patch["default_reorder_level"] = _qty(body["default_reorder_level"], "default_reorder_level", allow_zero=True)
    turning_on = body.get("enabled") is True and not current["enabled"]
    if "online_location_id" in body:   # STOCK-3: where website orders come from (None = the main location)
        loc_id = body.get("online_location_id")
        if loc_id:
            try:
                loc = _location(db, org_id, loc_id)
            except StockError as e:
                raise StockError(e.code, e.message, e.status, "online_location_id")
            if not loc.get("is_active"):
                raise StockError("VALIDATION_ERROR", "Choose a location that is turned on.", 422, "online_location_id")
            loc_id = loc["id"]
        patch["online_location_id"] = loc_id or None
    if "online_all" in body and body["online_all"] is not None:   # ONLINE-ALL
        patch["online_all"] = bool(body["online_all"])
    if "pay_on_delivery" in body and body["pay_on_delivery"] is not None:   # DELIVERY-1
        patch["pay_on_delivery"] = bool(body["pay_on_delivery"])
    if "delivery_summary" in body and body["delivery_summary"] is not None:   # DELIVERY-2
        patch["delivery_summary"] = bool(body["delivery_summary"])
    if "low_stock_alerts" in body and body["low_stock_alerts"] is not None:
        patch["low_stock_alerts"] = bool(body["low_stock_alerts"])
    if "enabled" in body and body["enabled"] is not None:
        patch["enabled"] = bool(body["enabled"])
        if turning_on:
            patch["enabled_at"] = _now()
    exists = bool(_rows(db.table("stock_settings").select("org_id").eq("org_id", org_id).limit(1).execute()))
    if exists:
        db.table("stock_settings").update(patch).eq("org_id", org_id).execute()
    else:
        db.table("stock_settings").insert({"org_id": org_id, **DEFAULTS, **patch}).execute()

    out = get_settings(db, org_id)
    if turning_on and not current["imported_at"]:
        loc = _default_location(db, org_id) or create_location(db, org_id, {"name": "Main store", "is_default": True})
        out["import"] = import_initial(db, org_id, user_id, loc["id"])
        db.table("stock_settings").update({"imported_at": _now()}).eq("org_id", org_id).execute()
        out["imported_at"] = get_settings(db, org_id)["imported_at"]
    if out["enabled"] and (turning_on or "online_location_id" in patch or "online_all" in patch):
        out["refreshed"] = refresh_all(db, org_id)   # STOCK-3: the website now shows Opsra's numbers
    return out


# ───────────────────────────── STOCK-3: what the website / web chat / AI see ─────────────────────────────

def online_location(db, org_id: str, settings: Optional[dict] = None) -> Optional[dict]:
    """The location website orders come from: the chosen one if still on, else the main one."""
    settings = settings or get_settings(db, org_id)
    locs = [l for l in list_locations(db, org_id) if l.get("is_active")]
    if settings.get("online_location_id"):
        hit = next((l for l in locs if l["id"] == settings["online_location_id"]), None)
        if hit:
            return hit
    return next((l for l in locs if l.get("is_default")), None) or (locs[0] if locs else None)


def available_by_location(db, org_id: str, location_ids: list, product_ids: list) -> dict:
    """ONLINE-ALL: {(product_id, variant): {location_id: available}} for the given locations."""
    location_ids = [str(l) for l in location_ids if l]
    if not location_ids or not product_ids:
        return {}
    items = _rows(db.table("stock_items").select("id, product_id, variant").eq("org_id", org_id)
                  .in_("product_id", [str(p) for p in product_ids]).execute())
    if not items:
        return {}
    levels = _rows(db.table("stock_levels").select("item_id, location_id, on_hand, held, sold_pending")
                   .eq("org_id", org_id).in_("location_id", location_ids)
                   .in_("item_id", [i["id"] for i in items]).execute())
    by_item: dict = {}
    for lv in levels:
        by_item.setdefault(lv["item_id"], {})[str(lv["location_id"])] = max(
            _num(lv.get("on_hand")) - _num(lv.get("held")) - _num(lv.get("sold_pending")), 0)
    return {(i["product_id"], i["variant"] or ""): {l: by_item.get(i["id"], {}).get(l, 0) for l in location_ids}
            for i in items}


def _online_available(db, org_id: str, location_id: Optional[str], product_ids: list) -> dict:
    """{(product_id, variant): available} at one location."""
    if not location_id:
        return {}
    return {k: v.get(str(location_id), 0) for k, v in available_by_location(db, org_id, [location_id], product_ids).items()}


def online_locations(db, org_id: str, settings: Optional[dict] = None) -> list:
    """ONLINE-ALL: the locations the website sells from: every active one, or just the chosen/main one."""
    settings = settings or get_settings(db, org_id)
    if settings.get("online_all", True):
        return [l for l in list_locations(db, org_id) if l.get("is_active")]
    loc = online_location(db, org_id, settings)
    return [loc] if loc else []


def online_available(db, org_id: str, product_ids: list, settings: Optional[dict] = None) -> dict:
    """{(product_id, variant): available} that the website can sell: the total over its locations."""
    locs = online_locations(db, org_id, settings)
    by_loc = available_by_location(db, org_id, [l["id"] for l in locs], product_ids)
    return {k: sum(v.values()) for k, v in by_loc.items()}


def stock_fields(prod: dict, avail: dict) -> dict:
    """The product fields the channels read, filled from Opsra: each variant's inventory_quantity / available
    (tracked, no overselling) and products.available (any size can be sold and the product isn't archived)."""
    sizes = {s["title"].lower(): s["title"] for s in inv.product_sizes(prod)}
    pid = prod["id"]
    variants = []
    for v in (prod.get("variants") or []) if isinstance(prod.get("variants"), list) else []:
        if not isinstance(v, dict):
            variants.append(v)
            continue
        title = str(v.get("title") or v.get("option1") or "").strip()
        key = sizes.get(title.lower(), "") if sizes else ""
        qty = avail.get((pid, key), 0) if (key or not sizes) else 0
        variants.append({**v, "inventory_quantity": qty, "inventory_management": "opsra", "inventory_policy": "deny",
                         "available": qty > 0})
    if sizes:
        total = sum(avail.get((pid, t), 0) for t in sizes.values())
    else:
        total = avail.get((pid, ""), 0)
    archived = prod.get("is_active") is False or str(prod.get("status") or "active") == "archived"
    return {"variants": variants, "available": total > 0 and not archived}


def refresh_product(db, org_id: str, product_id: str, settings: Optional[dict] = None,
                    location: Optional[dict] = None) -> bool:
    """Write the online location's numbers onto one product. Never raises (a later change or refresh_all fixes it)."""
    try:
        settings = settings or get_settings(db, org_id)
        if not settings["enabled"]:
            return False
        rows = _rows(db.table("products").select("id, title, variants, is_active, status").eq("org_id", org_id)
                     .eq("id", str(product_id)).limit(1).execute())
        if not rows:
            return False
        if location:
            avail = _online_available(db, org_id, location["id"], [rows[0]["id"]])
        else:
            avail = online_available(db, org_id, [rows[0]["id"]], settings)   # ONLINE-ALL
        fields = stock_fields(rows[0], avail)
        db.table("products").update(fields).eq("id", rows[0]["id"]).eq("org_id", org_id).execute()
        return True
    except Exception as exc:
        logger.warning("inventory: refresh_product failed org=%s product=%s: %s", org_id, product_id, exc)
        return False


def refresh_all(db, org_id: str) -> int:
    """Every product of the business (after the switch / online location changes; also the daily worker)."""
    settings = get_settings(db, org_id)
    if not settings["enabled"]:
        return 0
    prods = _rows(db.table("products").select("id, title, variants, is_active, status").eq("org_id", org_id).execute())
    avail = online_available(db, org_id, [p["id"] for p in prods], settings)   # ONLINE-ALL
    done = 0
    for p in prods:
        try:
            db.table("products").update(stock_fields(p, avail)).eq("id", p["id"]).eq("org_id", org_id).execute()
            done += 1
        except Exception as exc:
            logger.warning("inventory: refresh_all failed org=%s product=%s: %s", org_id, p["id"], exc)
    return done


# ───────────────────────────── locations ─────────────────────────────

def list_locations(db, org_id: str, include_inactive: bool = True) -> list:
    q = db.table("stock_locations").select("id, name, region, kind, role, is_default, is_active, created_at, property_id").eq("org_id", org_id)
    if not include_inactive:
        q = q.eq("is_active", True)
    rows = _rows(q.execute())
    rows.sort(key=lambda r: (not r.get("is_active"), not r.get("is_default"), str(r.get("name") or "").lower()))
    for r in rows:
        r["needs_approval"] = (r.get("kind") or "showroom") == "warehouse"   # LOC-ROLE-1
    return rows


def destinations(places: list) -> list:
    """BRANCHES-3b: where stock can be sent - every branch's places, names only (no stock numbers)."""
    return [{k: p.get(k) for k in ("id", "name", "is_active", "is_default", "kind", "property_id")} for p in places]


def _default_location(db, org_id: str) -> Optional[dict]:
    rows = _rows(db.table("stock_locations").select("*").eq("org_id", org_id).eq("is_default", True)
                 .eq("is_active", True).limit(1).execute())
    return rows[0] if rows else None


LOCATION_KINDS = ("warehouse", "showroom")   # STOCK-4: stock leaving a warehouse needs the owner's approval
# LOC-ROLE-1: what a place is for (a label for hotels, shortlets and restaurants). Approval stays on "kind".
LOCATION_ROLES = ("store", "kitchen", "bar", "housekeeping", "laundry", "frontdesk", "maintenance", "other")


def clean_role(value: Any) -> Optional[str]:
    v = str(value or "").strip().lower()
    if not v:
        return None
    if v not in LOCATION_ROLES:
        raise StockError("VALIDATION_ERROR", "Choose what this place is for from the list.", 422, "role")
    return v


def _kind_from(body: dict, role: Optional[str]) -> str:
    """A tick 'owner must approve' wins; else an explicit kind; else a store room needs approval, anything else does not."""
    if body.get("needs_approval") is not None:
        return "warehouse" if body["needs_approval"] else "showroom"
    if body.get("kind") is not None:
        return clean_kind(body["kind"])
    return "warehouse" if role == "store" else "showroom"


def clean_kind(value: Any) -> str:
    v = str(value or "showroom").strip().lower()
    if v not in LOCATION_KINDS:
        raise StockError("VALIDATION_ERROR", "Choose warehouse or showroom.", 422, "kind")
    return v


def _location(db, org_id: str, location_id: Any) -> dict:
    rows = _rows(db.table("stock_locations").select("*").eq("org_id", org_id).eq("id", str(location_id)).limit(1).execute())
    if not rows:
        raise StockError("NOT_FOUND", "Location not found.", 404, "location_id")
    return rows[0]


def _clean_name(db, org_id: str, name: Any, skip_id: Optional[str] = None) -> str:
    text = " ".join(str(name or "").split())
    if not text or len(text) > 100:
        raise StockError("VALIDATION_ERROR", "Give the location a name (up to 100 characters).", 422, "name")
    for r in list_locations(db, org_id):
        if r["id"] != skip_id and str(r.get("name") or "").strip().lower() == text.lower():
            raise StockError("VALIDATION_ERROR", "You already have a location with this name.", 422, "name")
    return text


def _unset_default(db, org_id: str) -> None:
    db.table("stock_locations").update({"is_default": False, "updated_at": _now()}).eq("org_id", org_id) \
        .eq("is_default", True).execute()


def _clean_branch(db, org_id: str, value: Any) -> Optional[str]:
    """BRANCHES-3b: the property a place belongs to; None = shared by all branches."""
    if not value:
        return None
    if not _rows(db.table("properties").select("id").eq("org_id", org_id).eq("id", str(value)).limit(1).execute()):
        raise StockError("NOT_FOUND", "That branch was not found.", 404, "property_id")
    return str(value)


def create_location(db, org_id: str, body: dict) -> dict:
    name = _clean_name(db, org_id, body.get("name"))
    region = sales.clean_region(db, org_id, body.get("region"))
    make_default = bool(body.get("is_default")) or not any(r.get("is_default") and r.get("is_active")
                                                          for r in list_locations(db, org_id))
    if make_default:
        _unset_default(db, org_id)
    role = clean_role(body.get("role"))   # LOC-ROLE-1
    row = {"org_id": org_id, "name": name, "region": region, "is_default": make_default, "is_active": True,
           "kind": _kind_from(body, role),   # STOCK-4
           "role": role,
           "created_at": _now(), "updated_at": _now()}
    branch = _clean_branch(db, org_id, body.get("property_id"))
    if branch:
        row["property_id"] = branch
    return _rows(db.table("stock_locations").insert(row).execute())[0]


def _location_has_stock(db, org_id: str, location_id: str) -> bool:
    for lv in _rows(db.table("stock_levels").select("on_hand, in_transit_in").eq("org_id", org_id)
                    .eq("location_id", location_id).execute()):
        if int(lv.get("on_hand") or 0) > 0 or int(lv.get("in_transit_in") or 0) > 0:
            return True
    return False


def update_location(db, org_id: str, location_id: Any, body: dict) -> dict:
    loc = _location(db, org_id, location_id)
    patch: dict = {"updated_at": _now()}
    if "name" in body and body["name"] is not None:
        patch["name"] = _clean_name(db, org_id, body["name"], skip_id=loc["id"])
    if "region" in body:
        patch["region"] = sales.clean_region(db, org_id, body.get("region"))
    if body.get("kind") is not None or body.get("needs_approval") is not None:   # STOCK-4: warehouse or showroom
        patch["kind"] = _kind_from(body, None)
    if "role" in body:   # LOC-ROLE-1
        patch["role"] = clean_role(body.get("role"))
    if "property_id" in body:   # BRANCHES-3b
        patch["property_id"] = _clean_branch(db, org_id, body.get("property_id"))
    if body.get("is_active") is False and loc.get("is_active"):
        if loc.get("is_default"):
            raise StockError("VALIDATION_ERROR", "Make another location the main one before turning this one off.",
                             422, "is_active")
        if _location_has_stock(db, org_id, loc["id"]):
            raise StockError("VALIDATION_ERROR", "This location still has stock. Move or adjust it to 0 first.",
                             422, "is_active")
        patch["is_active"] = False
    elif body.get("is_active") is True:
        patch["is_active"] = True
    if body.get("is_default") is True and not loc.get("is_default"):
        if not (patch.get("is_active", loc.get("is_active"))):
            raise StockError("VALIDATION_ERROR", "Turn the location on before making it the main one.", 422, "is_default")
        _unset_default(db, org_id)
        patch["is_default"] = True
    db.table("stock_locations").update(patch).eq("id", loc["id"]).eq("org_id", org_id).execute()
    if ("is_default" in patch or "is_active" in patch) and stock_on(db, org_id):
        refresh_all(db, org_id)   # STOCK-3: the online location may have changed
    return _location(db, org_id, loc["id"])


# ───────────────────────────── products and sizes ─────────────────────────────

def _products(db, org_id: str, product_ids: Optional[list] = None) -> list:
    q = db.table("products").select("id, title, image_url, variants, inventory_count, is_active, status, custom_fields").eq("org_id", org_id)
    if product_ids is not None:
        q = q.in_("id", [str(p) for p in product_ids])
    return _rows(q.execute())


def _product(db, org_id: str, product_id: Any) -> dict:
    rows = _products(db, org_id, [product_id])
    if not rows:
        raise StockError("NOT_FOUND", "Product not found.", 404, "product_id")
    return rows[0]


def clean_variant(prod: dict, variant: Any) -> str:
    """The saved spelling of the product's size, or '' for a product with no sizes. Anything else is refused."""
    text = str(variant or "").strip()
    sizes = inv.product_sizes(prod)
    if not sizes:
        if text:
            raise StockError("VALIDATION_ERROR", f"{prod.get('title') or 'This product'} has no sizes.", 422, "variant")
        return ""
    for s in sizes:
        if s["title"].lower() == text.lower():
            return s["title"]
    raise StockError("VALIDATION_ERROR", f"Choose one of the sizes for {prod.get('title') or 'this product'}.",
                     422, "variant")


def _variant_meta(prod: dict) -> dict:
    """size title (lower) -> {sku, qty} from the Shopify variant objects."""
    out = {}
    for v in (prod.get("variants") or []) if isinstance(prod.get("variants"), list) else []:
        if not isinstance(v, dict):
            continue
        title = str(v.get("title") or v.get("option1") or "").strip()
        try:
            qty = int(v.get("inventory_quantity") or 0)
        except (TypeError, ValueError):
            qty = 0
        out.setdefault(title.lower(), {"sku": (str(v.get("sku")).strip()[:100] if v.get("sku") else None), "qty": qty})
    return out


def search_products(db, org_id: str, q: Optional[str] = None, limit: int = 25, tracked_only: bool = False) -> list:
    """Active products with their sizes, for the Receive / Adjust pickers. tracked_only (MOVE-FORM-1): only products that
    have stock rows, i.e. something that can be moved."""
    needle = (q or "").strip().lower()
    tracked = None
    if tracked_only:
        tracked = {r["product_id"] for r in _rows(db.table("stock_items").select("product_id").eq("org_id", org_id).execute())}
    out = []
    for p in _products(db, org_id):
        if p.get("is_active") is False or str(p.get("status") or "active") == "archived":
            continue
        if tracked is not None and p["id"] not in tracked:
            continue
        if needle and needle not in str(p.get("title") or "").lower():
            continue
        out.append({"id": p["id"], "title": p.get("title"), "image_url": p.get("image_url"),
                    "sizes": [s["title"] for s in inv.product_sizes(p)]})
    out.sort(key=lambda r: str(r["title"] or "").lower())
    return out[:limit]


# ───────────────────────────── the one door: stock_apply ─────────────────────────────

def _short_message(available: Optional[int], label: str) -> str:
    if available is None:
        return f"Not enough {label} in stock."
    if available <= 0:
        return f"No {label} available here."
    return f"Only {available} {label} available here."


def apply(db, org_id: str, user_id: Optional[str], product_id: str, variant: str, location_id: str, kind: str,
          label: str = "of this item", **kw) -> dict:
    params = {"p_org": org_id, "p_product": str(product_id), "p_variant": variant or "", "p_location": str(location_id),
              "p_kind": kind, "p_on_hand": kw.get("on_hand", 0), "p_held": kw.get("held", 0),
              "p_sold": kw.get("sold", 0), "p_transit": kw.get("transit", 0), "p_set_on_hand": kw.get("set_on_hand"),
              "p_user": user_id, "p_reason": kw.get("reason"),
              "p_unit_cost": str(kw["unit_cost"]) if kw.get("unit_cost") is not None else None,
              "p_invoice": kw.get("invoice_id"), "p_invoice_item": kw.get("invoice_item_id"),
              "p_transfer": kw.get("transfer_id"), "p_ref": kw.get("ref"), "p_sku": kw.get("sku")}
    if kw.get("po_id"):        # PRODUCT-HISTORY-2: where the move came from (needs the PRODUCT-HISTORY-2 SQL)
        params["p_po"] = str(kw["po_id"])
    if kw.get("count_id"):
        params["p_count"] = str(kw["count_id"])
    try:
        res = db.rpc("stock_apply", params).execute()
    except Exception as exc:
        m = _ERR.search(str(exc))
        if not m:
            logger.error("inventory: stock_apply failed org=%s product=%s: %s", org_id, product_id, exc)
            raise StockError("STOCK_FAILED", "Stock could not be updated. Please try again.", 500)
        code, bucket, number = m.group(1), m.group(2), m.group(3)
        avail = int(number) if number is not None else None
        if code == "STOCK_BAD_LOCATION":
            raise StockError("VALIDATION_ERROR", "Choose one of your locations that is turned on.", 422, "location_id")
        if code == "STOCK_BAD_PRODUCT":
            raise StockError("NOT_FOUND", "Product not found.", 404, "product_id")
        if code == "STOCK_SHORT" or (code == "STOCK_NEGATIVE" and bucket == "on_hand"):
            raise StockError("STOCK_SHORT", _short_message(avail, label), 422, "quantity")
        raise StockError("STOCK_CONFLICT", "Those stock numbers have changed. Refresh and try again.", 409)
    data = getattr(res, "data", None)
    if isinstance(data, list):
        data = data[0] if data else {}
    if kw.get("refresh", True):   # STOCK-3: the website follows every change
        refresh_product(db, org_id, product_id)
    return data or {}


def _require_on(db, org_id: str) -> dict:
    s = get_settings(db, org_id)
    if not s["enabled"]:
        raise StockError("STOCK_OFF", "Turn on stock in Inventory > Settings first.", 422)
    return s


def import_initial(db, org_id: str, user_id: Optional[str], location_id: str) -> dict:
    """Copy today's numbers in once, into one location: each size's Shopify quantity, or the product's
    inventory_count when it has no sizes. Archived products and numbers at or below 0 are skipped."""
    lines = units = 0
    products = 0
    for p in _products(db, org_id):
        if p.get("is_active") is False or str(p.get("status") or "active") == "archived":
            continue
        sizes = inv.product_sizes(p)
        meta = _variant_meta(p)
        todo = []
        if sizes:
            for s in sizes:
                m = meta.get(s["title"].lower()) or {}
                todo.append((s["title"], int(m.get("qty") or 0), m.get("sku")))
        else:
            only = next(iter(meta.values()), {}) if meta else {}
            qty = p.get("inventory_count")
            todo.append(("", int(qty if qty is not None else (only.get("qty") or 0)), only.get("sku")))
        did = False
        for variant, qty, sku in todo:
            if qty <= 0:
                continue
            qty = min(qty, MAX_QTY)
            try:
                apply(db, org_id, user_id, p["id"], variant, location_id, "import", on_hand=qty,
                      reason="Starting stock copied when stock was turned on", sku=sku, refresh=False)
            except StockError as e:
                logger.warning("inventory: import skipped org=%s product=%s size=%s: %s", org_id, p["id"], variant, e.message)
                continue
            lines += 1
            units += qty
            did = True
        products += int(did)
    logger.info("inventory: import org=%s products=%s lines=%s units=%s", org_id, products, lines, units)
    return {"products": products, "lines": lines, "units": units}


def receive(db, org_id: str, user_id: Optional[str], body: dict) -> dict:
    _require_on(db, org_id)
    loc = _location(db, org_id, body.get("location_id"))
    if not loc.get("is_active"):
        raise StockError("VALIDATION_ERROR", "Choose one of your locations that is turned on.", 422, "location_id")
    items = body.get("lines") or []
    if not items or len(items) > 100:
        raise StockError("VALIDATION_ERROR", "Add between 1 and 100 lines.", 422, "lines")
    ref = (str(body.get("ref") or "").strip()[:200]) or None
    note = (str(body.get("note") or "").strip()[:500]) or None
    prods = {p["id"]: p for p in _products(db, org_id, list({str(i.get("product_id")) for i in items if i.get("product_id")}))}
    plan = []
    for n, line in enumerate(items):          # check every line before changing anything
        prod = prods.get(str(line.get("product_id")))
        if not prod:
            raise StockError("NOT_FOUND", f"Line {n + 1}: product not found.", 404, f"lines.{n}.product_id")
        variant = clean_variant(prod, line.get("variant"))
        plan.append((prod, variant, _qty(line.get("quantity"), f"lines.{n}.quantity"),
                     _money(line.get("unit_cost"), f"lines.{n}.unit_cost")))
    done = []
    for prod, variant, qty, cost in plan:
        r = apply(db, org_id, user_id, prod["id"], variant, loc["id"], "receive", on_hand=qty, unit_cost=cost,
                  reason=note, ref=ref, po_id=body.get("po_id"))
        done.append({"product_id": prod["id"], "title": prod.get("title"), "variant": variant, "quantity": qty,
                     "on_hand": r.get("on_hand"), "available": r.get("available")})
    return {"location_id": loc["id"], "lines": done, "units": sum(d["quantity"] for d in done)}


def adjust(db, org_id: str, user_id: Optional[str], body: dict) -> dict:
    _require_on(db, org_id)
    loc = _location(db, org_id, body.get("location_id"))
    prod = _product(db, org_id, body.get("product_id"))
    variant = clean_variant(prod, body.get("variant"))
    reason_code = str(body.get("reason") or "")
    if reason_code not in ADJUST_REASONS:
        raise StockError("VALIDATION_ERROR", "Choose a reason.", 422, "reason")
    note = " ".join(str(body.get("note") or "").split())[:400]
    if reason_code == "other" and not note:
        raise StockError("VALIDATION_ERROR", "Say what happened.", 422, "note")
    reason = ADJUST_REASONS[reason_code] + (f": {note}" if note else "")
    mode = body.get("mode")
    label = f"{prod.get('title')}{' ' + variant if variant else ''}"
    if mode == "set":
        r = apply(db, org_id, user_id, prod["id"], variant, loc["id"], "adjust",
                  set_on_hand=_qty(body.get("quantity"), allow_zero=True), reason=reason, label=label)
    elif mode in ("add", "remove"):
        n = _qty(body.get("quantity"))
        r = apply(db, org_id, user_id, prod["id"], variant, loc["id"], "return" if reason_code == "returned" else "adjust",
                  on_hand=n if mode == "add" else -n, reason=reason, label=label)
    else:
        raise StockError("VALIDATION_ERROR", "Choose add, remove or set the count.", 422, "mode")
    return {"product_id": prod["id"], "variant": variant, "location_id": loc["id"], **r}


def _level(db, org_id: str, product_id: str, variant: str, location_id: str) -> dict:
    items = _rows(db.table("stock_items").select("id").eq("org_id", org_id).eq("product_id", str(product_id))
                  .eq("variant", variant or "").limit(1).execute())
    if not items:
        return {"on_hand": 0, "held": 0, "sold_pending": 0}
    rows = _rows(db.table("stock_levels").select("on_hand, held, sold_pending").eq("org_id", org_id)
                 .eq("item_id", items[0]["id"]).eq("location_id", str(location_id)).limit(1).execute())
    return rows[0] if rows else {"on_hand": 0, "held": 0, "sold_pending": 0}


def adjust_many(db, org_id: str, user_id: Optional[str], body: dict) -> dict:
    """ADJUST-MULTI-1: several products and sizes at one location, one reason and note. Every line is checked
    (including that there is enough to remove) before anything changes."""
    _require_on(db, org_id)
    loc = _location(db, org_id, body.get("location_id"))
    reason_code = str(body.get("reason") or "")
    if reason_code not in ADJUST_REASONS:
        raise StockError("VALIDATION_ERROR", "Choose a reason.", 422, "reason")
    note = " ".join(str(body.get("note") or "").split())[:400]
    if reason_code == "other" and not note:
        raise StockError("VALIDATION_ERROR", "Say what happened.", 422, "note")
    reason = ADJUST_REASONS[reason_code] + (f": {note}" if note else "")
    items = body.get("lines") or []
    if not items or len(items) > 100:
        raise StockError("VALIDATION_ERROR", "Add between 1 and 100 products.", 422, "lines")
    prods = {p["id"]: p for p in _products(db, org_id, list({str(i.get("product_id")) for i in items if i.get("product_id")}))}
    plan, seen = [], set()
    for n, line in enumerate(items):
        prod = prods.get(str(line.get("product_id")))
        if not prod:
            raise StockError("NOT_FOUND", f"Line {n + 1}: product not found.", 404, f"lines.{n}.product_id")
        variant = clean_variant(prod, line.get("variant"))
        label = f"{prod.get('title')}{' ' + variant if variant else ''}"
        if (prod["id"], variant) in seen:
            raise StockError("VALIDATION_ERROR", f"{label} is in the list twice. Put it on one line.", 422, f"lines.{n}")
        seen.add((prod["id"], variant))
        mode = line.get("mode")
        if mode not in ("add", "remove", "set"):
            raise StockError("VALIDATION_ERROR", f"{label}: choose add, remove or set the count.", 422, f"lines.{n}.mode")
        if reason_code == "sold_before" and mode != "remove":
            raise StockError("VALIDATION_ERROR", f"{label}: goods sold before Opsra can only be removed.", 422, f"lines.{n}.mode")
        qty = _qty(line.get("quantity"), f"lines.{n}.quantity", allow_zero=(mode == "set"))
        lv = _level(db, org_id, prod["id"], variant, loc["id"])
        tied = int(lv.get("held") or 0) + int(lv.get("sold_pending") or 0)
        free = int(lv.get("on_hand") or 0) - tied
        if mode == "remove" and qty > free:
            raise StockError("STOCK_SHORT", f"{label}: only {max(free, 0)} can be removed at {loc.get('name')}.", 422,
                             f"lines.{n}.quantity")
        if mode == "set" and qty < tied:
            raise StockError("STOCK_SHORT", f"{label}: {tied} are held or waiting for delivery at {loc.get('name')}, "
                                            "so the count can't be lower.", 422, f"lines.{n}.quantity")
        plan.append((prod, variant, label, mode, qty))
    kind = "return" if reason_code == "returned" else "adjust"
    done = []
    for prod, variant, label, mode, qty in plan:
        try:
            if mode == "set":
                r = apply(db, org_id, user_id, prod["id"], variant, loc["id"], kind, set_on_hand=qty, reason=reason, label=label,
                          count_id=body.get("count_id"))
            else:
                r = apply(db, org_id, user_id, prod["id"], variant, loc["id"], kind,
                          on_hand=qty if mode == "add" else -qty, reason=reason, label=label, count_id=body.get("count_id"))
        except StockError as e:   # someone changed the stock at the same moment
            if done:
                e.message = f"{len(done)} saved ({', '.join(d['label'] for d in done)}). {label} was not: {e.message}"
            raise
        done.append({"product_id": prod["id"], "variant": variant, "label": label, "mode": mode, "quantity": qty,
                     "on_hand": r.get("on_hand"), "available": r.get("available")})
    return {"location_id": loc["id"], "lines": done}


def update_item(db, org_id: str, body: dict, user_id: Optional[str] = None) -> dict:
    """Cost price, reorder level, SKU and barcode for one product + size. Creates the item row if it isn't there yet."""
    prod = _product(db, org_id, body.get("product_id"))
    variant = clean_variant(prod, body.get("variant"))
    patch: dict = {"updated_at": _now()}
    if "cost_price" in body:
        cost = _money(body.get("cost_price"), "cost_price")
        patch["cost_price"] = str(cost) if cost is not None else None
    if "reorder_level" in body:
        patch["reorder_level"] = None if body.get("reorder_level") in (None, "") else \
            _qty(body["reorder_level"], "reorder_level", allow_zero=True)
    if "sku" in body:
        patch["sku"] = (str(body.get("sku") or "").strip()[:100]) or None
    if "barcode" in body:   # COUNT-1: one barcode belongs to one product size
        code = (str(body.get("barcode") or "").strip()[:100]) or None
        if code:
            clash = _rows(db.table("stock_items").select("product_id, variant").eq("org_id", org_id).eq("barcode", code).execute())
            if any((c["product_id"], c.get("variant") or "") != (prod["id"], variant) for c in clash):
                raise StockError("VALIDATION_ERROR", "Another product or size already uses that barcode.", 422, "barcode")
        patch["barcode"] = code
    rows = _rows(db.table("stock_items").select("*").eq("org_id", org_id).eq("product_id", prod["id"])
                 .eq("variant", variant).limit(1).execute())
    before = dict(rows[0]) if rows else {}
    if rows:
        db.table("stock_items").update(patch).eq("id", rows[0]["id"]).eq("org_id", org_id).execute()
        item_id = rows[0]["id"]
    else:
        try:
            item_id = _rows(db.table("stock_items").insert({"org_id": org_id, "product_id": prod["id"], "variant": variant,
                                                            **patch}).execute())[0]["id"]
        except Exception:                      # made at the same moment by someone else: update it instead
            again = _rows(db.table("stock_items").select("id").eq("org_id", org_id).eq("product_id", prod["id"])
                          .eq("variant", variant).limit(1).execute())
            if not again:
                raise
            item_id = again[0]["id"]
            db.table("stock_items").update(patch).eq("id", item_id).eq("org_id", org_id).execute()
    from app.services import product_audit_service as audit        # PRODUCT-HISTORY-3
    audit.record_diff(db, org_id, user_id, prod["id"], "product.stock_item_updated", before, patch,
                      ("cost_price", "reorder_level", "sku", "barcode"), size=variant or None)
    if body.get("place_levels") is not None:                      # PLACE-LEVEL-1
        moved = _set_place_levels(db, org_id, item_id, body["place_levels"])
        if moved:
            audit.record(db, org_id, user_id, prod["id"], "product.stock_item_updated",
                         {f"Low stock level at {n}": o for n, (o, _n) in moved.items()},
                         {f"Low stock level at {n}": v for n, (_o, v) in moved.items()}, size=variant or None)
    return _rows(db.table("stock_items").select("*").eq("id", item_id).limit(1).execute())[0]


# ───────────────────────────── reading ─────────────────────────────

def _num(v) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


_LEVEL_COLS = "item_id, location_id, on_hand, held, sold_pending, in_transit_in"


def _level_rows(db, org_id: str) -> list:
    """Every stock level of the business. PLACE-LEVEL-1 added a per-place low level; if that column is not in the database yet
    (migration not run), fall back to the old columns so the Stock page keeps working."""
    try:
        return _rows(db.table("stock_levels").select(_LEVEL_COLS + ", reorder_level").eq("org_id", org_id).execute())
    except Exception:
        logger.warning("stock_levels.reorder_level is not readable yet; run migration 2027_01_23_place_levels_1.sql", exc_info=True)
        return _rows(db.table("stock_levels").select(_LEVEL_COLS).eq("org_id", org_id).execute())


def _set_place_levels(db, org_id: str, item_id: str, entries: Any) -> dict:
    """PLACE-LEVEL-1: set or clear the low level of one product size at some places. {place name: (old, new)} for what changed.
    A place that never held the size gets an empty row when a level is set, so it shows as 0 and not as 'never kept here'."""
    if not isinstance(entries, list):
        raise StockError("VALIDATION_ERROR", "Send the levels as a list.", 422, "place_levels")
    places = {str(l["id"]): l for l in list_locations(db, org_id)}
    try:
        have = {str(r["location_id"]): r for r in _rows(db.table("stock_levels").select("id, location_id, reorder_level")
                                                        .eq("org_id", org_id).eq("item_id", item_id).execute())}
    except Exception:
        logger.warning("place levels: stock_levels.reorder_level is not in the database yet", exc_info=True)
        raise StockError("NOT_READY", "Low levels per place need a database update that has not been run yet. Ask your developer to run it.", 503, "place_levels")
    changed: dict = {}
    for e in entries:
        loc_id = str((e or {}).get("location_id") or "")
        if loc_id not in places:
            raise StockError("NOT_FOUND", "Location not found.", 404, "place_levels")
        new = None if (e or {}).get("reorder_level") in (None, "") else _qty(e["reorder_level"], "reorder_level", allow_zero=True)
        row = have.get(loc_id)
        old = None if not row or row.get("reorder_level") is None else int(row["reorder_level"])
        if old == new:
            continue
        if row:
            db.table("stock_levels").update({"reorder_level": new, "updated_at": _now()}).eq("id", row["id"]).eq("org_id", org_id).execute()
        elif new is not None:
            if places[loc_id].get("is_active") is False:
                raise StockError("VALIDATION_ERROR", f"{places[loc_id]['name']} is turned off. Turn it on first.", 422, "place_levels")
            try:
                db.table("stock_levels").insert({"org_id": org_id, "item_id": item_id, "location_id": loc_id, "reorder_level": new}).execute()
            except Exception:                      # made at the same moment by someone else: update it instead
                db.table("stock_levels").update({"reorder_level": new, "updated_at": _now()}).eq("org_id", org_id) \
                    .eq("item_id", item_id).eq("location_id", loc_id).execute()
        changed[places[loc_id]["name"]] = (old, new)
    return changed


def _supply_unit(prod: dict) -> Optional[str]:
    """The hotel's own supplies (ingredients, drinks, housekeeping) are counted in pcs, g or ml; an ordinary product has no unit."""
    cf = prod.get("custom_fields")
    if isinstance(cf, dict) and cf.get("internal_supply") and cf.get("unit") in ("pcs", "g", "ml"):
        return cf["unit"]
    return None


def overview(db, org_id: str, manager: bool, q: Optional[str] = None, location_id: Optional[str] = None,
             low_only: bool = False) -> dict:
    """One row per product + size (active products, plus any old size that still has stock)."""
    settings = get_settings(db, org_id)
    locations = stock_branches.keep(list_locations(db, org_id), "id")   # BRANCHES-3b
    loc_ids = {l["id"] for l in locations}
    if location_id and str(location_id) not in loc_ids:
        raise StockError("NOT_FOUND", "Location not found.", 404, "location_id")
    items = _rows(db.table("stock_items").select("id, product_id, variant, sku, barcode, cost_price, reorder_level")
                  .eq("org_id", org_id).execute())
    by_key = {(i["product_id"], i["variant"] or ""): i for i in items}
    levels: dict = {}
    for lv in stock_branches.keep(_level_rows(db, org_id)):
        levels.setdefault(lv["item_id"], []).append(lv)

    rows = []
    seen = set()
    needle = (q or "").strip().lower()
    from app.services import product_category_service as pcats   # INV-CAT-1: the category shown under the name (never breaks the list)
    cats, links = pcats.lookup(db, org_id), pcats.product_links(db, org_id)
    for p in _products(db, org_id):
        active = p.get("is_active") is not False and str(p.get("status") or "active") != "archived"
        sizes = [s["title"] for s in inv.product_sizes(p)] or [""]
        meta = _variant_meta(p)
        extra = [i["variant"] for (pid, _v), i in by_key.items() if pid == p["id"] and i["variant"] not in sizes]
        for variant in sizes + extra:
            item = by_key.get((p["id"], variant))
            lv = levels.get(item["id"], []) if item else []
            has_stock = any(_num(x.get("on_hand")) or _num(x.get("in_transit_in")) for x in lv)
            if (not active or variant in extra) and not has_stock:
                continue
            seen.add((p["id"], variant))
            per = []
            for x in lv:
                if location_id and x["location_id"] != str(location_id):
                    continue
                on, held, sold = _num(x.get("on_hand")), _num(x.get("held")), _num(x.get("sold_pending"))
                per.append({"location_id": x["location_id"], "on_hand": on, "held": held, "sold_pending": sold,
                            "in_transit_in": _num(x.get("in_transit_in")), "available": on - held - sold,
                            "reorder_level": None if x.get("reorder_level") is None else _num(x.get("reorder_level"))})   # PLACE-LEVEL-1
            tot = {k: sum(x[k] for x in per) for k in ("on_hand", "held", "sold_pending", "in_transit_in", "available")}
            reorder = item.get("reorder_level") if item and item.get("reorder_level") is not None \
                else settings["default_reorder_level"]
            row = {"product_id": p["id"], "title": p.get("title"), "image_url": p.get("image_url"), "variant": variant,
                   "sku": (item or {}).get("sku") or (meta.get(variant.lower()) or {}).get("sku"),
                   "barcode": (item or {}).get("barcode"),
                   "category": pcats.label(links.get(p["id"]), cats),
                   "unit": _supply_unit(p),         # COMPARE-LOC-1: g / ml / pcs for the hotel's own supplies, None for products
                   "old_size": variant in extra, "product_active": active,
                   "reorder_level": reorder, "low": tot["available"] <= reorder, **tot, "locations": per}
            if manager:
                row["cost_price"] = float(item["cost_price"]) if item and item.get("cost_price") is not None else None
            if needle and needle not in f"{p.get('title') or ''} {variant} {row['sku'] or ''} {row['category']}".lower():
                continue
            if low_only and not row["low"]:
                continue
            rows.append(row)
    rows.sort(key=lambda r: (str(r["title"] or "").lower(), r["variant"].lower()))
    summary = {"lines": len(rows), "units_on_hand": sum(r["on_hand"] for r in rows),
               "units_available": sum(r["available"] for r in rows), "low": sum(1 for r in rows if r["low"])}
    if manager:
        summary["stock_value"] = round(sum((r.get("cost_price") or 0) * r["on_hand"] for r in rows), 2)
        summary["missing_cost"] = sum(1 for r in rows if r["on_hand"] and r.get("cost_price") is None)
    return {"settings": settings, "locations": locations, "items": rows, "summary": summary,
            "send_to": destinations(list_locations(db, org_id))}   # BRANCHES-3b: stock can be sent to any branch


def history(db, org_id: str, product_id: Optional[str] = None, variant: Optional[str] = None,
            location_id: Optional[str] = None, limit: int = 50, offset: int = 0) -> dict:
    q = db.table("stock_moves").select("*").eq("org_id", org_id)
    item_ids = None
    if product_id:
        iq = db.table("stock_items").select("id").eq("org_id", org_id).eq("product_id", str(product_id))
        if variant is not None:
            iq = iq.eq("variant", variant)
        item_ids = [r["id"] for r in _rows(iq.execute())]
        if not item_ids:
            return {"items": [], "more": False}
        q = q.in_("item_id", item_ids)
    if location_id:
        q = q.eq("location_id", str(location_id))
    q = stock_branches.without(q)
    moves = _rows(q.order("created_at", desc=True).range(offset, offset + limit).execute())
    more = len(moves) > limit
    moves = moves[:limit]
    items = {r["id"]: r for r in _rows(db.table("stock_items").select("id, product_id, variant").eq("org_id", org_id)
                                       .in_("id", list({m["item_id"] for m in moves})).execute())} if moves else {}
    prods = {p["id"]: p for p in _products(db, org_id, list({i["product_id"] for i in items.values()}))} if items else {}
    locs = {l["id"]: l["name"] for l in list_locations(db, org_id)}
    uids = list({m["created_by"] for m in moves if m.get("created_by")})
    users = {u["id"]: (u.get("full_name") or u.get("email")) for u in
             _rows(db.table("users").select("id, full_name, email").eq("org_id", org_id).in_("id", uids).execute())} if uids else {}
    inv_ids = list({m["invoice_id"] for m in moves if m.get("invoice_id")})   # STOCK-2
    numbers = {d["id"]: d.get("number") for d in
               _rows(db.table("invoices").select("id, number").eq("org_id", org_id).in_("id", inv_ids).execute())} if inv_ids else {}
    out = []
    for m in moves:
        it = items.get(m["item_id"]) or {}
        out.append({"id": m["id"], "created_at": m.get("created_at"), "kind": m.get("kind"),
                    "kind_label": KIND_LABEL.get(m.get("kind"), m.get("kind")),
                    "product_id": it.get("product_id"), "title": (prods.get(it.get("product_id")) or {}).get("title"),
                    "variant": it.get("variant") or "", "location_id": m.get("location_id"),
                    "location": locs.get(m.get("location_id")), "change": _num(m.get("d_on_hand")),
                    "held_change": _num(m.get("d_held")), "on_hand_after": _num(m.get("on_hand_after")),
                    "available_after": _num(m.get("on_hand_after")) - _num(m.get("held_after")) - _num(m.get("sold_after")),
                    "reason": m.get("reason"), "ref": m.get("ref"), "invoice_id": m.get("invoice_id"),
                    "invoice_number": numbers.get(m.get("invoice_id")),
                    "by": users.get(m.get("created_by"))})
    return {"items": out, "more": more}
