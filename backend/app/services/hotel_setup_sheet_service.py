"""
app/services/hotel_setup_sheet_service.py
-----------------------------------------
HOTEL-SETUP-PLAN-2: many menu or stock items at once on the set-up review screen. A template to download, and a file read
back into lines of the draft. Nothing is saved or created here: the owner checks the lines, then presses Save.
"""
from __future__ import annotations

import csv
import io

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
        "headers": ["Item", "Kind", "Counted in", "Opening qty"],
        "widths": [36, 20, 16, 16],
        "examples": [["EXAMPLE Rice, long grain", "Ingredient", "kg", "25"], ["EXAMPLE Bath towel", "Room supply", "pcs", "40"]],
        "lists": {"B": "Ingredient,Drink,Shop item,Room supply", "C": "pcs,kg,g,L,ml"},
        "aliases": {"name": {"item", "name", "itemname"}, "kind": {"kind", "type", "itemtype"}, "unit": {"countedin", "unit", "units"},
                    "qty": {"openingqty", "openingquantity", "openingstock", "quantity", "qty"}},
        "notes": ["One row per item you keep.", "Item: each name once.",
                  "Kind: Ingredient (kitchen), Drink (bar), Shop item (other goods you resell) or Room supply (tissue, towels, soap).",
                  "Counted in: pcs for things counted one by one, kg or g for weight, L or ml for liquid. Blank means pcs.",
                  "Opening qty: how much you have now, in the unit under Counted in. Optional.",
                  "Nothing goes into stock until Opsra approves your hotel and you confirm the numbers."],
    },
}


def _sheet(section: str) -> dict:
    if section not in SHEETS:
        raise hosp._bad("Upload is for the menu and stock only.", "section")
    return SHEETS[section]


def template_csv(section: str) -> bytes:
    s = _sheet(section)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(s["headers"])
    w.writerows(s["examples"])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def template_xlsx(section: str) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation
    s = _sheet(section)
    wb = Workbook()
    ws = wb.active
    ws.title = s["title"]
    ws.append(s["headers"])
    for r in s["examples"]:
        ws.append(r)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="0F172A")
    for row in ws.iter_rows(min_row=2, max_row=1 + len(s["examples"])):
        for c in row:
            c.font = Font(italic=True, color="64748B")
    for i, width in enumerate(s["widths"]):
        ws.column_dimensions[chr(65 + i)].width = width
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


def read_file(section: str, data: bytes, filename: str) -> dict:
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
    return {"rows": plan.CLEANERS[section](rows), "notes": notes[:20]}
