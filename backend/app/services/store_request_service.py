"""
app/services/store_request_service.py
-------------------------------------
STOREREQ-1 - the kitchen and the bar ask the storekeeper for stock.

  ask       a kitchen or bar person asks for items (ingredients for the kitchen, drinks for the bar)
  give      the storekeeper gives all or part of an item: it moves from the main store to the kitchen or bar
  decline   the storekeeper says no, with a reason
  list      open requests (storekeeper), my requests, or everyone's
  report    what was asked, given and declined over a period (Excel too)

No manager approval. Giving moves the stock at once (the kitchen does not confirm). It is never more than the main store holds.
Every number moves through stock_transfer_service, so the stock history shows who moved what. S1: org_id only from the signed-in user.
"""
from __future__ import annotations

import io
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import hospitality_batch_service as hb
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hotel_alerts as alerts
from app.services import stock_transfer_service as transfers

logger = logging.getLogger(__name__)

PLACE_KIND = {"kitchen": "ingredient", "bar": "drink"}
PLACE_NAME = {"kitchen": "Kitchen", "bar": "Bar"}


def _place_name(db, org_id: str, property_id: Any, place: str) -> str:
    """SHOP-2: the selling place by its own name, when the business has one."""
    if place == "bar":
        try:
            from app.services import sales_points_service as sp
            return sp.place_names(db, org_id, property_id)["bar"] or PLACE_NAME[place]
        except Exception:
            logger.warning("store request: place name failed org=%s", org_id, exc_info=True)
    return PLACE_NAME[place]
MAX_LINES = 30
SCOPES = ("open", "mine", "all")
GIVERS = ("owner", "admin", "ops_manager", "inventory_manager")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _lab(n: Any, unit: str) -> str:
    n = int(n or 0)
    return hs.label_qty(n, unit) + (" pcs" if unit == "pcs" else "")


def _name(db, org_id: str, user_id: Optional[str]) -> Optional[str]:
    if not user_id:
        return None
    try:
        rows = hosp._rows(db.table("users").select("full_name, email").eq("org_id", org_id).eq("id", str(user_id)).limit(1).execute())
        return (rows[0].get("full_name") or rows[0].get("email") or None) if rows else None
    except Exception:
        return None


def _products(db, org_id: str) -> dict:
    return {str(r["id"]): r for r in hs._rows_all(db, org_id)}


def _qty(prod: dict, m: dict, quantity: Any, unit: Optional[str]) -> int:
    unit_in = unit or m["unit"]
    if unit_in == "pack":
        if not m["pack_size"]:
            raise hosp._bad("Set this item's pack size first, or use pieces, kg or litres.", "unit")
        return hs.pack_to_base(quantity, m["pack_size"])
    return hs.to_base(quantity, unit_in, m["unit"])


def _givers(db, org_id: str) -> list:
    """Everyone who may answer a request: the storekeeper job, the Inventory Manager, owners and managers."""
    out = []
    for u in alerts._people(db, org_id):
        role = u.get("roles") or {}
        perms = role.get("permissions") or {}
        if perms.get("storekeeper") is True or perms.get("is_admin") is True or (role.get("template") or "").lower() in GIVERS:
            out.append(u["id"])
    return out


# ───────────────────────────── ask ─────────────────────────────

def ask(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    place = body.get("place")
    if place not in PLACE_KIND:
        raise hosp._bad("Choose the kitchen or the bar.", "place")
    hosp._property(db, org_id, property_id)
    raw = body.get("lines") or []
    if not raw or len(raw) > MAX_LINES:
        raise hosp._bad(f"Ask for 1 to {MAX_LINES} items.", "lines")
    prods = _products(db, org_id)
    merged: dict = {}
    for ln in raw:
        pid = str(ln.get("product_id") or "")
        prod = prods.get(pid)
        if not prod:
            raise hosp._missing("Item")
        m = hs.meta(prod)
        if m["kind"] != PLACE_KIND[place] and not (place == "bar" and m["kind"] == "shop"):      # SHOP-1
            raise hosp._bad(f"{prod.get('title')} is not an item the {place} asks for.", "product_id")
        qty = _qty(prod, m, ln.get("quantity"), ln.get("unit"))
        if pid in merged:
            merged[pid]["asked"] += qty
        else:
            merged[pid] = {"prod": prod, "m": m, "asked": qty}
    note = hosp._text(body.get("note"), "note", 300)
    name = _name(db, org_id, user_id)
    req_id = str(uuid.uuid4())
    db.table("store_requests").insert({"id": req_id, "org_id": org_id, "property_id": str(property_id), "place": place, "note": note,
                                       "asked_by": user_id, "asked_name": name, "asked_at": _now()}).execute()
    lines = [{"id": str(uuid.uuid4()), "org_id": org_id, "request_id": req_id, "product_id": pid, "label": str(v["prod"].get("title") or "Item")[:120],
              "unit": v["m"]["unit"], "asked": v["asked"], "given": 0, "status": "waiting"} for pid, v in merged.items()]
    db.table("store_request_lines").insert(lines).execute()
    first = lines[0]
    more = len(lines) - 1
    alerts.tell(db, org_id, (), f"{_place_name(db, org_id, property_id, place)} asks for {first['label']}",
                f"{_lab(first['asked'], first['unit'])}{f' and {more} more item' + ('s' if more > 1 else '') if more else ''}. Tap to answer.",
                "hotel_store_request", "hosp-rb", req_id, exclude=user_id, only=_givers(db, org_id))
    return {"id": req_id, "lines": len(lines)}


# ───────────────────────────── list ─────────────────────────────

def _view(req: dict, ln: dict, main_has: Optional[int]) -> dict:
    unit = ln["unit"]
    return {"request_id": req["id"], "line_id": ln["id"], "place": req["place"], "asked_by": req.get("asked_name"), "asked_at": req.get("asked_at"),
            "note": req.get("note"), "product_id": ln["product_id"], "label": ln["label"], "unit": unit, "asked": ln["asked"],
            "asked_label": _lab(ln["asked"], unit), "given": ln["given"], "given_label": _lab(ln["given"], unit), "status": ln["status"],
            "reason": ln.get("reason"), "answered_by": ln.get("answered_name"), "answered_at": ln.get("answered_at"),
            "main_has": main_has, "main_has_label": None if main_has is None else _lab(main_has, unit)}


def _fetch(db, org_id: str, property_id: Any, since: Optional[str] = None, user_id: Optional[str] = None) -> list:
    q = db.table("store_requests").select("*").eq("org_id", org_id).eq("property_id", str(property_id))
    if since:
        q = q.gte("asked_at", since)
    if user_id:
        q = q.eq("asked_by", str(user_id))
    reqs = hosp._rows(q.order("asked_at", desc=True).limit(300).execute())
    if not reqs:
        return []
    ids = [r["id"] for r in reqs]
    lines = []
    for n in range(0, len(ids), 100):
        lines += hosp._rows(db.table("store_request_lines").select("*").eq("org_id", org_id).in_("request_id", ids[n:n + 100]).execute())
    by: dict = {}
    for ln in lines:
        by.setdefault(ln["request_id"], []).append(ln)
    return [(r, ln) for r in reqs for ln in sorted(by.get(r["id"], []), key=lambda x: x["label"].lower())]


def list_requests(db, org_id: str, user_id: Optional[str], property_id: Any, scope: str, can_give: bool, days: int = 14) -> dict:
    if scope not in SCOPES:
        raise hosp._bad("Choose open, mine or all.", "scope")
    since = (datetime.now(timezone.utc) - timedelta(days=max(1, min(int(days), 90)))).isoformat()
    pairs = _fetch(db, org_id, property_id, None if scope == "open" else since, user_id if scope == "mine" else None)
    if scope == "open":
        waiting_reqs = {r["id"] for r, ln in pairs if ln["status"] == "waiting"}
        pairs = [(r, ln) for r, ln in pairs if r["id"] in waiting_reqs]
    has: Optional[dict] = None
    if can_give and pairs:
        try:
            has = hs.available_map(db, org_id, hs.main_store(db, org_id, property_id), list({ln["product_id"] for _, ln in pairs}))
        except hosp.HospError:
            has = None                      # no main store chosen yet: the screen shows no figure
    items = [_view(r, ln, None if has is None else has.get(str(ln["product_id"]), 0)) for r, ln in pairs]
    waiting = sum(1 for _, ln in pairs if ln["status"] == "waiting")
    return {"items": items, "waiting": waiting, "can_give": can_give}


def waiting_count(db, org_id: str, property_id: Any) -> int:
    reqs = hosp._rows(db.table("store_requests").select("id").eq("org_id", org_id).eq("property_id", str(property_id)).limit(500).execute())
    if not reqs:
        return 0
    got = db.table("store_request_lines").select("id").eq("org_id", org_id).eq("status", "waiting").in_("request_id", [r["id"] for r in reqs]).execute()
    return len(hosp._rows(got))


# ───────────────────────────── give / decline ─────────────────────────────

def _line(db, org_id: str, property_id: Any, line_id: Any) -> tuple:
    rows = hosp._rows(db.table("store_request_lines").select("*").eq("org_id", org_id).eq("id", str(line_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Request")
    ln = rows[0]
    reqs = hosp._rows(db.table("store_requests").select("*").eq("org_id", org_id).eq("id", ln["request_id"]).limit(1).execute())
    if not reqs or str(reqs[0]["property_id"]) != str(property_id):
        raise hosp._missing("Request")
    return reqs[0], ln


def _claim(db, org_id: str, ln: dict, fields: dict) -> None:
    """Answer a waiting line exactly once, even if two people tap at the same moment."""
    got = db.table("store_request_lines").update(fields).eq("org_id", org_id).eq("id", ln["id"]).eq("status", "waiting").execute()
    if not hosp._rows(got):
        raise hosp.HospError("INVALID_TRANSITION", "Someone has already answered this one.", 409)


def _tell_asker(db, org_id: str, req: dict, actor: Optional[str]) -> None:
    try:
        lines = hosp._rows(db.table("store_request_lines").select("*").eq("org_id", org_id).eq("request_id", req["id"]).execute())
        if not lines or any(ln["status"] == "waiting" for ln in lines):
            return
        parts = []
        for ln in sorted(lines, key=lambda x: x["label"].lower()):
            if ln["status"] == "given":
                parts.append(f"{ln['label']}: {_lab(ln['given'], ln['unit'])} given")
            elif ln["status"] == "part":
                parts.append(f"{ln['label']}: {_lab(ln['given'], ln['unit'])} of {_lab(ln['asked'], ln['unit'])} given")
            else:
                parts.append(f"{ln['label']}: declined" + (f" ({ln['reason']})" if ln.get("reason") else ""))
        if req.get("asked_by"):
            alerts.tell(db, org_id, (), "The store answered your request", "; ".join(parts)[:900], "hotel_store_answer", "hosp-rb", req["id"],
                        exclude=actor, only=[req["asked_by"]])
    except Exception:
        logger.warning("store answer alert failed org=%s", org_id, exc_info=True)


def give(db, org_id: str, user_id: Optional[str], property_id: Any, line_id: Any, body: dict) -> dict:
    req, ln = _line(db, org_id, property_id, line_id)
    if ln["status"] != "waiting":
        raise hosp.HospError("INVALID_TRANSITION", "Someone has already answered this one.", 409)
    prod = _products(db, org_id).get(str(ln["product_id"]))
    if not prod:
        raise hosp._missing("Item")
    m = hs.meta(prod)
    qty = _qty(prod, m, body["quantity"], body.get("unit")) if body.get("quantity") not in (None, "") else int(ln["asked"])     # no amount = all of it
    if qty <= 0:
        raise hosp._bad("Enter how much to give, or decline.", "quantity")
    if qty > ln["asked"]:
        raise hosp._bad(f"They asked for {_lab(ln['asked'], ln['unit'])}. Give that much or less.", "quantity")
    src = hs.main_store(db, org_id, property_id)
    dst = hs.require_place(db, org_id, property_id, m["kind"])
    if src == dst:
        raise hosp._bad("The main store and the kitchen or bar are the same stock place. Choose different ones in the hotel settings.", "quantity")
    have = hs.available_map(db, org_id, src, [ln["product_id"]]).get(str(ln["product_id"]), 0)
    if qty > have:
        raise hosp._bad(f"The main store has only {_lab(have, ln['unit'])} of {ln['label']}.", "quantity")
    who = _name(db, org_id, user_id)
    status = "given" if qty == ln["asked"] else "part"
    _claim(db, org_id, ln, {"status": status, "given": qty, "answered_by": user_id, "answered_name": who, "answered_at": _now()})
    try:
        sent = hs._stock_call(transfers.send, db, org_id, user_id, {
            "from_location_id": src, "to_location_id": dst, "note": f"{_place_name(db, org_id, property_id, req['place'])} asked: {ln['label']}",
            "lines": [{"product_id": ln["product_id"], "variant": "", "quantity": qty}]})
        hs._stock_call(transfers.receive, db, org_id, user_id, sent["id"], [{"line_id": x["id"], "quantity": qty} for x in sent["lines"]])
    except Exception:
        db.table("store_request_lines").update({"status": "waiting", "given": 0, "answered_by": None, "answered_name": None, "answered_at": None}) \
            .eq("org_id", org_id).eq("id", ln["id"]).execute()
        raise
    hb.moved(db, org_id, src, dst, ln["product_id"], qty)
    _tell_asker(db, org_id, req, user_id)
    return {"line_id": ln["id"], "status": status, "given": qty, "given_label": _lab(qty, ln["unit"])}


def decline(db, org_id: str, user_id: Optional[str], property_id: Any, line_id: Any, reason: Optional[str]) -> dict:
    req, ln = _line(db, org_id, property_id, line_id)
    why = hosp._text(reason, "reason", 200, required=False)
    if not why:
        raise hosp._bad("Say why, so the kitchen knows what to do.", "reason")
    _claim(db, org_id, ln, {"status": "declined", "given": 0, "reason": why, "answered_by": user_id,
                            "answered_name": _name(db, org_id, user_id), "answered_at": _now()})
    _tell_asker(db, org_id, req, user_id)
    return {"line_id": ln["id"], "status": "declined"}


# ───────────────────────────── stock at the store ─────────────────────────────

def store_stock(db, org_id: str, property_id: Any) -> list:
    """Every kitchen and bar item with what the main store holds and what the kitchen or bar holds."""
    items = [i for i in hs.list_items(db, org_id, property_id) if i["kind"] in ("ingredient", "drink", "shop")]
    try:
        store = hs.main_store(db, org_id, property_id)
        has = hs.available_map(db, org_id, store, [i["product_id"] for i in items])
    except hosp.HospError:
        store, has = None, {}
    for i in items:
        n = None if store is None else has.get(str(i["product_id"]), 0)
        i["store_on_hand"] = n
        i["store_label"] = None if n is None else hs.label_qty(n, i["unit"]) + (" pcs" if i["unit"] == "pcs" else "")
    return items


# ───────────────────────────── report ─────────────────────────────

def report(db, org_id: str, property_id: Any, days: int) -> dict:
    days = max(1, min(int(days or 7), 366))
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    pairs = _fetch(db, org_id, property_id, since)
    rows = [_view(r, ln, None) for r, ln in pairs]
    n = lambda s: sum(1 for x in rows if x["status"] == s)            # noqa: E731
    return {"days": days, "items": rows, "totals": {"asked": len(rows), "given": n("given") + n("part"), "declined": n("declined"), "waiting": n("waiting")}}


STATUS_WORDS = {"given": "Given", "part": "Part given", "declined": "Declined", "waiting": "Waiting"}


def report_xlsx(db, org_id: str, property_id: Any, days: int) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    names = {p: _place_name(db, org_id, property_id, p) for p in PLACE_NAME}
    data = report(db, org_id, property_id, days)
    wb = Workbook()
    ws = wb.active
    ws.title = "Store to kitchen"
    ws.append(["When", "For", "Item", "Asked", "Given", "Status", "Asked by", "Answered by", "Reason"])
    for c in ws[1]:
        c.font = Font(bold=True)
    for x in data["items"]:
        ws.append([str(x["asked_at"] or "")[:16].replace("T", " "), (names.get(x["place"]) or PLACE_NAME.get(x["place"], x["place"])), x["label"], x["asked_label"], x["given_label"],
                   STATUS_WORDS.get(x["status"], x["status"]), x["asked_by"] or "", x["answered_by"] or "", x["reason"] or ""])
    for col, w in zip("ABCDEFGHI", (18, 10, 24, 14, 14, 12, 18, 18, 36)):
        ws.column_dimensions[col].width = w
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
