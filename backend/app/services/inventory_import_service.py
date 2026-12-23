"""
app/services/inventory_import_service.py
----------------------------------------
INV-IMPORT-1: add many products, sizes and opening stock to Inventory > Stock from one spreadsheet (CSV or Excel).

One row = one product (or one size of a product) at one place. A product with sizes, or stock in several places,
simply uses more rows. Columns (the heading can be written many ways; only Product name is required):

  Product name, Size, Selling price, Category, Subcategory, SKU, Barcode, Cost price, Low-stock level, Location, Opening quantity

Rules: nothing is saved by read() or check(); commit() saves only rows with no "fix" message. A product that already
exists is never changed except for its stock (opening quantity, cost, low-stock level, SKU, barcode): its price, sizes and
category are left alone. Stock is received into the place named on the row (blank = the only / default place).
"""
from __future__ import annotations

import difflib
import io
import logging
import re
from decimal import Decimal, InvalidOperation
from typing import Any, Optional

from app.services import catalog_import_service as filelib
from app.services import catalog_service as catalog
from app.services import inventory_service as stock
from app.services import product_category_service as pcats

logger = logging.getLogger(__name__)

MAX_ROWS = 500
CHUNK = 80                       # about this many rows are saved per request (a product's rows are never split)
MAX_QTY = 1_000_000
HEADERS = ["Product name", "Size", "Selling price", "Category", "Subcategory", "SKU", "Barcode", "Cost price", "Low-stock level", "Location", "Opening quantity"]
FIELD_ALIASES = {
    "name": {"productname", "product", "name", "item", "itemname", "title", "productitem"},
    "size": {"size", "variant", "option", "sizes", "type", "model"},
    "price": {"sellingprice", "price", "saleprice", "sellprice", "unitprice", "retailprice", "sellingpricengn"},
    "category": {"category", "group", "department"},
    "sub": {"subcategory", "subgroup", "subcat"},
    "sku": {"sku", "code", "productcode", "itemcode"},
    "barcode": {"barcode", "ean", "upc", "gtin"},
    "cost": {"costprice", "cost", "costeach", "buyingprice", "purchaseprice", "unitcost"},
    "low": {"lowstocklevel", "lowstock", "reorderlevel", "reorderpoint", "minimumstock", "minstock", "alertlevel"},
    "location": {"location", "place", "warehouse", "store", "branch", "showroom"},
    "qty": {"openingquantity", "quantity", "qty", "openingstock", "stock", "onhand", "instock", "count"},
    "id": {"id", "productid", "ref"},
}
_NAIRA = re.compile(r"(?i)^\s*(ngn|n|₦)\s*")
_DECIMAL_COMMA = re.compile(r"^\d+,\d{1,2}$")


def _key(h: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(h or "").lower())


def _cell(v: Any) -> str:
    return " ".join(str(v if v is not None else "").split())


def _num_text(v: Any) -> str:
    return _NAIRA.sub("", _cell(v)).replace(" ", "")


def _fix(msgs: list, text: str) -> None:
    msgs.append({"level": "fix", "text": text})


def _chk(msgs: list, text: str) -> None:
    msgs.append({"level": "check", "text": text})


def _bad(message: str, field: Optional[str] = None) -> stock.StockError:
    return stock.StockError("VALIDATION_ERROR", message, 422, field)


# ───────────────────────────── 1. read ─────────────────────────────

def read_file(data: bytes, filename: str) -> list:
    """Spreadsheet -> [{n, name, size, price, category, sub, sku, barcode, cost, low, location, qty}] (n = the row number in the file)."""
    try:
        table = filelib.read_table(data, filename)
    except filelib.FileProblem as e:
        raise _bad(str(e), "file")
    table = [(i, r) for i, r in enumerate(table, start=1) if any(_cell(c) for c in r)]
    if not table:
        raise _bad("That file has no rows. Put the column names on the first line, then one product per line.", "file")
    head = [_key(h) for h in table[0][1]]
    where = {f: next((i for i, h in enumerate(head) if h in names), -1) for f, names in FIELD_ALIASES.items()}
    if where["name"] < 0:
        raise _bad("The first line must have the column “Product name”. Download the template to start from.", "file")
    out = []
    for n, r in table[1:]:
        row = {f: (_cell(r[i]) if 0 <= i < len(r) else "") for f, i in where.items()}
        if row["name"].startswith("EXAMPLE") or not any(row.values()):
            continue                                   # the sample rows of the template are never imported
        row["n"] = n
        out.append(row)
    if not out:
        raise _bad("No products were found in that file. The sample rows are not imported.", "file")
    if len(out) > MAX_ROWS:
        raise _bad(f"That file has {len(out)} rows. Keep it to {MAX_ROWS} or fewer and upload the rest as a second file.", "file")
    return out


# ───────────────────────────── 2. check ─────────────────────────────

def _rows(res) -> list:
    return list(getattr(res, "data", None) or [])


def _money(raw: Any, what: str, msgs: list, cap: int = 100_000_000_000) -> Optional[Decimal]:
    t = _num_text(raw)
    if not t:
        return None
    if _DECIMAL_COMMA.match(t):
        _fix(msgs, f"{what} looks like a decimal comma (“{t}”). Use a dot, for example 650.50, or write 6,500 as 6500.")
        return None
    try:
        d = Decimal(t.replace(",", ""))
    except InvalidOperation:
        _fix(msgs, f"{what} must be a number, like 3500.")
        return None
    if d < 0 or d > cap:
        _fix(msgs, f"{what} is out of range.")
        return None
    if d != d.quantize(Decimal("0.01")):
        _fix(msgs, f"{what} can have at most 2 decimal places.")
        return None
    return d


def _whole(raw: Any, what: str, msgs: list) -> Optional[int]:
    t = _num_text(raw)
    if not t:
        return None
    try:
        d = Decimal(t.replace(",", ""))
    except InvalidOperation:
        _fix(msgs, f"{what} must be a whole number, like 24.")
        return None
    if d != d.to_integral_value():
        _fix(msgs, f"{what} is counted in whole units. Use a whole number.")
        return None
    if d < 0 or d > MAX_QTY:
        _fix(msgs, f"{what} must be from 0 to {MAX_QTY:,}.")
        return None
    return int(d)


def _context(db, org_id: str) -> dict:
    from app.routers import catalog as catalog_router          # (the same "is the catalogue run from Shopify" rule the catalogue uses)
    prods = {}
    for p in _rows(db.table("products").select("id, title, variants, is_active, status").eq("org_id", org_id).execute()):
        title = str(p.get("title") or "").strip().lower()
        if title and title not in prods:
            prods[title] = {"id": str(p["id"]), "title": p["title"], "sizes": {s["title"].lower(): s["title"] for s in _sizes(p)}}
    locs = {str(l["name"]).strip().lower(): l for l in stock.list_locations(db, org_id)}
    active = [l for l in locs.values() if l.get("is_active")]
    default = next((l for l in active if l.get("is_default")), None) or (active[0] if len(active) == 1 else None)
    settings = stock.get_settings(db, org_id)
    cats = {}
    for c in pcats.tree(db, org_id)["categories"]:
        cats[c["name"].lower()] = {"id": c["id"], "name": c["name"], "subs": {s["name"].lower(): s for s in c["children"]}}
    codes = {}
    for r in _rows(db.table("stock_items").select("product_id, variant, barcode").eq("org_id", org_id).execute()):
        if r.get("barcode"):
            codes[str(r["barcode"])] = (str(r["product_id"]), r.get("variant") or "")
    try:
        shopify = catalog_router._shopify_managed(db, org_id, catalog.get_catalog_config(db, org_id))
    except Exception:
        shopify = False
    return {"prods": prods, "locs": locs, "default": default, "stock_on": bool(settings.get("enabled")), "cats": cats, "codes": codes, "shopify": shopify}


def _sizes(prod: dict) -> list:
    from app.services import invoice_service as inv
    return inv.product_sizes(prod)


def _near(word: str, names: list) -> str:
    hit = difflib.get_close_matches(word.lower(), [n.lower() for n in names], n=1, cutoff=0.6)
    if not hit:
        return ""
    return next((n for n in names if n.lower() == hit[0]), "")


def check(db, org_id: str, rows: list, with_plan: bool = False) -> dict:
    """Says what would happen to each row. Writes nothing. Each result: {n, status ok|check|fix, messages, what, name, plan}."""
    ctx = _context(db, org_id)
    safe = [r if isinstance(r, dict) else {} for r in rows][:MAX_ROWS]
    seen: dict = {}                  # (product, size, place) -> first row number
    seen_codes: dict = {}            # barcode -> (product, size)
    groups: dict = {}                # new products: lower name -> {first, price, sizes{lower: {title, price}}, size_rows, plain_rows}
    low_set: dict = {}               # (product, size) -> level given
    out = []
    for i, row in enumerate(safe, start=2):
        n = row.get("n") or i
        out.append(_check_row(row, n, ctx, seen, seen_codes, groups, low_set))
    for r in out:                                    # new products: one spec per product, from the rows that have no "fix"
        g = groups.get(str(r["name"]).lower())
        if r["plan"].get("action") == "create" and g:
            ok_sizes = {}
            for x in out:
                if str(x["name"]).lower() == str(r["name"]).lower() and x["status"] != "fix" and x["plan"].get("size"):
                    ok_sizes.setdefault(x["plan"]["size"].lower(), {"title": x["plan"]["size"], "price": x["plan"].get("price")})
            r["plan"]["spec"] = {"title": r["name"], "price": g["price"], "sizes": list(ok_sizes.values()), "category": g["category"], "sub": g["sub"]}
    counts = {"total": len(out), "ok": 0, "check": 0, "fix": 0, "importable": 0, "new_products": 0}
    for r in out:
        counts[r["status"]] += 1
        a = r["plan"].get("action")
        if a in ("create", "stock"):
            counts["importable"] += 1
        if a == "create" and r["plan"].get("first"):
            counts["new_products"] += 1
    res = {"rows": out, "counts": counts, "stock_on": ctx["stock_on"],
           "places": [{"name": l["name"], "default": bool(ctx["default"] and ctx["default"]["id"] == l["id"])} for l in ctx["locs"].values() if l.get("is_active")]}
    return res


def _check_row(row: dict, n: Any, ctx: dict, seen: dict, seen_codes: dict, groups: dict, low_set: dict) -> dict:
    msgs: list = []
    name = _cell(row.get("name"))
    size = _cell(row.get("size"))
    res = {"n": n, "name": name, "status": "ok", "messages": msgs, "what": "", "plan": {"action": "skip"}}

    def done(what: str = "", plan: Optional[dict] = None) -> dict:
        if any(m["level"] == "fix" for m in msgs):
            res["status"], res["what"], res["plan"] = "fix", "Not imported until fixed", {"action": "skip"}
        else:
            res["status"] = "check" if msgs else "ok"
            res["what"], res["plan"] = what, plan or {"action": "skip"}
        return res

    if not name:
        _fix(msgs, "Product name is blank.")
        return done()
    if len(name) > 200:
        _fix(msgs, "Product name is longer than 200 characters.")
        return done()
    if len(size) > 100:
        _fix(msgs, "Size is longer than 100 characters.")
    price = _money(row.get("price"), "Selling price", msgs, 1_000_000_000)
    cost = _money(row.get("cost"), "Cost price", msgs)
    qty = _whole(row.get("qty"), "Opening quantity", msgs)
    low = _whole(row.get("low"), "Low-stock level", msgs)
    sku = _cell(row.get("sku"))
    barcode = _cell(row.get("barcode"))
    if len(sku) > 100 or len(barcode) > 100:
        _fix(msgs, "SKU and barcode must be 100 characters or fewer.")
    category, sub = _cell(row.get("category")), _cell(row.get("sub"))
    if len(category) > 40 or len(sub) > 40:
        _fix(msgs, "Category names are at most 40 characters.")
    if sub and not category:
        _fix(msgs, "A Subcategory needs a Category too.")

    prod = ctx["prods"].get(name.lower())
    key = (name.lower(), size.lower())
    no_price = False
    # the product and its size
    if prod:
        if prod["sizes"] and not size:
            _fix(msgs, f"{prod['title']} is sold in sizes. Write which size this row is for: {', '.join(list(prod['sizes'].values())[:6])}.")
        elif size and not prod["sizes"]:
            _fix(msgs, f"{prod['title']} has no sizes. Leave Size blank, or add the size to the product first.")
        elif size and size.lower() not in prod["sizes"]:
            hint = _near(size, list(prod["sizes"].values()))
            _fix(msgs, f"“{size}” is not a size of {prod['title']}." + (f" Did you mean “{hint}”?" if hint else " Add the size to the product first."))
        if price is not None or category or sub:
            _chk(msgs, "This product already exists. Its price and category are not changed here.")
        size = prod["sizes"].get(size.lower(), size)
    else:
        if ctx["shopify"]:
            _fix(msgs, "Your products come from Shopify, so new ones are added in Shopify. Rows for products you already have still work.")
        g = groups.setdefault(name.lower(), {"first": n, "price": None, "sizes": {}, "category": category, "sub": sub, "with_size": 0, "without": 0})
        g["with_size" if size else "without"] += 1
        if g["with_size"] and g["without"]:
            _fix(msgs, "Some rows of this product have a Size and some do not. Give every row a size, or none.")
        if size:
            have = g["sizes"].get(size.lower())
            if have is None:
                g["sizes"][size.lower()] = price
            elif have != price and price is not None:
                _chk(msgs, f"This size has a different price on an earlier row. The first price is used.")
        elif g["price"] is None:
            g["price"] = price
        no_price = (g["sizes"].get(size.lower()) if size else g["price"]) is None and not ctx["shopify"]
        if category and g["category"] and category.lower() != g["category"].lower():
            _chk(msgs, f"A different category from an earlier row. “{g['category']}” is used.")
        if category and not g["category"]:
            g["category"], g["sub"] = category, sub
    # where the stock goes
    loc = None
    place = _cell(row.get("location"))
    wants_stock = qty is not None and qty > 0
    if place:
        loc = ctx["locs"].get(place.lower())
        if not loc:
            hint = _near(place, [l["name"] for l in ctx["locs"].values()])
            _fix(msgs, f"“{place}” is not one of your stock places." + (f" Did you mean “{hint}”?" if hint else " Add it in Inventory > Settings first."))
        elif not loc.get("is_active"):
            _fix(msgs, f"{loc['name']} is turned off. Turn it on in Inventory > Settings.")
    elif ctx["default"]:
        loc = ctx["default"]
    elif wants_stock:
        _fix(msgs, "Say which Location this stock goes to. You have more than one.")
    if wants_stock and not ctx["stock_on"]:
        _fix(msgs, "Stock is switched off. Turn it on in Inventory > Settings, then upload again.")
    loc_key = (loc or {}).get("id") or place.lower()
    if wants_stock or place:
        dup = (key, loc_key)
        if dup in seen:
            _fix(msgs, f"This product and size is already listed for this place on row {seen[dup]}. List it once per place.")
        else:
            seen[dup] = n
    # sku / barcode
    if barcode:
        owner = ctx["codes"].get(barcode)
        mine = (prod["id"], size) if prod else None
        if owner and owner != mine:
            _fix(msgs, "Another product or size already uses that barcode.")
        elif barcode in seen_codes and seen_codes[barcode] != key:
            _fix(msgs, "The same barcode is used for two different products or sizes in this file.")
        else:
            seen_codes.setdefault(barcode, key)
    if low is not None:
        if low_set.get(key) not in (None, low):
            _chk(msgs, f"A different low-stock level is on an earlier row of this product. The first one is used.")
        else:
            low_set.setdefault(key, low)
    if no_price:
        _chk(msgs, "No selling price. Customers will have to ask for the price until you set one.")
    stock_part = {"size": size, "location_id": (loc or {}).get("id"), "location": (loc or {}).get("name"),
                  "qty": qty if wants_stock else None,
                  "cost": str(cost) if cost is not None else None, "low": low_set.get(key) if low is not None else None,
                  "sku": sku or None, "barcode": barcode or None}
    touches = any(stock_part[k] is not None for k in ("qty", "cost", "low", "sku", "barcode"))
    if prod:
        if not touches:
            return done("No stock to add. The product already exists")
        bits = [f"add {qty:,} to {loc['name']}" if wants_stock and loc else None, f"cost ₦{cost:,.2f}" if cost is not None else None,
                f"low-stock level {low:,}" if low is not None else None, "SKU" if sku else None, "barcode" if barcode else None]
        return done("Existing product: " + ", ".join(b for b in bits if b), {"action": "stock", "product_id": prod["id"], "name": prod["title"], **stock_part})
    g = groups[name.lower()]
    first = g["first"] == n
    priced = price
    what = ("New product" + (f" with sizes" if size else "") + (f", ₦{price:,.2f}" if price is not None else "")) if first else "More of the new product"
    if wants_stock and loc:
        what += f", {qty:,} in {loc['name']}"
    plan = {"action": "create", "first": first, "name": name, "price": float(priced) if priced is not None else None, **stock_part}
    if first and category:
        plan["category"], plan["sub"] = category, sub
    return done(what, plan)


# ───────────────────────────── 3. commit ─────────────────────────────

def commit(db, org_id: str, user_id: Optional[str], rows: list, file_name: str = "") -> dict:
    """Saves every row with no "fix". Returns {created, stocked, updated, skipped, failed:[{row, name, message}]}."""
    res = check(db, org_id, rows)
    ctx = _context(db, org_id)
    known = {k: v["id"] for k, v in ctx["prods"].items()}
    cat_cache = dict(ctx["cats"])
    created = stocked = updated = skipped = 0
    failed: list = []
    receives: dict = {}                       # location id -> [lines]
    for r in res["rows"]:
        p = r["plan"]
        if p.get("action") not in ("create", "stock"):
            skipped += 1
            continue
        key = str(r["name"]).lower()
        try:
            pid = known.get(key)
            if not pid:
                pid = _make_product(db, org_id, p, r, rows, known, cat_cache)
                created += 1
            variant = p.get("size") or ""
            patch = {}
            if p.get("cost") is not None and not p.get("qty"):
                patch["cost_price"] = p["cost"]
            if p.get("low") is not None:
                patch["reorder_level"] = p["low"]
            if p.get("sku"):
                patch["sku"] = p["sku"]
            if p.get("barcode"):
                patch["barcode"] = p["barcode"]
            if patch:
                stock.update_item(db, org_id, {"product_id": pid, "variant": variant, **patch}, user_id=user_id)
                updated += 1
            if p.get("qty") and p.get("location_id"):
                receives.setdefault(p["location_id"], []).append(
                    {"row": r["n"], "name": r["name"], "line": {"product_id": pid, "variant": variant, "quantity": p["qty"],
                                                                **({"unit_cost": p["cost"]} if p.get("cost") is not None else {})}})
        except Exception as exc:
            logger.warning("inventory import row %s failed org=%s: %s", r["n"], org_id, exc)
            failed.append({"row": r["n"], "name": r["name"], "message": getattr(exc, "message", None) or "Could not be saved. Please add this one by hand."})
    for loc_id, items in receives.items():
        for i in range(0, len(items), 100):
            part = items[i:i + 100]
            try:
                stock.receive(db, org_id, user_id, {"location_id": loc_id, "lines": [x["line"] for x in part],
                                                    "ref": (file_name or "Spreadsheet upload")[:200], "note": "Opening stock from a spreadsheet upload"})
                stocked += len(part)
            except Exception as exc:
                logger.warning("inventory import receive failed org=%s: %s", org_id, exc)
                for x in part:
                    failed.append({"row": x["row"], "name": x["name"], "message": getattr(exc, "message", None) or "The stock could not be added."})
    return {"created": created, "stocked": stocked, "updated": updated, "skipped": skipped, "failed": failed}


def _make_product(db, org_id: str, plan: dict, result: dict, raw_rows: list, known: dict, cat_cache: dict) -> str:
    """The product, with every size listed on its rows. The first row of the product carries the spec."""
    spec = plan.get("spec")
    if not spec:
        raise RuntimeError(f"no spec for {result['name']}")
    price = spec.get("price")
    variants = [{"title": s["title"], "option1": s["title"], "price": (float(s["price"]) if s.get("price") is not None else (float(price) if price is not None else None)), "available": True}
                for s in spec["sizes"]]
    payload = {"title": spec["title"], **({"price": float(price)} if price is not None else {}), **({"variants": variants} if variants else {})}
    if variants and price is None:
        first_price = next((v["price"] for v in variants if v["price"] is not None), None)
        if first_price is not None:
            payload["price"] = first_price
    item = catalog.create_catalog_item(db, org_id, payload) or {}
    if not item.get("id"):
        raise RuntimeError("no id")
    pid = str(item["id"])
    known[spec["title"].lower()] = pid
    if spec.get("category"):
        try:
            cat_id, sub_id = _category_ids(db, org_id, spec["category"], spec.get("sub") or "", cat_cache)
            pcats.assign(db, org_id, [pid], cat_id, sub_id)
        except Exception as exc:                          # a category problem must not undo the product
            logger.warning("inventory import category failed org=%s: %s", org_id, exc)
    return pid


def _category_ids(db, org_id: str, category: str, sub: str, cache: dict) -> tuple:
    top = cache.get(category.lower())
    if not top:
        made = pcats.create(db, org_id, category)
        top = cache[category.lower()] = {"id": made["id"], "name": made["name"], "subs": {}}
    sub_id = None
    if sub:
        s = top["subs"].get(sub.lower())
        if not s:
            made = pcats.create(db, org_id, sub, top["id"])
            s = top["subs"][sub.lower()] = {"id": made["id"], "name": made["name"]}
        sub_id = s["id"]
    return top["id"], sub_id


# ───────────────────────────── 4. template ─────────────────────────────

EXAMPLES = [
    ["EXAMPLE Office chair", "", "85000", "Furniture", "Chairs", "CH-001", "", "52000", "5", "", "20"],
    ["EXAMPLE Bed frame", "Single 3/4 ft", "120000", "Furniture", "Beds", "BD-S", "", "78000", "3", "Warehouse", "12"],
    ["EXAMPLE Bed frame", "Single 3/4 ft", "", "", "", "", "", "", "", "Showroom", "2"],
    ["EXAMPLE Bed frame", "Queen 5/6 ft", "180000", "Furniture", "Beds", "BD-Q", "", "110000", "2", "Warehouse", "8"],
]


def template_csv() -> bytes:
    import csv
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(HEADERS)
    for r in EXAMPLES:
        w.writerow(r)
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def template_xlsx(places: Optional[list] = None) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation
    wb = Workbook()
    ws = wb.active
    ws.title = "Products"
    ws.append(HEADERS)
    for r in EXAMPLES:
        ws.append(r)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="0F172A")
        c.alignment = Alignment(vertical="center")
    for i, w in enumerate([30, 18, 14, 16, 16, 12, 16, 12, 14, 16, 16], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    ws.freeze_panes = "B2"
    for r in ws.iter_rows(min_row=2, max_row=1 + len(EXAMPLES)):
        for c in r:
            c.font = Font(italic=True, color="94A3B8")
    if places:
        ws2 = wb.create_sheet("Your places")
        ws2.append(["Your stock places (use these names in the Location column)"])
        for p in places:
            ws2.append([p])
        ws2.column_dimensions["A"].width = 60
        dv = DataValidation(type="list", formula1=f"='Your places'!$A$2:$A${1 + len(places)}", allow_blank=True)
        ws.add_data_validation(dv)
        dv.add("J6:J500")
    notes = wb.create_sheet("How it works")
    for line in [
        "How to fill this in",
        "",
        "One row is one product, or one size of a product, in one place. A product with sizes uses one row per size. Stock in two places uses two rows.",
        "Only Product name is needed. Leave a cell blank when it does not apply.",
        "The grey sample rows start with EXAMPLE. They are not imported, so you can leave them or delete them.",
        "Selling price and Cost price are in naira, for example 85000 or 1250.50. Quantities and low-stock levels are whole numbers.",
        "Opening quantity is what you hold now. It is added to the place named in Location. A blank Location uses your only (or main) place.",
        "Low-stock level: Opsra warns you when a product or size falls to this number.",
        "Category and Subcategory are created if you do not have them yet.",
        "A product you already have is not changed, except for its stock, cost, low-stock level, SKU and barcode. Its price and sizes are left alone.",
        "Uploading a file adds the opening quantities. Upload each count only once, or the stock is added twice.",
        "Nothing is saved until you have looked at every row and pressed Import.",
    ]:
        notes.append([line])
    notes["A1"].font = Font(bold=True, size=14)
    notes.column_dimensions["A"].width = 130
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
