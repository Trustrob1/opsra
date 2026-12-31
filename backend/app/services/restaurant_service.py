"""
backend/app/services/restaurant_service.py
HOSP-6a - Restaurant & Bar set-up: tables, the menu and each dish's recipe. (Orders, the kitchen screen and paying are HOSP-6b.)

A menu item is sold from one outlet (restaurant, bar or room service). Its recipe lists the stock items one portion uses,
in the smallest unit (g, ml, pieces); a bottled drink is simply a recipe of one piece. The menu shows how many portions the
stock allows, so a dish whose ingredient has run out can be greyed out with the reason. Prices are kobo, like rooms.
"""
from __future__ import annotations

import logging
import secrets
from typing import Any, Optional

from app.services import hospitality_media_service as media
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import reservation_service as rs
from app.services import sales_points_service as sp

logger = logging.getLogger(__name__)

OUTLETS = ("restaurant", "bar", "room_service", "games")   # GAMES-1: games have nothing to prepare; only a game coin (COINS-1) takes stock
OUTLET_KIND_PLACE = {"restaurant": "ingredient", "room_service": "ingredient", "bar": "drink"}
LOW_PORTIONS = 5
MAX_PRICE = 1_000_000_000
MAX_MENU = 500


# ---------------------------------------------------------------- tables
def list_tables(db, org_id: str, property_id: Any, include_inactive: bool = False) -> list:
    prop = hosp._property(db, org_id, property_id)
    rows = rs._rows(db.table("dining_tables").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    rows = [r for r in rows if include_inactive or r.get("is_active", True)]
    names = {x["id"]: x["name"] for x in list_sections(db, org_id, property_id, include_inactive=True)}
    rows = [{**{k: v for k, v in r.items() if k != "order_token"}, "section_name": names.get(r.get("section_id")) or r.get("area")} for r in rows]   # the table QR token is a secret
    rows.sort(key=lambda r: (str(r.get("section_name") or "").lower(), str(r.get("name") or "").lower()))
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
    _table_section(db, org_id, str(prop["id"]), body, f)
    _table_name_free(db, org_id, str(prop["id"]), f["name"])
    row = {"org_id": org_id, "property_id": str(prop["id"]), "is_active": True, "created_at": rs._now(), **f}
    return rs._rows(db.table("dining_tables").insert(row).execute())[0]


def update_table(db, org_id: str, table_id: Any, body: dict) -> dict:
    rows = rs._rows(db.table("dining_tables").select("*").eq("org_id", org_id).eq("id", str(table_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Table")
    f = _table_fields(body, True)
    _table_section(db, org_id, rows[0]["property_id"], body, f)
    if "name" in f:
        _table_name_free(db, org_id, rows[0]["property_id"], f["name"], rows[0]["id"])
    if f:
        db.table("dining_tables").update(f).eq("org_id", org_id).eq("id", rows[0]["id"]).execute()
    return {**rows[0], **f}


# ---------------------------------------------------------------- sections (lounge, rooftop, poolside...)
MAX_SECTIONS = 20


def list_sections(db, org_id: str, property_id: Any, include_inactive: bool = False) -> list:
    """The hotel's selling sections. Empty (never an error) if the feature is not set up yet."""
    prop = hosp._property(db, org_id, property_id)
    try:
        rows = rs._rows(db.table("hotel_sections").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    except Exception:
        logger.warning("sections list failed", exc_info=True)
        return []
    rows = [r for r in rows if include_inactive or r.get("is_active", True)]
    rows.sort(key=lambda r: (int(r.get("position") or 0), str(r.get("name") or "").lower()))
    return [{"id": r["id"], "property_id": r["property_id"], "name": r["name"], "position": int(r.get("position") or 0),
             "is_active": r.get("is_active", True)} for r in rows]


def get_section(db, org_id: str, property_id: Any, section_id: Any) -> dict:
    rows = rs._rows(db.table("hotel_sections").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).eq("id", str(section_id)).limit(1).execute())
    if not rows or rows[0].get("is_active") is False:
        raise hosp._missing("Section")
    return rows[0]


def _section_name_free(db, org_id: str, property_id: str, name: str, skip: Optional[str] = None) -> None:
    for r in rs._rows(db.table("hotel_sections").select("id, name").eq("org_id", org_id).eq("property_id", property_id).execute()):
        if str(r["name"]).lower() == name.lower() and r["id"] != skip:
            raise hosp._bad("You already have a section with this name.", "name")


def create_section(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    name = hosp._text(body.get("name"), "name", 40, required=True)
    _section_name_free(db, org_id, str(prop["id"]), name)
    existing = list_sections(db, org_id, prop["id"], include_inactive=True)
    if len(existing) >= MAX_SECTIONS:
        raise hosp._bad(f"That is the most sections one property can have ({MAX_SECTIONS}).", "name")
    row = {"org_id": org_id, "property_id": str(prop["id"]), "name": name, "position": max([s["position"] for s in existing], default=0) + 1,
           "is_active": True, "created_at": rs._now(), **sp.clean(db, org_id, prop["id"], body)}
    made = rs._rows(db.table("hotel_sections").insert(row).execute())[0]
    return {"id": made["id"], "property_id": made["property_id"], "name": name, "position": row["position"], "is_active": True}


def update_section(db, org_id: str, section_id: Any, body: dict) -> dict:
    rows = rs._rows(db.table("hotel_sections").select("*").eq("org_id", org_id).eq("id", str(section_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Section")
    f: dict = {}
    if body.get("name") is not None:
        f["name"] = hosp._text(body.get("name"), "name", 40, required=True)
        _section_name_free(db, org_id, rows[0]["property_id"], f["name"], rows[0]["id"])
    if body.get("is_active") is not None:
        f["is_active"] = bool(body["is_active"])
    if body.get("position") is not None:
        f["position"] = hosp._int(body["position"], "position", 0, 1000)
    f.update(sp.clean(db, org_id, rows[0]["property_id"], body, rows[0]))
    if f:
        db.table("hotel_sections").update(f).eq("org_id", org_id).eq("id", rows[0]["id"]).execute()
        if "name" in f:       # tables show the section's name
            db.table("dining_tables").update({"area": f["name"]}).eq("org_id", org_id).eq("section_id", rows[0]["id"]).execute()
    r = {**rows[0], **f}
    return {"id": r["id"], "property_id": r["property_id"], "name": r["name"], "position": int(r.get("position") or 0), "is_active": r.get("is_active", True)}


def _table_section(db, org_id: str, property_id: str, body: dict, f: dict) -> None:
    """A table's section: checked against the property; the table's area text follows the section's name."""
    if "section_id" not in body:
        return
    if body["section_id"] in (None, ""):
        f["section_id"] = None
        return
    sec = get_section(db, org_id, property_id, body["section_id"])
    f["section_id"] = sec["id"]
    f["area"] = sec["name"]


def _prices(db, org_id: str, menu_ids: list) -> dict:
    """{menu_item_id: {section_id: {price_kobo, not_sold}}}. Empty (never an error) if the feature is not set up yet."""
    if not menu_ids:
        return {}
    try:
        rows = rs._rows(db.table("menu_section_prices").select("*").eq("org_id", org_id).in_("menu_item_id", menu_ids).execute())
    except Exception:
        logger.warning("section prices failed", exc_info=True)
        return {}
    out: dict = {}
    for r in rows:
        out.setdefault(str(r["menu_item_id"]), {})[str(r["section_id"])] = {
            "price_kobo": None if r.get("price_kobo") is None else int(r["price_kobo"]), "not_sold": bool(r.get("not_sold"))}
    return out


def price_in(db, org_id: str, item: dict, section_id: Any) -> tuple:
    """(price in kobo, sold here?) for one menu item row in a section; no section = the normal price."""
    base = int(item.get("price_kobo") or 0)
    if not section_id:
        return base, True
    o = _prices(db, org_id, [str(item["id"])]).get(str(item["id"]), {}).get(str(section_id))
    if not o:
        return base, True
    if o["not_sold"]:
        return base, False
    return (base if o["price_kobo"] is None else o["price_kobo"]), True


def set_section_prices(db, org_id: str, item_id: Any, prices: Any) -> dict:
    """Set the price (or 'not sold here') of one menu item in some sections. A section with no price and not 'not sold' goes back to the normal price."""
    rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("id", str(item_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Menu item")
    if not isinstance(prices, list) or len(prices) > MAX_SECTIONS:
        raise hosp._bad("Send the prices for up to %d sections." % MAX_SECTIONS, "prices")
    seen = set()
    for p in prices:
        sec = get_section(db, org_id, rows[0]["property_id"], p.get("section_id"))
        if sec["id"] in seen:
            raise hosp._bad("A section is listed twice.", "prices")
        seen.add(sec["id"])
        price = None if p.get("price_kobo") in (None, "") else hosp._int(p["price_kobo"], "price_kobo", 0, MAX_PRICE)
        not_sold = bool(p.get("not_sold"))
        db.table("menu_section_prices").delete().eq("org_id", org_id).eq("menu_item_id", rows[0]["id"]).eq("section_id", sec["id"]).execute()
        if price is not None or not_sold:
            db.table("menu_section_prices").insert({"org_id": org_id, "menu_item_id": rows[0]["id"], "section_id": sec["id"],
                                                    "price_kobo": None if not_sold else price, "not_sold": not_sold}).execute()
    return get_item(db, org_id, rows[0]["id"])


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
            raise hosp._bad("Choose restaurant, bar, room service or games.", "outlet")
        out["outlet"] = body["outlet"]
    if body.get("price_kobo") is not None:
        out["price_kobo"] = hosp._int(body["price_kobo"], "price_kobo", 0, MAX_PRICE)
    if body.get("is_active") is not None:
        out["is_active"] = bool(body["is_active"])
    if body.get("needs_prep") is not None:                          # PREP-3: false = bottled or canned, nothing to make
        out["needs_prep"] = bool(body["needs_prep"])
    return out


def _auto_needs_prep(db, org_id: str, lines: list) -> bool:
    """Starting value when nobody chose: a drink counted in pieces (a bottle, a can) needs nothing made; everything else does."""
    if not lines:
        return True
    items = {str(r["id"]): hs.meta(r) for r in hs._rows_all(db, org_id)}
    return not all((items.get(str(l["product_id"])) or {}).get("kind") in ("drink", "shop") and (items.get(str(l["product_id"])) or {}).get("unit") == "pcs" for l in lines)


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
    if f["outlet"] == "games":                                     # GAMES-1: the category is what puts them under "Games" on the order screen
        f.update(category="Games", needs_prep=False)
        lines = []
    now = rs._now()
    f.setdefault("needs_prep", _auto_needs_prep(db, org_id, lines))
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
    was_game = rows[0].get("outlet") == "games"
    if f.get("outlet") and (f["outlet"] == "games") != was_game:
        raise hosp._bad("A game can't be turned into a menu item, or the other way round. Add a new one.", "outlet")
    if was_game:
        f.pop("category", None)
        f.pop("needs_prep", None)
        lines = None
    if f:
        db.table("menu_items").update({**f, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", rows[0]["id"]).execute()
    if lines is not None:
        _save_lines(db, org_id, rows[0]["id"], lines)
    return get_item(db, org_id, rows[0]["id"])


def set_item_photo(db, org_id: str, item_id: Any, data: bytes) -> dict:
    """One photo per dish: re-drawn and stored in the public catalog bucket under a random name. A new photo replaces the old one."""
    rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("id", str(item_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Menu item")
    out = media.clean_photo(data)
    path = f"menu-photos/{secrets.token_hex(12)}.jpg"
    try:
        url = media._put(db, path, out)
    except Exception:
        logger.error("menu photo: upload failed org=%s", org_id, exc_info=True)
        raise hosp.HospError("UPLOAD_FAILED", "Could not save the photo. Please try again.", 503, "file")
    if not url.lower().startswith("https://"):
        raise hosp.HospError("UPLOAD_FAILED", "Could not save the photo. Please try again.", 503, "file")
    db.table("menu_items").update({"photo_url": url, "photo_path": path, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", rows[0]["id"]).execute()
    media._remove(db, rows[0].get("photo_path"))
    return get_item(db, org_id, rows[0]["id"])


def clear_item_photo(db, org_id: str, item_id: Any) -> dict:
    rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("id", str(item_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Menu item")
    db.table("menu_items").update({"photo_url": None, "photo_path": None, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", rows[0]["id"]).execute()
    media._remove(db, rows[0].get("photo_path"))
    return get_item(db, org_id, rows[0]["id"])


def _costing(db, org_id: str, lines: list) -> dict:
    """What each ingredient costs, and which of them the kitchen prepares itself. Managers only."""
    from app.services import kitchen_service as ks
    return {"unit": ks.unit_costs(db, org_id, sorted({str(l["product_id"]) for l in lines})),
            "prepared": {str(p["product_id"]) for p in ks.prep_rows(db, org_id)}}


def _add_costs(view: dict, costing: dict) -> dict:
    total, missing = 0, []
    for line in view["recipe"]:
        pid = line["product_id"]
        line["prepared"] = pid in costing["prepared"]
        if line["prepared"] and line["unit"] == "pcs":
            line["quantity_label"] = f"{line['quantity']} portion{'' if line['quantity'] == 1 else 's'}"
        each = costing["unit"].get(pid)
        line["cost"] = None if each is None else round(float(each * line["quantity"]), 2)
        if each is None:
            missing.append(line["label"])
        else:
            total += each * line["quantity"]
    view["food_cost_kobo"] = int(round(total * 100)) if view["recipe"] and not missing else None
    view["cost_missing"] = missing
    return view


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
            "price_kobo": int(row.get("price_kobo") or 0), "is_active": row.get("is_active", True), "photo": row.get("photo_url"), "recipe": rec,
            "needs_prep": row.get("needs_prep") is not False,
            "portions": portions, "stock_status": status, "limited_by": short if status in ("out", "low") else None}


def _mark_coin(view: dict, lines: list, coins: dict) -> None:
    hit = next((str(l["product_id"]) for l in lines if str(l["product_id"]) in coins), None)
    if not hit:
        view["coin"] = None
        return
    batch, every, free = coins[hit]
    view["coin"] = {"product_id": hit, "batch": batch, **({"free_every": every, "free_count": free} if every else {})}


def _context(db, org_id: str, property_id: str, menu_ids: list, point: Optional[dict] = None, shop: Optional[set] = None,
             coins: Optional[dict] = None) -> tuple:
    lines = rs._rows(db.table("recipe_lines").select("*").eq("org_id", org_id).in_("menu_item_id", menu_ids).execute()) if menu_ids else []
    all_items = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    names = {k: v.get("title") for k, v in all_items.items()}
    if shop is not None:             # QUICK-1: the caller wants to know which stock items are shop goods
        shop.update(k for k, v in all_items.items() if hs.meta(v)["kind"] == "shop")
    if coins is not None:            # COINS-1: stock items that are game coins, with how many a desk holds
        from app.services import coin_service
        coins.update({k: (int(v["custom_fields"]["token_batch"]), *coin_service.offer_of(v))
                      for k, v in all_items.items() if (v.get("custom_fields") or {}).get("token_batch")})
    units = {k: hs.meta(v)["unit"] for k, v in all_items.items()}
    s = hosp.get_settings(db, org_id, property_id)

    def levels(kind: str, loc: Any) -> dict:
        pids = [k for k, v in all_items.items() if hs.meta(v)["kind"] == kind]
        if not loc or not pids:
            return {}
        got = hs.available_map(db, org_id, loc, pids)
        return {k: got.get(k, 0) for k in pids}

    avail: dict = {}
    for kind in hs.KINDS:
        avail.update(levels(kind, s.get(hs.KIND_SETTING[kind])))
    own = sp.station_places(point)       # a bar item uses the point's own drinks; a food item its own ingredients
    by_outlet = {outlet: dict(avail) for outlet in OUTLETS}
    for outlet in OUTLETS:
        kind = "drink" if outlet == "bar" else "ingredient"
        for k in (kind, "shop"):          # SHOP-1: shop goods can be on any outlet's menu
            if k in own:
                by_outlet[outlet].update(levels(k, own[k]))
    return lines, names, units, by_outlet


def list_menu(db, org_id: str, property_id: Any, include_inactive: bool = False, section_id: Any = None, with_cost: bool = False) -> list:
    """The menu. With a section, prices are that section's and items not sold there are left out."""
    prop = hosp._property(db, org_id, property_id)
    rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    rows = [r for r in rows if include_inactive or r.get("is_active", True)]
    point = get_section(db, org_id, prop["id"], section_id) if section_id else None
    shop: set = set()
    coins: dict = {}
    lines, names, units, avail = _context(db, org_id, str(prop["id"]), [r["id"] for r in rows], point, shop, coins)
    prices = _prices(db, org_id, [r["id"] for r in rows])
    costing = _costing(db, org_id, lines) if with_cost else None
    out = []
    for r in rows:
        mine = [l for l in lines if l["menu_item_id"] == r["id"]]
        v = _shape(r, mine, names, units, avail[r["outlet"]])
        v["is_shop"] = r["outlet"] != "games" and bool(mine) and all(str(l["product_id"]) in shop for l in mine)
        _mark_coin(v, mine, coins)
        if costing:
            _add_costs(v, costing)
        v["section_prices"] = prices.get(str(r["id"]), {})
        if section_id:
            o = v["section_prices"].get(str(section_id))
            if o and o["not_sold"]:
                continue
            if o and o["price_kobo"] is not None:
                v["price_kobo"] = o["price_kobo"]
        out.append(v)
    out.sort(key=lambda r: (OUTLETS.index(r["outlet"]), str(r["category"] or "").lower(), str(r["name"]).lower()))
    return out


def get_item(db, org_id: str, item_id: Any, point: Optional[dict] = None) -> dict:
    rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("id", str(item_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Menu item")
    coins: dict = {}
    lines, names, units, avail = _context(db, org_id, rows[0]["property_id"], [rows[0]["id"]], point, None, coins)
    out = _shape(rows[0], lines, names, units, avail[rows[0]["outlet"]])
    _mark_coin(out, lines, coins)
    out["section_prices"] = _prices(db, org_id, [rows[0]["id"]]).get(str(rows[0]["id"]), {})
    return out
