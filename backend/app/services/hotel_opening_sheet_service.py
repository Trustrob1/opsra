"""
app/services/hotel_opening_sheet_service.py
-------------------------------------------
SETUP-COUNT-XL-1 (screens 128-129). The Count step by spreadsheet: one sheet per branch with its items already listed and
a column for each place, filled in and uploaded. Reading it only fills the boxes on screen; nothing is saved here.
Same owner, approval and 30-day rules as the count itself.
"""
from __future__ import annotations

import io
import re

from app.services import catalog_import_service as tables
from app.services import hospitality_service as hosp
from app.services import hotel_opening_stock_service as stock

SPARE = "Spare in the store"
_NUMBER = re.compile(r"^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,3})?$")   # the same numbers the screen accepts
_UNIT = {"pcs": "pieces", "L": "litres", "g": "grams"}
_NOT_HERE = "-"


def _branch(db, org_id: str, user: dict, property_id: str, edit: bool) -> dict:
    """{id, name, columns: [(box, heading)], items: [{id, name, unit, boxes, values}]} - as the Count step shows it."""
    result = stock._need_open(db, org_id, user).get("result") or {}
    found = next((b for b in stock._branches(db, org_id, set(result.get(stock.RECORDED) or []), set(result.get(stock.COUNTED) or []))
                  if b["id"] == property_id), None)
    if not found:
        raise hosp._missing("Property")
    places: dict = {}
    items: list = []
    for g in ([*found["saved"], *found["groups"]] if edit else found["groups"]):
        for p in g["places"]:
            places.setdefault(p["id"], p["name"])
        for i in g["items"]:
            boxes = [*i["places"], *([stock.STORE] if i["store"] else [])]
            if edit or "saved" in i:
                values = {x: str((i.get("saved") or {}).get(x) or "") for x in boxes}
            else:      # the sign-up sheet's number sits in the first box
                values = {x: str(i["sheet_qty"] or "") if n == 0 else "" for n, x in enumerate(boxes)}
            items.append({"id": i["product_id"], "name": str(i["name"] or ""), "unit": i["unit"], "boxes": boxes, "values": values})
    if not items:
        raise hosp._bad("There is nothing to count in this branch.", "property_id")
    used = {x for i in items for x in i["boxes"]}
    columns, seen = [], set()
    for box, name in [*places.items(), (stock.STORE, SPARE)]:
        if box not in used:
            continue
        heading, n = str(name), 1
        while heading.lower() in seen:
            n += 1
            heading = f"{name} ({n})"
        seen.add(heading.lower())
        columns.append((box, heading))
    items.sort(key=lambda i: i["name"].lower())
    return {"id": property_id, "name": found["name"], "columns": columns, "items": items}


def _safe(text: str) -> str:
    """A name that starts like a formula stays text."""
    return f"'{text}" if text[:1] in "=+-@" else text


def sheet(db, org_id: str, user: dict, property_id: str, edit: bool = False) -> tuple:
    """(file name, xlsx bytes)."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    b = _branch(db, org_id, user, property_id, edit)
    wb = Workbook()
    ws = wb.active
    ws.title = "Count"
    head = ["Item", "Counted in", *[h for _, h in b["columns"]], f"ID {b['id']}"]
    ws.append([_safe(h) for h in head])
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="14213D")
        c.alignment = Alignment(wrap_text=True, vertical="center")
    grey = PatternFill("solid", fgColor="E5E7EB")
    for i in b["items"]:
        row = [_safe(i["name"]), _UNIT.get(i["unit"], i["unit"])]
        for box, _ in b["columns"]:
            v = i["values"].get(box, "")
            row.append(_NOT_HERE if box not in i["boxes"] else (float(v.replace(",", "")) if "." in v else int(v.replace(",", ""))) if _NUMBER.match(v) else None)
        ws.append([*row, i["id"]])
        for n, (box, _) in enumerate(b["columns"]):
            if box not in i["boxes"]:
                ws.cell(ws.max_row, n + 3).fill = grey
    ws.column_dimensions["A"].width = 34
    ws.column_dimensions["B"].width = 12
    for n in range(len(b["columns"])):
        ws.column_dimensions[get_column_letter(n + 3)].width = 18
    ws.column_dimensions[get_column_letter(len(head))].hidden = True
    ws.freeze_panes = "C2"
    out = io.BytesIO()
    wb.save(out)
    slug = re.sub(r"[^a-z0-9]+", "-", str(b["name"]).lower()).strip("-") or "branch"
    return f"stock-count-{slug}.xlsx", out.getvalue()


def read(db, org_id: str, user: dict, property_id: str, data: bytes, filename: str, edit: bool = False) -> dict:
    """{counts: {product_id: {box: text}}, filled, flagged: [[product_id, box]], issues: [text], more}. Writes nothing."""
    b = _branch(db, org_id, user, property_id, edit)
    try:
        rows = tables.read_table(data, filename)
    except tables.FileProblem as exc:
        raise hosp._bad(str(exc), "file")
    head = [str(c).strip() for c in (rows[0] if rows else [])]
    low = [h.lstrip("'").lower() for h in head]
    mark = next((n for n, h in enumerate(low) if h.startswith("id ")), None)
    if mark is not None and low[mark][3:].strip() != b["id"].lower():
        raise hosp._bad("This sheet is for another branch. Download the sheet for this one.", "file")
    at = {box: low.index(h.lower()) for box, h in b["columns"] if h.lower() in low}
    if "item" not in low or not at:
        raise hosp._bad("This is not the count sheet. Press “Download sheet”, fill that one in and upload it.", "file")
    name_at = low.index("item")
    by_id = {i["id"]: i for i in b["items"]}
    by_name = {i["name"].strip().lower(): i for i in b["items"]}
    counts: dict = {}
    flagged: list = []
    issues: list = []

    def cell(row: list, n) -> str:
        return str(row[n]).strip() if n is not None and n < len(row) else ""

    for row in rows[1:]:
        name = cell(row, name_at).lstrip("'")
        item = by_id.get(cell(row, mark)) or by_name.get(name.lower())
        if not item:
            if name:
                issues.append(f"{name}: this item is not on your list for this branch, so it was left out.")
            continue
        if item["id"] in counts:
            issues.append(f"{item['name']}: listed twice. The first row was used.")
            continue
        got: dict = {}
        for box, heading in b["columns"]:
            if box not in at:
                continue
            value = cell(row, at[box])
            value = "" if value == _NOT_HERE else value
            if box not in item["boxes"]:
                if value:
                    issues.append(f"{item['name']}: not kept at {heading}, so that number was left out.")
                continue
            if value and not _NUMBER.match(value):
                left = "That figure was not changed" if edit else "That box was left empty"
                issues.append(f"{item['name']}, {heading}: “{value[:30]}” is not a number. {left}, please type it.")
                flagged.append([item["id"], box])
                if edit:          # an empty box would be saved as none
                    continue
                value = ""
            got[box] = value
        counts[item["id"]] = got
    if not counts:
        raise hosp._bad("None of the rows match the items in this branch.", "file")
    filled = sum(1 for got in counts.values() if any(got.values()))
    return {"counts": counts, "filled": filled, "flagged": flagged, "issues": issues[:12], "more": max(0, len(issues) - 12)}
