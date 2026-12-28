"""
backend/app/services/hospitality_stock_service.py
HOSP-6a - the hotel's own stock items: ingredients and drinks for the kitchen and bar, and housekeeping supplies.

They are ordinary stock items (a products row, so every stock move, count and report works), marked not-for-sale in
products.custom_fields: {"internal_supply": true, "item_kind": "ingredient|drink|consumable", "unit": "pcs|g|ml"}.
The till, the website and WhatsApp orders never show them.

Quantities are whole numbers in the smallest unit: pieces, grams or millilitres. People can type kg or L (decimals ok);
the conversion happens here. Cost each is entered per the unit being added (per kg, per L, per piece) and stored per
smallest unit with 2 decimal places (so very cheap items are rounded to the nearest kobo per gram).
Stock lives in the property's stock place for the kind: kitchen (ingredient), bar (drink), housekeeping (consumable).
"""
from __future__ import annotations

import logging
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import inventory_service as stock
from app.services import product_audit_service as audit      # PRODUCT-HISTORY-3
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

KINDS = ("ingredient", "drink", "shop", "consumable")   # SHOP-1: shop goods are kept where drinks are, but are not drinks
KIND_SETTING = {"ingredient": "kitchen_stock_location_id", "drink": "bar_stock_location_id", "shop": "bar_stock_location_id", "consumable": "hk_stock_location_id"}
KIND_PLACE = {"ingredient": "kitchen", "drink": "bar", "shop": "bar", "consumable": "housekeeping"}
BASE_UNITS = ("pcs", "g", "ml")
_FACTOR = {"pcs": 1, "g": 1, "kg": 1000, "ml": 1, "l": 1000}
_BASE_OF = {"pcs": "pcs", "g": "g", "kg": "g", "ml": "ml", "l": "ml"}
MAX_BASE = 100_000_000


def _stock_call(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except stock.StockError as e:
        raise hosp.HospError(e.code, e.message, e.status if e.status in (404, 409, 422) else 422, e.field)


def to_base(value: Any, unit: str, base: str, field: str = "quantity") -> int:
    """'2.5' kg -> 2500 g. Refuses a unit of a different kind (kg for a drink in ml) and amounts that are not whole in the base unit."""
    unit = str(unit or base).lower()
    if unit not in _FACTOR or _BASE_OF[unit] != base:
        raise hosp._bad(f"Use {'pieces' if base == 'pcs' else 'g or kg' if base == 'g' else 'ml or L'} for this item.", field)
    try:
        d = Decimal(str(value).strip().replace(",", ""))
    except (InvalidOperation, ValueError):
        raise hosp._bad("Enter a number.", field)
    n = d * _FACTOR[unit]
    if n <= 0 or n != n.to_integral_value() or n > MAX_BASE:
        raise hosp._bad("Enter an amount of at least 1 whole " + ("piece." if base == "pcs" else "gram." if base == "g" else "ml."), field)
    return int(n)


def cost_per_base(value: Any, unit: str, base: str, field: str = "unit_cost") -> Optional[Decimal]:
    """Naira per the unit being added -> naira per smallest unit (2 dp). Blank = not recorded."""
    if value in (None, ""):
        return None
    unit = str(unit or base).lower()
    if unit not in _FACTOR or _BASE_OF[unit] != base:
        raise hosp._bad("Use a unit that matches the item.", field)
    try:
        d = Decimal(str(value).strip().replace(",", ""))
    except (InvalidOperation, ValueError):
        raise hosp._bad("Enter an amount.", field)
    if d < 0 or d > Decimal("100000000"):
        raise hosp._bad("Enter an amount of 0 or more.", field)
    per = (d / _FACTOR[unit]).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if d > 0 and per == 0:
        per = Decimal("0.01")
    return per


def label_qty(n: Optional[int], base: str) -> str:
    if n is None:
        return ""
    if base == "g":
        return f"{n / 1000:g} kg" if n >= 1000 else f"{n} g"
    if base == "ml":
        return f"{n / 1000:g} L" if n >= 1000 else f"{n} ml"
    return f"{n}"


def _rows_all(db, org_id: str, archived: bool = False) -> list:
    """The hotel's stock items: the active ones, or (archived=True) the archived ones."""
    rows, start = [], 0
    while True:                      # read 1,000 at a time so a long product list is never cut off
        part = rs._rows(db.table("products").select("id, title, variants, is_active, custom_fields").eq("org_id", org_id).order("id").range(start, start + 999).execute())
        rows.extend(part)
        if len(part) < 1000:
            break
        start += 1000
    return [r for r in rows if (r.get("custom_fields") or {}).get("internal_supply") and (r.get("is_active") is False) == archived]


def meta(row: dict) -> dict:
    cf = row.get("custom_fields") or {}
    kind = cf.get("item_kind") if cf.get("item_kind") in KINDS else "consumable"
    unit = cf.get("unit") if cf.get("unit") in BASE_UNITS else "pcs"
    try:
        ps = int(cf.get("pack_size") or 0)
    except (TypeError, ValueError):
        ps = 0
    return {"kind": kind, "unit": unit, "pack_name": (cf.get("pack_name") or "pack") if ps >= 2 else None, "pack_size": ps if ps >= 2 else None,
            "track_expiry": bool(cf.get("track_expiry")), "prepared": bool(cf.get("prepared"))}


def pack_fields(body: dict, current: Optional[dict] = None) -> dict:
    """pack_name, pack_size and track_expiry from a request, checked. Only the keys sent are returned (pack_size blank clears the pack)."""
    out: dict = {}
    if "pack_size" in body:
        if body["pack_size"] in (None, "", 0, "0"):
            out["pack_size"], out["pack_name"] = None, None
        else:
            ps = hosp._int(body["pack_size"], "pack_size", 2, 1_000_000)
            out["pack_size"] = ps
            out["pack_name"] = hosp._text(body.get("pack_name"), "pack_name", 20) or (current or {}).get("pack_name") or "pack"
    elif body.get("pack_name") is not None and (current or {}).get("pack_size"):
        out["pack_name"] = hosp._text(body.get("pack_name"), "pack_name", 20) or "pack"
    if body.get("track_expiry") is not None:
        out["track_expiry"] = bool(body["track_expiry"])
    return out


def pack_to_base(value: Any, pack_size: int, field: str = "quantity") -> int:
    """'10' cartons of 12 -> 120. Refuses amounts that are not whole in the smallest unit."""
    try:
        d = Decimal(str(value).strip().replace(",", ""))
    except (InvalidOperation, ValueError):
        raise hosp._bad("Enter a number.", field)
    n = d * int(pack_size)
    if n <= 0 or n != n.to_integral_value() or n > MAX_BASE:
        raise hosp._bad("Enter a whole number of packs, or a part of a pack that is a whole number of pieces.", field)
    return int(n)


def place_for(db, org_id: str, property_id: Any, kind: str) -> Optional[str]:
    return hosp.get_settings(db, org_id, property_id).get(KIND_SETTING[kind])


def require_place(db, org_id: str, property_id: Any, kind: str) -> str:
    loc = place_for(db, org_id, property_id, kind)
    if not loc:
        raise hosp._bad(f"Choose where the {KIND_PLACE[kind]} stock is kept in the hotel settings first.", KIND_SETTING[kind])
    return loc


def main_store(db, org_id: str, property_id: Any) -> str:
    """STOREREQ-1: the main store. The one chosen in the hotel settings, else the stock place named 'Main store'."""
    chosen = hosp.get_settings(db, org_id, property_id).get("store_stock_location_id")
    if chosen:
        return str(chosen)
    for r in rs._rows(db.table("stock_locations").select("id, name, is_active, property_id").eq("org_id", org_id).execute()):
        if r.get("property_id") and str(r["property_id"]) != str(property_id):      # SHOP-2: never another branch's store
            continue
        if r.get("is_active", True) and "main store" in str(r.get("name") or "").lower():
            return str(r["id"])
    raise hosp._bad("Choose the main store in the hotel settings first.", "store_stock_location_id")


def _stock_rows(db, org_id: str, columns: str, product_ids: list) -> list:
    """stock_items rows for any number of products (asked for 150 at a time, so the request never gets too long)."""
    ids, out = [str(p) for p in product_ids], []
    for n in range(0, len(ids), 150):
        out += rs._rows(db.table("stock_items").select(columns).eq("org_id", org_id).in_("product_id", ids[n:n + 150]).execute())
    return out


def available_map(db, org_id: str, location_id: Any, product_ids: list) -> dict:
    """product id -> units free to use at the stock place (on hand minus held / waiting for delivery). Two queries, any size."""
    if not location_id or not product_ids:
        return {}
    items = [i for i in _stock_rows(db, org_id, "id, product_id, variant", product_ids) if not i.get("variant")]
    if not items:
        return {}
    by_item = {i["id"]: str(i["product_id"]) for i in items}
    ids, lv = list(by_item), []
    for n in range(0, len(ids), 150):
        lv += rs._rows(db.table("stock_levels").select("item_id, on_hand, held, sold_pending").eq("org_id", org_id)
                       .eq("location_id", str(location_id)).in_("item_id", ids[n:n + 150]).execute())
    return {by_item[r["item_id"]]: max(0, int(r.get("on_hand") or 0) - int(r.get("held") or 0) - int(r.get("sold_pending") or 0))
            for r in lv if r.get("item_id") in by_item}


def _held_all(db, org_id: str, product_ids: list) -> dict:
    """product id -> units held across every place."""
    items = [i for i in _stock_rows(db, org_id, "id, product_id, variant", product_ids) if not i.get("variant")]
    by_item = {i["id"]: str(i["product_id"]) for i in items}
    ids, out = list(by_item), {}
    for n in range(0, len(ids), 150):
        for r in rs._rows(db.table("stock_levels").select("item_id, on_hand").eq("org_id", org_id).in_("item_id", ids[n:n + 150]).execute()):
            pid = by_item.get(r.get("item_id"))
            if pid:
                out[pid] = out.get(pid, 0) + int(r.get("on_hand") or 0)
    return out


def _own(db, org_id: str, property_id: Any, point_id: Any) -> dict:
    """{kind: stock place} a sales point keeps itself."""
    from app.services import sales_points_service as sp
    own = {k: loc for k, loc, _n, p in sp.own_places(db, org_id, property_id) if p == str(point_id)}
    if not own:
        raise hosp._missing("Sales point stock")
    return own


def list_items(db, org_id: str, property_id: Any, kind: Optional[str] = None, archived: bool = False, point_id: Any = None,
               with_cost: bool = False) -> list:
    s = hosp.get_settings(db, org_id, property_id)
    own = _own(db, org_id, property_id, point_id) if point_id else None
    rows = _rows_all(db, org_id, archived)
    out, maps = [], {}
    info = {str(i["product_id"]): i for i in _stock_rows(db, org_id, "product_id, variant, cost_price, reorder_level", [r["id"] for r in rows]) if not i.get("variant")}
    held = _held_all(db, org_id, [r["id"] for r in rows]) if with_cost else {}
    from app.services import hospitality_stock_levels_service as gl          # STOCK-IMPORT-1: low-stock levels by group
    levels = gl.load(db, org_id)
    links, cat_names, sys_cats = {}, {}, set()
    if levels or with_cost:
        from app.services import product_category_service as pcats
        links, cat_names = pcats.product_links(db, org_id), pcats.lookup(db, org_id)
        try:
            sys_cats = {r["id"] for r in pcats._all(db, org_id) if r.get("system_key")}
        except Exception:
            sys_cats = set()
    soon: dict = {}
    try:
        from app.services import hospitality_batch_service as hb
        for b in hb._live(db, org_id):
            if b.get("expiry_date"):
                soon.setdefault(str(b["product_id"]), str(b["expiry_date"])[:10])
    except Exception:
        logger.warning("expiry dates for the list failed", exc_info=True)
    for r in rows:
        m = meta(r)
        if (kind and m["kind"] != kind) or (own is not None and m["kind"] not in own):
            continue
        loc = own[m["kind"]] if own is not None else s.get(KIND_SETTING[m["kind"]])
        if m["kind"] not in maps:
            maps[m["kind"]] = available_map(db, org_id, loc, [x["id"] for x in rows if meta(x)["kind"] == m["kind"]]) if loc else None
        avail = None if maps[m["kind"]] is None else maps[m["kind"]].get(str(r["id"]), 0)
        ps = m["pack_size"]
        nx = soon.get(str(r["id"]))
        out.append({"prepared": m["prepared"], "pack_name": m["pack_name"], "pack_size": ps, "track_expiry": m["track_expiry"],
                    "packs": None if not ps or avail is None else avail // ps, "loose": None if not ps or avail is None else avail % ps,
                    "next_expiry": nx, "product_id": r["id"], "label": r.get("title"), "variant": "", "kind": m["kind"], "unit": m["unit"],
                    "on_hand": avail, "on_hand_label": label_qty(avail, m["unit"]), "place": KIND_PLACE[m["kind"]],
                    "place_set": loc is not None, "archived": archived})
        extra = info.get(str(r["id"])) or {}
        low_at = extra.get("reorder_level")
        out[-1]["low_at"] = low_at                       # the item's own number (blank = it follows its group)
        g_lv, g_src, g_key = gl.pick(levels, m["kind"], m["unit"], *(links.get(r["id"]) or (None, None)))        # the group's number, if any
        eff, src = (int(low_at), "item") if low_at is not None else (g_lv, g_src)
        out[-1]["low_eff"] = eff                         # the number that decides "Low": the item's own, else its group's
        out[-1]["low_from"] = src
        out[-1]["group_level"] = g_lv
        out[-1]["low_group"] = None if g_src is None else (gl.KIND_NAME[g_key] if g_src == "kind" else (cat_names.get(g_key) or {}).get("name"))
        out[-1]["low_eff_label"] = None if eff is None else label_qty(eff, m["unit"])
        c_id, s_id = links.get(r["id"]) or (None, None)
        mine_cat = s_id or c_id
        shown_cat = None if (not mine_cat or mine_cat in sys_cats) else mine_cat          # the built-in category is just the type
        out[-1]["category_id"] = shown_cat
        out[-1]["category"] = (cat_names.get(shown_cat) or {}).get("name") if shown_cat else None
        out[-1]["low"] = avail is not None and (avail <= 0 or (eff is not None and avail <= int(eff)))
        if with_cost:
            out[-1]["held_all"] = held.get(str(r["id"]), 0)         # every place: what the average cost is worked over
            cost = None if extra.get("cost_price") in (None, "") else float(extra["cost_price"])
            out[-1]["cost_each"] = cost
            out[-1]["value"] = None if cost is None or avail is None else round(cost * avail, 2)
    out.sort(key=lambda r: (r["kind"], str(r["label"] or "").lower()))
    return out


def category_id_for(db, org_id: str, kind: str, name: Any = None, made: Optional[dict] = None) -> Optional[str]:
    """The category an item goes in: the hotel's own category by that name (made if new, never offered for sale), else the built-in one for its type.
    `made` is an optional {lowercased name: id} cache so an import makes each new category once."""
    from app.services import product_category_service as pcats
    label = " ".join(str(name or "").split())
    if not label:
        return pcats.ensure_system(db, org_id, kind)
    if len(label) > pcats.MAX_NAME:
        raise hosp._bad(f"Keep the category name to {pcats.MAX_NAME} characters or fewer.", "category")
    key = label.lower()
    if made is not None and key in made:
        return made[key]
    try:
        hit = next((r for r in pcats._all(db, org_id) if not r.get("parent_id") and str(r["name"]).lower() == key), None)
        if not hit:
            hit = rs._rows(db.table("product_categories").insert({"org_id": org_id, "name": label, "parent_id": None, "position": 99,
                                                                  "not_for_sale": True}).execute())[0]
    except Exception:
        logger.warning("category could not be made", exc_info=True)
        return pcats.ensure_system(db, org_id, kind)
    if made is not None:
        made[key] = hit["id"]
    return hit["id"]


def make_product(db, org_id: str, name: str, kind: str, base: str, packf: dict, category_id: Optional[str] = None) -> dict:
    """The products row of a new hotel stock item (no stock yet)."""
    from app.services import catalog_service as cat
    now = rs._now()
    row = {"org_id": org_id, "title": name, "slug": cat._generate_unique_slug(db, org_id, name), "catalog_visible": False,
           "available": False, "price": None, "tags": {}, "custom_fields": {"internal_supply": True, "item_kind": kind, "unit": base, **{k: v for k, v in packf.items() if v is not None}},
           "catalog_images": [], "extra_catalog_images": [], "variants": [], "catalog_views": 0, "is_active": True,
           "status": "active", "created_at": now, "updated_at": now}
    if category_id:
        row["category_id"] = category_id
    try:
        return rs._rows(db.table("products").insert(row).execute())[0]
    except Exception:
        if "category_id" not in row:
            raise
        row.pop("category_id")          # the categories columns are not there yet: the item still works
        return rs._rows(db.table("products").insert(row).execute())[0]


def create_item(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    kind = str(body.get("kind") or "consumable")
    if kind not in KINDS:
        raise hosp._bad("Choose ingredient, drink, shop item or housekeeping supply.", "kind")
    base = str(body.get("unit") or "pcs").lower()
    if base not in BASE_UNITS:
        raise hosp._bad("Choose pieces, grams or millilitres.", "unit")
    loc = require_place(db, org_id, property_id, kind)
    name = hosp._text(body.get("name"), "name", 80, required=True)
    if any(str(r.get("title") or "").lower() == name.lower() for r in _rows_all(db, org_id)):
        raise hosp._bad("You already have an item with this name.", "name")
    start_raw = body.get("quantity")
    start = to_base(start_raw, body.get("quantity_unit") or base, base) if start_raw not in (None, "", 0, "0") else 0
    from app.services import hotel_approval_service as approval   # HOTEL-SIGNUP-1
    approval.refuse_stock(db, org_id, start)
    cost = cost_per_base(body.get("unit_cost"), body.get("cost_unit") or body.get("quantity_unit") or base, base)
    _stock_call(stock._require_on, db, org_id)
    made = make_product(db, org_id, name, kind, base, pack_fields(body), category_id=category_id_for(db, org_id, kind, body.get("category")))
    if start:
        _stock_call(stock.receive, db, org_id, user_id, {"location_id": loc, "note": f"Starting stock: {name}",
                    "lines": [{"product_id": made["id"], "variant": "", "quantity": start, **({"unit_cost": str(cost)} if cost is not None else {})}]})
    return {"product_id": made["id"], "label": name, "variant": "", "kind": kind, "unit": base, "on_hand": start,
            "on_hand_label": label_qty(start, base)}


def receive_item(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    pid = str(body.get("product_id") or "")
    prod = next((r for r in _rows_all(db, org_id) if str(r["id"]) == pid), None)
    if not prod:
        raise hosp._missing("Item")
    m = meta(prod)
    if (prod.get("custom_fields") or {}).get("token_batch"):
        loc = main_store(db, org_id, property_id)        # COINS-1: new coins go to the main store, never straight to a desk
    elif body.get("point_id"):
        loc = _own(db, org_id, property_id, body["point_id"]).get(m["kind"])
        if not loc:
            raise hosp._bad("That sales point does not keep this kind of stock itself.", "point_id")
    elif body.get("to_store"):
        loc = main_store(db, org_id, property_id)        # STOREREQ-1: deliveries arrive at the main store first
    else:
        loc = require_place(db, org_id, property_id, m["kind"])
    unit_in = body.get("unit") or m["unit"]
    from app.services import hospitality_batch_service as hb
    expiry = hb.parse_date(body.get("expiry_date"))
    if m["track_expiry"] and expiry is None:
        raise hosp._bad("Enter the expiry date of this delivery.", "expiry_date")
    if unit_in == "pack":
        if not m["pack_size"]:
            raise hosp._bad("Set this item's pack size first (Edit), or receive it in pieces, kg or litres.", "unit")
        qty = pack_to_base(body.get("quantity"), m["pack_size"])
        cost = None
        if body.get("unit_cost") not in (None, ""):
            try:
                per = (Decimal(str(body["unit_cost"]).strip().replace(",", "")) / m["pack_size"]).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            except (InvalidOperation, ValueError):
                raise hosp._bad("Enter an amount.", "unit_cost")
            if per < 0:
                raise hosp._bad("Enter an amount of 0 or more.", "unit_cost")
            cost = per
    else:
        qty = to_base(body.get("quantity"), unit_in, m["unit"])
        cost = cost_per_base(body.get("unit_cost"), body.get("cost_unit") or unit_in, m["unit"])
    note = hosp._text(body.get("note"), "note", 200)
    line = {"product_id": prod["id"], "variant": "", "quantity": qty}
    if cost is not None:
        line["unit_cost"] = str(cost)
    res = _stock_call(stock.receive, db, org_id, user_id, {"location_id": loc, "note": note or f"Received: {prod.get('title')}", "lines": [line]})
    if m["track_expiry"]:
        try:
            hb.add_batch(db, org_id, prod["id"], loc, qty, expiry, hosp._text(body.get("batch_ref"), "batch_ref", 60), cost)
        except Exception:
            logger.warning("batch record failed", exc_info=True)
    on_hand = res["lines"][0].get("on_hand")
    return {"product_id": prod["id"], "label": prod.get("title"), "on_hand": on_hand, "on_hand_label": label_qty(on_hand, m["unit"])}


# ───────────────────────────── edit, archive, restore ─────────────────────────────

def _find(db, org_id: str, product_id: Any, archived: bool = False) -> dict:
    row = next((r for r in _rows_all(db, org_id, archived) if str(r["id"]) == str(product_id)), None)
    if not row:
        raise hosp._missing("Item")
    return row


def _stock_item_ids(db, org_id: str, product_id: Any) -> list:
    return [i["id"] for i in rs._rows(db.table("stock_items").select("id").eq("org_id", org_id).eq("product_id", str(product_id)).execute())]


def _has_moves(db, org_id: str, product_id: Any) -> bool:
    ids = _stock_item_ids(db, org_id, product_id)
    if not ids:
        return False
    return bool(rs._rows(db.table("stock_moves").select("id").eq("org_id", org_id).in_("item_id", ids).limit(1).execute()))


def _menu_uses(db, org_id: str, product_id: Any) -> list:
    """Names of the menu items and prepared items whose recipe uses this item."""
    parts = rs._rows(db.table("prep_lines").select("prep_id").eq("org_id", org_id).eq("product_id", str(product_id)).execute())
    made: list = []
    if parts:
        preps = rs._rows(db.table("prep_items").select("product_id").eq("org_id", org_id).in_("id", sorted({str(p["prep_id"]) for p in parts})).execute())
        wanted = {str(p["product_id"]) for p in preps}
        made = [str(r.get("title") or "") for r in _rows_all(db, org_id) if str(r["id"]) in wanted]
    lines = rs._rows(db.table("recipe_lines").select("menu_item_id").eq("org_id", org_id).eq("product_id", str(product_id)).execute())
    ids = sorted({str(ln["menu_item_id"]) for ln in lines})
    items = rs._rows(db.table("menu_items").select("id, name").eq("org_id", org_id).in_("id", ids).execute()) if ids else []
    return sorted([str(i.get("name") or "") for i in items] + made)


def _hk_uses(db, org_id: str, product_id: Any) -> bool:
    rows = rs._rows(db.table("hospitality_settings").select("hk_default_supplies").eq("org_id", org_id).execute())
    return any(str(ln.get("product_id")) == str(product_id) for r in rows for ln in (r.get("hk_default_supplies") or []) if isinstance(ln, dict))


def _name_taken(db, org_id: str, name: str, except_id: Any = None) -> bool:
    return any(str(r.get("title") or "").lower() == name.lower() and str(r["id"]) != str(except_id) for r in _rows_all(db, org_id))


def update_item(db, org_id: str, user_id: Optional[str], product_id: Any, body: dict) -> dict:
    """Rename an item. Its type (ingredient, drink, supply) and what it is counted in can be changed only while it has never had
    stock and is in no recipe or usual-supplies list: those decide where the stock sits and how quantities are read."""
    prod = _find(db, org_id, product_id)
    m = meta(prod)
    patch_cf = dict(prod.get("custom_fields") or {})
    patch: dict = {}
    if body.get("name") is not None:
        name = hosp._text(body.get("name"), "name", 80, required=True)
        if _name_taken(db, org_id, name, prod["id"]):
            raise hosp._bad("You already have an item with this name.", "name")
        if name != prod.get("title"):
            patch["title"] = name
    new_kind = body.get("kind") or m["kind"]
    new_unit = body.get("unit") or m["unit"]
    if new_kind not in KINDS:
        raise hosp._bad("Choose ingredient, drink, shop item or housekeeping supply.", "kind")
    if new_unit not in BASE_UNITS:
        raise hosp._bad("Choose pieces, grams or millilitres.", "unit")
    if (new_kind, new_unit) != (m["kind"], m["unit"]):
        if m["prepared"]:
            raise hosp._bad("The kitchen prepares this item, so its type and unit can't change.", "kind")
        if _has_moves(db, org_id, prod["id"]):
            raise hosp._bad("This item already has stock records, so its type and unit can't change. Archive it and add it again with the right ones.", "kind")
        uses = _menu_uses(db, org_id, prod["id"])
        if uses:
            raise hosp._bad("It is in the recipe for " + ", ".join(uses[:3]) + (" and more" if len(uses) > 3 else "") + ". Take it out of the recipe first.", "kind")
        if _hk_uses(db, org_id, prod["id"]):
            raise hosp._bad("It is in the usual housekeeping supplies. Take it out in Settings first.", "kind")
        patch_cf["item_kind"], patch_cf["unit"] = new_kind, new_unit
        patch["custom_fields"] = patch_cf
        if new_kind != m["kind"]:        # follow the type, unless the hotel put it in a category of its own
            from app.services import product_category_service as pcats
            old_id = pcats.ensure_system(db, org_id, m["kind"])
            try:
                cur_cat = (rs._rows(db.table("products").select("category_id").eq("org_id", org_id).eq("id", prod["id"]).execute()) or [{}])[0].get("category_id")
            except Exception:
                cur_cat = old_id
            if not cur_cat or cur_cat == old_id:
                new_id = pcats.ensure_system(db, org_id, new_kind)
                if new_id:
                    patch["category_id"] = new_id
    pf = pack_fields(body, m)
    if pf:
        for k, v in pf.items():
            if v is None:
                patch_cf.pop(k, None)
            else:
                patch_cf[k] = v
        patch["custom_fields"] = patch_cf
    if "category" in body:                # STOCK-IMPORT-1: the item's category (blank = the built-in one for its type)
        cid = category_id_for(db, org_id, new_kind, body.get("category"))
        if cid:
            patch["category_id"], patch["subcategory_id"] = cid, None
    low_changed = False
    if "low_at" in body:                  # POS-2: warn when the stock is at or below this; blank turns the warning off
        raw = body.get("low_at")
        level = None if raw in (None, "", 0, "0") else to_base(raw, body.get("low_unit") or new_unit, new_unit)
        _stock_call(stock.update_item, db, org_id, {"product_id": prod["id"], "variant": "", "reorder_level": level}, user_id=user_id)
        low_changed = True
    if not patch:
        return {"product_id": prod["id"], "label": prod.get("title"), "kind": m["kind"], "unit": m["unit"], "changed": low_changed}
    patch["updated_at"] = rs._now()
    db.table("products").update(patch).eq("org_id", org_id).eq("id", prod["id"]).execute()
    audit.record_diff(db, org_id, user_id, prod["id"], "product.updated", prod, patch, ("title",))     # PRODUCT-HISTORY-3
    return {"product_id": prod["id"], "label": patch.get("title", prod.get("title")), "kind": new_kind, "unit": new_unit, "changed": True}


def archive_item(db, org_id: str, user_id: Optional[str], product_id: Any) -> dict:
    """Take an item out of use. It must not be in a menu recipe or the usual-supplies list. Its stock history stays; restore brings it back."""
    prod = _find(db, org_id, product_id)
    uses = _menu_uses(db, org_id, prod["id"])
    if uses:
        raise hosp._bad("It is in the recipe for " + ", ".join(uses[:3]) + (" and more" if len(uses) > 3 else "") + ". Take it out of the recipe first.", "product_id")
    if _hk_uses(db, org_id, prod["id"]):
        raise hosp._bad("It is in the usual housekeeping supplies. Take it out in Settings first.", "product_id")
    db.table("products").update({"is_active": False, "status": "archived", "updated_at": rs._now()}).eq("org_id", org_id).eq("id", prod["id"]).execute()
    audit.record(db, org_id, user_id, prod["id"], "product.archived", {"is_active": True}, {"is_active": False})   # PRODUCT-HISTORY-3
    return {"product_id": prod["id"], "label": prod.get("title"), "archived": True}


def restore_item(db, org_id: str, user_id: Optional[str], product_id: Any) -> dict:
    prod = _find(db, org_id, product_id, archived=True)
    if _name_taken(db, org_id, str(prod.get("title") or "")):
        raise hosp._bad("You already have an item with this name. Rename one of them first.", "name")
    db.table("products").update({"is_active": True, "status": "active", "updated_at": rs._now()}).eq("org_id", org_id).eq("id", prod["id"]).execute()
    audit.record(db, org_id, user_id, prod["id"], "product.restored", {"is_active": False}, {"is_active": True})   # PRODUCT-HISTORY-3
    return {"product_id": prod["id"], "label": prod.get("title"), "archived": False}
