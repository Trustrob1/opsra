"""
backend/app/services/hospitality_stock_import_service.py
STOCK-IMPORT-1 - add many hotel stock items at once from a spreadsheet (.xlsx or .csv).

One sheet, one row per item, a Type column says what it is: Ingredient (kitchen), Drink (bar) or Room supply (housekeeping).
Dishes and things to sell at reception come in the next phase; a row with those types is listed as "not yet" and skipped.

Three steps, so nothing is saved by surprise:
  read_file   the file -> plain rows (nothing is checked, nothing saved)
  check       the rows -> for each one OK / Check / Fix, a plain sentence of what will happen. Writes nothing.
  commit      checks again, then creates the new items and saves their opening stock (one "Starting stock" entry per place),
              adds stock to items that already exist, and skips every row that needs a fix. Safe to run twice: the same name
              is never made twice.
Quantities are whole numbers in the smallest unit like the rest of hotel stock; people type kg or L (decimals ok) and it is converted.
"""
from __future__ import annotations

import io
import logging
import re
from typing import Any, Optional

from app.services import catalog_import_service as filelib
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

MAX_ROWS = 500
CHUNK = 100                      # rows saved per request, so one request never runs long

HEADERS = ["Type", "Name", "Counted in", "Opening quantity", "Cost each", "Pack name", "Pack size", "Low-stock level", "Category"]
EXAMPLES = [
    ["Ingredient", "EXAMPLE Rice, long grain", "kg", "120", "1450", "", "", "20", "Grains"],
    ["Drink", "EXAMPLE Star beer 60cl", "pcs", "240", "850", "crate", "12", "48", "Beer"],
    ["Room supply", "EXAMPLE Bath towel", "pcs", "90", "3200", "", "", "20", "Linen"],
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
}
KIND_LABEL = {"ingredient": "an ingredient", "drink": "a drink", "consumable": "a room supply"}
KIND_PLACE_NAME = {"ingredient": "kitchen", "drink": "bar", "consumable": "housekeeping"}
TYPE_WORDS = {
    "ingredient": "ingredient", "ingredients": "ingredient", "kitchen": "ingredient", "food item": "ingredient",
    "drink": "drink", "drinks": "drink", "bar": "drink", "bar drink": "drink",
    "room supply": "consumable", "room supplies": "consumable", "supply": "consumable", "supplies": "consumable",
    "housekeeping": "consumable", "consumable": "consumable", "room": "consumable", "room item": "consumable",
}
NOT_YET = {"dish", "dishes", "menu", "menu item", "sellable", "something else to sell", "shop", "retail", "for sale", "item for sale"}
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


def _check_row(row: dict, existing: dict, places: dict, seen: dict, update_levels: bool) -> dict:
    msgs: list = []
    plan: dict = {"action": "skip"}
    n = row.get("n")
    raw_type = _cell(row.get("type")).lower()
    name = _cell(row.get("name"))
    kind = TYPE_WORDS.get(raw_type)
    if raw_type in NOT_YET:
        _fix(msgs, "Dishes and shop items can't be uploaded yet. Add them one by one for now.")
    elif not kind:
        _fix(msgs, "Type must be Ingredient, Drink or Room supply." if raw_type else "Type is blank. Use Ingredient, Drink or Room supply.")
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
        _chk(msgs, "Counted in is blank. Using pieces.")
    else:
        base, entered = pair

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
    if _cell(row.get("sell")):
        _chk(msgs, "Selling prices are not uploaded yet. It is ignored for now.")

    what = ""
    have = existing.get(name.lower()) if name else None
    if have and kind and base:
        hm = hs.meta(have)
        if (hm["kind"], hm["unit"]) != (kind, base):
            _fix(msgs, f"“{name}” already exists as {KIND_LABEL[hm['kind']]} counted in {hm['unit']}. Rename this one or fix its type and unit.")
        elif qty:
            _chk(msgs, f"Already exists: will add {hs.label_qty(qty, base)} to its stock.")
            plan = {"action": "stock", "product_id": have["id"], "kind": kind, "base": base, "qty": qty, "cost": cost, "low": low if update_levels else None,
                    "category": category if update_levels else "", "set_category": bool(update_levels and category)}
            what = f"Add {hs.label_qty(qty, base)} to what you have"
        else:
            _chk(msgs, "Already exists and there is no quantity to add. Skipped.")
            plan = {"action": "levels", "product_id": have["id"], "kind": kind, "base": base, "low": low, "category": category} if update_levels and (low or category) else {"action": "skip"}
            what = "Skipped: already there"
    elif kind and base and name:
        plan = {"action": "create", "name": name, "kind": kind, "base": base, "qty": qty, "cost": cost, "low": low, "packf": packf, "category": category}
        bits = [f"Create {KIND_LABEL[kind].split(' ', 1)[1]}"]
        if qty:
            bits.append(f"starting stock {hs.label_qty(qty, base)}")
        what = ", ".join(bits)
    fixed = any(m["level"] == "fix" for m in msgs)
    status = "fix" if fixed else ("check" if msgs else "ok")
    if fixed:
        plan, what = {"action": "skip"}, "Not imported until fixed"
    return {"n": n, "status": status, "messages": msgs, "what": what, "plan": plan,
            "type": kind or _cell(row.get("type")), "name": name}


def _existing(db, org_id: str) -> dict:
    return {str(r.get("title") or "").lower(): r for r in hs._rows_all(db, org_id)}


def check(db, org_id: str, property_id: Any, rows: list, options: Optional[dict] = None, with_plan: bool = False) -> dict:
    """Checks every row and says what would happen. Writes nothing."""
    options = options or {}
    if not isinstance(rows, list) or not rows:
        raise hosp._bad("There are no rows to check.", "rows")
    if len(rows) > MAX_ROWS:
        raise hosp._bad(f"Keep it to {MAX_ROWS} items at a time.", "rows")
    existing = _existing(db, org_id)
    places = {k: hs.place_for(db, org_id, property_id, k) for k in hs.KINDS}
    seen: dict = {}
    out = [_check_row(r if isinstance(r, dict) else {}, existing, places, seen, bool(options.get("update_levels"))) for r in rows]
    counts = {"rows": len(out), "ok": sum(x["status"] == "ok" for x in out), "check": sum(x["status"] == "check" for x in out),
              "fix": sum(x["status"] == "fix" for x in out)}
    counts["importable"] = sum(1 for x in out if x["plan"]["action"] in ("create", "stock", "levels"))
    if not with_plan:
        for x in out:
            x.pop("plan", None)
    return {"rows": out, "counts": counts}


# ───────────────────────────── 3. commit ─────────────────────────────

def commit(db, org_id: str, user_id: Optional[str], property_id: Any, rows: list, options: Optional[dict] = None, file_name: str = "") -> dict:
    """Checks again, then saves what is importable. Rows that need a fix are skipped."""
    options = options or {}
    if len(rows or []) > CHUNK:
        raise hosp._bad(f"Save {CHUNK} items at a time.", "rows")
    res = check(db, org_id, property_id, rows, options, with_plan=True)
    hs._stock_call(stock._require_on, db, org_id)
    cats: dict = {}
    receive_new: dict = {}                   # place -> lines for starting stock of new items
    receive_more: dict = {}                  # place -> lines for stock added to items that already exist
    created = stocked = updated = 0
    for x in res["rows"]:
        plan = x["plan"]
        act = plan["action"]
        if act == "create":
            cat_id = hs.category_id_for(db, org_id, plan["kind"], plan["category"], made=cats)
            made = hs.make_product(db, org_id, plan["name"], plan["kind"], plan["base"], plan["packf"], category_id=cat_id)
            created += 1
            pid = made["id"]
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
        else:
            continue
        if plan.get("low"):
            hs._stock_call(stock.update_item, db, org_id, {"product_id": pid, "variant": "", "reorder_level": plan["low"]}, user_id=user_id)
    for note, groups in (("Starting stock (spreadsheet import)", receive_new), ("Stock added (spreadsheet import)", receive_more)):
        for loc, lines in groups.items():
            for i in range(0, len(lines), 100):
                hs._stock_call(stock.receive, db, org_id, user_id, {"location_id": loc, "note": note, "lines": lines[i:i + 100]})
    skipped = res["counts"]["rows"] - created - stocked - updated
    try:
        db.table("hospitality_stock_imports").insert({"org_id": org_id, "property_id": str(property_id), "user_id": user_id, "file_name": (file_name or "")[:200],
                                                      "created": created, "stocked": stocked, "skipped": skipped}).execute()
    except Exception:
        logger.warning("import log not saved (run migration 2027_01_27_stock_levels_import_1.sql)", exc_info=True)
    return {"created": created, "stocked": stocked, "updated": updated, "skipped": skipped}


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
    for i, w in enumerate([20, 34, 14, 18, 14, 14, 12, 18, 18], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    ws.freeze_panes = "A2"
    t = DataValidation(type="list", formula1='"Ingredient,Drink,Room supply"', allow_blank=True)
    u = DataValidation(type="list", formula1='"pcs,kg,g,L,ml"', allow_blank=True)
    ws.add_data_validation(t)
    ws.add_data_validation(u)
    t.add("A2:A501")
    u.add("C2:C501")
    for r in range(2, 5):
        for c in ws[r]:
            c.font = Font(italic=True, color="64748B")
    ws2 = wb.create_sheet("How to fill in")
    notes = [
        "How to fill in the Items sheet",
        "",
        "One row per item. Delete the three EXAMPLE rows or leave them: rows starting with EXAMPLE are never imported.",
        "Type: Ingredient (kitchen), Drink (bar) or Room supply (tissue, towels, soap). Dishes and shop items come later.",
        "Name: how you want it to appear. Each name once. If it already exists, the quantity is added to its stock.",
        "Counted in: pcs for things counted one by one, kg or g for weight, L or ml for liquid. Leave blank for pcs.",
        "Opening quantity: how many you have right now, in the unit you chose (120 kg, 240 pcs). Blank means none yet.",
        "Cost each: what one unit cost you, in naira, per the unit you chose (per kg, per piece). Optional.",
        "Pack name and Pack size: for items bought in packs, for example crate and 12. Optional.",
        "Low-stock level: warn me when stock is at or below this number, in the unit you chose. Optional. Leave blank to use the group level.",
        "Category: Beer, Linen, Grains and so on. Optional. A new name makes a new category.",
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
