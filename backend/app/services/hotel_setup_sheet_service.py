"""
app/services/hotel_setup_sheet_service.py
-----------------------------------------
HOTEL-SETUP-PLAN-2: many menu or stock items at once on the set-up review screen. A template to download, and a file read
back into lines of the draft. Nothing is saved or created here: the owner checks the lines, then presses Save.

HOTEL-SETUP-EXCEL-1: a Selling price column for stock, one "<place> price" column for each sales point, and "my list":
the same sheet already filled with what the owner has listed.
"""
from __future__ import annotations

import csv
import io
import re

from app.services import catalog_import_service as filelib
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_import_service as himp
from app.services import hotel_setup_plan_service as plan

SHEETS = {
    "menu": {
        "title": "Menu", "limit": plan.MAX_MENU,
        "headers": ["Item", "Price", "Sold in", "Group"],
        "widths": [36, 14, 18, 22],
        "examples": [["EXAMPLE Jollof rice and chicken", "4500", "Restaurant", "Mains"], ["EXAMPLE Bottled water", "500", "Bar", "Drinks"]],
        "lists": {"C": "Restaurant,Bar,Room service"},
        "aliases": {"name": {"item", "name", "itemname", "dish", "menuitem"}, "price": {"price", "sellprice", "sellingprice"},
                    "outlet": {"soldin", "sellat", "soldat", "outlet"}, "category": {"group", "category"}},
        "notes": ["One row per thing you sell.", "Item: the name as guests will see it. Each name once.",
                  "Price: in naira, like 4500. A blank price stays blank until you fill it in.",
                  "Sold in: Restaurant, Bar or Room service. Blank means Restaurant.", "Group: Mains, Drinks and so on. Optional."],
    },
    "stock": {
        "title": "Stock", "limit": plan.MAX_STOCK,
        "headers": ["Item", "Kind", "Counted in", "Opening qty", "Selling price"],
        "widths": [36, 20, 16, 16, 16],
        "examples": [["EXAMPLE Rice, long grain", "Ingredient", "kg", "25", ""], ["EXAMPLE Soft drink", "Drink", "pcs", "40", "500"]],
        "lists": {"B": "Ingredient,Drink,Shop item,Room supply", "C": "pcs,kg,g,L,ml"},
        "aliases": {"name": {"item", "name", "itemname"}, "kind": {"kind", "type", "itemtype"}, "unit": {"countedin", "unit", "units"},
                    "qty": {"openingqty", "openingquantity", "openingstock", "quantity", "qty"},
                    "sell": {"sellingprice", "sellprice", "price"}},
        "notes": ["One row per item you keep.", "Item: each name once.",
                  "Kind: Ingredient (kitchen), Drink (bar), Shop item (other goods you resell) or Room supply (tissue, towels, soap).",
                  "Counted in: pcs for things counted one by one, kg or g for weight, L or ml for liquid. Blank means pcs.",
                  "Opening qty: how much you have now, in the unit under Counted in. Optional.",
                  "Selling price: in naira, only for drinks and shop items. Optional.",
                  "Nothing goes into stock until Opsra approves your hotel and you confirm the numbers."],
    },
}


def _sheet(section: str) -> dict:
    if section not in SHEETS:
        raise hosp._bad("Upload is for the menu and stock only.", "section")
    return SHEETS[section]


NOT_SOLD_WORDS = ("no", "not sold")
PLACE_HEAD = re.compile(r"^(.*?)\s+price(?:\s*\((.*)\))?$", re.IGNORECASE)
PLACE_NOTE = "A “place price” column: fill it only where that place charges differently. Write no if it does not sell the item. A blank keeps what you already had, or the normal price."


def place_columns(draft: dict) -> list:
    """[(heading, point name, [branch ids])]. A column per place; per place and branch when more than one branch has places."""
    with_points = [(i, b) for i, b in enumerate((draft or {}).get("branches") or []) if b.get("points")]
    out: list = []
    seen: dict = {}
    for i, b in with_points:
        for p in b["points"]:
            if len(with_points) > 1:
                out.append((f"{p['name']} price ({plan.branch_name(draft, i)})", p["name"], [b["id"]]))
            elif p["name"].lower() not in seen:
                seen[p["name"].lower()] = True
                out.append((f"{p['name']} price", p["name"], [b["id"]]))
    return out


def _with_places(section: str, draft: dict) -> dict:
    s = _sheet(section)
    extra = place_columns(draft) if draft else []
    if not extra:
        return s
    pad = [""] * len(extra)
    return {**s, "headers": s["headers"] + [h for h, _, _ in extra], "widths": s["widths"] + [24] * len(extra),
            "examples": [r + pad for r in s["examples"]], "notes": s["notes"] + [PLACE_NOTE]}


def _money(kobo) -> str:
    if not kobo:
        return ""
    return f"{kobo / 100:.2f}" if kobo % 100 else str(kobo // 100)


def _text(value: str) -> str:
    """A cell that a spreadsheet would run as a formula is kept as plain words."""
    return f"'{value}" if value[:1] in ("=", "+", "-", "@") else value


def my_rows(section: str, draft: dict) -> list:
    """The owner's own list in the sheet's columns."""
    extra = place_columns(draft)
    priced = {(r["branch"], r["point"].lower(), r["item"].lower()): "no" if r["not_sold"] else _money(r["price_kobo"])
              for r in draft.get("place_prices") or []}
    out = []
    for r in draft.get(section) or []:
        if not r.get("name"):
            continue
        if section == "menu":
            row = [_text(r["name"]), _money(r["price_kobo"]), {"bar": "Bar", "room_service": "Room service"}.get(r["outlet"], "Restaurant"), _text(r["category"])]
        else:
            kind = {"ingredient": "Ingredient", "drink": "Drink", "shop": "Shop item", "consumable": "Room supply"}.get(r["kind"], "")
            unit = r.get("qty_unit") or plan.QTY_UNIT[r["unit"]]
            row = [_text(r["name"]), kind, unit, r.get("qty") or "", _money(r.get("sell_price_kobo"))]
        row += [next((priced[(b, point.lower(), r["name"].lower())] for b in ids if (b, point.lower(), r["name"].lower()) in priced), "")
                for _, point, ids in extra]
        out.append(row)
    return out


def template_csv(section: str) -> bytes:
    s = _sheet(section)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(s["headers"])
    w.writerows(s["examples"])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def template_xlsx(section: str, draft: dict = None, mine: bool = False) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation
    from openpyxl.utils import get_column_letter
    s = _with_places(section, draft)
    rows = my_rows(section, draft) if mine and draft else []
    rows = rows or s["examples"]
    wb = Workbook()
    ws = wb.active
    ws.title = s["title"]
    ws.append(s["headers"])
    for r in rows:
        ws.append(r)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="0F172A")
    if rows is s["examples"]:
        for row in ws.iter_rows(min_row=2, max_row=1 + len(rows)):
            for c in row:
                c.font = Font(italic=True, color="64748B")
    for i, width in enumerate(s["widths"]):
        ws.column_dimensions[get_column_letter(i + 1)].width = width
    ws.freeze_panes = "A2"
    for col, options in s["lists"].items():
        dv = DataValidation(type="list", formula1=f'"{options}"', allow_blank=True)
        ws.add_data_validation(dv)
        dv.add(f"{col}2:{col}{s['limit'] + 1}")
    info = wb.create_sheet("How to fill in")
    for line in [f"How to fill in the {s['title']} sheet", "", *s["notes"], "", "Rows starting with EXAMPLE are never imported."]:
        info.append([line])
    info.column_dimensions["A"].width = 110
    for c in info["A"]:
        c.alignment = Alignment(wrap_text=True, vertical="top")
    info["A1"].font = Font(bold=True)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def read_file(section: str, data: bytes, filename: str, draft: dict = None) -> dict:
    """The file as lines of the draft. {rows, notes}: a value that can't be understood is left blank and said in notes."""
    s = _sheet(section)
    try:
        table = filelib.read_table(data, filename)
    except filelib.FileProblem as e:
        raise hosp._bad(str(e), "file")
    table = [(i, r) for i, r in enumerate(table, start=1) if any(himp._cell(c) for c in r)]
    if not table:
        raise hosp._bad("That file has no rows. Download the template to start from.", "file")
    head = [himp._key(h) for h in table[0][1]]
    where = {f: next((i for i, h in enumerate(head) if h in names), -1) for f, names in s["aliases"].items()}
    if where["name"] < 0:
        raise hosp._bad("The first line must have the column “Item”. Download the template to start from.", "file")
    rows: list = []
    at: dict = {}
    notes: list = []
    columns = []          # (position in the file, point name, branch ids)
    branches = (draft or {}).get("branches") or []
    for i, raw in enumerate(table[0][1]):
        heading = " ".join(himp._cell(raw).split())
        found = PLACE_HEAD.match(heading)
        if not found or i in where.values() or himp._key(heading) in ("sellingprice", "sellprice"):
            continue
        point, branch = found.group(1).strip(), (found.group(2) or "").strip().lower()
        ids = [b["id"] for n, b in enumerate(branches) if any(p["name"].lower() == point.lower() for p in b.get("points") or [])
               and (not branch or plan.branch_name(draft, n).lower() == branch)]
        if ids:
            columns.append((i, point, ids))
        else:
            notes.append(f"The column “{heading}” is not one of your places, so it was not read.")
    place_prices: dict = {}
    for n, r in table[1:]:
        cell = {f: (himp._cell(r[i]) if 0 <= i < len(r) else "") for f, i in where.items()}
        name = cell["name"]
        if not name or name.startswith("EXAMPLE"):
            continue
        if len(name) > 80:
            notes.append(f"Row {n}: the name was shortened to 80 characters.")
        if section == "menu":
            price = None
            try:
                price = himp._price(cell.get("price"))
            except ValueError:
                notes.append(f"Row {n}: the price “{cell.get('price')}” could not be read, so it is blank.")
            word = cell.get("outlet", "").lower()
            outlet = himp.OUTLET_WORDS.get(word, "restaurant")
            if word and word not in himp.OUTLET_WORDS:
                notes.append(f"Row {n}: “{cell['outlet']}” is not Restaurant, Bar or Room service, so Restaurant is used.")
            row = {"name": name, "price_kobo": price, "outlet": outlet, "category": cell.get("category", "")}
        else:
            word = cell.get("kind", "").lower()
            kind = himp.TYPE_WORDS.get(word, "")
            unit_word = cell.get("unit", "").lower()
            pair = himp.UNIT_WORDS.get(unit_word)
            if unit_word and not pair:
                notes.append(f"Row {n}: “{cell['unit']}” is not a unit we know, so pieces is used.")
            row = {"name": name, "kind": kind if kind in plan.KINDS else "", "unit": pair[0] if pair else "pcs"}
            qty = cell.get("qty", "").strip()
            if qty:
                if plan._QTY.match(qty):
                    row.update(qty=qty, qty_unit=("L" if pair[1] == "l" else pair[1]) if pair else "pcs")
                else:
                    notes.append(f"Row {n}: the quantity “{qty}” could not be read, so it is blank.")
        if section == "stock" and cell.get("sell"):
            try:
                sell = himp._price(cell["sell"])
                if sell and row["kind"] not in ("drink", "shop", ""):
                    notes.append(f"Row {n}: only drinks and shop items are sold, so the selling price of “{name}” is not used.")
                elif sell:
                    row["sell_price_kobo"] = sell
            except ValueError:
                notes.append(f"Row {n}: the selling price “{cell['sell']}” could not be read, so it is blank.")
        for i, point, ids in columns:
            word = himp._cell(r[i]).strip() if i < len(r) else ""
            if not word:
                continue
            price, gone = None, word.lower() in NOT_SOLD_WORDS
            if not gone:
                try:
                    price = himp._price(word)
                except ValueError:
                    notes.append(f"Row {n}: the {point} price “{word}” could not be read. Type it as a number.")
            if price or gone:
                for b in ids:
                    place_prices[(b, point.lower(), name[:80].lower())] = {"branch": b, "point": point, "item": name[:80], "price_kobo": price, "not_sold": gone}
        key = name[:80].lower()
        if key in at:
            notes.append(f"Row {n}: “{name}” is in the file twice. The later row is used.")
            rows[at[key]] = row
        else:
            at[key] = len(rows)
            rows.append(row)
    if not rows:
        raise hosp._bad("No items were found in that file. The sample rows are not imported.", "file")
    if len(rows) > s["limit"]:
        raise hosp._bad(f"That file has {len(rows)} items. You can list up to {s['limit']} here.", "file")
    return {"rows": plan.CLEANERS[section](rows), "place_prices": list(place_prices.values()), "notes": notes[:20]}
