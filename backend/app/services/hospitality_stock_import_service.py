"""
backend/app/services/hospitality_stock_import_service.py
STOCK-IMPORT-1 - add many hotel stock items at once from a spreadsheet (.xlsx or .csv).

One sheet, one row per item, a Type column says what it is: Ingredient (kitchen), Drink (bar), Room supply (housekeeping),
Dish (a menu item made from ingredients) or Shop item (goods you resell that are not drinks, like cigarettes or toothpaste).
STOCK-IMPORT-4: "Download my current items" gives the same columns with an ID on each row. A row with an ID edits that item (name, cost,
pack, low-stock level, category, sell price, sell at, a dish's ingredients): a blank cell means "leave as it is", and the stock quantity is never
changed by an edit row. A row without an ID is a new item, as before.
STOCK-IMPORT-2: a Sell price on an Ingredient or Drink counted in pieces also puts it on the menu (one piece per sale); a Dish row
lists its ingredients and quantities. Menu items go to Restaurant, Bar or Room service ("Sell at"); there is no separate shop outlet.

Three steps, so nothing is saved by surprise:
  read_file   the file -> plain rows (nothing is checked, nothing saved)
  check       the rows -> for each one OK / Check / Fix, a plain sentence of what will happen. Writes nothing.
  commit      checks again, then creates the new items and saves their opening stock (one "Starting stock" entry per place),
              adds stock to items that already exist, and skips every row that needs a fix. Safe to run twice: the same name
              is never made twice.
Quantities are whole numbers in the smallest unit like the rest of hotel stock; people type kg or L (decimals ok) and it is converted.
"""
from __future__ import annotations

import difflib
import io
import logging
import re
from decimal import Decimal, InvalidOperation
from typing import Any, Optional

from app.services import catalog_import_service as filelib
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

MAX_ROWS = 500
CHUNK = 100                      # rows saved per request, so one request never runs long

HEADERS = ["Type", "Name", "Counted in", "Opening quantity", "Cost each", "Pack name", "Pack size", "Low-stock level", "Category",
           "Sell price", "Sell at", "Ingredients"]
EXAMPLES = [
    ["Ingredient", "EXAMPLE Rice, long grain", "kg", "120", "1450", "", "", "20", "Grains", "", "", ""],
    ["Drink", "EXAMPLE Star beer 60cl", "pcs", "240", "850", "crate", "12", "48", "Beer", "1500", "Bar", ""],
    ["Room supply", "EXAMPLE Bath towel", "pcs", "90", "3200", "", "", "20", "Linen", "", "", ""],
    ["Shop item", "EXAMPLE Toothpaste", "pcs", "48", "400", "", "", "12", "Shop", "700", "Bar", ""],
    ["Dish", "EXAMPLE Jollof rice", "", "", "", "", "", "", "Mains", "3500", "Restaurant", "EXAMPLE Rice, long grain 200 g; Vegetable oil 50 ml"],
]
FIELD_ALIASES = {
    "type": {"type", "kind", "itemtype", "what"},
    "name": {"name", "item", "itemname", "title", "product"},
    "unit": {"countedin", "unit", "units", "measure", "uom"},
    "qty": {"openingquantity", "openingstock", "quantity", "qty", "startingstock", "startingquantity", "instock", "stock"},
    "cost": {"costeach", "cost", "costprice", "unitcost", "buyingprice"},
    "pack_name": {"packname", "pack"},
    "pack_size": {"packsize", "packqty", "perpack"},
    "low": {"lowstocklevel", "lowstock", "lowat", "warnat", "reorderlevel", "minimum", "min"},
    "category": {"category", "group", "subtype"},
    "sell": {"sellprice", "sellingprice", "price", "saleprice"},
    "sell_at": {"sellat", "soldat", "outlet", "sellin", "menu"},
    "ingredients": {"ingredients", "recipe", "madefrom"},
    "id": {"id", "itemid", "menuid", "ref"},          # STOCK-IMPORT-4: a row with an ID edits that item; the downloaded file has them
}
KIND_LABEL = {"ingredient": "an ingredient", "drink": "a drink", "shop": "a shop item", "consumable": "a room supply"}
KIND_PLACE_NAME = {"ingredient": "kitchen", "drink": "bar", "shop": "bar", "consumable": "housekeeping"}
TYPE_WORDS = {
    "ingredient": "ingredient", "ingredients": "ingredient", "kitchen": "ingredient", "food item": "ingredient",
    "drink": "drink", "drinks": "drink", "bar": "drink", "bar drink": "drink",
    "room supply": "consumable", "room supplies": "consumable", "supply": "consumable", "supplies": "consumable",
    "housekeeping": "consumable", "consumable": "consumable", "room": "consumable", "room item": "consumable",
    "dish": "dish", "dishes": "dish", "menu item": "dish", "meal": "dish", "food": "dish",
    "other sellable": "sellable", "other sellable item": "sellable", "sellable": "sellable", "something else to sell": "sellable",
    "shop": "shop", "shop item": "shop", "shop items": "shop", "retail": "shop", "for sale": "sellable", "item for sale": "sellable", "snack": "sellable",
}
OUTLET_WORDS = {"restaurant": "restaurant", "kitchen": "restaurant", "food": "restaurant", "dining": "restaurant",
                "bar": "bar", "drinks": "bar", "drink": "bar", "room service": "room_service", "roomservice": "room_service", "room": "room_service"}
OUTLET_NAME = {"restaurant": "Restaurant", "bar": "Bar", "room_service": "Room service"}
MAX_MENU = 500
_ING_SPLIT = re.compile(r"[;\n|]+")
_ING_END = re.compile(r"^(?P<name>.+?)[\s:=\-–×]*?(?P<qty>\d+(?:\.\d+)?)\s*(?P<unit>kilograms?|kilos?|kg|grams?|g|millilitres?|ml|litres?|liters?|l|pieces?|pcs|pc)?$", re.I)
_ING_START = re.compile(r"^(?P<qty>\d+(?:\.\d+)?)\s*(?P<unit>kilograms?|kilos?|kg|grams?|g|millilitres?|ml|litres?|liters?|l|pieces?|pcs|pc)?\s*(?:x|×|of)?\s+(?P<name>.+)$", re.I)
# word -> (smallest unit, the unit the numbers on the row are in)
UNIT_WORDS = {
    "": None, "pcs": ("pcs", "pcs"), "pc": ("pcs", "pcs"), "piece": ("pcs", "pcs"), "pieces": ("pcs", "pcs"), "bottle": ("pcs", "pcs"),
    "bottles": ("pcs", "pcs"), "can": ("pcs", "pcs"), "cans": ("pcs", "pcs"), "each": ("pcs", "pcs"), "unit": ("pcs", "pcs"), "units": ("pcs", "pcs"),
    "g": ("g", "g"), "gram": ("g", "g"), "grams": ("g", "g"), "kg": ("g", "kg"), "kilo": ("g", "kg"), "kilos": ("g", "kg"),
    "kilogram": ("g", "kg"), "kilograms": ("g", "kg"),
    "ml": ("ml", "ml"), "millilitre": ("ml", "ml"), "millilitres": ("ml", "ml"), "l": ("ml", "l"), "litre": ("ml", "l"),
    "litres": ("ml", "l"), "liter": ("ml", "l"), "liters": ("ml", "l"),
}
_DECIMAL_COMMA = re.compile(r"^\d+,\d{1,2}$")
_NAIRA = re.compile(r"(?i)^\s*(ngn|n|₦)\s*")


def _key(h: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(h or "").lower())


def _cell(v: Any) -> str:
    return " ".join(str(v if v is not None else "").split())


def _num_text(v: Any) -> str:
    return _NAIRA.sub("", _cell(v)).replace(" ", "")


def _price(raw: Any) -> Optional[int]:
    """A selling price in naira as typed -> kobo. Blank gives None. Raises ValueError with a plain sentence."""
    t = _num_text(raw)
    if not t:
        return None
    if _DECIMAL_COMMA.match(t):
        raise ValueError(f"“{t}” looks like a decimal comma. Use a dot, for example 650.50, or write 6,500 as 6500.")
    try:
        naira = Decimal(t.replace(",", ""))
    except InvalidOperation:
        raise ValueError("enter a number, like 3500.")
    if naira < 0 or naira > 10_000_000:
        raise ValueError("must be between 0 and 10,000,000 naira.")
    return int((naira * 100).to_integral_value())


def _parse_ingredients(text: str, items: dict) -> tuple:
    """'Rice 200 g; Oil 50 ml' -> ([{key, label, qty(base int), base}], [problem sentences])."""
    lines, problems, seen = [], [], set()
    parts = [p.strip() for p in _ING_SPLIT.split(text or "") if p.strip()]
    if len(parts) > 30:
        problems.append("A dish can have up to 30 ingredients.")
        parts = parts[:30]
    for part in parts:
        if re.search(r"\d,\d", part):
            problems.append(f"“{part}”: use a dot for decimals, like 1.5 kg.")
            continue
        m = _ING_END.match(part) or _ING_START.match(part)
        if not m:
            problems.append(f"“{part}”: write the ingredient and how much, like Rice 200 g.")
            continue
        label = re.sub(r"[\s:=\-–×,]+$", "", m.group("name")).strip()
        it = items.get(label.lower())
        if not it:
            near = difflib.get_close_matches(label.lower(), list(items), n=1, cutoff=0.7)
            hint = f" Did you mean “{items[near[0]]['label']}”?" if near else " Add it as an Ingredient row in this file, or in Stock first."
            problems.append(f"“{label}” is not in your stock list.{hint}")
            continue
        word = (m.group("unit") or "").lower()
        pair = UNIT_WORDS.get(word, "bad")
        if pair == "bad":
            problems.append(f"“{part}”: the unit must be g, kg, ml, L or pcs.")
            continue
        base = it["base"]
        if pair is None:
            if base != "pcs":
                problems.append(f"“{label}” is counted in {'grams' if base == 'g' else 'millilitres'}. Say how much with a unit, like {label} 200 {'g' if base == 'g' else 'ml'}.")
                continue
            pair = ("pcs", "pcs")
        if label.lower() in seen:
            problems.append(f"“{label}” is listed twice. Put it on one line.")
            continue
        try:
            qty = hs.to_base(m.group("qty"), pair[1], base, "quantity")
        except hosp.HospError as e:
            problems.append(f"“{part}”: {e.message}")
            continue
        if qty <= 0:
            problems.append(f"“{label}”: the amount must be more than zero.")
            continue
        seen.add(label.lower())
        lines.append({"key": label.lower(), "label": it["label"], "qty": qty, "base": base})
    return lines, problems


# ───────────────────────────── 1. read the file ─────────────────────────────

def read_file(data: bytes, filename: str) -> list:
    """Spreadsheet -> [{n, type, name, unit, qty, cost, pack_name, pack_size, low, category, sell}] (n = the row number in the file)."""
    try:
        table = filelib.read_table(data, filename)
    except filelib.FileProblem as e:
        raise hosp._bad(str(e), "file")
    table = [(i, r) for i, r in enumerate(table, start=1) if any(_cell(c) for c in r)]      # (the row number in the file, the cells)
    if not table:
        raise hosp._bad("That file has no rows. Put the column names on the first line, then one item per line.", "file")
    head = [_key(h) for h in table[0][1]]
    where = {f: next((i for i, h in enumerate(head) if h in names), -1) for f, names in FIELD_ALIASES.items()}
    if where["name"] < 0 or where["type"] < 0:
        raise hosp._bad("The first line must have the columns “Type” and “Name”. Download the template to start from.", "file")
    out = []
    for n, r in table[1:]:
        row = {f: (_cell(r[i]) if 0 <= i < len(r) else "") for f, i in where.items()}
        if row["name"].startswith("EXAMPLE"):
            continue                                   # the sample rows of the template are never imported
        if not any(row.values()):
            continue
        row["n"] = n
        out.append(row)
    if not out:
        raise hosp._bad("No items were found in that file. The sample rows are not imported.", "file")
    if len(out) > MAX_ROWS:
        raise hosp._bad(f"That file has {len(out)} items. Keep it to {MAX_ROWS} or fewer and upload the rest as a second file.", "file")
    return out


# ───────────────────────────── 2. check ─────────────────────────────

def _fix(msgs: list, text: str) -> None:
    msgs.append({"level": "fix", "text": text})


def _chk(msgs: list, text: str) -> None:
    msgs.append({"level": "check", "text": text})


def _money_text(raw: str) -> str:
    return _num_text(raw)


def _outlet_of(raw: Any, msgs: list) -> Optional[str]:
    word = _cell(raw).lower()
    if not word:
        return None
    out = OUTLET_WORDS.get(word)
    if not out:
        _fix(msgs, "Sell at must be Restaurant, Bar or Room service.")
    return out


def _menu_name_problem(name: str, ctx: dict, msgs: list) -> Optional[str]:
    """None when this name can go on the menu; else 'exists' (already there) or 'dup' (twice in this file / too many)."""
    low = name.lower()
    if low in ctx["menus"]:
        return "exists"
    if low in ctx["menu_new"]:
        _fix(msgs, "Another row in this file puts the same name on the menu. List it once.")
        return "dup"
    if len(ctx["menus"]) + len(ctx["menu_new"]) >= MAX_MENU:
        _fix(msgs, f"A property can have up to {MAX_MENU} menu items.")
        return "dup"
    return None


def _check_dish(row: dict, ctx: dict) -> dict:
    if _cell(row.get("id")):
        return _check_edit_dish(row, ctx)
    msgs: list = []
    n = row.get("n")
    name = _cell(row.get("name"))
    plan: dict = {"action": "skip"}
    what = ""
    if not name:
        _fix(msgs, "Name is blank.")
    elif len(name) > 80:
        _fix(msgs, "Name is longer than 80 characters.")
    price = None
    try:
        price = _price(row.get("sell"))
    except ValueError as e:
        _fix(msgs, f"Sell price: {e}")
    if price is None and not any(m["level"] == "fix" and m["text"].startswith("Sell price") for m in msgs):
        _fix(msgs, "Sell price is needed for a dish.")
    outlet = _outlet_of(row.get("sell_at"), msgs) or "restaurant"
    category = _cell(row.get("category"))
    if len(category) > 40:
        _fix(msgs, "Category is longer than 40 characters.")
    if any(_cell(row.get(k)) for k in ("unit", "qty", "cost", "pack_name", "pack_size", "low")):
        _chk(msgs, "A dish has no stock of its own. The stock columns on this row are ignored.")
    lines, problems = _parse_ingredients(_cell(row.get("ingredients")), ctx["items"])
    for text in problems:
        _fix(msgs, text)
    if not _cell(row.get("ingredients")):
        _chk(msgs, "No ingredients listed. Nothing comes off stock when this is sold.")
    skip_exists = False
    if name and not any(m["level"] == "fix" for m in msgs):
        why = _menu_name_problem(name, ctx, msgs)
        if why == "exists":
            _chk(msgs, "Already on the menu. Skipped.")
            skip_exists, what = True, "Skipped: already on the menu"
    fixed = any(m["level"] == "fix" for m in msgs)
    if not fixed and not skip_exists:
        ctx["menu_new"].add(name.lower())
        plan = {"action": "dish", "name": name, "outlet": outlet, "price_kobo": price, "category": category, "lines": lines}
        what = f"Add to the {OUTLET_NAME[outlet]} menu at ₦{price / 100:,.2f}" + (f", {len(lines)} ingredient{'s' if len(lines) != 1 else ''}" if lines else "")
    if fixed:
        what = "Not imported until fixed"
    return {"n": n, "status": "fix" if fixed else ("check" if msgs else "ok"), "messages": msgs, "what": what, "plan": plan, "type": "dish", "name": name}


def _check_row(row: dict, existing: dict, places: dict, seen: dict, update_levels: bool, ctx: dict) -> dict:
    msgs: list = []
    plan: dict = {"action": "skip"}
    n = row.get("n")
    raw_type = _cell(row.get("type")).lower()
    name = _cell(row.get("name"))
    tp = TYPE_WORDS.get(raw_type)
    if tp == "dish":
        return _check_dish(row, ctx)
    if _cell(row.get("id")):
        return _check_edit_stock(row, ctx, seen, tp)
    sellable = tp == "sellable"
    kind = tp if tp in hs.KINDS else None
    outlet = _outlet_of(row.get("sell_at"), msgs)
    if sellable:
        kind = "shop"          # SHOP-1: bought and resold, but not a drink or an ingredient
    if not tp:
        _fix(msgs, "Type must be Ingredient, Drink, Shop item, Room supply or Dish." if raw_type else "Type is blank. Use Ingredient, Drink, Shop item, Room supply or Dish.")
    if not name:
        _fix(msgs, "Name is blank.")
    elif len(name) > 80:
        _fix(msgs, "Name is longer than 80 characters.")
    elif name.lower() in seen:
        _fix(msgs, f"Same name as row {seen[name.lower()]}. List each item once.")
    if name and name.lower() not in seen:
        seen[name.lower()] = n
    if kind and not places.get(kind):
        _fix(msgs, f"Choose where the {KIND_PLACE_NAME[kind]} stock is kept in the hotel settings first.")

    # counting unit
    unit_word = _cell(row.get("unit")).lower()
    pair = UNIT_WORDS.get(unit_word, "bad")
    base = entered = None
    if pair == "bad":
        _fix(msgs, "Counted in must be pcs, kg, g, L or ml.")
    elif pair is None:
        base = entered = "pcs"
        if not sellable:
            _chk(msgs, "Counted in is blank. Using pieces.")
    else:
        base, entered = pair
    if sellable and base and base != "pcs":
        _fix(msgs, "Shop items are counted in pieces. For something sold by weight or volume, use a Dish.")

    # opening quantity, cost, pack, low-stock level
    qty = 0
    raw_qty = _num_text(row.get("qty"))
    if raw_qty and base:
        try:
            qty = hs.to_base(raw_qty, entered, base, "quantity")
        except hosp.HospError as e:
            _fix(msgs, f"Opening quantity: {e.message}")
    cost = None
    raw_cost = _money_text(row.get("cost"))
    if raw_cost and base:
        if _DECIMAL_COMMA.match(raw_cost):
            _fix(msgs, f"Cost each looks like a decimal comma (“{raw_cost}”). Use a dot, for example 65.00, or write 6,500 as 6500.")
        else:
            try:
                cost = hs.cost_per_base(raw_cost, entered, base)
                if cost is not None and cost * (1000 if entered in ("kg", "l") else 1) > 10_000_000:
                    _chk(msgs, "Cost each is over ₦10,000,000. Is that right?")
                if cost is not None and not qty:
                    _chk(msgs, "Cost each is only saved when there is opening stock.")
            except hosp.HospError as e:
                _fix(msgs, f"Cost each: {e.message}")
    packf: dict = {}
    raw_ps = _num_text(row.get("pack_size"))
    if raw_ps and base:
        try:
            ps = hs.to_base(raw_ps, entered, base, "pack_size")
            if ps < 2:
                raise hosp._bad("A pack holds at least 2.", "pack_size")
            packf = {"pack_size": ps, "pack_name": (_cell(row.get("pack_name"))[:20] or "pack")}
        except hosp.HospError as e:
            _fix(msgs, f"Pack size: {e.message}")
    low = None
    raw_low = _num_text(row.get("low"))
    if raw_low and base:
        try:
            low = hs.to_base(raw_low, entered, base, "low_at")
        except hosp.HospError as e:
            _fix(msgs, f"Low-stock level: {e.message}")
    category = _cell(row.get("category"))
    if len(category) > 40:
        _fix(msgs, "Category is longer than 40 characters.")

    # STOCK-IMPORT-2: a selling price puts the item on the menu, one piece per sale
    price = None
    try:
        price = _price(row.get("sell"))
    except ValueError as e:
        _fix(msgs, f"Sell price: {e}")
    if sellable and price is None and not any(m["text"].startswith("Sell price") for m in msgs):
        _fix(msgs, "Sell price is needed for something you sell.")
    menu = None
    if price is not None and kind == "consumable":
        _chk(msgs, "Room supplies are not sold from the menu. The sell price is ignored.")
    elif price is not None and base and base != "pcs" and not sellable:
        _chk(msgs, "This is counted by weight or volume, so it can't go on the menu as it is. Make it a Dish. The sell price is ignored.")
    elif price is not None and kind and base == "pcs" and name:
        menu = {"name": name, "outlet": outlet or ("bar" if kind in ("drink", "shop") else "restaurant"), "price_kobo": price}
        if cost is not None and price / 100 < float(cost):
            _chk(msgs, "The sell price is lower than what one piece cost you.")
    elif price is None and outlet and not sellable:
        _chk(msgs, "Sell at is ignored because there is no sell price.")
    if menu:
        why = _menu_name_problem(name, ctx, msgs)
        if why == "exists":
            _chk(msgs, "Already on the menu. The price there is not changed.")
        if why:
            menu = None

    what = ""
    have = existing.get(name.lower()) if name else None
    menu_bit = f", on the {OUTLET_NAME[menu['outlet']]} menu at ₦{menu['price_kobo'] / 100:,.2f}" if menu else ""
    if have and kind and base:
        hm = hs.meta(have)
        if (hm["kind"], hm["unit"]) != (kind, base):
            _fix(msgs, f"“{name}” already exists as {KIND_LABEL[hm['kind']]} counted in {hm['unit']}. Rename this one or fix its type and unit.")
        elif qty:
            _chk(msgs, f"Already exists: will add {hs.label_qty(qty, base)} to its stock.")
            plan = {"action": "stock", "product_id": have["id"], "kind": kind, "base": base, "qty": qty, "cost": cost, "low": low if update_levels else None,
                    "category": category if update_levels else "", "set_category": bool(update_levels and category), "menu": menu}
            what = f"Add {hs.label_qty(qty, base)} to what you have{menu_bit}"
        else:
            if not menu:
                _chk(msgs, "Already exists and there is no quantity to add. Skipped.")
            plan = {"action": "levels", "product_id": have["id"], "kind": kind, "base": base, "low": low, "category": category, "menu": menu} \
                if (update_levels and (low or category)) else ({"action": "menu", "product_id": have["id"], "menu": menu} if menu else {"action": "skip"})
            what = f"Add to the {OUTLET_NAME[menu['outlet']]} menu" if menu else "Skipped: already there"
    elif kind and base and name:
        plan = {"action": "create", "name": name, "kind": kind, "base": base, "qty": qty, "cost": cost, "low": low, "packf": packf, "category": category, "menu": menu}
        bits = [f"Create {KIND_LABEL[kind].split(' ', 1)[1]}"]
        if qty:
            bits.append(f"starting stock {hs.label_qty(qty, base)}")
        what = ", ".join(bits) + (menu_bit if menu else "")
    fixed = any(m["level"] == "fix" for m in msgs)
    status = "fix" if fixed else ("check" if msgs else "ok")
    if fixed:
        plan, what = {"action": "skip"}, "Not imported until fixed"
    else:
        if menu:
            ctx["menu_new"].add(name.lower())
        if kind and base and name:
            ctx["items"].setdefault(name.lower(), {"id": have["id"] if have else None, "kind": kind, "base": base, "label": name})
    return {"n": n, "status": status, "messages": msgs, "what": what, "plan": plan,
            "type": tp or _cell(row.get("type")), "name": name}


# ───────────────────────────── STOCK-IMPORT-4: edit what you already have ─────────────────────────────

_DISPLAY = {"pcs": ("pcs", 1), "g": ("kg", 1000), "ml": ("L", 1000)}      # how a counting unit is shown in the downloaded file
_KIND_WORD = {"ingredient": "Ingredient", "drink": "Drink", "shop": "Shop item", "consumable": "Room supply"}


def _fmt(d: Any) -> str:
    """A number for a cell: no trailing zeros (1450, 0.5, 12.25)."""
    d = Decimal(str(d))
    return format(d.quantize(Decimal(1)) if d == d.to_integral_value() else d.normalize(), "f")


def _shown(n: Any, base: str) -> str:
    return "" if n in (None, "") else _fmt(Decimal(int(n)) / _DISPLAY[base][1])


def _naira(kobo: Any) -> str:
    return "" if kobo in (None, "") else _fmt(Decimal(int(kobo)) / 100)


def _menu_data(db, org_id: str, menu_rows: list, view: dict) -> tuple:
    """({menu id: row}, {menu id: {product id: quantity}}, {product id: menu row for an item sold as itself}). Active menu items only."""
    rows = {str(r["id"]): r for r in menu_rows if r.get("is_active", True)}
    recipes: dict = {}
    if rows:
        for l in rs._rows(db.table("recipe_lines").select("*").eq("org_id", org_id).in_("menu_item_id", list(rows)).execute()):
            recipes.setdefault(str(l["menu_item_id"]), {})[str(l["product_id"])] = int(l["quantity"])
    links: dict = {}
    for mid, r in rows.items():
        rec = recipes.get(mid) or {}
        if len(rec) == 1:
            pid, q = next(iter(rec.items()))
            v = view.get(pid)
            if v and v["unit"] == "pcs" and q == 1 and str(v["label"] or "").lower() == str(r.get("name") or "").lower():
                links[pid] = r
    return rows, recipes, links


def _no_id(msgs: list, what: str = "item") -> None:
    _fix(msgs, f"This ID is not one of your {what}s. Delete the ID cell to add it as a new one, or download a fresh file.")


def _result(row: dict, msgs: list, plan: dict, what: str, tp: Any) -> dict:
    fixed = any(m["level"] == "fix" for m in msgs)
    if fixed:
        plan, what = {"action": "skip"}, "Not imported until fixed"
    return {"n": row.get("n"), "status": "fix" if fixed else ("check" if msgs else "ok"), "messages": msgs, "what": what, "plan": plan,
            "type": tp or _cell(row.get("type")), "name": _cell(row.get("name"))}


def _check_edit_stock(row: dict, ctx: dict, seen: dict, tp: Any) -> dict:
    msgs: list = []
    rid = _cell(row.get("id"))
    it = ctx["view"].get(rid)
    name = _cell(row.get("name"))
    if not it or it.get("prepared"):
        _no_id(msgs)
        return _result(row, msgs, {}, "", tp)
    base = it["unit"]
    if tp not in (it["kind"], "sellable") or (tp == "sellable" and it["kind"] == "consumable"):
        _fix(msgs, f"Type can't be changed here. This is {KIND_LABEL[it['kind']]}.")
    pair = UNIT_WORDS.get(_cell(row.get("unit")).lower(), "bad")
    if pair == "bad":
        _fix(msgs, "Counted in must be pcs, kg, g, L or ml.")
        entered = _DISPLAY[base][0].lower()
    elif pair is None:
        entered = _DISPLAY[base][0].lower()
    elif pair[0] != base:
        _fix(msgs, f"Counted in can't be changed here. This item is counted in {'pieces' if base == 'pcs' else 'grams' if base == 'g' else 'millilitres'}.")
        entered = _DISPLAY[base][0].lower()
    else:
        entered = pair[1]
    patch: dict = {}
    parts: list = []
    if not name:
        _fix(msgs, "Name is blank.")
    elif len(name) > 80:
        _fix(msgs, "Name is longer than 80 characters.")
    else:
        if name.lower() in seen and seen[name.lower()] != row.get("n"):
            _fix(msgs, f"Same name as row {seen[name.lower()]}. List each item once.")
        seen.setdefault(name.lower(), row.get("n"))
        if name != it["label"]:
            other = ctx["items"].get(name.lower())
            if other and str(other.get("id")) != rid:
                _fix(msgs, f"You already have an item called “{name}”.")
            else:
                patch["name"] = name
                parts.append(f"rename to “{name}”")
    raw_cost = _num_text(row.get("cost"))
    if raw_cost:
        if _DECIMAL_COMMA.match(raw_cost):
            _fix(msgs, f"Cost each looks like a decimal comma (“{raw_cost}”). Use a dot, for example 65.00, or write 6,500 as 6500.")
        else:
            try:
                cost = hs.cost_per_base(raw_cost, entered, base)
                cur = it.get("cost_each")
                if cost is not None and (cur is None or abs(Decimal(str(cur)) - cost) > Decimal("0.001")):
                    patch["cost"] = str(cost)
                    parts.append(f"cost ₦{Decimal(raw_cost.replace(',', '')):,.2f} per {entered}")
            except hosp.HospError as e:
                _fix(msgs, f"Cost each: {e.message}")
    raw_ps = _num_text(row.get("pack_size"))
    if raw_ps:
        try:
            ps = hs.to_base(raw_ps, entered, base, "pack_size")
            if ps < 2:
                raise hosp._bad("A pack holds at least 2.", "pack_size")
            pname = _cell(row.get("pack_name"))[:20] or it.get("pack_name") or "pack"
            if ps != it.get("pack_size") or pname != (it.get("pack_name") or "pack"):
                patch["pack_size"], patch["pack_name"] = ps, pname
                parts.append(f"pack of {raw_ps} ({pname})")
        except hosp.HospError as e:
            _fix(msgs, f"Pack size: {e.message}")
    raw_low = _num_text(row.get("low"))
    if raw_low:
        try:
            low = hs.to_base(raw_low, entered, base, "low_at")
            if low != it.get("low_at"):
                patch["low"] = low
                parts.append(f"low-stock level {hs.label_qty(low, base)}")
        except hosp.HospError as e:
            _fix(msgs, f"Low-stock level: {e.message}")
    category = _cell(row.get("category"))
    if len(category) > 40:
        _fix(msgs, "Category is longer than 40 characters.")
    elif category and category.lower() != str(it.get("category") or "").lower():
        patch["category"] = category
        parts.append(f"category {category}")
    if _num_text(row.get("qty")):
        _chk(msgs, "A row with an ID does not change stock. The opening quantity is ignored. To change stock, receive it or count it.")
    # the menu side: sell price and sell at
    price, outlet = None, _outlet_of(row.get("sell_at"), msgs)
    try:
        price = _price(row.get("sell"))
    except ValueError as e:
        _fix(msgs, f"Sell price: {e}")
    link = ctx["links"].get(rid)
    menu_update = menu_new = None
    if price is not None or outlet:
        if link:
            new_price = price if price is not None else int(link.get("price_kobo") or 0)
            new_outlet = outlet or link["outlet"]
            if new_price != int(link.get("price_kobo") or 0) or new_outlet != link["outlet"]:
                menu_update = {"menu_id": str(link["id"]), "price_kobo": new_price, "outlet": new_outlet}
                parts.append(f"sell price ₦{new_price / 100:,.2f} at the {OUTLET_NAME[new_outlet]}")
        elif price is not None and base == "pcs" and it["kind"] != "consumable":
            nm = patch.get("name") or it["label"]
            why = _menu_name_problem(nm, ctx, msgs)
            if why == "exists":
                _chk(msgs, "A menu item with this name already exists. The price there is not changed.")
            elif not why:
                menu_new = {"name": nm, "outlet": outlet or ("bar" if it["kind"] in ("drink", "shop") else "restaurant"), "price_kobo": price}
                ctx["menu_new"].add(nm.lower())
                parts.append(f"put on the {OUTLET_NAME[menu_new['outlet']]} menu at ₦{price / 100:,.2f}")
        elif price is not None:
            _chk(msgs, "This item can't go on the menu as it is (room supply, or counted by weight or volume). The sell price is ignored.")
    plan: dict = {"action": "skip"}
    what = "No changes"
    if patch or menu_update or menu_new:
        plan = {"action": "update", "target": "stock", "product_id": rid, "base": base, "patch": patch, "menu_update": menu_update, "menu": menu_new}
        what = "Update: " + ", ".join(parts)
    return _result(row, msgs, plan, what, tp)


def _check_edit_dish(row: dict, ctx: dict) -> dict:
    msgs: list = []
    rid = _cell(row.get("id"))
    m = ctx["menu_rows"].get(rid)
    name = _cell(row.get("name"))
    if not m:
        _no_id(msgs, "menu item")
        return _result(row, msgs, {}, "", "dish")
    patch: dict = {}
    parts: list = []
    if not name:
        _fix(msgs, "Name is blank.")
    elif len(name) > 80:
        _fix(msgs, "Name is longer than 80 characters.")
    elif name != m["name"]:
        if name.lower() in ctx["menus"] or name.lower() in ctx["menu_new"]:
            if name.lower() != str(m["name"]).lower():
                _fix(msgs, f"You already have “{name}” on the menu.")
            else:
                patch["name"] = name
        else:
            patch["name"] = name
            ctx["menu_new"].add(name.lower())
        if "name" in patch:
            parts.append(f"rename to “{name}”")
    try:
        price = _price(row.get("sell"))
    except ValueError as e:
        price = None
        _fix(msgs, f"Sell price: {e}")
    if price is not None and price != int(m.get("price_kobo") or 0):
        patch["price_kobo"] = price
        parts.append(f"price ₦{price / 100:,.2f}")
    outlet = _outlet_of(row.get("sell_at"), msgs)
    if outlet and outlet != m["outlet"]:
        patch["outlet"] = outlet
        parts.append(f"outlet {OUTLET_NAME[outlet]}")
    category = _cell(row.get("category"))
    if len(category) > 40:
        _fix(msgs, "Category is longer than 40 characters.")
    elif category and category.lower() != str(m.get("category") or "").lower():
        patch["category"] = category
        parts.append(f"menu section {category}")
    if any(_cell(row.get(k)) for k in ("unit", "qty", "cost", "pack_name", "pack_size", "low")):
        _chk(msgs, "A dish has no stock of its own. The stock columns on this row are ignored.")
    lines = None
    if _cell(row.get("ingredients")):
        parsed, problems = _parse_ingredients(_cell(row.get("ingredients")), ctx["items"])
        for text in problems:
            _fix(msgs, text)
        if not problems:
            now = {str(ctx["items"][ln["key"]].get("id")): ln["qty"] for ln in parsed}
            if now != ctx["recipes"].get(rid, {}):
                lines = parsed
                parts.append(f"ingredients ({len(parsed)})")
    plan: dict = {"action": "skip"}
    what = "No changes"
    if patch or lines is not None:
        plan = {"action": "update", "target": "dish", "menu_id": rid, "patch": patch, "lines": lines}
        what = "Update: " + ", ".join(parts)
    return _result(row, msgs, plan, what, "dish")


# ───────────────────────────── STOCK-IMPORT-4: download what you have ─────────────────────────────

EXPORT_HEADERS = HEADERS + ["Current stock (info only)", "ID"]


def export_rows(db, org_id: str, property_id: Any) -> list:
    """Every stock item and menu item in the template's columns, with an ID on each row so an upload edits it."""
    view = [v for v in hs.list_items(db, org_id, property_id, with_cost=True) if not v.get("prepared")]
    by_id = {str(v["product_id"]): v for v in view}
    menu_rows = [m for m in rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).execute()) if m.get("outlet") != "games"]   # GAMES-1: games are not part of the stock upload
    rows, recipes, links = _menu_data(db, org_id, menu_rows, by_id)
    linked = {str(m["id"]) for m in links.values()}
    out = []
    for v in view:
        base = v["unit"]
        disp, factor = _DISPLAY[base]
        m = links.get(str(v["product_id"]))
        cost = v.get("cost_each")
        out.append([_KIND_WORD[v["kind"]], v["label"] or "", disp, "", "" if cost is None else _fmt((Decimal(str(cost)) * factor).quantize(Decimal("0.01"))),
                    v.get("pack_name") or "", _shown(v.get("pack_size"), base), _shown(v.get("low_at"), base), v.get("category") or "",
                    _naira(m.get("price_kobo")) if m else "", OUTLET_NAME[m["outlet"]] if m else "", "", v.get("on_hand_label") or "", str(v["product_id"])])
    dishes = []
    for mid, m in rows.items():
        if mid in linked:
            continue
        text = "; ".join(f"{(by_id.get(pid) or {}).get('label') or 'Item'} {hs.label_qty(q, (by_id.get(pid) or {}).get('unit') or 'pcs')}"
                         f"{' pcs' if ((by_id.get(pid) or {}).get('unit') or 'pcs') == 'pcs' else ''}" for pid, q in (recipes.get(mid) or {}).items())
        dishes.append(["Dish", m.get("name") or "", "", "", "", "", "", "", m.get("category") or "", _naira(m.get("price_kobo")), OUTLET_NAME.get(m.get("outlet"), ""), text, "", mid])
    dishes.sort(key=lambda r: (r[8].lower(), r[1].lower()))
    return out + dishes


def export_csv(db, org_id: str, property_id: Any) -> bytes:
    import csv
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(EXPORT_HEADERS)
    for r in export_rows(db, org_id, property_id):
        w.writerow(r)
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def export_xlsx(db, org_id: str, property_id: Any) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation
    rows = export_rows(db, org_id, property_id)
    wb = Workbook()
    ws = wb.active
    ws.title = "Items"
    ws.append(EXPORT_HEADERS)
    for r in rows:
        ws.append(r)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="0F172A")
        c.alignment = Alignment(vertical="center")
    for c in (ws["M1"], ws["N1"]):
        c.fill = PatternFill("solid", fgColor="64748B")
    for i, w in enumerate([16, 34, 12, 16, 12, 12, 11, 15, 18, 12, 16, 48, 22, 38], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    ws.freeze_panes = "C2"
    last = max(len(rows) + 1, 2) + 300
    o = DataValidation(type="list", formula1='"Restaurant,Bar,Room service"', allow_blank=True)
    ws.add_data_validation(o)
    o.add(f"K2:K{last}")
    ws2 = wb.create_sheet("How to edit")
    for line in [
        "How to change what you already have",
        "",
        "Change a cell and upload the file. Nothing is saved until you have looked at every row and pressed Import.",
        "Leave the ID column (the last one) alone: it is how Opsra knows which item a row is. A row with an ID changes that item.",
        "A blank cell means leave it as it is. To remove a value, change it in Opsra itself.",
        "You can change: Name, Cost each, Pack name, Pack size, Low-stock level, Category, Sell price, Sell at and (for a Dish) Ingredients.",
        "You cannot change Type or Counted in here, and an upload never changes how much stock you have: the Current stock column is only for your information.",
        "To add a new item, add a row at the bottom and leave its ID empty. A new item can have an Opening quantity.",
        "Cost, pack size and low-stock levels are in the unit shown in Counted in (kg for things counted by weight, L for liquids).",
        "To take an item off, archive it in Opsra. Deleting a row here does nothing.",
    ]:
        ws2.append([line])
    ws2["A1"].font = Font(bold=True, size=14)
    ws2.column_dimensions["A"].width = 130
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _existing(db, org_id: str) -> dict:
    return {str(r.get("title") or "").lower(): r for r in hs._rows_all(db, org_id)}


def _is_dish_row(row: Any) -> bool:
    return isinstance(row, dict) and TYPE_WORDS.get(_cell(row.get("type")).lower()) == "dish"


def check(db, org_id: str, property_id: Any, rows: list, options: Optional[dict] = None, with_plan: bool = False) -> dict:
    """Checks every row and says what would happen. Writes nothing. Stock rows are checked first so a dish can use them."""
    options = options or {}
    if not isinstance(rows, list) or not rows:
        raise hosp._bad("There are no rows to check.", "rows")
    if len(rows) > MAX_ROWS:
        raise hosp._bad(f"Keep it to {MAX_ROWS} items at a time.", "rows")
    existing = _existing(db, org_id)
    places = {k: hs.place_for(db, org_id, property_id, k) for k in hs.KINDS}
    seen: dict = {}
    menu_rows = [m for m in rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).execute()) if m.get("outlet") != "games"]   # GAMES-1: games are not part of the stock upload
    menus = {str(r.get("name") or "").lower() for r in menu_rows}
    items = {k: {"id": r["id"], "kind": hs.meta(r)["kind"], "base": hs.meta(r)["unit"], "label": r.get("title") or k} for k, r in existing.items()}
    ctx = {"items": items, "menus": menus, "menu_new": set(), "view": {}, "menu_rows": {}, "recipes": {}, "links": {}}
    safe = [r if isinstance(r, dict) else {} for r in rows]
    if any(_cell(r.get("id")) for r in safe):          # STOCK-IMPORT-4: edit rows need what each item and menu item looks like now
        view = {str(v["product_id"]): v for v in hs.list_items(db, org_id, property_id, with_cost=True)}
        ctx["view"] = view
        ctx["menu_rows"], ctx["recipes"], ctx["links"] = _menu_data(db, org_id, menu_rows, view)
    out: list = [None] * len(safe)
    for i, r in enumerate(safe):
        if not _is_dish_row(r):
            out[i] = _check_row(r, existing, places, seen, bool(options.get("update_levels")), ctx)
    for i, r in enumerate(safe):
        if out[i] is None:
            out[i] = _check_dish(r, ctx)
    counts = {"rows": len(out), "ok": sum(x["status"] == "ok" for x in out), "check": sum(x["status"] == "check" for x in out),
              "fix": sum(x["status"] == "fix" for x in out)}
    counts["importable"] = sum(1 for x in out if x["plan"]["action"] in ("create", "stock", "levels", "menu", "dish", "update"))
    if not with_plan:
        for x in out:
            x.pop("plan", None)
    return {"rows": out, "counts": counts}


# ───────────────────────────── 3. commit ─────────────────────────────

def commit(db, org_id: str, user_id: Optional[str], property_id: Any, rows: list, options: Optional[dict] = None, file_name: str = "") -> dict:
    """Checks again, then saves what is importable. Rows that need a fix are skipped. Stock rows go first, dishes last."""
    options = options or {}
    if len(rows or []) > CHUNK:
        raise hosp._bad(f"Save {CHUNK} items at a time.", "rows")
    res = check(db, org_id, property_id, rows, options, with_plan=True)
    hs._stock_call(stock._require_on, db, org_id)
    from app.services import hotel_approval_service as approval   # HOTEL-SIGNUP-1: items yes, quantities no
    approval.refuse_stock(db, org_id, any(x["plan"]["action"] in ("create", "stock") and x["plan"].get("qty") for x in res["rows"]))
    cats: dict = {}
    receive_new: dict = {}                   # place -> lines for starting stock of new items
    receive_more: dict = {}                  # place -> lines for stock added to items that already exist
    created = stocked = updated = menu_made = done_rows = 0
    known = {k: r["id"] for k, r in _existing(db, org_id).items()}      # name -> product id (items from earlier chunks are here)
    def _dishlike(p: dict) -> bool:
        return p["action"] == "dish" or (p["action"] == "update" and p.get("target") == "dish")
    ordered = [x for x in res["rows"] if not _dishlike(x["plan"])] + [x for x in res["rows"] if _dishlike(x["plan"])]
    for x in ordered:
        plan = x["plan"]
        act = plan["action"]
        if act == "create":
            cat_id = hs.category_id_for(db, org_id, plan["kind"], plan["category"], made=cats)
            made = hs.make_product(db, org_id, plan["name"], plan["kind"], plan["base"], plan["packf"], category_id=cat_id)
            created += 1
            pid = made["id"]
            known[plan["name"].lower()] = pid
            if plan["qty"]:
                receive_new.setdefault(hs.place_for(db, org_id, property_id, plan["kind"]), []).append(_line(pid, plan))
        elif act == "stock":
            pid = plan["product_id"]
            stocked += 1
            receive_more.setdefault(hs.place_for(db, org_id, property_id, plan["kind"]), []).append(_line(pid, plan))
            if plan.get("set_category"):
                _set_category(db, org_id, pid, plan["kind"], plan["category"], cats)
        elif act == "levels":
            pid = plan["product_id"]
            updated += 1
            if plan.get("category"):
                _set_category(db, org_id, pid, plan["kind"], plan["category"], cats)
        elif act == "menu":
            pid = plan["product_id"]
        elif act == "dish":
            if _make_dish(db, org_id, property_id, plan, known):
                menu_made += 1
                done_rows += 1
            continue
        elif act == "update":
            if _apply_update(db, org_id, user_id, property_id, plan, known):
                updated += 1
                done_rows += 1
                if plan.get("menu") and _make_menu_for_item(db, org_id, property_id, plan["product_id"], plan["menu"]):
                    menu_made += 1
            continue
        else:
            continue
        done_rows += 1
        if plan.get("low"):
            hs._stock_call(stock.update_item, db, org_id, {"product_id": pid, "variant": "", "reorder_level": plan["low"]}, user_id=user_id)
        if plan.get("menu") and _make_menu_for_item(db, org_id, property_id, pid, plan["menu"]):
            menu_made += 1
    for note, groups in (("Starting stock (spreadsheet import)", receive_new), ("Stock added (spreadsheet import)", receive_more)):
        for loc, lines in groups.items():
            for i in range(0, len(lines), 100):
                hs._stock_call(stock.receive, db, org_id, user_id, {"location_id": loc, "note": note, "lines": lines[i:i + 100]})
    skipped = res["counts"]["rows"] - done_rows
    try:
        db.table("hospitality_stock_imports").insert({"org_id": org_id, "property_id": str(property_id), "user_id": user_id, "file_name": (file_name or "")[:200],
                                                      "created": created, "stocked": stocked, "skipped": skipped}).execute()
    except Exception:
        logger.warning("import log not saved (run migration 2027_01_27_stock_levels_import_1.sql)", exc_info=True)
    return {"created": created, "stocked": stocked, "updated": updated, "menu": menu_made, "skipped": skipped}


def _apply_update(db, org_id: str, user_id: Optional[str], property_id: Any, plan: dict, known: dict) -> bool:
    """STOCK-IMPORT-4: change an item (or a dish) that already exists. Never touches how much stock there is."""
    from app.services import restaurant_service as rest
    p = plan.get("patch") or {}
    try:
        if plan["target"] == "dish":
            body = {k: p[k] for k in ("name", "price_kobo", "outlet", "category") if k in p}
            if plan.get("lines") is not None:
                recipe = []
                for ln in plan["lines"]:
                    pid = known.get(ln["key"])
                    if not pid:
                        return False
                    recipe.append({"product_id": pid, "quantity": str(ln["qty"]), "unit": ln["base"]})
                body["recipe"] = recipe
            rest.update_item(db, org_id, plan["menu_id"], body)
            return True
        body: dict = {}
        if "name" in p:
            body["name"] = p["name"]
        if "pack_size" in p:
            body["pack_size"], body["pack_name"] = p["pack_size"], p.get("pack_name")
        if "category" in p:
            body["category"] = p["category"]
        if "low" in p:
            body["low_at"], body["low_unit"] = str(p["low"]), plan["base"]
        if body:
            hs.update_item(db, org_id, user_id, plan["product_id"], body)
        if "cost" in p:
            hs._stock_call(stock.update_item, db, org_id, {"product_id": plan["product_id"], "variant": "", "cost_price": p["cost"]}, user_id=user_id)
        mu = plan.get("menu_update")
        if mu:
            rest.update_item(db, org_id, mu["menu_id"], {"price_kobo": mu["price_kobo"], "outlet": mu["outlet"]})
        return True
    except hosp.HospError:
        logger.warning("update not saved for %s", plan.get("product_id") or plan.get("menu_id"), exc_info=True)
        return False


def _make_menu_for_item(db, org_id: str, property_id: Any, pid: Any, menu: dict) -> bool:
    """The item goes on the menu, one piece per sale. Bottled or canned: nothing to prepare."""
    from app.services import restaurant_service as rest
    try:
        rest.create_item(db, org_id, property_id, {"name": menu["name"], "outlet": menu["outlet"], "price_kobo": menu["price_kobo"], "needs_prep": False,
                                                   "recipe": [{"product_id": pid, "quantity": "1", "unit": "pcs"}]})
        return True
    except hosp.HospError:
        logger.warning("menu item not made for %s", menu.get("name"), exc_info=True)
        return False


def _make_dish(db, org_id: str, property_id: Any, plan: dict, known: dict) -> bool:
    from app.services import restaurant_service as rest
    recipe = []
    for ln in plan["lines"]:
        pid = known.get(ln["key"])
        if not pid:
            return False
        recipe.append({"product_id": pid, "quantity": str(ln["qty"]), "unit": ln["base"]})
    try:
        rest.create_item(db, org_id, property_id, {"name": plan["name"], "outlet": plan["outlet"], "price_kobo": plan["price_kobo"], "recipe": recipe,
                                                   **({"category": plan["category"]} if plan.get("category") else {})})
        return True
    except hosp.HospError:
        logger.warning("dish not made: %s", plan.get("name"), exc_info=True)
        return False


def _line(pid: Any, plan: dict) -> dict:
    return {"product_id": pid, "variant": "", "quantity": plan["qty"], **({"unit_cost": str(plan["cost"])} if plan.get("cost") is not None else {})}


def _set_category(db, org_id: str, pid: Any, kind: str, name: str, cats: dict) -> None:
    cid = hs.category_id_for(db, org_id, kind, name, made=cats)
    if cid:
        try:
            db.table("products").update({"category_id": cid, "subcategory_id": None, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", pid).execute()
        except Exception:
            logger.warning("category not set", exc_info=True)


# ───────────────────────────── the template ─────────────────────────────

def template_csv() -> bytes:
    buf = io.StringIO()
    import csv
    w = csv.writer(buf)
    w.writerow(HEADERS)
    for r in EXAMPLES:
        w.writerow(r)
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def template_xlsx(places: Optional[dict] = None) -> bytes:
    """An Excel workbook: the Items sheet (with drop-down lists) and a sheet of plain instructions and the hotel's own stock places."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation
    wb = Workbook()
    ws = wb.active
    ws.title = "Items"
    ws.append(HEADERS)
    for r in EXAMPLES:
        ws.append(r)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="0F172A")
        c.alignment = Alignment(vertical="center")
    for i, w in enumerate([20, 34, 14, 18, 14, 14, 12, 18, 18, 12, 16, 48], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    ws.freeze_panes = "A2"
    t = DataValidation(type="list", formula1='"Ingredient,Drink,Shop item,Room supply,Dish"', allow_blank=True)
    u = DataValidation(type="list", formula1='"pcs,kg,g,L,ml"', allow_blank=True)
    o = DataValidation(type="list", formula1='"Restaurant,Bar,Room service"', allow_blank=True)
    ws.add_data_validation(t)
    ws.add_data_validation(u)
    ws.add_data_validation(o)
    t.add("A2:A501")
    u.add("C2:C501")
    o.add("K2:K501")
    for r in range(2, 2 + len(EXAMPLES)):
        for c in ws[r]:
            c.font = Font(italic=True, color="64748B")
    ws2 = wb.create_sheet("How to fill in")
    notes = [
        "How to fill in the Items sheet",
        "",
        "One row per item. Delete the three EXAMPLE rows or leave them: rows starting with EXAMPLE are never imported.",
        "Type: Ingredient (kitchen), Drink (bar), Shop item (cigarettes, toothpaste and other goods you resell that are not drinks), Room supply (tissue, towels, soap) or Dish (a menu item you make).",
        "Name: how you want it to appear. Each name once. If it already exists, the quantity is added to its stock.",
        "Counted in: pcs for things counted one by one, kg or g for weight, L or ml for liquid. Leave blank for pcs.",
        "Opening quantity: how many you have right now, in the unit you chose (120 kg, 240 pcs). Blank means none yet.",
        "Cost each: what one unit cost you, in naira, per the unit you chose (per kg, per piece). Optional.",
        "Pack name and Pack size: for items bought in packs, for example crate and 12. Optional.",
        "Low-stock level: warn me when stock is at or below this number, in the unit you chose. Optional. Leave blank to use the group level.",
        "Category: Beer, Linen, Grains and so on. Optional. A new name makes a new category. For a Dish, it is the menu section, like Mains.",
        "Sell price: in naira. On an Ingredient, Drink or Shop item counted in pieces it also puts the item on the menu (one piece per sale). Required for a Dish.",
        "Sell at: Restaurant, Bar or Room service. Blank means Bar for drinks and shop items, and Restaurant for everything else.",
        "Ingredients (Dish rows only): what goes into one portion, like Rice, long grain 200 g; Vegetable oil 50 ml. Each ingredient must be in your stock list or on its own row in this file.",
        "A Dish row has no stock of its own: leave Counted in, Opening quantity and Cost each blank.",
        "",
        "Nothing is saved when you upload. You see every row first, fix anything marked red, then press Import.",
    ]
    for line in notes:
        ws2.append([line])
    ws2["A1"].font = Font(bold=True, size=14)
    ws2.column_dimensions["A"].width = 120
    if places:
        ws2.append([""])
        ws2.append(["Where each type is kept in your hotel"])
        ws2.cell(row=ws2.max_row, column=1).font = Font(bold=True)
        for kind in hs.KINDS:
            ws2.append([f"{KIND_LABEL[kind].split(' ', 1)[1].capitalize()}: {places.get(kind) or 'not chosen yet (set it in the hotel settings)'}"])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def place_names(db, org_id: str, property_id: Any) -> dict:
    """{kind: the name of the stock place} for the template's instructions."""
    out = {}
    s = hosp.get_settings(db, org_id, property_id)
    names = {}
    try:
        names = {str(r["id"]): r.get("name") for r in rs._rows(db.table("stock_locations").select("id, name").eq("org_id", org_id).execute())}
    except Exception:
        pass
    for kind, key in hs.KIND_SETTING.items():
        out[kind] = names.get(str(s.get(key))) if s.get(key) else None
    return out
