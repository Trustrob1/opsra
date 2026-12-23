"""
COUNT-1 - stock counts and barcode look-up.

Start     picks a location and copies what the system says for each product size there (the count sheet).
Count     staff enter what they really see (a barcode scan adds one); lines left empty are not counted and stay as they are.
Finish    sets every counted line whose number differs from the system *now* to the counted number, in one go, through the
          same checks as Adjust (can't count below what is held or waiting for delivery). Reason "Stock count" in History.
One open count per location. Managers and the Inventory Manager only (the router checks).
"""
from __future__ import annotations

import logging
from typing import Optional

from app.services import stock_branches   # BRANCHES-3b
from app.services import inventory_service as stock
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)
StockError = stock.StockError


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _bad(message: str, field: Optional[str] = None, code: str = "VALIDATION_ERROR", status: int = 422) -> StockError:
    return StockError(code, message, status, field)


def _get(db, org_id: str, count_id: str) -> dict:
    rows = _rows(db.table("stock_counts").select("*").eq("org_id", org_id).eq("id", str(count_id)).limit(1).execute())
    if not rows:
        raise StockError("NOT_FOUND", "Count not found.", 404)
    return rows[0]


def start(db, org_id: str, user_id: Optional[str], location_id) -> dict:
    stock._require_on(db, org_id)
    loc = stock._location(db, org_id, location_id)
    if not loc.get("is_active"):
        raise _bad("Choose one of your locations that is turned on.", "location_id")
    if _rows(db.table("stock_counts").select("id").eq("org_id", org_id).eq("location_id", loc["id"]).eq("status", "open").limit(1).execute()):
        raise _bad(f"A count is already open at {loc.get('name')}. Finish or cancel it first.", "location_id", "CONFLICT", 409)
    levels = _rows(db.table("stock_levels").select("item_id, on_hand").eq("org_id", org_id).eq("location_id", loc["id"]).execute())
    if not levels:
        raise _bad(f"There is no stock recorded at {loc.get('name')} to count yet. Receive stock first.", "location_id")
    on_hand = {l["item_id"]: int(l.get("on_hand") or 0) for l in levels}
    items = _rows(db.table("stock_items").select("id, product_id, variant, sku, barcode").eq("org_id", org_id)
                  .in_("id", list(on_hand)).execute())
    prods = {p["id"]: p for p in stock._products(db, org_id, sorted({i["product_id"] for i in items}))}
    made = _rows(db.table("stock_counts").insert({"org_id": org_id, "location_id": loc["id"], "status": "open", "started_by": user_id}).execute())
    if not made:
        raise StockError("STOCK_FAILED", "The count could not be started. Please try again.", 503)
    count = made[0]
    lines = [{"count_id": count["id"], "org_id": org_id, "product_id": i["product_id"], "variant": i.get("variant") or "",
              "title": (prods.get(i["product_id"]) or {}).get("title") or "Product", "sku": i.get("sku"), "barcode": i.get("barcode"),
              "system_qty": on_hand[i["id"]]} for i in items if i["product_id"] in prods]
    lines.sort(key=lambda l: (l["title"].lower(), l["variant"].lower()))
    if lines:
        db.table("stock_count_lines").insert(lines).execute()
    return get_count(db, org_id, count["id"])


def _live(db, org_id: str, count: dict, lines: list) -> dict:
    """On-hand now for each (product, variant) of the count's location."""
    items = _rows(db.table("stock_items").select("id, product_id, variant").eq("org_id", org_id)
                  .in_("product_id", sorted({l["product_id"] for l in lines})).execute()) if lines else []
    by_item = {i["id"]: (i["product_id"], i.get("variant") or "") for i in items}
    levels = _rows(db.table("stock_levels").select("item_id, on_hand, held, sold_pending").eq("org_id", org_id)
                   .eq("location_id", count["location_id"]).in_("item_id", list(by_item)).execute()) if by_item else []
    return {by_item[l["item_id"]]: {"on_hand": int(l.get("on_hand") or 0),
                                    "tied": int(l.get("held") or 0) + int(l.get("sold_pending") or 0)} for l in levels if l["item_id"] in by_item}


def get_count(db, org_id: str, count_id: str) -> dict:
    count = _get(db, org_id, count_id)
    lines = _rows(db.table("stock_count_lines").select("*").eq("org_id", org_id).eq("count_id", count["id"]).execute())
    lines.sort(key=lambda l: (str(l.get("title")).lower(), str(l.get("variant")).lower()))
    live = _live(db, org_id, count, lines) if count["status"] == "open" else {}
    loc = _rows(db.table("stock_locations").select("name").eq("org_id", org_id).eq("id", count["location_id"]).limit(1).execute())
    names = inv.staff_names(db, org_id, [count.get("started_by"), count.get("finished_by")])
    out = []
    for l in lines:
        now = live.get((l["product_id"], l.get("variant") or ""))
        cur = now["on_hand"] if now else l["system_qty"]
        counted = l.get("counted")
        out.append({**l, "on_hand_now": cur, "tied": now["tied"] if now else 0,
                    "difference": None if counted is None else int(counted) - cur})
    return {**count, "location_name": (loc[0]["name"] if loc else None), "started_by_name": names.get(count.get("started_by")),
            "finished_by_name": names.get(count.get("finished_by")), "lines": out,
            "counted_lines": sum(1 for l in out if l.get("counted") is not None), "total_lines": len(out),
            "changes": sum(1 for l in out if l.get("difference")), }


def list_counts(db, org_id: str, limit: int = 20) -> dict:
    rows = _rows(db.table("stock_counts").select("*").eq("org_id", org_id).order("started_at", desc=True).limit(max(1, min(limit, 50))).execute())
    rows = stock_branches.keep(rows)   # BRANCHES-3b
    locs = {l["id"]: l.get("name") for l in _rows(db.table("stock_locations").select("id, name").eq("org_id", org_id).execute())}
    names = inv.staff_names(db, org_id, [r.get("started_by") for r in rows])
    ids = [r["id"] for r in rows]
    lines = _rows(db.table("stock_count_lines").select("count_id, counted").eq("org_id", org_id).in_("count_id", ids).execute()) if ids else []
    tot, done = {}, {}
    for l in lines:
        tot[l["count_id"]] = tot.get(l["count_id"], 0) + 1
        if l.get("counted") is not None:
            done[l["count_id"]] = done.get(l["count_id"], 0) + 1
    return {"items": [{**r, "location_name": locs.get(r["location_id"]), "started_by_name": names.get(r.get("started_by")),
                       "total_lines": tot.get(r["id"], 0), "counted_lines": done.get(r["id"], 0)} for r in rows]}


def save_counts(db, org_id: str, count_id: str, counts: list) -> dict:
    count = _get(db, org_id, count_id)
    if count["status"] != "open":
        raise _bad("This count is already closed.", None, "INVALID_TRANSITION", 409)
    for c in counts or []:
        raw = c.get("counted")
        if raw in (None, ""):
            val = None
        else:
            try:
                val = int(raw)
            except (TypeError, ValueError):
                raise _bad("Counted amounts must be whole numbers.", "counts")
            if val < 0 or val > 1_000_000:
                raise _bad("Counted amounts must be 0 or more.", "counts")
        db.table("stock_count_lines").update({"counted": val}).eq("org_id", org_id).eq("count_id", count["id"]).eq("id", str(c.get("line_id"))).execute()
    return get_count(db, org_id, count["id"])


def finish(db, org_id: str, user_id: Optional[str], count_id: str) -> dict:
    cur = get_count(db, org_id, count_id)
    if cur["status"] != "open":
        raise _bad("This count is already closed.", None, "INVALID_TRANSITION", 409)
    changes = [l for l in cur["lines"] if l.get("counted") is not None and l["difference"]]
    if not cur["counted_lines"]:
        raise _bad("Count at least one line before finishing.", "counts")
    if changes:
        stock.adjust_many(db, org_id, user_id, {
            "count_id": cur["id"], "location_id": cur["location_id"], "reason": "recount", "note": f"Count of {str(cur['started_at'])[:10]}",
            "lines": [{"product_id": l["product_id"], "variant": l.get("variant") or "", "mode": "set", "quantity": int(l["counted"])} for l in changes]})
    try:   # HOSP-5b: remember how far off each counted line was at the moment of finishing (for the variance report)
        for l in cur["lines"]:
            if l.get("counted") is not None:
                db.table("stock_count_lines").update({"variance": int(l["difference"] or 0)}).eq("org_id", org_id).eq("id", l["id"]).execute()
    except Exception:
        logger.warning("could not store count variances", exc_info=True)
    db.table("stock_counts").update({"status": "finished", "finished_by": user_id, "finished_at": inv._now_iso(), "adjusted": len(changes)}) \
        .eq("org_id", org_id).eq("id", cur["id"]).eq("status", "open").execute()
    return get_count(db, org_id, cur["id"])


def cancel(db, org_id: str, count_id: str) -> dict:
    count = _get(db, org_id, count_id)
    if count["status"] != "open":
        raise _bad("This count is already closed.", None, "INVALID_TRANSITION", 409)
    db.table("stock_counts").update({"status": "cancelled"}).eq("org_id", org_id).eq("id", count["id"]).eq("status", "open").execute()
    return get_count(db, org_id, count["id"])


def lookup(db, org_id: str, code: str) -> Optional[dict]:
    """A scanned barcode (or SKU) -> the product and size it belongs to, in the till's product shape; None if unknown."""
    code = (code or "").strip()[:100]
    if not code:
        return None
    hits = _rows(db.table("stock_items").select("product_id, variant").eq("org_id", org_id).eq("barcode", code).limit(1).execute()) \
        or _rows(db.table("stock_items").select("product_id, variant").eq("org_id", org_id).eq("sku", code).limit(1).execute())
    if not hits:
        return None
    rows = inv.search_products_by_ids(db, org_id, [hits[0]["product_id"]])
    return {"product": rows[0], "variant": hits[0].get("variant") or ""} if rows else None
