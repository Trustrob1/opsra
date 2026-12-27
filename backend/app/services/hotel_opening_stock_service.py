"""
app/services/hotel_opening_stock_service.py
-------------------------------------------
HOTEL-OPENING-STOCK-1. What a hotel has in stock when it starts on Opsra. Set-up only keeps the numbers from the sheet
(nothing is recorded before approval). After approval the owner confirms them, branch by branch, and only then are they
received into that branch's store. An item that already has stock in a branch is never added to it a second time.
Same owner, approval and 30-day rules as "guests already staying".
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hotel_opening_service as opening
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

CLOSED = "stock_opening_closed_at"       # kept in the set-up plan's result, so no database change is needed
RECORDED = "stock_opening_recorded"      # "branch:item" already saved here, so a used-up item is never offered again
MAX_LINES = 600
_EASY_UNIT = {"g": "kg", "ml": "L"}      # typing 25 kg is easier than 25000 g
NOTE = "Opening stock"


def _places(db, org_id: str, property_id: str) -> list:
    out = set()
    try:
        out.add(hs.main_store(db, org_id, property_id))
    except hosp.HospError:
        pass
    for kind in hs.KINDS:
        loc = hs.place_for(db, org_id, property_id, kind)
        if loc:
            out.add(str(loc))
    return sorted(out)


def _stocked(db, org_id: str, property_id: str, ids: list) -> set:
    have: set = set()
    for loc in _places(db, org_id, property_id):
        have |= {str(k) for k, v in hs.available_map(db, org_id, loc, ids).items() if v}
    return have


def _from_sheet(row: dict) -> dict:
    lines = ((row or {}).get("plan") or {}).get("stock") or []
    return {str(s.get("name") or "").strip().lower(): s for s in lines if s.get("qty")}


def _branches(db, org_id: str, recorded: set) -> list:
    plan_rows = rs._rows(db.table(opening.PLANS).select("plan").eq("org_id", org_id).limit(1).execute())
    sheet = _from_sheet(plan_rows[0] if plan_rows else {})
    items = hs._rows_all(db, org_id)
    ids = [str(r["id"]) for r in items]
    out = []
    for n, prop in enumerate(hosp.list_properties(db, org_id)):
        pid = str(prop["id"])
        done = _stocked(db, org_id, pid, ids)
        lines = []
        for r in items:
            m = hs.meta(r)
            if str(r["id"]) in done or f'{pid}:{r["id"]}' in recorded or m["prepared"] or m["track_expiry"]:
                continue
            # one sheet for the whole hotel: its numbers are offered under the first branch only, so nothing counts twice
            kept = sheet.get(str(r.get("title") or "").strip().lower()) if n == 0 else None
            lines.append({"product_id": str(r["id"]), "name": r.get("title"), "kind": m["kind"],
                          "unit": (kept or {}).get("qty_unit") or _EASY_UNIT.get(m["unit"], m["unit"]),
                          "qty": (kept or {}).get("qty") or ""})
        lines.sort(key=lambda x: (x["kind"], str(x["name"]).lower()))
        out.append({"id": pid, "name": prop.get("name"), "items": lines, "stocked": len(done)})
    return out


def _keep(db, org_id: str, row: dict, extra: dict) -> None:
    row["result"] = {**(row.get("result") or {}), **extra}
    db.table(opening.PLANS).update({"result": row["result"]}).eq("org_id", org_id).execute()


def status(db, org_id: str, user: dict) -> dict:
    row = opening._open_row(db, org_id, user, datetime.now(timezone.utc))
    if not row:
        return {"available": False, "banner": False, "branches": []}
    branches = _branches(db, org_id, set((row.get("result") or {}).get(RECORDED) or []))
    waiting = any(b["items"] for b in branches)
    return {"available": waiting, "banner": waiting and not (row.get("result") or {}).get(CLOSED), "branches": branches}


def _need_open(db, org_id: str, user: dict) -> dict:
    row = opening._open_row(db, org_id, user, datetime.now(timezone.utc))
    if not row:
        raise opening._err("NOT_AVAILABLE", "Only the owner can add opening stock, in the first 30 days after approval.", 403)
    return row


def save(db, org_id: str, user: dict, lines: list) -> dict:
    row = _need_open(db, org_id, user)
    recorded = set((row.get("result") or {}).get(RECORDED) or [])
    if not lines or len(lines) > MAX_LINES:
        raise hosp._bad("Type how much you have beside at least one item.", "lines")
    names = {str(r["id"]): r.get("title") for r in hs._rows_all(db, org_id)}
    done: dict = {}
    saved, failed = 0, []
    for line in lines:
        line = line if isinstance(line, dict) else {}
        pid, item = str(line.get("property_id") or ""), str(line.get("product_id") or "")
        qty = str(line.get("qty") or "").strip()
        if not qty.strip("0.,"):
            continue
        try:
            rs._property(db, org_id, pid)
            if item not in names:
                raise hosp._missing("Item")
            if pid not in done:
                done[pid] = _stocked(db, org_id, pid, list(names))
            if item in done[pid] or f"{pid}:{item}" in recorded:
                continue
            unit = str(line.get("unit") or "")
            body = {"product_id": item, "quantity": qty.replace(",", ""), "unit": unit, "note": NOTE, "to_store": True}
            cost = str(line.get("cost") or "").strip().replace(",", "")
            if cost.strip("0."):
                body.update(unit_cost=cost, cost_unit=unit)
            try:
                hs.receive_item(db, org_id, user.get("id"), pid, body)
            except hosp.HospError as exc:
                if exc.field != "store_stock_location_id":
                    raise
                hs.receive_item(db, org_id, user.get("id"), pid, {**body, "to_store": False})   # this branch has no main store
            done[pid].add(item)
            saved += 1
            recorded.add(f"{pid}:{item}")
            _keep(db, org_id, row, {RECORDED: sorted(recorded)})      # after every item, so a stopped save is remembered
        except hosp.HospError as exc:
            failed.append({"item": names.get(item) or "Item", "why": exc.message})
        except Exception:
            logger.warning("opening stock not saved org=%s item=%s", org_id, item, exc_info=True)
            failed.append({"item": names.get(item) or "Item", "why": "Could not be saved. Please try again."})
    return {"saved": saved, "failed": failed, **status(db, org_id, user)}


def close(db, org_id: str, user: dict) -> dict:
    """"Skip for now" or "Done": the screen stops opening by itself. It stays on Home while items have no stock."""
    row = _need_open(db, org_id, user)
    _keep(db, org_id, row, {CLOSED: rs._now()})
    return {"banner": False}
