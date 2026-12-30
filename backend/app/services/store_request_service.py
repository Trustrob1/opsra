"""
app/services/store_request_service.py
-------------------------------------
STOREREQ-1 - the kitchen and the bar ask the storekeeper for stock.

  ask       a kitchen or bar person asks for items (ingredients for the kitchen, drinks for the bar)
  give      the storekeeper gives all or part of an item: it leaves the main store and is "on the way"
  receive   STORE-RECEIVE-1: the kitchen or front desk counts what arrived; only that becomes stock they can sell or use
  movement  every stock move, for owners (all places) and staff (their own place)
  decline   the storekeeper says no, with a reason
  list      open requests (storekeeper), my requests, or everyone's
  report    what was asked, given and declined over a period (Excel too)

No manager approval. Giving never takes more than the main store holds. Anything counted short stays "on the way" (never sellable)
until a manager receives it or returns it to the store on the Inventory moves screen.
Every number moves through stock_transfer_service, so the stock history shows who moved what. S1: org_id only from the signed-in user.
"""
from __future__ import annotations

import io
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import coin_service as coins
from app.services import hospitality_batch_service as hb
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hotel_alerts as alerts
from app.services import sales_points_service as sales_points
from app.services import stock_branches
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
    coin_info: dict = {}
    for ln in raw:
        pid = str(ln.get("product_id") or "")
        prod = prods.get(pid)
        if not prod:
            raise hosp._missing("Item")
        m = hs.meta(prod)
        if m["kind"] != PLACE_KIND[place] and not (place == "bar" and m["kind"] == "shop"):      # SHOP-1
            raise hosp._bad(f"{prod.get('title')} is not an item the {place} asks for.", "product_id")
        if coins.batch_of(prod):                                    # COINS-1: always a full batch, only when sold out
            if pid in coin_info:
                raise hosp._bad("Ask for game coins once.", "lines")
            coin_info[pid] = coins.check_ask(db, org_id, property_id, place, prod, ln)
            merged[pid] = {"prod": prod, "m": m, "asked": coins.batch_of(prod)}
            continue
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
    for x in lines:
        if x["product_id"] in coin_info:
            coins.remember_ask(db, org_id, user_id, x["product_id"], x["id"], coin_info[x["product_id"]])
    first = lines[0]
    more = len(lines) - 1
    alerts.tell(db, org_id, (), f"{_place_name(db, org_id, property_id, place)} asks for {first['label']}",
                f"{_lab(first['asked'], first['unit'])}{f' and {more} more item' + ('s' if more > 1 else '') if more else ''}. Tap to answer.",
                "hotel_store_request", "hosp-store", req_id, exclude=user_id, only=_givers(db, org_id))
    return {"id": req_id, "lines": len(lines)}


# ───────────────────────────── list ─────────────────────────────

def _view(req: dict, ln: dict, main_has: Optional[int]) -> dict:
    unit = ln["unit"]
    return {"request_id": req["id"], "line_id": ln["id"], "place": req["place"], "asked_by": req.get("asked_name"), "asked_at": req.get("asked_at"),
            "note": req.get("note"), "product_id": ln["product_id"], "label": ln["label"], "unit": unit, "asked": ln["asked"],
            "asked_label": _lab(ln["asked"], unit), "given": ln["given"], "given_label": _lab(ln["given"], unit), "status": ln["status"],
            "reason": ln.get("reason"), "answered_by": ln.get("answered_name"), "answered_at": ln.get("answered_at"),
            "main_has": main_has, "main_has_label": None if main_has is None else _lab(main_has, unit),
            "on_way": bool(ln.get("transfer_id")) and not ln.get("received_at"),
            "received": ln.get("received"), "received_label": None if ln.get("received") is None else _lab(ln["received"], unit),
            "received_by": ln.get("received_name"), "short_reason": ln.get("short_reason"),
            "short": ln.get("received") is not None and ln["received"] < ln["given"]}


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


def _add_coins(db, org_id: str, items: list) -> None:
    """COINS-1: on a coin request, how many used coins came with it."""
    if not items:
        return
    prod = coins.product(db, org_id)
    if not prod or not any(str(x["product_id"]) == str(prod["id"]) for x in items):
        return
    sent = coins.asks(db, org_id, prod["id"])
    for x in items:
        if str(x["product_id"]) == str(prod["id"]):
            info = sent.get(str(x["line_id"])) or {}
            x["coins"] = {"used_sent": int(info.get("used_sent") or 0), "expected": int(info.get("expected") or 0), "reason": info.get("reason")}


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
    _add_coins(db, org_id, items)
    waiting = sum(1 for _, ln in pairs if ln["status"] == "waiting")
    return {"items": items, "waiting": waiting, "can_give": can_give}


def waiting_count(db, org_id: str, property_id: Any) -> int:
    reqs = hosp._rows(db.table("store_requests").select("id").eq("org_id", org_id).eq("property_id", str(property_id)).limit(500).execute())
    if not reqs:
        return 0
    got = db.table("store_request_lines").select("id").eq("org_id", org_id).eq("status", "waiting").in_("request_id", [r["id"] for r in reqs]).execute()
    return len(hosp._rows(got))


def waiting_by_property(db, org_id: str, allowed: Optional[frozenset] = None) -> dict:
    """NAV-BADGE-1: how many requested items still wait for the store, per branch, for the menu badge. `allowed` = the branches this person is limited to."""
    out = []
    for prop in hosp.list_properties(db, org_id):
        if allowed is not None and str(prop["id"]) not in allowed:
            continue
        n = waiting_count(db, org_id, prop["id"])
        if n:
            out.append({"property_id": prop["id"], "name": prop.get("name"), "waiting": n})
    return {"total": sum(x["waiting"] for x in out), "properties": out}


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
        for ln in sorted((x for x in lines if x["status"] != "cancelled"), key=lambda x: x["label"].lower()):
            if ln["status"] == "given":
                parts.append(f"{ln['label']}: {_lab(ln['given'], ln['unit'])} given")
            elif ln["status"] == "part":
                parts.append(f"{ln['label']}: {_lab(ln['given'], ln['unit'])} of {_lab(ln['asked'], ln['unit'])} given")
            else:
                parts.append(f"{ln['label']}: declined" + (f" ({ln['reason']})" if ln.get("reason") else ""))
        if req.get("asked_by"):
            if any(ln["status"] in ("given", "part") for ln in lines):
                parts.append("Count it under Stock requests when it arrives.")
            alerts.tell(db, org_id, (), "The store answered your request", "; ".join(parts)[:900], "hotel_store_answer", "hosp-store", req["id"],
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
    back = coins.count_back(db, org_id, property_id, prod, ln["id"], body) if coins.batch_of(prod) else None     # COINS-1
    if back:
        have += back["received"]                 # the used coins go into the main store first
        coins.cap_check(db, org_id, dst, [(ln["product_id"], qty)])
    if qty > have:
        raise hosp._bad(f"The main store has only {_lab(have, ln['unit'])} of {ln['label']}.", "quantity")
    who = _name(db, org_id, user_id)
    status = "given" if qty == ln["asked"] else "part"
    _claim(db, org_id, ln, {"status": status, "given": qty, "answered_by": user_id, "answered_name": who, "answered_at": _now()})
    returned = 0
    try:
        if back:
            coins.take_back(db, org_id, user_id, src, prod, back["received"])
            returned = back["received"]
        sent = hs._stock_call(transfers.send, db, org_id, user_id, {
            "from_location_id": src, "to_location_id": dst, "note": f"{_place_name(db, org_id, property_id, req['place'])} asked: {ln['label']}",
            "lines": [{"product_id": ln["product_id"], "variant": "", "quantity": qty}]})
    except Exception:
        db.table("store_request_lines").update({"status": "waiting", "given": 0, "answered_by": None, "answered_name": None, "answered_at": None}) \
            .eq("org_id", org_id).eq("id", ln["id"]).execute()
        if returned:
            coins.take_back(db, org_id, user_id, src, prod, returned, "remove")
        raise
    if back:
        coins.record_back(db, org_id, user_id, property_id, prod, ln["id"], back)
    db.table("store_request_lines").update({"transfer_id": sent["id"]}).eq("org_id", org_id).eq("id", ln["id"]).execute()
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


# ───────────────────────────── change / cancel by the asker (STORE-EDIT-1) ─────────────────────────────

def _own_waiting_line(db, org_id: str, user_id: Optional[str], property_id: Any, line_id: Any, is_manager: bool) -> tuple:
    req, ln = _line(db, org_id, property_id, line_id)
    if not is_manager and str(req.get("asked_by")) != str(user_id):
        raise hosp.HospError("FORBIDDEN", "Only the person who asked or a manager can change this.", 403)
    if ln["status"] != "waiting":
        raise hosp.HospError("INVALID_TRANSITION", "The store has already answered this one.", 409)
    return req, ln


def _record(db, org_id: str, user_id: Optional[str], action: str, line_id: Any, detail: dict) -> None:
    try:
        db.table("audit_logs").insert({"org_id": org_id, "user_id": user_id, "action": action, "resource_type": "store_request_line",
                                       "resource_id": str(line_id), "new_value": detail}).execute()
    except Exception:
        logger.warning("store request: audit write failed org=%s line=%s", org_id, line_id, exc_info=True)


def change(db, org_id: str, user_id: Optional[str], property_id: Any, line_id: Any, body: dict, is_manager: bool = False) -> dict:
    """A new quantity for an item the store has not answered yet."""
    _, ln = _own_waiting_line(db, org_id, user_id, property_id, line_id, is_manager)
    prod = _products(db, org_id).get(str(ln["product_id"]))
    if not prod:
        raise hosp._missing("Item")
    if coins.batch_of(prod):
        raise hosp._bad("Game coins are always asked for as a full set. Cancel the request if you don't want it.", "quantity")
    qty = _qty(prod, hs.meta(prod), body.get("quantity"), body.get("unit"))
    if qty <= 0:
        raise hosp._bad("Enter how many you need, or cancel the item.", "quantity")
    _claim(db, org_id, ln, {"asked": qty})
    _record(db, org_id, user_id, "stock.store_request_changed", ln["id"], {"item": ln["label"], "from": ln["asked"], "to": qty})
    return {"line_id": ln["id"], "asked": qty, "asked_label": _lab(qty, ln["unit"])}


def cancel(db, org_id: str, user_id: Optional[str], property_id: Any, line_id: Any, is_manager: bool = False) -> dict:
    _, ln = _own_waiting_line(db, org_id, user_id, property_id, line_id, is_manager)
    _claim(db, org_id, ln, {"status": "cancelled", "answered_by": user_id, "answered_name": _name(db, org_id, user_id), "answered_at": _now()})
    _record(db, org_id, user_id, "stock.store_request_cancelled", ln["id"], {"item": ln["label"], "asked": ln["asked"]})
    return {"line_id": ln["id"], "status": "cancelled"}


# ───────────────────────────── count and receive (STORE-RECEIVE-1) ─────────────────────────────

def _transfers(db, org_id: str, ids: list) -> dict:
    out: dict = {}
    for n in range(0, len(ids), 100):
        for r in hosp._rows(db.table("stock_transfers").select("*").eq("org_id", org_id).in_("id", ids[n:n + 100]).execute()):
            out[str(r["id"])] = r
    return out


def deliveries(db, org_id: str, property_id: Any, places: set) -> dict:
    """What has been sent to the kitchen or front desk and not counted yet."""
    if not places:
        return {"items": []}
    since = (datetime.now(timezone.utc) - timedelta(days=90)).isoformat()
    all_pairs = [(r, ln) for r, ln in _fetch(db, org_id, property_id, since)
                 if r["place"] in places and ln.get("transfer_id")]
    pairs = [(r, ln) for r, ln in all_pairs if not ln.get("received_at")]
    counted_short = [(r, ln) for r, ln in all_pairs                     # SHORT-LEFT-1: counted short, the rest still on the way
                     if ln.get("received_at") and float(ln.get("received") or 0) < float(ln.get("given") or 0)]
    pairs_all = pairs + counted_short
    moves = _transfers(db, org_id, list({str(ln["transfer_id"]) for _, ln in pairs_all}))
    items = []
    for r, ln in pairs:
        t = moves.get(str(ln["transfer_id"]))
        if not t or t.get("status") != "in_transit":        # a manager already received or returned it in Inventory
            continue
        items.append({"request_id": r["id"], "line_id": ln["id"], "place": r["place"], "label": ln["label"], "unit": ln["unit"],
                      "sent": ln["given"], "sent_label": _lab(ln["given"], ln["unit"]), "asked_by": r.get("asked_name"),
                      "sent_by": ln.get("answered_name"), "sent_at": ln.get("answered_at")})
    short = []
    for r, ln in counted_short:
        t = moves.get(str(ln["transfer_id"]))
        if not t or t.get("status") != "in_transit":
            continue
        left = _left_over(ln)
        short.append({"line_id": ln["id"], "place": r["place"], "label": ln["label"], "left_label": _lab(left, ln["unit"]),
                      "sent_label": _lab(ln["given"], ln["unit"]), "received_label": _lab(ln["received"], ln["unit"]),
                      "counted_by": ln.get("received_name"), "reason": ln.get("short_reason"), "sent_at": ln.get("answered_at")})
    return {"items": items, "short": short}


def _left_over(ln: dict):
    left = round(float(ln["given"]) - float(ln.get("received") or 0), 3)
    return int(left) if left == int(left) else left


def settle_short(db, org_id: str, user_id: Optional[str], property_id: Any, places: set, line_id: Any,
                 action: str, may_send_back: bool) -> dict:
    """SHORT-LEFT-1: a delivery was counted short. The missing part either turned up (receive it) or goes back to the store."""
    req, ln = _line(db, org_id, property_id, line_id)
    if action == "back":
        if not may_send_back:
            raise hosp.HospError("FORBIDDEN", "Only a manager or the storekeeper can send it back.", 403)
    elif req["place"] not in places:
        raise hosp.HospError("FORBIDDEN", "Only the people who asked for this can receive it.", 403)
    done = hosp.HospError("INVALID_TRANSITION", f"{ln['label']} has already been dealt with.", 409)
    if not ln.get("transfer_id") or not ln.get("received_at"):
        raise done
    t = _transfers(db, org_id, [str(ln["transfer_id"])]).get(str(ln["transfer_id"]))
    if not t or t.get("status") != "in_transit":
        raise done
    tline = hosp._rows(db.table("stock_transfer_lines").select("*").eq("org_id", org_id).eq("transfer_id", t["id"]).execute())[0]
    left = int(tline["quantity"]) - int(tline.get("received") or 0) - int(tline.get("cancelled") or 0)
    if left <= 0:
        raise done
    if action == "back":
        hs._stock_call(transfers.receive, db, org_id, user_id, t["id"], [], True)
    else:
        hs._stock_call(transfers.receive, db, org_id, user_id, t["id"], [{"line_id": tline["id"], "quantity": left}])
        hb.moved(db, org_id, t["from_location_id"], t["to_location_id"], ln["product_id"], left)
        db.table("store_request_lines").update({"received": ln["given"], "short_reason": None}) \
            .eq("org_id", org_id).eq("id", ln["id"]).execute()
    return {"action": action, "left": left}


def receive(db, org_id: str, user_id: Optional[str], property_id: Any, places: set, body: list) -> dict:
    """body: [{line_id, quantity, unit, reason}] - quantity is what was counted. Everything is checked before anything moves."""
    if not body or len(body) > MAX_LINES:
        raise hosp._bad("Enter what arrived.", "lines")
    prods = _products(db, org_id)
    plan, seen = [], set()
    for row in body:
        req, ln = _line(db, org_id, property_id, row.get("line_id"))
        if ln["id"] in seen:
            raise hosp._bad("The same item is listed twice.", "lines")
        seen.add(ln["id"])
        if req["place"] not in places:
            raise hosp.HospError("FORBIDDEN", "Only the people who asked for this can receive it.", 403)
        if not ln.get("transfer_id") or ln.get("received_at"):
            raise hosp.HospError("INVALID_TRANSITION", f"{ln['label']} has already been received.", 409)
        t = _transfers(db, org_id, [str(ln["transfer_id"])]).get(str(ln["transfer_id"]))
        if not t or t.get("status") != "in_transit":
            raise hosp.HospError("INVALID_TRANSITION", f"{ln['label']} has already been dealt with in Inventory.", 409)
        raw = row.get("quantity")
        try:
            nothing = float(raw) == 0
        except (TypeError, ValueError):
            raise hosp._bad(f"Enter how much {ln['label']} arrived.", "quantity")
        if nothing:
            counted = 0
        else:
            prod = prods.get(str(ln["product_id"]))
            if not prod:
                raise hosp._missing("Item")
            counted = _qty(prod, hs.meta(prod), raw, row.get("unit"))
        if counted < 0 or counted > ln["given"]:
            raise hosp._bad(f"Only {_lab(ln['given'], ln['unit'])} of {ln['label']} were sent.", "quantity")
        why = hosp._text(row.get("reason"), "reason", 200, required=False)
        if counted < ln["given"] and not why:
            raise hosp._bad(f"Say why {ln['label']} is short.", "reason")
        plan.append((req, ln, t, counted, why if counted < ln["given"] else None))
    who = _name(db, org_id, user_id)
    short = []
    for req, ln, t, counted, why in plan:
        claim = {"received": counted, "received_by": user_id, "received_name": who, "received_at": _now(), "short_reason": why}
        got = db.table("store_request_lines").update(claim).eq("org_id", org_id).eq("id", ln["id"]).is_("received_at", "null").execute()
        if not hosp._rows(got):
            raise hosp.HospError("INVALID_TRANSITION", f"{ln['label']} has already been received.", 409)
        if counted:
            try:
                tline = hosp._rows(db.table("stock_transfer_lines").select("*").eq("org_id", org_id).eq("transfer_id", t["id"]).execute())[0]
                hs._stock_call(transfers.receive, db, org_id, user_id, t["id"], [{"line_id": tline["id"], "quantity": counted}])
            except Exception:
                db.table("store_request_lines").update({k: None for k in claim}).eq("org_id", org_id).eq("id", ln["id"]).execute()
                raise
            hb.moved(db, org_id, t["from_location_id"], t["to_location_id"], ln["product_id"], counted)
        if counted < ln["given"]:
            short.append((req, f"{ln['label']}: sent {_lab(ln['given'], ln['unit'])}, received {_lab(counted, ln['unit'])} ({why})"))
    if short:
        req = short[0][0]
        try:
            alerts.tell(db, org_id, (), f"Stock short on arrival at {_place_name(db, org_id, property_id, req['place'])}",
                        "; ".join(t for _, t in short)[:900], "hotel_store_short", "hosp-store", req["id"], exclude=user_id,
                        only=_givers(db, org_id))
        except Exception:
            logger.warning("short delivery alert failed org=%s", org_id, exc_info=True)
    return {"received": len(plan), "short": len(short)}


# ───────────────────────────── movement (STORE-RECEIVE-1) ─────────────────────────────

MOVE_WORDS = {"on_way": "On the way", "received": "Received", "short": "Short", "returned": "Returned to sender"}


def movement(db, org_id: str, property_id: Any, days: int, places: Optional[set], location_id: Any = None) -> dict:
    """Stock moves between places. places=None: every place (owner, storekeeper); else only moves touching this property's
    kitchen or front desk store."""
    hosp._property(db, org_id, property_id)
    days = max(1, min(int(days or 1), 90))
    locs = hosp._rows(db.table("stock_locations").select("id, name").eq("org_id", org_id).execute())
    every = {str(r["id"]): r.get("name") for r in locs}          # REP-MOVE-1: the other end of a move keeps its name
    names = {k: v for k, v in every.items() if stock_branches.shown(k)}
    if places is None:
        mine = set(names)
        options = [{"id": k, "name": v} for k, v in sorted(names.items(), key=lambda x: str(x[1]).lower())]
    else:
        kinds = {"bar": "drink", "kitchen": "ingredient"}
        mine = {str(x) for x in (hs.place_for(db, org_id, property_id, kinds[p]) for p in places) if x}
        mine |= {loc for kind, loc, _n, _p in sales_points.own_places(db, org_id, property_id) if kind in {kinds[p] for p in places}}
        options = []
    if location_id:
        mine &= {str(location_id)}
    now = datetime.now(timezone.utc)
    since = now - timedelta(days=days - 1)
    since = since.astimezone(timezone(timedelta(hours=1))).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)   # "Today" starts at midnight in Nigeria
    moves = hosp._rows(db.table("stock_transfers").select("*").eq("org_id", org_id).gte("sent_at", since.isoformat())
                       .order("sent_at", desc=True).limit(500).execute()) if mine else []
    moves = [t for t in moves if str(t["from_location_id"]) in mine or str(t["to_location_id"]) in mine]
    ids = [t["id"] for t in moves]
    lines, asked = [], {}
    for n in range(0, len(ids), 100):
        lines += hosp._rows(db.table("stock_transfer_lines").select("*").eq("org_id", org_id).in_("transfer_id", ids[n:n + 100]).execute())
        for r in hosp._rows(db.table("store_request_lines").select("*").eq("org_id", org_id).in_("transfer_id", ids[n:n + 100]).execute()):
            asked[str(r["transfer_id"])] = r
    tallies = {}                                                   # REP-MOVE-1: what the rep at the other end counted
    for n in range(0, len(ids), 100):
        for r in hosp._rows(db.table("audit_logs").select("resource_id, new_value").eq("org_id", org_id)
                            .eq("action", "stock.rep_move_counted").in_("resource_id", [str(i) for i in ids[n:n + 100]]).execute()):
            tallies[str(r["resource_id"])] = r.get("new_value") or {}
    reqs: dict = {}
    rids = list({r["request_id"] for r in asked.values()})
    for n in range(0, len(rids), 100):
        for r in hosp._rows(db.table("store_requests").select("*").eq("org_id", org_id).in_("id", rids[n:n + 100]).execute()):
            reqs[r["id"]] = r
    prods = _products(db, org_id) if lines else {}
    people = {str(u["id"]): u.get("full_name") for u in hosp._rows(db.table("users").select("id, full_name").eq("org_id", org_id).execute())} if lines else {}
    by: dict = {}
    for ln in lines:
        by.setdefault(ln["transfer_id"], []).append(ln)
    rows = []
    for t in moves:
        req_line = asked.get(str(t["id"]))
        req = reqs.get(req_line["request_id"]) if req_line else None
        for ln in by.get(t["id"], []):
            prod = prods.get(str(ln["product_id"]))
            unit = hs.meta(prod)["unit"] if prod else "pcs"
            sent, got, back = int(ln["quantity"]), int(ln.get("received") or 0), int(ln.get("cancelled") or 0)
            counted = req_line.get("received") if req_line and req_line.get("received_at") else None
            tally = tallies.get(str(t["id"])) or {}
            line_tally = next((x for x in tally.get("lines") or [] if str(x.get("line_id")) == str(ln.get("id"))), None)
            if counted is None and line_tally and got + back < sent:      # short, and the rest still with the manager
                counted = got
            if counted is not None:
                status = "short" if int(counted) < sent else "received"
            elif got + back < sent:
                status = "on_way"
            elif back == 0:
                status = "received"
            else:
                status = "returned" if got == 0 else "short"
            shown = int(counted) if counted is not None else (None if status == "on_way" and not got else got)
            title = (prod or {}).get("title") or "Item"
            rows.append({"id": ln.get("id"), "group": str(req["id"]) if req else None, "at": t.get("sent_at"), "item": f"{title}{' - ' + ln['variant'] if ln.get('variant') else ''}",
                         "from": every.get(str(t["from_location_id"])) or "Another place", "to": every.get(str(t["to_location_id"])) or "Another place",
                         "sent_label": _lab(sent, unit), "received_label": None if shown is None else _lab(shown, unit),
                         "asked_by": (req or {}).get("asked_name"), "sent_by": people.get(str(t.get("sent_by"))),
                         "counted_by": req_line.get("received_name") if req_line else tally.get("by"),
                         "status": status, "reason": (req_line or {}).get("short_reason") or (line_tally or {}).get("reason")})
    return {"items": rows, "locations": options, "days": days}


def movement_xlsx(db, org_id: str, property_id: Any, days: int, places: Optional[set], location_id: Any = None) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    data = movement(db, org_id, property_id, days, places, location_id)
    wb = Workbook()
    ws = wb.active
    ws.title = "Stock movement"
    ws.append(["When (UTC)", "Item", "From", "To", "Sent", "Received", "Status", "Asked by", "Sent by", "Counted by", "Why short"])
    for c in ws[1]:
        c.font = Font(bold=True)
    for x in data["items"]:
        ws.append([str(x["at"] or "")[:16].replace("T", " "), x["item"], x["from"], x["to"], x["sent_label"], x["received_label"] or "",
                   MOVE_WORDS[x["status"]], x["asked_by"] or "", x["sent_by"] or "", x["counted_by"] or "", x["reason"] or ""])
    for col, w in zip("ABCDEFGHIJK", (18, 26, 22, 22, 12, 12, 14, 18, 18, 18, 30)):
        ws.column_dimensions[col].width = w
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ───────────────────────────── stock at the store ─────────────────────────────

def store_stock(db, org_id: str, property_id: Any) -> list:
    """Every kitchen and bar item with what the main store holds and what the kitchen or bar holds."""
    items = [i for i in hs.list_items(db, org_id, property_id) if i["kind"] in ("ingredient", "drink", "shop")]
    try:
        store = hs.main_store(db, org_id, property_id)
        has = hs.available_map(db, org_id, store, [i["product_id"] for i in items])
    except hosp.HospError:
        store, has = None, {}
    coin = coins.product(db, org_id)
    for i in items:
        i["coin"] = bool(coin) and str(i["product_id"]) == str(coin["id"])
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
    return {"days": days, "items": rows, "totals": {"asked": len(rows) - n("cancelled"), "given": n("given") + n("part"), "declined": n("declined"), "waiting": n("waiting")}}


STATUS_WORDS = {"given": "Given", "part": "Part given", "declined": "Declined", "waiting": "Waiting", "cancelled": "Cancelled"}


def report_xlsx(db, org_id: str, property_id: Any, days: int) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    names = {p: _place_name(db, org_id, property_id, p) for p in PLACE_NAME}
    data = report(db, org_id, property_id, days)
    wb = Workbook()
    ws = wb.active
    ws.title = "Store to kitchen"
    ws.append(["When", "For", "Item", "Asked", "Given", "Received", "Status", "Asked by", "Answered by", "Reason"])
    for c in ws[1]:
        c.font = Font(bold=True)
    for x in data["items"]:
        ws.append([str(x["asked_at"] or "")[:16].replace("T", " "), (names.get(x["place"]) or PLACE_NAME.get(x["place"], x["place"])), x["label"], x["asked_label"], x["given_label"], x["received_label"] or "",
                   STATUS_WORDS.get(x["status"], x["status"]), x["asked_by"] or "", x["answered_by"] or "", x["reason"] or ""])
    for col, w in zip("ABCDEFGHIJ", (18, 10, 24, 14, 14, 14, 12, 18, 18, 36)):
        ws.column_dimensions[col].width = w
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
