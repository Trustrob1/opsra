"""
BARCODE-1 - make barcodes for product sizes that have none.

Optional: nothing needs a barcode. A business that never uses this still sells, counts and receives by name.
The codes made here are EAN-13 in the "in-store use" range (they start 200), so every scanner and phone camera reads them
and they can never clash with a manufacturer's barcode. The 13th digit is the standard EAN check digit.
Each size keeps the code it has; only sizes with no barcode get one. One barcode belongs to one product size (the
unique index on stock_items (org_id, barcode) and update_item both enforce it).
"""
from __future__ import annotations

import logging
import re
from typing import Optional

from app.services import inventory_service as stock
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)
StockError = stock.StockError
PREFIX = "200"
_OURS = re.compile(r"^200\d{10}$")
MAX_SIZES = 500


def check_digit(first12: str) -> int:
    """EAN-13 check digit: weights 1,3,1,3... over the first 12 digits."""
    total = sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(first12))
    return (10 - total % 10) % 10


def valid_ean13(code: str) -> bool:
    return bool(re.fullmatch(r"\d{13}", code or "")) and check_digit(code[:12]) == int(code[12])


def _build(seq: int) -> str:
    first12 = f"{PREFIX}{seq:09d}"       # 3 + 9 = 12 digits
    return first12 + str(check_digit(first12))


def next_sequence(existing: list) -> int:
    top = 0
    for c in existing:
        c = str(c or "")
        if _OURS.match(c) and valid_ean13(c):
            top = max(top, int(c[3:12]))
    return top + 1


def generate(db, org_id: str, product_ids: Optional[list] = None) -> dict:
    """Give every active product size with no barcode its own. Returns how many were made and how many already had one."""
    rows = stock._rows(db.table("stock_items").select("product_id, variant, barcode").eq("org_id", org_id).execute())
    have = {(r["product_id"], r.get("variant") or ""): r.get("barcode") for r in rows}
    seq = next_sequence([r.get("barcode") for r in rows])
    prods = stock._products(db, org_id, [str(p) for p in product_ids] if product_ids else None)
    todo, already = [], 0
    for p in prods:
        if p.get("is_active") is False or str(p.get("status") or "active") == "archived":
            continue
        for s in (inv.product_sizes(p) or [{"title": ""}]):
            if have.get((p["id"], s["title"])):
                already += 1
            else:
                todo.append((p["id"], s["title"]))
    if len(todo) > MAX_SIZES:
        raise StockError("VALIDATION_ERROR", f"That is {len(todo)} sizes. Make barcodes for up to {MAX_SIZES} at a time: pick fewer products.", 422)
    made = 0
    for pid, variant in todo:
        for _ in range(5):                      # a clash (someone typed this very number) takes the next one
            code = _build(seq)
            seq += 1
            try:
                stock.update_item(db, org_id, {"product_id": pid, "variant": variant, "barcode": code})
                made += 1
                break
            except StockError as e:
                if e.field != "barcode":
                    raise
    return {"made": made, "already_had": already}


# ───────────────────────────── BARCODE-2: barcodes the supplier already prints ─────────────────────────────

MAX_IMPORT = 1000


def _norm(v) -> str:
    return " ".join(str(v or "").split()).lower()


def import_rows(db, org_id: str, rows: list, replace: bool = False) -> dict:
    """rows: [{product, size, barcode}] from a spreadsheet. A row is matched to a product by name and a size by name
    (a product with one size needs none). A size that already has a barcode is left alone unless replace is on.
    Every row is reported: nothing is changed silently and one bad row never stops the others."""
    if len(rows) > MAX_IMPORT:
        raise StockError("VALIDATION_ERROR", f"That file has {len(rows)} rows. Import up to {MAX_IMPORT} at a time.", 422)
    products = stock._products(db, org_id, None)
    by_name: dict = {}
    for p in products:
        if p.get("is_active") is False or str(p.get("status") or "active") == "archived":
            continue
        by_name.setdefault(_norm(p.get("title")), []).append(p)
    existing = {(r["product_id"], r.get("variant") or ""): r.get("barcode")
                for r in stock._rows(db.table("stock_items").select("product_id, variant, barcode").eq("org_id", org_id).execute())}
    updated = unchanged = 0
    failed = []

    def fail(n, why):
        failed.append({"row": n, "product": rows[n - 1].get("product"), "size": rows[n - 1].get("size"), "reason": why})

    for n, r in enumerate(rows, start=1):
        code = str(r.get("barcode") or "").strip()[:100]
        name = _norm(r.get("product"))
        if not code:
            fail(n, "No barcode on this row.")
            continue
        found = by_name.get(name, [])
        if len(found) != 1:
            fail(n, "No product with that name." if not found else "Two products have that name. Rename one first.")
            continue
        p = found[0]
        sizes = [z["title"] for z in (inv.product_sizes(p) or [])]
        want = _norm(r.get("size"))
        if not sizes:
            variant = ""
        elif want:
            hit = [t for t in sizes if _norm(t) == want]
            if not hit:
                fail(n, f"{p.get('title')} has no size called \"{r.get('size')}\".")
                continue
            variant = hit[0]
        elif len(sizes) == 1:
            variant = sizes[0]
        else:
            fail(n, "This product has several sizes: say which one.")
            continue
        have = existing.get((p["id"], variant))
        if have == code:
            unchanged += 1
            continue
        if have and not replace:
            fail(n, f"Already has the barcode {have}. Tick replace to change it.")
            continue
        try:
            stock.update_item(db, org_id, {"product_id": p["id"], "variant": variant, "barcode": code})
            existing[(p["id"], variant)] = code
            updated += 1
        except StockError as e:
            fail(n, str(getattr(e, "message", None) or e))
    return {"updated": updated, "unchanged": unchanged, "failed": failed}
