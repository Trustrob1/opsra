"""
app/services/coin_service.py
----------------------------
COINS-1 - game coins are counted stock.

One stock item (a shop item, in pieces) carries custom_fields.token_batch: how many a front desk holds.
  sale      the game button has a recipe of 1 coin, so each sale takes one from that front desk
  ask       only when the desk has none and nothing is waiting; always a full batch; the used coins go back with the request
  give      the storekeeper counts the used coins received, which go into the main store, then gives the new ones
  cap       no front desk, bar or kitchen can be sent more coins than the batch
  not back  coins sold minus coins sent back minus coins written off; a manager can write them off

No new tables: what was asked, returned and written off is kept in audit_logs. S1: org_id only from the signed-in user.
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock

logger = logging.getLogger(__name__)

NAME = "Game coin"
BATCH = 30
ASKED, BACK, OFF = "stock.coins_asked", "stock.coins_back", "stock.coins_written_off"
OWED, GIVEN = "stock.coins_free_owed", "stock.coins_free_given"   # COINS-2: the free coin of an offer
OFFER_NOTE = "Free coin offer"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def batch_of(row: Optional[dict]) -> int:
    try:
        return int(((row or {}).get("custom_fields") or {}).get("token_batch") or 0)
    except (TypeError, ValueError):
        return 0


def offer_of(row: Optional[dict]) -> tuple:
    """COINS-2: (buy, free). (0, 0) when there is no offer."""
    c = (row or {}).get("custom_fields") or {}
    try:
        every, free = int(c.get("token_free_every") or 0), int(c.get("token_free_count") or 0)
    except (TypeError, ValueError):
        return 0, 0
    return (every, free) if every > 0 and free > 0 else (0, 0)


def free_due(paid: int, offer: tuple) -> int:
    every, free = offer
    return paid // every * free if every else 0


def offer_note(offer: tuple) -> str:
    return f"{OFFER_NOTE}: buy {offer[0]} get {offer[1]}"


def offer_from_note(note: Any) -> tuple:
    m = re.match(rf"{OFFER_NOTE}: buy (\d+) get (\d+)", str(note or ""))
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)


def is_offer(ln: dict) -> bool:
    """A free line that the offer put on an order (not one a manager made complimentary)."""
    return bool(ln.get("comp")) and str(ln.get("note") or "").startswith(OFFER_NOTE)


def product(db, org_id: str) -> Optional[dict]:
    return next((r for r in hs._rows_all(db, org_id) if batch_of(r)), None)


def _record(db, org_id: str, user_id: Optional[str], action: str, product_id: Any, value: dict) -> None:
    db.table("audit_logs").insert({"org_id": org_id, "user_id": user_id, "action": action, "resource_type": "game_coin",
                                   "resource_id": str(product_id), "new_value": value}).execute()


def _log(db, org_id: str, product_id: Any, action: str) -> list:
    out, start = [], 0
    while True:
        part = hosp._rows(db.table("audit_logs").select("new_value").eq("org_id", org_id).eq("action", action)
                          .eq("resource_id", str(product_id)).range(start, start + 999).execute())
        out += [r.get("new_value") or {} for r in part]
        if len(part) < 1000:
            return out
        start += 1000


def _menu_ids(db, org_id: str, property_id: Any, product_id: Any) -> list:
    ids = sorted({str(r["menu_item_id"]) for r in hosp._rows(db.table("recipe_lines").select("menu_item_id").eq("org_id", org_id)
                                                              .eq("product_id", str(product_id)).execute())})
    if not ids:
        return []
    return [str(r["id"]) for r in hosp._rows(db.table("menu_items").select("id").eq("org_id", org_id)
                                              .eq("property_id", str(property_id)).in_("id", ids).execute())]


def _sold(db, org_id: str, property_id: Any, prod: dict) -> int:
    ids = _menu_ids(db, org_id, property_id, prod["id"])
    if not ids:
        return 0
    since = (prod.get("custom_fields") or {}).get("token_since")
    total, start = 0, 0
    while True:
        q = db.table("pos_order_lines").select("quantity, stock_taken").eq("org_id", org_id).in_("menu_item_id", ids)
        if since:
            q = q.gte("created_at", since)
        part = hosp._rows(q.range(start, start + 999).execute())
        total += sum(int(r.get("quantity") or 0) for r in part if r.get("stock_taken"))
        if len(part) < 1000:
            return total
        start += 1000


def not_returned(db, org_id: str, property_id: Any, prod: dict) -> int:
    pid = str(property_id)
    back = sum(int(v.get("received") or 0) for v in _log(db, org_id, prod["id"], BACK) if str(v.get("property_id")) == pid)
    off = sum(int(v.get("quantity") or 0) for v in _log(db, org_id, prod["id"], OFF)
              if str(v.get("property_id")) == pid and v.get("where") == "out")
    given = sum(int(v.get("quantity") or 0) for v in _log(db, org_id, prod["id"], GIVEN) if str(v.get("property_id")) == pid)
    return max(0, _sold(db, org_id, property_id, prod) + given - back - off)


def _level(db, org_id: str, location_id: Any, product_id: Any) -> tuple:
    """(on hand, on the way) of the coin at one place."""
    items = hs._stock_rows(db, org_id, "id, product_id", [product_id])
    ids = [r["id"] for r in items]
    if not ids:
        return 0, 0
    rows = hosp._rows(db.table("stock_levels").select("on_hand, in_transit_in").eq("org_id", org_id)
                      .eq("location_id", str(location_id)).in_("item_id", ids).execute())
    return sum(int(r.get("on_hand") or 0) for r in rows), sum(int(r.get("in_transit_in") or 0) for r in rows)


def _pending(db, org_id: str, property_id: Any, product_id: Any) -> bool:
    """A request for coins at this branch that the store has not answered yet."""
    lines = hosp._rows(db.table("store_request_lines").select("request_id").eq("org_id", org_id)
                       .eq("product_id", str(product_id)).eq("status", "waiting").execute())
    if not lines:
        return False
    return bool(hosp._rows(db.table("store_requests").select("id").eq("org_id", org_id).eq("property_id", str(property_id))
                           .in_("id", sorted({str(x["request_id"]) for x in lines})).limit(1).execute()))


# ───────────────────────────── the front desk ─────────────────────────────

def desk(db, org_id: str, property_id: Any) -> dict:
    hosp._property(db, org_id, property_id)
    prod = product(db, org_id)
    if not prod:
        return {"set_up": False}
    loc = hs.place_for(db, org_id, property_id, "shop")
    if not loc:
        return {"set_up": False}
    left, coming = _level(db, org_id, loc, prod["id"])
    waiting = _pending(db, org_id, property_id, prod["id"])
    return {"set_up": True, "product_id": prod["id"], "name": prod.get("title"), "batch": batch_of(prod), "left": left, "on_way": coming,
            "owed": owed_list(db, org_id, property_id, prod),
            "waiting": waiting, "expected": not_returned(db, org_id, property_id, prod), "can_ask": left + coming == 0 and not waiting}


def check_ask(db, org_id: str, property_id: Any, place: str, prod: dict, row: dict) -> dict:
    """What a request for coins must satisfy. Returns what to remember about it."""
    if place != "bar":
        raise hosp._bad("Game coins are asked for by the front desk.", "place")
    d = desk(db, org_id, property_id)
    if d.get("left") or d.get("on_way"):
        raise hosp._bad(f"This desk still has {d['left'] + d['on_way']} coins. Ask when they are all sold.", "product_id")
    if d.get("waiting"):
        raise hosp._bad("A coin request is already waiting for the store.", "product_id")
    expected = d.get("expected") or 0
    sent = hosp._int(row.get("used_sent"), "used_sent", 0, 100000) if row.get("used_sent") not in (None, "") else None
    if sent is None:
        if expected:
            raise hosp._bad("Enter how many used coins you are sending back.", "used_sent")
        sent = 0
    if sent > expected:
        raise hosp._bad(f"Only {expected} used coins are due back from this desk.", "used_sent")
    why = hosp._text(row.get("used_reason"), "used_reason", 200, required=False)
    if sent < expected and not why:
        raise hosp._bad(f"Say why you are sending {sent} of {expected} used coins.", "used_reason")
    return {"property_id": str(property_id), "used_sent": sent, "expected": expected, "reason": why if sent < expected else None}


def remember_ask(db, org_id: str, user_id: Optional[str], product_id: Any, line_id: str, info: dict) -> None:
    _record(db, org_id, user_id, ASKED, product_id, {**info, "line_id": str(line_id)})


def asks(db, org_id: str, product_id: Any) -> dict:
    """request line id -> what was sent with it."""
    return {str(v.get("line_id")): v for v in _log(db, org_id, product_id, ASKED)}


# ───────────────────────────── the storekeeper ─────────────────────────────

def count_back(db, org_id: str, property_id: Any, prod: dict, line_id: Any, body: dict) -> dict:
    """The used coins the storekeeper counted for one request line."""
    info = asks(db, org_id, prod["id"]).get(str(line_id)) or {}
    sent = int(info.get("used_sent") or 0)
    raw = body.get("used_received")
    if raw in (None, ""):
        if sent:
            raise hosp._bad("Count the used coins you received and enter the number.", "used_received")
        return {"received": 0, "sent": 0, "reason": None}
    got = hosp._int(raw, "used_received", 0, 100000)
    due = not_returned(db, org_id, property_id, prod)
    if got > due:
        raise hosp._bad(f"Only {due} used coins are due back from this desk.", "used_received")
    why = hosp._text(body.get("used_reason"), "used_reason", 200, required=False)
    if got < sent and not why:
        raise hosp._bad(f"They sent {sent}. Say why you received {got}.", "used_reason")
    return {"received": got, "sent": sent, "reason": why if got < sent else None}


def take_back(db, org_id: str, user_id: Optional[str], store_id: Any, prod: dict, quantity: int, mode: str = "add") -> None:
    if quantity:
        hs._stock_call(stock.adjust_many, db, org_id, user_id, {
            "location_id": store_id, "reason": "other",
            "note": "Used game coins back" if mode == "add" else "Used game coins: give did not go through",
            "lines": [{"product_id": prod["id"], "variant": "", "quantity": quantity, "mode": mode}]})


def record_back(db, org_id: str, user_id: Optional[str], property_id: Any, prod: dict, line_id: Any, counted: dict) -> None:
    _record(db, org_id, user_id, BACK, prod["id"], {**counted, "property_id": str(property_id), "line_id": str(line_id)})


# ───────────────────────────── the cap ─────────────────────────────

def cap_check(db, org_id: str, to_location_id: Any, plan: list) -> None:
    """plan: [(product id, quantity)] about to be moved to a place. Refuses more coins than a selling place holds."""
    ids = [str(p) for p, _q in plan]
    rows = hosp._rows(db.table("products").select("id, custom_fields").eq("org_id", org_id).in_("id", ids).execute())
    caps = {str(r["id"]): batch_of(r) for r in rows if batch_of(r)}
    if not caps:
        return
    from app.services import rep_move_service as rm
    if str(to_location_id) not in rm.sales_places(db, org_id):
        return
    for pid, qty in plan:
        cap = caps.get(str(pid))
        if not cap:
            continue
        have = sum(_level(db, org_id, to_location_id, pid))
        if have + int(qty) > cap:
            raise stock.StockError("VALIDATION_ERROR", f"A front desk can hold only {cap} game coins. It has {have}, "
                                   f"so it can take {max(0, cap - have)}.", 422, "lines")


# ───────────────────────────── the manager ─────────────────────────────

def status(db, org_id: str, property_id: Any) -> dict:
    hosp._property(db, org_id, property_id)
    prod = product(db, org_id)
    store = hs.main_store(db, org_id, property_id)
    props = hosp.list_properties(db, org_id)
    if not prod:
        games = hosp._rows(db.table("menu_items").select("id, property_id, name, price_kobo, outlet, is_active").eq("org_id", org_id)
                           .eq("outlet", "games").execute())
        branches = []
        for p in props:
            mine = [{"id": g["id"], "name": g["name"], "price_kobo": g.get("price_kobo") or 0} for g in games
                    if str(g["property_id"]) == str(p["id"]) and g.get("is_active", True)]
            if mine and hs.place_for(db, org_id, p["id"], "shop"):
                branches.append({"property_id": p["id"], "name": p.get("name"), "games": sorted(mine, key=lambda x: x["name"].lower())})
        return {"set_up": False, "batch": BATCH, "branches": branches}
    names = {str(r["id"]): r.get("name") for r in hosp._rows(db.table("stock_locations").select("id, name").eq("org_id", org_id).execute())}
    main = sum(_level(db, org_id, store, prod["id"]))
    desks, seen = [], {str(store)}
    for p in props:
        loc = hs.place_for(db, org_id, p["id"], "shop")
        if not loc:
            continue
        here, coming = (0, 0) if str(loc) in seen else _level(db, org_id, loc, prod["id"])
        seen.add(str(loc))
        desks.append({"property_id": p["id"], "name": p.get("name"), "place": names.get(str(loc)), "on_hand": here, "on_way": coming,
                      "not_returned": not_returned(db, org_id, p["id"], prod)})
    total = main + sum(d["on_hand"] + d["on_way"] + d["not_returned"] for d in desks)
    every, free = offer_of(prod)
    return {"set_up": True, "product_id": prod["id"], "name": prod.get("title"), "batch": batch_of(prod), "main": main, "desks": desks, "total": total,
            "free_every": every, "free_count": free}


def setup(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    """Once: make the coin item, put the counted coins where they are, link each branch's game button, hide the duplicates."""
    from app.services import hotel_approval_service as approval
    from app.services import restaurant_service as rest
    hosp._property(db, org_id, property_id)
    if product(db, org_id):
        raise hosp._bad("Game coins are already being counted.", "batch")
    if any(str(r.get("title") or "").lower() == NAME.lower() for r in hs._rows_all(db, org_id)):
        raise hosp._bad(f'You already have a stock item called "{NAME}". Rename it first.', "batch")
    size = hosp._int(body.get("batch", BATCH), "batch", 1, 1000)
    in_store = hosp._int(body.get("store_qty", 0), "store_qty", 0, 100000)
    store = hs.main_store(db, org_id, property_id)
    rows = body.get("desks") or []
    if not rows:
        raise hosp._bad("Choose the game button that sells the coin.", "desks")
    plan, seen = [], set()
    for d in rows:
        p = hosp._property(db, org_id, d.get("property_id"))
        loc = hs.require_place(db, org_id, p["id"], "shop")
        if str(loc) == str(store):
            raise hosp._bad(f"{p.get('name')}: the front desk and the main store are the same stock place.", "desks")
        if str(loc) in seen:
            raise hosp._bad("Two branches share one front desk stock. Count it once.", "desks")
        seen.add(str(loc))
        qty = hosp._int(d.get("quantity", 0), "quantity", 0, size)
        games = {str(g["id"]): g for g in hosp._rows(db.table("menu_items").select("id, outlet").eq("org_id", org_id)
                                                     .eq("property_id", str(p["id"])).eq("outlet", "games").execute())}
        button = str(d.get("menu_item_id"))
        hide = [str(x) for x in d.get("hide") or [] if str(x) != button]
        if button not in games or any(x not in games for x in hide):
            raise hosp._bad("Choose a game of this branch.", "menu_item_id")
        plan.append((loc, qty, button, hide))
    approval.refuse_stock(db, org_id, in_store + sum(q for _l, q, _b, _h in plan))
    hs._stock_call(stock._require_on, db, org_id)
    since = _now()
    made = hs.make_product(db, org_id, NAME, "shop", "pcs", {"token_batch": size, "token_since": since},
                           category_id=hs.category_id_for(db, org_id, "shop", None))
    for loc, qty in [(store, in_store)] + [(l, q) for l, q, _b, _h in plan]:
        if qty:
            hs._stock_call(stock.receive, db, org_id, user_id, {"location_id": loc, "note": "Starting count: game coins",
                                                                "lines": [{"product_id": made["id"], "variant": "", "quantity": qty}]})
    for _loc, _qty, button, hide in plan:
        rest._save_lines(db, org_id, button, rest._clean_lines(db, org_id, [{"product_id": made["id"], "quantity": 1}]))
        db.table("menu_items").update({"name": NAME, "updated_at": since}).eq("org_id", org_id).eq("id", button).execute()
        for other in hide:
            db.table("menu_items").update({"is_active": False, "updated_at": since}).eq("org_id", org_id).eq("id", other).execute()
    return status(db, org_id, property_id)


def add(db, org_id: str, user_id: Optional[str], property_id: Any, quantity: Any) -> dict:
    hosp._property(db, org_id, property_id)
    prod = product(db, org_id)
    if not prod:
        raise hosp._missing("Game coin")
    qty = hosp._int(quantity, "quantity", 1, 100000)
    hs._stock_call(stock.receive, db, org_id, user_id, {"location_id": hs.main_store(db, org_id, property_id), "note": "New game coins",
                                                        "lines": [{"product_id": prod["id"], "variant": "", "quantity": qty}]})
    return status(db, org_id, property_id)


def remove(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    """Lost or damaged coins. where: store | desk | out (sold and never sent back)."""
    hosp._property(db, org_id, property_id)
    prod = product(db, org_id)
    if not prod:
        raise hosp._missing("Game coin")
    where = body.get("where")
    if where not in ("store", "desk", "out"):
        raise hosp._bad("Choose where the coins are missing from.", "where")
    qty = hosp._int(body.get("quantity"), "quantity", 1, 100000)
    why = hosp._text(body.get("reason"), "reason", 200)
    if not why or len(why) < 3:
        raise hosp._bad("Say what happened.", "reason")
    if where == "out":
        due = not_returned(db, org_id, property_id, prod)
        if qty > due:
            raise hosp._bad(f"Only {due} coins from this desk have not been sent back.", "quantity")
    else:
        loc = hs.main_store(db, org_id, property_id) if where == "store" else hs.require_place(db, org_id, property_id, "shop")
        hs._stock_call(stock.adjust_many, db, org_id, user_id, {"location_id": loc, "reason": "damaged", "note": why,
                       "lines": [{"product_id": prod["id"], "variant": "", "quantity": qty, "mode": "remove"}]})
    _record(db, org_id, user_id, OFF, prod["id"], {"property_id": str(property_id), "where": where, "quantity": qty, "reason": why})
    return status(db, org_id, property_id)


# ───────────────────────────── COINS-2: buy some, get one free ─────────────────────────────

def set_offer(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    """buy 0 turns the offer off. One offer for the whole business."""
    hosp._property(db, org_id, property_id)
    prod = product(db, org_id)
    if not prod:
        raise hosp._missing("Game coin")
    every = hosp._int(body.get("buy"), "buy", 0, 99)
    free = hosp._int(body.get("free", 1), "free", 1, 20) if every else 0
    fields = {**(prod.get("custom_fields") or {}), "token_free_every": every, "token_free_count": free}
    db.table("products").update({"custom_fields": fields, "updated_at": _now()}).eq("org_id", org_id).eq("id", prod["id"]).execute()
    _record(db, org_id, user_id, "stock.coins_offer", prod["id"], {"buy": every, "free": free})
    return status(db, org_id, property_id)


def _given_for(db, org_id: str, product_id: Any) -> dict:
    out: dict = {}
    for v in _log(db, org_id, product_id, GIVEN):
        key = str(v.get("order_id"))
        out[key] = out.get(key, 0) + int(v.get("quantity") or 0)
    return out


def record_owed(db, org_id: str, user_id: Optional[str], order: dict, prod: dict, quantity: int, offer: tuple) -> None:
    _record(db, org_id, user_id, OWED, prod["id"], {"property_id": str(order["property_id"]), "order_id": str(order["id"]),
                                                    "number": order.get("number"), "guest": order.get("guest_name") or order.get("table_name"),
                                                    "quantity": quantity, "buy": offer[0], "free": offer[1], "at": _now()})


def owed_list(db, org_id: str, property_id: Any, prod: dict) -> list:
    """Free coins promised on a paid order and not handed over yet. A later correction of the order lowers or removes it."""
    records = [v for v in _log(db, org_id, prod["id"], OWED) if str(v.get("property_id")) == str(property_id)]
    if not records:
        return []
    given = _given_for(db, org_id, prod["id"])
    ids = sorted({str(v.get("order_id")) for v in records})
    lines = hosp._rows(db.table("pos_order_lines").select("order_id, quantity, comp, note, status, menu_item_id").eq("org_id", org_id)
                       .in_("order_id", ids).execute())
    coin_ids = set(_menu_ids(db, org_id, property_id, prod["id"]))
    out = []
    for v in records:
        oid = str(v.get("order_id"))
        mine = [ln for ln in lines if str(ln.get("order_id")) == oid and ln.get("status") != "void" and str(ln.get("menu_item_id")) in coin_ids]
        paid = sum(int(ln.get("quantity") or 0) for ln in mine if not ln.get("comp"))
        free_on_order = sum(int(ln.get("quantity") or 0) for ln in mine if is_offer(ln))
        due = free_due(paid, (int(v.get("buy") or 0), int(v.get("free") or 0))) - free_on_order
        left = min(int(v.get("quantity") or 0), due) - given.get(oid, 0)
        if left > 0:
            out.append({"order_id": oid, "number": v.get("number"), "guest": v.get("guest"), "quantity": left, "at": v.get("at")})
    return out


def give_owed(db, org_id: str, user_id: Optional[str], property_id: Any, order_id: Any) -> dict:
    hosp._property(db, org_id, property_id)
    prod = product(db, org_id)
    if not prod:
        raise hosp._missing("Game coin")
    row = next((o for o in owed_list(db, org_id, property_id, prod) if o["order_id"] == str(order_id)), None)
    if not row:
        raise hosp._bad("No free coin is owed on that order any more.", "order_id")
    loc = hs.require_place(db, org_id, property_id, "shop")
    left = _level(db, org_id, loc, prod["id"])[0]
    if left < 1:
        raise hosp._bad("There are no coins at the front desk yet.", "order_id")
    qty = min(left, row["quantity"])
    hs._stock_call(stock.adjust_many, db, org_id, user_id, {
        "location_id": loc, "reason": "other", "note": f"Free game coin owed on order #{row['number']}, now given",
        "lines": [{"product_id": prod["id"], "variant": "", "quantity": qty, "mode": "remove"}]})
    _record(db, org_id, user_id, GIVEN, prod["id"], {"property_id": str(property_id), "order_id": str(order_id), "quantity": qty})
    return desk(db, org_id, property_id)
