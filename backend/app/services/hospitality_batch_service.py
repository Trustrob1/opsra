"""
backend/app/services/hospitality_batch_service.py
HOSP-5a - expiry dates for hotel stock items.

An item that "tracks expiry" is received in batches (a batch has an expiry date and a quantity). Whatever leaves the kitchen, bar
or housekeeping store takes from the batch that expires first (FEFO). The stock engine itself is untouched: the batches are a record
kept beside it, so stock counts, recipes and orders behave exactly as before. If the batches ever add up to more than what is
really in stock (someone adjusted stock on the Inventory screen), the earliest batches are shown short first, so the list never
promises more than is there. Stock received before an item tracked expiry simply has no date.

Never raises into a sale: if the batch record cannot be updated, the stock movement that already happened stands.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

SOON_DAYS = 7


def _today() -> date:
    return datetime.now(timezone.utc).date()


def tracks(prod: dict) -> bool:
    return bool((prod.get("custom_fields") or {}).get("track_expiry"))


def parse_date(v: Any, field: str = "expiry_date") -> Optional[date]:
    if v in (None, ""):
        return None
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        raise hosp._bad("Enter the expiry date as a real date.", field)


def add_batch(db, org_id: str, product_id: Any, location_id: Any, qty: int, expiry: Optional[date], ref: Optional[str], unit_cost: Any) -> dict:
    row = {"org_id": org_id, "product_id": str(product_id), "location_id": str(location_id), "batch_ref": ref, "received_at": rs._now(),
           "expiry_date": expiry.isoformat() if expiry else None, "qty_received": int(qty), "qty_remaining": int(qty),
           "unit_cost": None if unit_cost is None else str(unit_cost)}
    return rs._rows(db.table("stock_batches").insert(row).execute())[0]


def _live(db, org_id: str, product_ids: Optional[list] = None, location_id: Any = None) -> list:
    q = db.table("stock_batches").select("*").eq("org_id", org_id)
    if location_id:
        q = q.eq("location_id", str(location_id))
    if product_ids:
        q = q.in_("product_id", [str(p) for p in product_ids])
    rows = [r for r in rs._rows(q.execute()) if int(r.get("qty_remaining") or 0) > 0]
    rows.sort(key=lambda r: (r.get("expiry_date") is None, str(r.get("expiry_date") or ""), str(r.get("received_at") or "")))
    return rows


def consumed(db, org_id: str, location_id: Any, lines: list) -> None:
    """Take what just left stock out of the batches, earliest expiry first. lines = [(product_id, quantity)]. Never raises."""
    try:
        for pid, qty in lines:
            need = int(qty)
            for b in _live(db, org_id, [pid], location_id):
                if need <= 0:
                    break
                take = min(need, int(b["qty_remaining"]))
                db.table("stock_batches").update({"qty_remaining": int(b["qty_remaining"]) - take}).eq("org_id", org_id).eq("id", b["id"]).execute()
                need -= take
    except Exception:
        logger.warning("batch consume failed", exc_info=True)


def moved(db, org_id: str, from_location: Any, to_location: Any, product_id: Any, qty: int) -> None:
    """Stock moved between places: its batches (and their expiry dates) go with it, earliest expiry first. Never raises."""
    try:
        need = int(qty)
        for b in _live(db, org_id, [product_id], from_location):
            if need <= 0:
                break
            part = min(need, int(b["qty_remaining"]))
            db.table("stock_batches").update({"qty_remaining": int(b["qty_remaining"]) - part}).eq("org_id", org_id).eq("id", b["id"]).execute()
            add_batch(db, org_id, product_id, to_location, part, parse_date(b.get("expiry_date")), b.get("batch_ref"), b.get("unit_cost"))
            need -= part
    except Exception:
        logger.warning("batches could not be moved", exc_info=True)


def _shown(db, org_id: str, rows: list) -> list:
    """Batches with their quantity capped at what is really in stock (earliest expiry shortened first)."""
    out, by = [], {}
    for r in rows:
        by.setdefault((str(r["product_id"]), str(r["location_id"])), []).append(r)
    for (pid, loc), group in by.items():
        have = hs.available_map(db, org_id, loc, [pid]).get(pid, 0)
        extra = sum(int(r["qty_remaining"]) for r in group) - have
        for r in group:                    # already earliest first
            q = int(r["qty_remaining"])
            if extra > 0:
                cut = min(q, extra)
                q, extra = q - cut, extra - cut
            if q > 0:
                out.append({**r, "qty_shown": q})
    out.sort(key=lambda r: (r.get("expiry_date") is None, str(r.get("expiry_date") or "")))
    return out


def _shape(r: dict, names: dict, units: dict) -> dict:
    exp = parse_date(r.get("expiry_date"))
    days = None if exp is None else (exp - _today()).days
    unit = units.get(str(r["product_id"]), "pcs")
    q = int(r["qty_shown"])
    return {"id": r["id"], "product_id": r["product_id"], "label": names.get(str(r["product_id"]), "Item"), "batch_ref": r.get("batch_ref"),
            "expiry_date": r.get("expiry_date"), "days_left": days, "status": "no_date" if exp is None else "expired" if days < 0 else "soon" if days <= SOON_DAYS else "ok",
            "quantity": q, "quantity_label": f"{hs.label_qty(q, unit)}{' pcs' if unit == 'pcs' else ''}", "unit": unit,
            "received_at": r.get("received_at")}


def list_batches(db, org_id: str, property_id: Any, product_id: Any = None, within_days: Optional[int] = None) -> list:
    """Batches in the property's stock places, earliest expiry first. within_days: only those expired or expiring within that many days."""
    prop = hosp._property(db, org_id, property_id)
    s = hosp.get_settings(db, org_id, prop["id"])
    from app.services import sales_points_service as sp
    locs = {str(s.get(k)) for k in hs.KIND_SETTING.values() if s.get(k)} | {loc for _k, loc, _n, _p in sp.own_places(db, org_id, prop["id"])}
    try:
        rows = [r for r in _live(db, org_id, [product_id] if product_id else None) if str(r["location_id"]) in locs]
    except Exception:
        logger.warning("batch list failed", exc_info=True)
        return []
    items = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    names = {k: v.get("title") for k, v in items.items()}
    units = {k: hs.meta(v)["unit"] for k, v in items.items()}
    out = [_shape(r, names, units) for r in _shown(db, org_id, rows) if str(r["product_id"]) in items]
    if within_days is not None:
        out = [b for b in out if b["days_left"] is not None and b["days_left"] <= within_days]
    return out


def write_off(db, org_id: str, user_id: Optional[str], batch_id: Any, reason: str = "expired") -> dict:
    """Remove a batch from stock (expired or spoilt). Recorded as a Damaged stock movement with a note naming the batch."""
    rows = rs._rows(db.table("stock_batches").select("*").eq("org_id", org_id).eq("id", str(batch_id)).limit(1).execute())
    if not rows or int(rows[0].get("qty_remaining") or 0) <= 0:
        raise hosp._missing("Batch")
    b = rows[0]
    have = hs.available_map(db, org_id, b["location_id"], [b["product_id"]]).get(str(b["product_id"]), 0)
    qty = min(int(b["qty_remaining"]), have)
    note = f"Written off ({reason}): {b.get('batch_ref') or 'batch'}" + (f", expiry {b['expiry_date']}" if b.get("expiry_date") else "")
    if qty > 0:
        hs._stock_call(stock.adjust_many, db, org_id, user_id, {"location_id": b["location_id"], "reason": "damaged", "note": note,
                                                                 "lines": [{"product_id": b["product_id"], "variant": "", "quantity": qty, "mode": "remove"}]})
    db.table("stock_batches").update({"qty_remaining": 0, "written_off_at": rs._now()}).eq("org_id", org_id).eq("id", b["id"]).execute()
    return {"written_off": qty, "batch_id": b["id"]}


def notify_expiring(db, org_id: str, now: Optional[datetime] = None) -> int:
    """Daily: tell the managers about batches that expire within SOON_DAYS or have expired, once each (again when they expire). Never raises."""
    try:
        today = (now or datetime.now(timezone.utc)).date()
        rows = [r for r in rs._rows(db.table("stock_batches").select("*").eq("org_id", org_id).execute())
                if int(r.get("qty_remaining") or 0) > 0 and r.get("expiry_date")]
        due = []
        for r in rows:
            exp = date.fromisoformat(str(r["expiry_date"])[:10])
            if (exp - today).days > SOON_DAYS:
                continue
            seen = r.get("alerted_at")
            if seen is None or (exp <= today and date.fromisoformat(str(seen)[:10]) < exp):
                due.append((r, exp))
        if not due:
            return 0
        names = {str(i["id"]): i.get("title") for i in hs._rows_all(db, org_id)}
        lines = []
        for r, exp in sorted(due, key=lambda x: x[1]):
            when = "expired" if exp < today else "expires today" if exp == today else f"expires in {(exp - today).days} day{'s' if (exp - today).days != 1 else ''}"
            lines.append(f"{names.get(str(r['product_id']), 'Item')}: {when} ({r.get('batch_ref') or 'batch'})")
        from app.services import invoice_stock_service as inv_stock
        managers = inv_stock._manager_ids(db, org_id)
        inv_stock._notify(db, org_id, managers, f"{len(due)} stock batch{'es' if len(due) != 1 else ''} expiring or expired", "\n".join(lines[:10]) + (f"\n...and {len(lines) - 10} more" if len(lines) > 10 else ""), kind="stock_expiry")
        for r, _e in due:
            db.table("stock_batches").update({"alerted_at": (now or datetime.now(timezone.utc)).isoformat()}).eq("org_id", org_id).eq("id", r["id"]).execute()
        return len(due)
    except Exception as exc:
        logger.error("expiry alert failed org=%s: %s", org_id, exc)
        return 0
