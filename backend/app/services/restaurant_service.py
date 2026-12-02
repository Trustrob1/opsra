"""
backend/app/services/restaurant_service.py
HOSP-6a - Restaurant & Bar set-up: tables, the menu and each dish's recipe. (Orders, the kitchen screen and paying are HOSP-6b.)

A menu item is sold from one outlet (restaurant, bar or room service). Its recipe lists the stock items one portion uses,
in the smallest unit (g, ml, pieces); a bottled drink is simply a recipe of one piece. The menu shows how many portions the
stock allows, so a dish whose ingredient has run out can be greyed out with the reason. Prices are kobo, like rooms.
"""
from __future__ import annotations

import logging
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

OUTLETS = ("restaurant", "bar", "room_service")
OUTLET_KIND_PLACE = {"restaurant": "ingredient", "room_service": "ingredient", "bar": "drink"}
LOW_PORTIONS = 5
MAX_PRICE = 1_000_000_000
MAX_MENU = 500


# ---------------------------------------------------------------- tables
def list_tables(db, org_id: str, property_id: Any, include_inactive: bool = False) -> list:
    prop = hosp._property(db, org_id, property_id)
    rows = rs._rows(db.table("dining_tables").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    rows = [r for r in rows if include_inactive or r.get("is_active", True)]
    rows.sort(key=lambda r: (str(r.get("area") or "").lower(), str(r.get("name") or "").lower()))
    return rows


def _table_fields(body: dict, partial: bool) -> dict:
    out = {}
    if not partial or body.get("name") is not None:
        out["name"] = hosp._text(body.get("name"), "name", 40, required=True)
    if "area" in body:
        out["area"] = hosp._text(body.get("area"), "area", 40)
    if "seats" in body:
        out["seats"] = None if body["seats"] in (None, "") else hosp._int(body["seats"], "seats", 1, 100)
    if body.get("is_active") is not None:
        out["is_active"] = bool(body["is_active"])
    return out


def _table_name_free(db, org_id: str, property_id: str, name: str, skip: Optional[str] = None) -> None:
    for r in rs._rows(db.table("dining_tables").select("id, name").eq("org_id", org_id).eq("property_id", property_id).execute()):
        if str(r["name"]).lower() == name.lower() and r["id"] != skip:
            raise hosp._bad("You already have a table with this name.", "name")


def create_table(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    f = _table_fields(body, False)
    _table_name_free(db, org_id, str(prop["id"]), f["name"])
    row = {"org_id": org_id, "property_id": str(prop["id"]), "is_active": True, "created_at": rs._now(), **f}
    return rs._rows(db.table("dining_tables").insert(row).execute())[0]


def update_table(db, org_id: str, table_id: Any, body: dict) -> dict:
    rows = rs._rows(db.table("dining_tables").select("*").eq("org_id", org_id).eq("id", str(table_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Table")
    f = _table_fields(body, True)
    if "name" in f:
        _table_name_free(db, org_id, rows[0]["property_id"], f["name"], rows[0]["id"])
    if f:
        db.table("dining_tables").update(f).eq("org_id", org_id).eq("id", rows[0]["id"]).execute()
    return {**rows[0], **f}


# ---------------------------------------------------------------- menu and recipes
def _clean_lines(db, org_id: str, lines: Any) -> list:
    """[{product_id, quantity, unit}] -> [{product_id, quantity(base int)}], every product checked to be a hotel stock item."""
    if lines is None:
        return []
    if not isinstance(lines, list) or len(lines) > 30:
        raise hosp._bad("A recipe can have up to 30 ingredients.", "recipe")
    items = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    out, seen = [], set()
    for n, ln in enumerate(lines):
        pid = str((ln or {}).get("product_id") or "")
        it = items.get(pid)
        if not it:
            raise hosp._bad(f"Ingredient {n + 1} was not found in your stock items.", "recipe")
        if pid in seen:
            raise hosp._bad(f"{it.get('title')} is in the recipe twice. Put it on one line.", "recipe")
        seen.add(pid)
        base = hs.meta(it)["unit"]
        out.append({"product_id": pid, "quantity": hs.to_base(ln.get("quantity"), ln.get("unit") or base, base, "recipe")})
    return out


def _fields(body: dict, partial: bool) -> dict:
    out = {}
    if not partial or body.get("name") is not None:
        out["name"] = hosp._text(body.get("name"), "name", 80, required=True)
    if "category" in body:
        out["category"] = hosp._text(body.get("category"), "category", 40)
    if body.get("outlet") is not None:
        if body["outlet"] not in OUTLETS:
            raise hosp._bad("Choose restaurant, bar or room service.", "outlet")
        out["outlet"] = body["outlet"]
    if body.get("price_kobo") is not None:
        out["price_kobo"] = hosp._int(body["price_kobo"], "price_kobo", 0, MAX_PRICE)
    if body.get("is_active") is not None:
        out["is_active"] = bool(body["is_active"])
    return out


def _save_lines(db, org_id: str, menu_item_id: str, lines: list) -> None:
    db.table("recipe_lines").delete().eq("org_id", org_id).eq("menu_item_id", menu_item_id).execute()
    if lines:
        db.table("recipe_lines").insert([{"org_id": org_id, "menu_item_id": menu_item_id, **l} for l in lines]).execute()


def create_item(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    f = _fields(body, False)
    f.setdefault("outlet", "restaurant")
    existing = rs._rows(db.table("menu_items").select("id").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    if len(existing) >= MAX_MENU:
        raise hosp._bad("That is the most menu items one property can have.", "name")
    lines = _clean_lines(db, org_id, body.get("recipe"))
    now = rs._now()
    row = {"org_id": org_id, "property_id": str(prop["id"]), "price_kobo": 0, "is_active": True, "created_at": now, "updated_at": now, **f}
    made = rs._rows(db.table("menu_items").insert(row).execute())[0]
    _save_lines(db, org_id, made["id"], lines)
    return get_item(db, org_id, made["id"])


def update_item(db, org_id: str, item_id: Any, body: dict) -> dict:
    rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("id", str(item_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Menu item")
    f = _fields(body, True)
    lines = _clean_lines(db, org_id, body["recipe"]) if "recipe" in body else None
    if f:
        db.table("menu_items").update({**f, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", rows[0]["id"]).execute()
    if lines is not None:
        _save_lines(db, org_id, rows[0]["id"], lines)
    return get_item(db, org_id, rows[0]["id"])


def _shape(row: dict, lines: list, names: dict, units: dict, avail: dict) -> dict:
    rec, portions = [], None
    for l in lines:
        pid = str(l["product_id"])
        base = units.get(pid, "pcs")
        rec.append({"product_id": pid, "label": names.get(pid, "Item"), "quantity": l["quantity"], "unit": base,
                    "quantity_label": f"{hs.label_qty(l['quantity'], base)}{' pcs' if base == 'pcs' else ''}"})
        have = avail.get(pid)
        if have is not None:
            n = have // l["quantity"]
            portions = n if portions is None else min(portions, n)
        else:
            portions = portions if portions is not None else None
    short = None
    if portions is not None:
        for l in lines:
            have = avail.get(str(l["product_id"]))
            if have is not None and have // l["quantity"] == portions:
                short = names.get(str(l["product_id"]))
                break
    status = "untracked" if not lines or portions is None else "out" if portions <= 0 else "low" if portions <= LOW_PORTIONS else "ok"
    return {"id": row["id"], "property_id": row["property_id"], "name": row["name"], "category": row.get("category"), "outlet": row["outlet"],
            "price_kobo": int(row.get("price_kobo") or 0), "is_active": row.get("is_active", True), "recipe": rec,
            "portions": portions, "stock_status": status, "limited_by": short if status in ("out", "low") else None}


def _context(db, org_id: str, property_id: str, menu_ids: list) -> tuple:
    lines = rs._rows(db.table("recipe_lines").select("*").eq("org_id", org_id).in_("menu_item_id", menu_ids).execute()) if menu_ids else []
    all_items = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    names = {k: v.get("title") for k, v in all_items.items()}
    units = {k: hs.meta(v)["unit"] for k, v in all_items.items()}
    s = hosp.get_settings(db, org_id, property_id)
    avail: dict = {}
    for kind in hs.KINDS:
        loc = s.get(hs.KIND_SETTING[kind])
        pids = [k for k, v in all_items.items() if hs.meta(v)["kind"] == kind]
        if loc and pids:
            avail.update(hs.available_map(db, org_id, loc, pids))
            for k in pids:
                avail.setdefault(k, 0)
    return lines, names, units, avail


def list_menu(db, org_id: str, property_id: Any, include_inactive: bool = False) -> list:
    prop = hosp._property(db, org_id, property_id)
    rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    rows = [r for r in rows if include_inactive or r.get("is_active", True)]
    lines, names, units, avail = _context(db, org_id, str(prop["id"]), [r["id"] for r in rows])
    out = [_shape(r, [l for l in lines if l["menu_item_id"] == r["id"]], names, units, avail) for r in rows]
    out.sort(key=lambda r: (OUTLETS.index(r["outlet"]), str(r["category"] or "").lower(), str(r["name"]).lower()))
    return out


def get_item(db, org_id: str, item_id: Any) -> dict:
    rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("id", str(item_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Menu item")
    lines, names, units, avail = _context(db, org_id, rows[0]["property_id"], [rows[0]["id"]])
    return _shape(rows[0], lines, names, units, avail)
