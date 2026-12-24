"""
backend/app/services/hospitality_stock_levels_service.py
STOCK-IMPORT-1 - low-stock levels by group.

One "warn me at or below" number can be set for a whole kind (all bar drinks) or a whole category (Beer), once per counting
unit (pieces, grams, ml), because 5 pieces and 5 grams are not the same thing. Order, most specific first:
    the item's own number  ->  its sub-category  ->  its category  ->  its kind (ingredient, drink, room supply).
Nothing is set until a manager sets it, so a hotel that never uses this sees no change. Changing a group never touches an
item that has its own number. Levels are whole numbers in the smallest unit (g, ml, pcs), like stock itself.
"""
from __future__ import annotations

import logging
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import product_category_service as pcats
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

KIND_NAME = {"ingredient": "All kitchen ingredients", "drink": "All bar drinks", "shop": "All shop items", "consumable": "All room supplies"}
SYSTEM_KIND = {"ingredients": "ingredient", "drinks": "drink", "shop_items": "shop", "housekeeping": "consumable"}
MAX_BULK = 300


def load(db, org_id: str) -> dict:
    """{(scope, key, unit): level}. Empty (never an error) if the table is not in the database yet."""
    try:
        rows = rs._rows(db.table("stock_group_levels").select("scope, scope_key, unit, level").eq("org_id", org_id).execute())
    except Exception:
        logger.warning("group levels are not readable yet; run migration 2027_01_27_stock_levels_import_1.sql", exc_info=True)
        return {}
    return {(r["scope"], str(r["scope_key"]), r["unit"]): int(r["level"]) for r in rows if r.get("level")}


def pick(levels: dict, kind: str, unit: str, category_id: Any = None, subcategory_id: Any = None):
    """(level, 'category' | 'kind' | None, scope key). The sub-category beats the category, which beats the kind."""
    for key in (subcategory_id, category_id):
        if key and ("category", str(key), unit) in levels:
            return levels[("category", str(key), unit)], "category", str(key)
    if ("kind", kind, unit) in levels:
        return levels[("kind", kind, unit)], "kind", kind
    return None, None, None


def _clean_level(value: Any, unit: str, level_unit: Any) -> Optional[int]:
    """The number typed (in kg, L or pieces) -> the smallest unit. Blank or 0 = no level."""
    if value in (None, "", 0, "0"):
        return None
    return hs.to_base(value, level_unit or unit, unit, "level")


def set_level(db, org_id: str, body: dict) -> dict:
    scope = str(body.get("scope") or "")
    key = str(body.get("key") or "")
    unit = str(body.get("unit") or "")
    if unit not in hs.BASE_UNITS:
        raise hosp._bad("Choose pieces, grams or millilitres.", "unit")
    if scope == "kind":
        if key not in hs.KINDS:
            raise hosp._bad("Choose ingredients, bar drinks, shop items or room supplies.", "key")
    elif scope == "category":
        cats = pcats.lookup(db, org_id)
        if key not in cats:
            raise hosp._missing("Category")
        sys_key = next((r.get("system_key") for r in pcats._all(db, org_id) if r["id"] == key), None)
        if sys_key in SYSTEM_KIND:                      # the built-in category of a kind is the kind itself
            scope, key = "kind", SYSTEM_KIND[sys_key]
    else:
        raise hosp._bad("Choose a kind or a category.", "scope")
    level = _clean_level(body.get("level"), unit, body.get("level_unit"))
    try:
        have = rs._rows(db.table("stock_group_levels").select("id").eq("org_id", org_id).eq("scope", scope)
                        .eq("scope_key", key).eq("unit", unit).execute())
        if level is None:
            for r in have:
                db.table("stock_group_levels").delete().eq("org_id", org_id).eq("id", r["id"]).execute()
        elif have:
            db.table("stock_group_levels").update({"level": level, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", have[0]["id"]).execute()
        else:
            db.table("stock_group_levels").insert({"org_id": org_id, "scope": scope, "scope_key": key, "unit": unit, "level": level}).execute()
    except hosp.HospError:
        raise
    except Exception:
        logger.error("group level save failed", exc_info=True)
        raise hosp.HospError("NOT_SET_UP", "Run the latest database update first, then try again.", 409)
    return {"scope": scope, "key": key, "unit": unit, "level": level}


def _links(db, org_id: str) -> dict:
    return pcats.product_links(db, org_id)


def panel(db, org_id: str, property_id: Any) -> dict:
    """Everything the Low-stock levels screen shows: each kind and each category holding hotel stock, per counting unit."""
    levels = load(db, org_id)
    rows = hs._rows_all(db, org_id)
    own = {str(i["product_id"]): i.get("reorder_level") for i in hs._stock_rows(db, org_id, "product_id, variant, reorder_level", [r["id"] for r in rows]) if not i.get("variant")}
    links = _links(db, org_id)
    cats = pcats.lookup(db, org_id)
    sys_ids = {r["id"] for r in pcats._all(db, org_id) if r.get("system_key")} if cats else set()
    kinds: dict = {}
    by_cat: dict = {}
    for r in rows:
        m = hs.meta(r)
        pid = str(r["id"])
        has_own = own.get(pid) is not None
        slot = kinds.setdefault(m["kind"], {}).setdefault(m["unit"], {"items": 0, "own": 0})
        slot["items"] += 1
        slot["own"] += int(has_own)
        c, s = links.get(r["id"]) or (None, None)
        for cid in {x for x in (c, s) if x and x not in sys_ids}:
            e = by_cat.setdefault(str(cid), {"kind": m["kind"], "units": {}})
            u = e["units"].setdefault(m["unit"], {"items": 0, "own": 0})
            u["items"] += 1
            u["own"] += int(has_own)
    out_kinds = []
    for kind in hs.KINDS:
        units = kinds.get(kind, {})
        out_kinds.append({"key": kind, "label": KIND_NAME[kind], "groups": [
            {"unit": u, "level": levels.get(("kind", kind, u)), "items": v["items"], "own": v["own"]} for u, v in sorted(units.items())]})
    out_cats = []
    for cid, e in by_cat.items():
        info = cats.get(cid) or {}
        parent = cats.get(info.get("parent_id")) if info.get("parent_id") else None
        groups = []
        for u, v in sorted(e["units"].items()):
            own_lv = levels.get(("category", cid, u))
            eff, src, _k = pick(levels, e["kind"], u, cid if not info.get("parent_id") else info.get("parent_id"), cid if info.get("parent_id") else None)
            groups.append({"unit": u, "level": own_lv, "effective": eff, "from": src, "items": v["items"], "own": v["own"]})
        out_cats.append({"id": cid, "name": info.get("name") or "Category", "parent": (parent or {}).get("name"), "kind": e["kind"], "groups": groups})
    out_cats.sort(key=lambda c: (c["kind"], c["name"].lower()))
    return {"kinds": out_kinds, "categories": out_cats}


def set_items_low(db, org_id: str, user_id: Optional[str], body: dict) -> dict:
    """One number for several chosen items, or (blank) back to their group's number. The items must be counted the same way."""
    ids = [str(x) for x in (body.get("product_ids") or [])]
    if not ids or len(ids) > MAX_BULK:
        raise hosp._bad(f"Choose between 1 and {MAX_BULK} items.", "product_ids")
    mine = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    chosen = [mine[i] for i in ids if i in mine]
    if len(chosen) != len(set(ids)):
        raise hosp._missing("Item")
    units = {hs.meta(r)["unit"] for r in chosen}
    raw = body.get("level")
    if raw in (None, "", 0, "0"):
        level, unit = None, None
    else:
        if len(units) != 1:
            raise hosp._bad("These items are counted differently (pieces, weight or volume). Choose items counted the same way.", "product_ids")
        unit = next(iter(units))
        level = hs.to_base(raw, body.get("level_unit") or unit, unit, "level")
    for r in chosen:
        hs._stock_call(stock.update_item, db, org_id, {"product_id": r["id"], "variant": "", "reorder_level": level}, user_id=user_id)
    return {"changed": len(chosen), "level": level, "unit": unit}
