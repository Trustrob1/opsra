"""
INV-CAT-1 - product categories and sub-categories for inventory.

Two levels: a category, and sub-categories under it. A product may have a category, a sub-category (its category follows),
both, or neither: nothing is compulsory. Works for a business that does not use the catalogue or the storefront. The till
also still honours the storefront's own categories (tags.category), so nothing already set up stops working.
Managers add, rename and delete (the router checks); a deleted category leaves its products without one.
"""
from __future__ import annotations

import logging
from typing import Optional

from app.services import inventory_service as stock

logger = logging.getLogger(__name__)
StockError = stock.StockError
MAX_NAME = 40
MAX_TOP = 50
MAX_CHILDREN = 50
MAX_ASSIGN = 300


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _bad(message: str, field: Optional[str] = None) -> StockError:
    return StockError("VALIDATION_ERROR", message, 422, field)


def _name(v) -> str:
    n = " ".join(str(v or "").split())
    if not n:
        raise _bad("Enter a name.", "name")
    if len(n) > MAX_NAME:
        raise _bad(f"Keep the name to {MAX_NAME} characters or fewer.", "name")
    return n


def _all(db, org_id: str) -> list:
    rows = None
    for cols in ("id, name, parent_id, position, not_for_sale, system_key", "id, name, parent_id, position, not_for_sale", "id, name, parent_id, position"):
        try:       # newer columns may not be there yet (migration not run): categories still work
            rows = _rows(db.table("product_categories").select(cols).eq("org_id", org_id).execute())
            break
        except Exception:
            continue
    if rows is None:
        raise StockError("NOT_SET_UP", "Run the latest database update first, then try again.", 409)
    rows.sort(key=lambda r: (int(r.get("position") or 0), str(r["name"]).lower()))
    return rows


# Built-in categories for hotel stock items: key -> name. Found by key, so they can be renamed; they can't be deleted. Not for sale.
SYSTEM_CATS = {"ingredient": ("ingredients", "Ingredients"), "drink": ("drinks", "Bar stock"), "shop": ("shop_items", "Shop items"), "consumable": ("housekeeping", "Housekeeping supplies")}


def ensure_system(db, org_id: str, kind: str) -> Optional[str]:
    """The id of the built-in category for a hotel stock kind, made if missing. None (never an error) if the feature is not set up yet."""
    try:
        key, name = SYSTEM_CATS[kind]
        rows = _all(db, org_id)
        hit = next((r for r in rows if r.get("system_key") == key), None)
        if hit:
            return hit["id"]
        top = [r for r in rows if not r.get("parent_id")]
        same = next((r for r in top if str(r["name"]).lower() in (name.lower(), "drinks" if key == "drinks" else name.lower())), None)
        if same:       # the hotel already made one with this name: adopt it
            db.table("product_categories").update({"system_key": key, "not_for_sale": True}).eq("org_id", org_id).eq("id", same["id"]).execute()
            return same["id"]
        pos = max([int(r.get("position") or 0) for r in top], default=0) + 1
        made = _rows(db.table("product_categories").insert({"org_id": org_id, "name": name, "parent_id": None, "position": pos,
                                                            "not_for_sale": True, "system_key": key}).execute())
        return made[0]["id"]
    except Exception:
        logger.warning("built-in category failed", exc_info=True)
        return None


def _locked(row: dict) -> bool:
    return bool(row.get("system_key"))


def lookup(db, org_id: str) -> dict:
    """{id: {name, parent_id}} for the till and the stock list. Empty (never an error) if the feature is not set up yet."""
    try:
        return {r["id"]: {"name": r["name"], "parent_id": r.get("parent_id")} for r in _all(db, org_id)}
    except Exception:
        logger.warning("product categories lookup failed", exc_info=True)
        return {}


def product_links(db, org_id: str) -> dict:
    """{product_id: (category_id, subcategory_id)} for products that have one. Empty if the columns are not there yet."""
    try:
        out = {}
        for r in _rows(db.table("products").select("id, category_id, subcategory_id").eq("org_id", org_id).execute()):
            if r.get("category_id") or r.get("subcategory_id"):
                out[r["id"]] = (r.get("category_id"), r.get("subcategory_id"))
        return out
    except Exception:
        logger.warning("product category links failed", exc_info=True)
        return {}


def hidden_ids(db, org_id: str) -> set:
    """Ids of the categories marked not for sale, plus the sub-categories under them. Empty (never an error) if the column is not there yet."""
    try:
        rows = _rows(db.table("product_categories").select("id, parent_id, not_for_sale").eq("org_id", org_id).execute())
    except Exception:
        return set()
    flagged = {r["id"] for r in rows if r.get("not_for_sale")}
    return flagged | {r["id"] for r in rows if r.get("parent_id") in flagged}


def not_sold(row: dict, hidden: set, links: Optional[dict] = None) -> bool:
    """True when a product must never be offered for sale (till, invoices, AI, WhatsApp): a hotel stock item, a product marked
    not for sale, or a product in a category or sub-category marked not for sale. `links` is product_links(); a row that
    carries category_id / subcategory_id works without it."""
    cf = row.get("custom_fields") or {}
    if cf.get("internal_supply") or cf.get("not_for_sale"):
        return True
    if hidden:
        c, s = (links or {}).get(row.get("id")) or (row.get("category_id"), row.get("subcategory_id"))
        return bool((c and c in hidden) or (s and s in hidden))
    return False


def sale_note(row: dict, hidden: set, links: Optional[dict] = None) -> str:
    cf = row.get("custom_fields") or {}
    if cf.get("internal_supply"):
        return "Hotel stock item"
    if cf.get("not_for_sale"):
        return "Marked not for sale"
    return "Its category is not for sale" if not_sold(row, hidden, links) else ""


def set_category_sale(db, org_id: str, cat_id: str, not_for_sale: bool) -> dict:
    """Mark a category (and so its sub-categories) as not for sale, or sellable again. Turning it on also takes its products off
    the public catalogue; turning it off does not put them back, because the owner may have hidden some on purpose."""
    cur = _one(db, org_id, cat_id)
    try:
        db.table("product_categories").update({"not_for_sale": bool(not_for_sale)}).eq("org_id", org_id).eq("id", cur["id"]).execute()
    except Exception:
        logger.warning("not_for_sale column missing", exc_info=True)
        raise _bad("Run the latest database update first, then try again.", "not_for_sale")
    hidden_products = 0
    if not_for_sale:
        ids = {cur["id"]} | {r["id"] for r in _all(db, org_id) if r.get("parent_id") == cur["id"]}
        mine = [pid for pid, (c, s) in product_links(db, org_id).items() if c in ids or s in ids]
        if mine:
            db.table("products").update({"catalog_visible": False}).eq("org_id", org_id).in_("id", mine).execute()
            hidden_products = len(mine)
    return {"id": cur["id"], "name": cur["name"], "not_for_sale": bool(not_for_sale), "products_hidden_from_website": hidden_products}


def set_products_sale(db, org_id: str, product_ids: list, not_for_sale: bool) -> dict:
    """Mark products as not for sale (or sellable again). Hotel stock items stay unsellable whatever you choose here."""
    ids = [str(p) for p in product_ids]
    if not ids:
        raise _bad("Choose at least one product.", "product_ids")
    if len(ids) > MAX_ASSIGN:
        raise _bad(f"Choose up to {MAX_ASSIGN} products at a time.", "product_ids")
    rows = _rows(db.table("products").select("id, custom_fields").eq("org_id", org_id).in_("id", ids).execute())
    if not rows:
        raise StockError("NOT_FOUND", "Product not found.", 404, "product_ids")
    done = 0
    for r in rows:
        if (r.get("custom_fields") or {}).get("internal_supply"):
            continue
        cf = dict(r.get("custom_fields") or {})
        if not_for_sale:
            cf["not_for_sale"] = True
        else:
            cf.pop("not_for_sale", None)
        patch = {"custom_fields": cf}
        if not_for_sale:
            patch["catalog_visible"] = False
        db.table("products").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
        done += 1
    return {"updated": done, "skipped_hotel_items": len(rows) - done}


def label(links: tuple, cats: dict) -> str:
    """'Mattresses › Hybrid', 'Mattresses', or ''."""
    cat, sub = links if links else (None, None)
    parts = [cats[c]["name"] for c in (cat, sub) if c and c in cats]
    return " › ".join(parts)


def tree(db, org_id: str) -> dict:
    rows = _all(db, org_id)
    counts: dict = {}
    for pid, (cat, sub) in product_links(db, org_id).items():
        if cat:
            counts[cat] = counts.get(cat, 0) + 1
        if sub:
            counts[sub] = counts.get(sub, 0) + 1
    kids: dict = {}
    for r in rows:
        if r.get("parent_id"):
            kids.setdefault(r["parent_id"], []).append({"id": r["id"], "name": r["name"], "count": counts.get(r["id"], 0),
                                                        "not_for_sale": bool(r.get("not_for_sale"))})
    top = [{"id": r["id"], "name": r["name"], "count": counts.get(r["id"], 0), "not_for_sale": bool(r.get("not_for_sale")), "locked": _locked(r),
            "children": kids.get(r["id"], [])}
           for r in rows if not r.get("parent_id")]
    return {"categories": top}


def create(db, org_id: str, name, parent_id: Optional[str] = None) -> dict:
    n = _name(name)
    rows = _all(db, org_id)
    if parent_id:
        parent = next((r for r in rows if r["id"] == str(parent_id)), None)
        if not parent:
            raise StockError("NOT_FOUND", "Category not found.", 404, "parent_id")
        if parent.get("parent_id"):
            raise _bad("Sub-categories go one level deep: add this under a category, not under another sub-category.", "parent_id")
    siblings = [r for r in rows if (r.get("parent_id") or None) == (str(parent_id) if parent_id else None)]
    if any(str(r["name"]).lower() == n.lower() for r in siblings):
        raise _bad(f"You already have {'a sub-category' if parent_id else 'a category'} called {n}" + (" here." if parent_id else "."), "name")
    if len(siblings) >= (MAX_CHILDREN if parent_id else MAX_TOP):
        raise _bad(f"That is the most you can have ({MAX_CHILDREN if parent_id else MAX_TOP}).", "name")
    pos = max([int(r.get("position") or 0) for r in siblings], default=0) + 1
    made = _rows(db.table("product_categories").insert({"org_id": org_id, "name": n, "parent_id": str(parent_id) if parent_id else None, "position": pos}).execute())
    return {"id": made[0]["id"], "name": n, "parent_id": made[0].get("parent_id"), "count": 0}


def _one(db, org_id: str, cat_id: str) -> dict:
    hit = next((r for r in _all(db, org_id) if r["id"] == str(cat_id)), None)
    if not hit:
        raise StockError("NOT_FOUND", "Category not found.", 404)
    return hit


def rename(db, org_id: str, cat_id: str, name) -> dict:
    n = _name(name)
    cur = _one(db, org_id, cat_id)
    for r in _all(db, org_id):
        if r["id"] != cur["id"] and (r.get("parent_id") or None) == (cur.get("parent_id") or None) and str(r["name"]).lower() == n.lower():
            raise _bad(f"You already have one called {n}.", "name")
    db.table("product_categories").update({"name": n}).eq("org_id", org_id).eq("id", cur["id"]).execute()
    return {"id": cur["id"], "name": n, "parent_id": cur.get("parent_id")}


def delete(db, org_id: str, cat_id: str) -> dict:
    cur = _one(db, org_id, cat_id)
    if _locked(cur):
        raise _bad("This is a built-in category, so it can't be deleted.", "category_id")
    ids = {cur["id"]} | {r["id"] for r in _all(db, org_id) if r.get("parent_id") == cur["id"]}   # its sub-categories go with it
    freed = sum(1 for _p, (c, s) in product_links(db, org_id).items() if c in ids or s in ids)
    db.table("product_categories").delete().eq("org_id", org_id).eq("id", cur["id"]).execute()    # children cascade; products are set to none
    return {"deleted": True, "products_without_category": freed}


def products(db, org_id: str, q: Optional[str] = None, limit: int = 500) -> dict:
    cats = lookup(db, org_id)
    links = product_links(db, org_id)
    rows = [r for r in _rows(db.table("products").select("id, title, is_active, custom_fields").eq("org_id", org_id).order("title").limit(max(1, min(limit, 1000))).execute())
            if r.get("is_active") is not False]
    hidden = hidden_ids(db, org_id)
    needle = " ".join(str(q or "").split()).lower()
    out = []
    for r in rows:
        lk = links.get(r["id"])
        text = label(lk, cats)
        if needle and needle not in f"{r.get('title') or ''} {text}".lower():
            continue
        out.append({"id": r["id"], "title": r.get("title"), "category_id": lk[0] if lk else None, "subcategory_id": lk[1] if lk else None, "category": text,
                    "not_for_sale": not_sold(r, hidden, links), "sale_note": sale_note(r, hidden, links)})
    return {"items": out}


def assign(db, org_id: str, product_ids: list, category_id: Optional[str], subcategory_id: Optional[str]) -> dict:
    """Give products a category and/or sub-category (both empty = take them out of any category)."""
    ids = [str(p) for p in product_ids]
    if not ids:
        raise _bad("Choose at least one product.", "product_ids")
    if len(ids) > MAX_ASSIGN:
        raise _bad(f"Choose up to {MAX_ASSIGN} products at a time.", "product_ids")
    cat = str(category_id) if category_id else None
    sub = str(subcategory_id) if subcategory_id else None
    if cat or sub:
        rows = {r["id"]: r for r in _all(db, org_id)}
        if sub:
            s = rows.get(sub)
            if not s or not s.get("parent_id"):
                raise StockError("NOT_FOUND", "Sub-category not found.", 404, "subcategory_id")
            if cat and s["parent_id"] != cat:
                raise _bad("That sub-category belongs to a different category.", "subcategory_id")
            cat = s["parent_id"]          # a sub-category brings its category with it
        c = rows.get(cat)
        if not c or c.get("parent_id"):
            raise StockError("NOT_FOUND", "Category not found.", 404, "category_id")
    have = {r["id"] for r in _rows(db.table("products").select("id").eq("org_id", org_id).in_("id", ids).execute())}
    if not have:
        raise StockError("NOT_FOUND", "Product not found.", 404, "product_ids")
    db.table("products").update({"category_id": cat, "subcategory_id": sub}).eq("org_id", org_id).in_("id", list(have)).execute()
    return {"updated": len(have)}
