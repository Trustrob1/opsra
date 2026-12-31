"""
backend/app/services/orders_service.py
HOSP-6b - orders at a table or the bar, sent to the kitchen or bar, then paid or charged to a guest's room.

An order is a list of lines copied from the menu (name and price are kept, so a later menu change never rewrites a bill).
  new      added, not yet sent. Can be changed or removed freely. Nothing has left stock.
  sent     sent to the kitchen or bar. Stock leaves here by default (property setting stock_deduct_on: "sent" or "paid",
           set separately for the kitchen and the bar).
  preparing / ready / served    the kitchen's own progress. They never touch stock or money.
  void     taken off. Voiding a line that was never sent costs nothing. Voiding a sent line is wastage: the food was made, so
           the stock stays out (or, when stock leaves on payment, it is taken out now) and the line is marked wasted with
           its reason, for the wastage report.

Stock leaves through stock.adjust_many (reason Other / Damaged with a note naming the order): no new kinds of stock move.
A dish with no recipe takes nothing out. All needed stock is checked before anything is taken, per place, all or nothing.

Settling: pay = an ordinary numbered receipt linked to the order (same as a hotel payment; it shows in Day close and the Sales
Record), or room = a charge on the checked-in guest's bill. A room charge is refused if the guest is not checked in.
Money is in kobo. VAT / service charge lines come from the property's charge lines (food, drinks or all).
"""
from __future__ import annotations

import logging
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Optional

from app.services import booking_flow_service as bf
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import hospitality_batch_service as hb
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import invoice_payment_service as pay
from app.services import reservation_service as rs
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp
from app.services import hotel_alerts as alerts

logger = logging.getLogger(__name__)

OUTLETS = ("restaurant", "bar", "room_service")
KITCHEN_STEPS = ("sent", "preparing", "ready", "served")
MAX_LINES = 60
MAX_OPEN_LIST = 200
MAX_CLOSED_LIST = 60


# ───────────────────────────── helpers ─────────────────────────────

def discounts():
    from app.services import order_discount_service       # it imports this module
    return order_discount_service


def corrections():
    from app.services import order_correction_service     # it imports this module
    return order_correction_service

def _now() -> str:
    return rs._now()


def _bad(message: str, field: Optional[str] = None) -> hosp.HospError:
    return hosp._bad(message, field)


def _state(message: str) -> hosp.HospError:
    return hosp.HospError("INVALID_STATE", message, 409)


def _place_of(outlet: str) -> str:
    """Which place makes it: the bar, or the kitchen (restaurant and room service)."""
    return "bar" if outlet == "bar" else "kitchen"


def _order(db, org_id: str, order_id: Any) -> dict:
    rows = rs._rows(db.table("pos_orders").select("*").eq("org_id", org_id).eq("id", str(order_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Order")
    return rows[0]


def _lines(db, org_id: str, order_id: Any) -> list:
    rows = rs._rows(db.table("pos_order_lines").select("*").eq("org_id", org_id).eq("order_id", str(order_id)).execute())
    rows.sort(key=lambda r: (str(r.get("created_at") or ""), str(r.get("id"))))
    return rows


def _line(db, org_id: str, line_id: Any) -> dict:
    rows = rs._rows(db.table("pos_order_lines").select("*").eq("org_id", org_id).eq("id", str(line_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Order line")
    return rows[0]


def _need_open(order: dict) -> None:
    if order.get("status") != "open":
        raise _state(f"This order is {'paid' if order.get('status') == 'paid' else 'charged to a room' if order.get('status') == 'charged' else 'void'}, so it can't be changed.")


def _patch_order(db, org_id: str, order_id: Any, patch: dict) -> None:
    db.table("pos_orders").update({**patch, "updated_at": _now()}).eq("org_id", org_id).eq("id", str(order_id)).execute()


def _patch_lines(db, org_id: str, ids: list, patch: dict) -> None:
    if ids:
        db.table("pos_order_lines").update(patch).eq("org_id", org_id).in_("id", [str(i) for i in ids]).execute()


# ───────────────────────────── money ─────────────────────────────

def _half_up(x: Decimal) -> int:
    return int(x.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def line_net(ln: dict) -> int:
    """What a line costs the guest: nothing if complimentary, else its price less its share of any discount."""
    if ln.get("comp"):
        return 0
    return max(0, int(ln.get("price_kobo") or 0) * int(ln.get("quantity") or 0) - int(ln.get("discount_kobo") or 0))


def gross(lines: list) -> int:
    """The order before any discount, complimentary and voided lines left out."""
    return sum(int(ln.get("price_kobo") or 0) * int(ln.get("quantity") or 0) for ln in lines
               if ln.get("status") != "void" and not ln.get("comp"))


def apply_discount(lines: list, order: dict) -> list:
    """Share an OPEN order's discount over its lines (sets discount_kobo on each). Settled orders keep what was saved."""
    pay = [ln for ln in lines if ln.get("status") != "void" and not ln.get("comp")]
    weights = [int(ln.get("price_kobo") or 0) * int(ln.get("quantity") or 0) for ln in pay]
    sub, total = sum(weights), 0
    if order.get("discount_percent"):
        total = int(round(sub * float(order["discount_percent"]) / 100))
    elif order.get("discount_amount_kobo"):
        total = min(int(order["discount_amount_kobo"]), sub)
    for ln in lines:
        ln["discount_kobo"] = 0
    for ln, share in zip(pay, bf.split_amount(total, weights)):
        ln["discount_kobo"] = share
    return lines


def totals(lines: list, charge_lines: list) -> dict:
    """{subtotal_kobo, charges: [{name, percent, amount_kobo, inclusive}], total_kobo}. Void lines are ignored. A charge line set to
    'room' never applies to food and drink. Inclusive lines show the tax already inside the prices and add nothing."""
    live = [ln for ln in lines if ln.get("status") != "void"]
    amount = line_net
    sub = sum(amount(ln) for ln in live)
    food = sum(amount(ln) for ln in live if ln.get("outlet") not in ("bar", "games"))
    drinks = sum(amount(ln) for ln in live if ln.get("outlet") == "bar")
    out, extra = [], 0
    for c in charge_lines or []:
        applies = c.get("applies_to") or "all"
        if applies == "room":
            continue
        base = {"food": food, "drinks": drinks}.get(applies, sub)
        pct = Decimal(str(c.get("percent") or 0))
        if c.get("inclusive"):
            amt = _half_up(Decimal(base) * pct / (Decimal(100) + pct))
        else:
            amt = _half_up(Decimal(base) * pct / Decimal(100))
            extra += amt
        if amt:
            out.append({"name": c.get("name"), "percent": float(pct), "amount_kobo": amt, "inclusive": bool(c.get("inclusive"))})
    discount = sum(int(ln.get("discount_kobo") or 0) for ln in live if not ln.get("comp"))
    return {"subtotal_kobo": sub + discount, "discount_kobo": discount, "charges": out, "total_kobo": sub + extra}


def _line_view(ln: dict) -> dict:
    return {"id": ln["id"], "menu_item_id": ln.get("menu_item_id"), "name": ln.get("name"), "outlet": ln.get("outlet"),
            "price_kobo": int(ln.get("price_kobo") or 0), "quantity": int(ln.get("quantity") or 0),
            "amount_kobo": 0 if ln.get("comp") else int(ln.get("price_kobo") or 0) * int(ln.get("quantity") or 0), "note": ln.get("note"),
            "comp": bool(ln.get("comp")),
            "status": ln.get("status"), "wasted": bool(ln.get("wasted")), "void_reason": ln.get("void_reason"),
            "sent_at": ln.get("sent_at"), "ready_at": ln.get("ready_at"), "served_at": ln.get("served_at")}


def made_at(db, org_id: str, property_id: Any, lines: list) -> dict:
    """{line id: 'Main kitchen', 'Rooftop bar'...}: where each line is made. Points are only read if a line needs one."""
    own = {str(p["id"]): p for p in sp.rows(db, org_id, property_id)} if any(ln.get("station_id") for ln in lines) else {}
    return {ln["id"]: "Games" if ln.get("outlet") == "games" else sp.station_name(own.get(str(ln.get("station_id"))), "bar" if ln.get("outlet") == "bar" else "kitchen") for ln in lines}


def _view(db, org_id: str, order: dict, lines: Optional[list] = None, settings: Optional[dict] = None) -> dict:
    lines = _lines(db, org_id, order["id"]) if lines is None else lines
    if order.get("status") == "open":
        s = settings if settings is not None else hosp.get_settings(db, org_id, order["property_id"])
        apply_discount(lines, order)
        t = totals(lines, s.get("charge_lines") or [])
    else:                                                    # settled: the frozen figures, so the bill never changes
        base = totals(lines, [])
        t = {"subtotal_kobo": base["subtotal_kobo"], "discount_kobo": base["discount_kobo"],
             "charges": order.get("charges") or [], "total_kobo": int(order.get("total_kobo") or 0)}
    live = [ln for ln in lines if ln.get("status") != "void"]
    where = made_at(db, org_id, order["property_id"], lines)
    owed = 0                                                 # COINS-2
    if any(ln.get("outlet") == "games" for ln in live):
        if order.get("status") == "open":
            owed = _coins_owed(db, org_id, order, lines)[0]
        elif order.get("status") in ("paid", "charged"):
            from app.services import coin_service as coins
            prod = coins.product(db, org_id)
            owed = sum(o["quantity"] for o in coins.owed_list(db, org_id, order["property_id"], prod) if o["order_id"] == str(order["id"])) if prod else 0
    return {"free_coins_owed": owed, "id": order["id"], "property_id": order["property_id"], "number": order["number"], "outlet": order["outlet"],
            "table_id": order.get("table_id"), "table_name": order.get("table_name"),
            "section_id": order.get("section_id"), "section_name": order.get("section_name"), "guest_name": order.get("guest_name"),
            "note": order.get("note"), "status": order["status"], "reservation_id": order.get("reservation_id"),
            "receipt_id": order.get("receipt_id"), "void_reason": order.get("void_reason"),
            "discount_percent": float(order["discount_percent"]) if order.get("discount_percent") else None,
            "discount_reason": order.get("discount_reason"),
            "room_number": order.get("room_number"), "delivered_at": order.get("delivered_at"),
            "opened_at": order.get("opened_at"), "settled_at": order.get("settled_at"),
            "lines": [_line_view(ln) | {"made_at": where[ln["id"]]} for ln in lines], "unsent": sum(1 for ln in live if ln["status"] == "new"),
            "in_kitchen": sum(1 for ln in live if ln["status"] in ("sent", "preparing", "ready")), **t}


# ───────────────────────────── stock ─────────────────────────────

def _deduct_mode(settings: dict, outlet: str) -> str:
    return (settings.get("stock_deduct_on") or {}).get(_place_of(outlet), "sent")


def _need(db, org_id: str, lines: list) -> dict:
    """{stock item id: smallest-unit quantity} for these order lines, from their menu items' recipes."""
    ids = sorted({str(ln["menu_item_id"]) for ln in lines if ln.get("menu_item_id")})
    if not ids:
        return {}
    rec = rs._rows(db.table("recipe_lines").select("menu_item_id, product_id, quantity").eq("org_id", org_id).in_("menu_item_id", ids).execute())
    per: dict = {}
    for r in rec:
        per.setdefault(str(r["menu_item_id"]), []).append(r)
    need: dict = {}
    for ln in lines:
        for r in per.get(str(ln.get("menu_item_id")), []):
            pid = str(r["product_id"])
            need[pid] = need.get(pid, 0) + int(r["quantity"]) * int(ln["quantity"])
    return need


def places_of(db, org_id: str, property_id: Any, todo: list) -> dict:
    """{stock place id: [(product id, quantity, stock row)]}: what these lines use, and where it is kept."""
    if not _need(db, org_id, todo):
        return {}
    items = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    points = {str(r["id"]): r for r in sp.rows(db, org_id, property_id)} if any(ln.get("station_id") for ln in todo) else {}
    totals_at: dict = {}                                                  # (stock place, item) -> quantity
    for station in sorted({str(ln.get("station_id") or "") for ln in todo}):
        group_lines = [ln for ln in todo if str(ln.get("station_id") or "") == station]
        own = sp.station_places(points.get(station))
        bar_lines = [ln for ln in group_lines if ln.get("outlet") == "bar"]
        food_lines = [ln for ln in group_lines if ln.get("outlet") != "bar"]
        for lines_here, own_kind in ((bar_lines, "drink"), (food_lines, "ingredient")):
            for pid, qty in _need(db, org_id, lines_here).items():
                row = items.get(pid)
                if not row:
                    raise _bad("A dish uses a stock item that is no longer in use. Fix its recipe on the Menu tab.", "stock")
                kind = hs.meta(row)["kind"]
                loc = own.get(kind) if kind in (own_kind, "shop") else None      # SHOP-1
                loc = loc or hs.require_place(db, org_id, property_id, kind)
                totals_at[(loc, pid)] = totals_at.get((loc, pid), 0) + qty
    by_place: dict = {}
    for (loc, pid), qty in totals_at.items():
        by_place.setdefault(loc, []).append((pid, qty, items[pid]))
    return by_place


def _take(db, org_id: str, user_id: Optional[str], property_id: Any, lines: list, reason: str, note: str) -> None:
    """Take the recipe quantities for these lines out of stock (all or nothing per stock place, everything checked first),
    then mark the lines stock_taken. Lines with no recipe take nothing but are still marked."""
    todo = [ln for ln in lines if not ln.get("stock_taken")]
    if not todo:
        return
    by_place = places_of(db, org_id, property_id, todo)
    if by_place:
        for loc, group in by_place.items():                                   # check everything before taking anything
            have = hs.available_map(db, org_id, loc, [pid for pid, _q, _r in group])
            for pid, qty, row in group:
                free = have.get(pid, 0)
                unit = hs.meta(row)["unit"]
                if qty > free:
                    raise hosp.HospError("STOCK_SHORT", f"Not enough {row.get('title')}: {hs.label_qty(free, unit)}{' pcs' if unit == 'pcs' else ''} left, "
                                                        f"{hs.label_qty(qty, unit)}{' pcs' if unit == 'pcs' else ''} needed.", 422, "stock")
        for loc, group in by_place.items():
            hs._stock_call(stock.adjust_many, db, org_id, user_id, {
                "location_id": loc, "reason": reason, "note": note,
                "lines": [{"product_id": pid, "variant": "", "quantity": qty, "mode": "remove"} for pid, qty, _r in group]})
            hb.consumed(db, org_id, loc, [(pid, qty) for pid, qty, _r in group])
    _patch_lines(db, org_id, [ln["id"] for ln in todo if ln.get("id")], {"stock_taken": True})   # ORDER-CORR-1: a part of a line has no id
    for ln in todo:
        ln["stock_taken"] = True


def _point_row(db, org_id: str, property_id: Any, section_id: Any) -> Optional[dict]:
    return next((r for r in sp.rows(db, org_id, property_id) if str(r["id"]) == str(section_id)), None) if section_id else None


def _coin_ctx(db, org_id: str, property_id: Any, lines: list) -> tuple:
    """(coin product, its menu item ids) when an order has something from Games, else (None, set())."""
    if not any(ln.get("outlet") == "games" for ln in lines):
        return None, set()
    from app.services import coin_service as coins
    prod = coins.product(db, org_id)
    return (prod, set(coins._menu_ids(db, org_id, property_id, prod["id"]))) if prod else (None, set())


def _sync_free_coins(db, org_id: str, order: dict) -> None:
    """COINS-2: keep the free-coin line of an open order in step with the coins bought. It is a complimentary line, so it costs
    nothing and still leaves stock. Only as many as the desk has are added; the rest is owed."""
    from app.services import coin_service as coins
    lines = _lines(db, org_id, order["id"])
    prod, coin_ids = _coin_ctx(db, org_id, order["property_id"], lines)
    if not prod:
        return
    offer = coins.offer_of(prod)
    for mid in sorted({str(ln.get("menu_item_id")) for ln in lines if str(ln.get("menu_item_id")) in coin_ids}):
        mine = [ln for ln in lines if str(ln.get("menu_item_id")) == mid and ln["status"] != "void"]
        offers = [ln for ln in mine if coins.is_offer(ln)]
        paid = [ln for ln in mine if not ln.get("comp")]
        fixed = [ln for ln in offers if ln["status"] != "new"]
        fresh = [ln for ln in offers if ln["status"] == "new"]
        have = sum(int(ln["quantity"]) for ln in fresh)
        want = max(0, coins.free_due(sum(int(ln["quantity"]) for ln in paid), offer) - sum(int(ln["quantity"]) for ln in fixed))
        station = next((ln.get("station_id") for ln in mine if ln.get("station_id")), None)
        if want:
            left = rest.get_item(db, org_id, mid, _point_row(db, org_id, order["property_id"], station)).get("portions")
            if left is not None:                         # coins promised to lines that have not left stock yet come first
                waiting = sum(int(ln["quantity"]) for ln in paid + fixed if not ln.get("stock_taken"))
                want = min(want, max(0, left - waiting))
        if want == have and len(fresh) <= 1:
            continue
        for extra in fresh[1 if want else 0:]:
            db.table("pos_order_lines").delete().eq("org_id", org_id).eq("id", extra["id"]).execute()
        if want and fresh:
            _patch_lines(db, org_id, [fresh[0]["id"]], {"quantity": want})
        elif want:
            src = paid[0]
            db.table("pos_order_lines").insert({
                "org_id": org_id, "order_id": order["id"], "menu_item_id": src["menu_item_id"], "name": "Free game coin",
                "outlet": src["outlet"], "price_kobo": src["price_kobo"], "quantity": want, "note": coins.offer_note(offer),
                "station_id": station, "status": "new", "comp": True, "comp_at": _now(), "comp_cost_kobo": 0, "created_at": _now()}).execute()


def _coins_owed(db, org_id: str, order: dict, lines: list) -> tuple:
    """(free coins owed on this order, coin product, offer)."""
    from app.services import coin_service as coins
    prod, coin_ids = _coin_ctx(db, org_id, order["property_id"], lines)
    if not prod:
        return 0, None, (0, 0)
    offer = coins.offer_of(prod)
    mine = [ln for ln in lines if str(ln.get("menu_item_id")) in coin_ids and ln.get("status") != "void"]
    due = coins.free_due(sum(int(ln["quantity"]) for ln in mine if not ln.get("comp")), offer)
    return max(0, due - sum(int(ln["quantity"]) for ln in mine if coins.is_offer(ln))), prod, offer


def _not_the_free_coin(ln: dict) -> None:
    from app.services import coin_service as coins
    if coins.is_offer(ln):
        raise _state("The free coin comes with the coins bought. Change the number bought instead.")


def _check_portions(db, org_id: str, menu_item_id: Any, wanted: int, name: str, point: Optional[dict] = None) -> None:
    """Refuse more portions than the stock allows (dishes with no recipe are not limited)."""
    shaped = rest.get_item(db, org_id, menu_item_id, point)
    p = shaped.get("portions")
    if p is None:
        return
    coin = shaped.get("coin")
    if coin and (p <= 0 or wanted > p):
        raise hosp.HospError("STOCK_SHORT", "No game coins left at this desk. Ask the store for more." if p <= 0 else
                             f"Only {p} game {'coin' if p == 1 else 'coins'} left at this desk.", 422, "quantity")
    if p <= 0:
        raise hosp.HospError("STOCK_SHORT", f"{name} is out: {shaped.get('limited_by') or 'an ingredient'} has run out.", 422, "quantity")
    if wanted > p:
        raise hosp.HospError("STOCK_SHORT", f"Only {p} {'portion' if p == 1 else 'portions'} of {name} left ({shaped.get('limited_by') or 'stock'}).", 422, "quantity")


# ───────────────────────────── orders ─────────────────────────────

def _next_number(db, org_id: str, property_id: str) -> int:
    rows = rs._rows(db.table("pos_orders").select("number").eq("org_id", org_id).eq("property_id", property_id).order("number", desc=True).limit(1).execute())
    return max([int(r.get("number") or 0) for r in rows], default=0) + 1


def open_order(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    outlet = str(body.get("outlet") or "restaurant")
    if outlet not in OUTLETS:
        raise _bad("Choose restaurant, bar or room service.", "outlet")
    table_id, table_name, section = None, None, None
    if body.get("table_id"):
        t = rs._rows(db.table("dining_tables").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("id", str(body["table_id"])).limit(1).execute())
        if not t or t[0].get("is_active") is False:
            raise hosp._missing("Table")
        taken = rs._rows(db.table("pos_orders").select("id, number").eq("org_id", org_id).eq("table_id", str(t[0]["id"])).eq("status", "open").limit(1).execute())
        if taken:
            raise _state(f"{t[0]['name']} already has an open order (#{taken[0]['number']}). Open that one.")
        table_id, table_name = t[0]["id"], t[0]["name"]
        if t[0].get("section_id"):          # a table's section decides the prices
            section = rest.get_section(db, org_id, prop["id"], t[0]["section_id"])
    if section is None and body.get("section_id"):
        section = rest.get_section(db, org_id, prop["id"], body["section_id"])
    guest_name, room_number, reservation_id = hosp._text(body.get("guest_name"), "guest_name", 80), None, None
    if outlet == "room_service":                                                 # HOSP-7a: goes to a checked-in guest's room
        if not body.get("reservation_id"):
            raise _bad("Choose the guest's room.", "reservation_id")
        res = rs._reservation(db, org_id, body["reservation_id"])
        if str(res.get("property_id")) != str(prop["id"]):
            raise hosp._missing("Booking")
        if res.get("status") != "checked_in":
            raise _state("Room service is only for guests who are checked in.")
        u = rs._rows(db.table("units").select("number").eq("org_id", org_id).eq("id", str(res.get("unit_id"))).limit(1).execute())
        room_number, reservation_id = (u[0]["number"] if u else None), res["id"]
        guest_name = guest_name or res.get("guest_name")
    row = {"org_id": org_id, "property_id": str(prop["id"]), "number": _next_number(db, org_id, str(prop["id"])), "outlet": outlet,
           "table_id": table_id, "table_name": table_name, "guest_name": guest_name,
           "note": hosp._text(body.get("note"), "note", 300), "status": "open", "charges": [], "total_kobo": 0,
           "opened_by": user_id, "opened_at": _now(), "updated_at": _now()}
    if section:
        row["section_id"], row["section_name"] = section["id"], section["name"]
    if reservation_id:
        row["reservation_id"], row["room_number"] = reservation_id, room_number
    made = rs._rows(db.table("pos_orders").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "Could not open the order. Please try again.", 503)
    return _view(db, org_id, made[0], [])


def get_order(db, org_id: str, order_id: Any) -> dict:
    order = _order(db, org_id, order_id)
    out = _view(db, org_id, order)
    prop = hosp._property(db, org_id, order["property_id"])
    out["property_name"] = prop.get("name")
    out["taken_by"] = None
    waiting = discounts().pending(db, org_id, order["id"]) if order.get("status") == "open" else []
    out["discount_waiting_kobo"] = int(waiting[0]["amount_kobo"]) if waiting else None
    s = hosp.get_settings(db, org_id, order["property_id"])
    out["kitchen_screen"] = s.get("kitchen_screen") is not False
    out["discount_limit_pct"] = float(s.get("staff_discount_limit_pct") or 0)
    out["correction"] = corrections().view(db, org_id, order["id"])          # ORDER-CORR-1
    if order.get("opened_by"):
        who = rs._rows(db.table("users").select("full_name, email").eq("org_id", org_id).eq("id", str(order["opened_by"])).limit(1).execute())
        if who:
            out["taken_by"] = who[0].get("full_name") or who[0].get("email")
    try:                                                                    # TRAIL-1: rung up from another sales point
        out["rung_up_from"] = sp.opened_from(db, org_id, order["property_id"], order)
    except Exception:
        out["rung_up_from"] = None
    if order.get("receipt_id"):
        rc = rs._rows(db.table("receipts").select("number, method, payment_account_label, recorded_by").eq("org_id", org_id).eq("id", str(order["receipt_id"])).limit(1).execute())
        if rc:
            from app.services import invoice_service as inv                  # PROCESSED-BY-1: who took this money
            out["processed_by"] = inv.staff_names(db, org_id, [rc[0].get("recorded_by")]).get(rc[0].get("recorded_by"))
            out["receipt_number"], out["method"], out["account"] = rc[0].get("number"), rc[0].get("method"), rc[0].get("payment_account_label")
    return out


def list_orders(db, org_id: str, property_id: Any, which: str = "open", acc: sp.Access = sp.ALL) -> list:
    prop = hosp._property(db, org_id, property_id)
    q = db.table("pos_orders").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
    if which == "open":
        rows = rs._rows(q.eq("status", "open").order("opened_at").limit(MAX_OPEN_LIST).execute())
    else:
        rows = rs._rows(q.in_("status", ["paid", "charged", "void"]).order("settled_at", desc=True).limit(MAX_CLOSED_LIST).execute())
    rows = [r for r in rows if sp.order_allowed(acc, r)]
    if not rows:
        return []
    all_lines = rs._rows(db.table("pos_order_lines").select("*").eq("org_id", org_id).in_("order_id", [str(r["id"]) for r in rows]).execute())
    by: dict = {}
    for ln in all_lines:
        by.setdefault(str(ln["order_id"]), []).append(ln)
    s = hosp.get_settings(db, org_id, prop["id"])
    out = []
    for r in rows:
        v = _view(db, org_id, r, by.get(str(r["id"]), []), s)
        out.append({k: v[k] for k in ("id", "number", "outlet", "room_number", "section_id", "table_name", "guest_name", "status", "total_kobo", "unsent", "in_kitchen", "opened_at", "settled_at")}
                   | {"section_name": v.get("section_name"), "item_count": sum(x["quantity"] for x in v["lines"] if x["status"] != "void")})
    return out


def add_line(db, org_id: str, user_id: Optional[str], order_id: Any, body: dict) -> dict:
    order = _order(db, org_id, order_id)
    _need_open(order)
    item = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("property_id", str(order["property_id"])).eq("id", str(body.get("menu_item_id"))).limit(1).execute())
    if not item or item[0].get("is_active") is False:
        raise hosp._missing("Menu item")
    item = item[0]
    qty = hosp._int(body.get("quantity", 1), "quantity", 1, 99)
    note = hosp._text(body.get("note"), "note", 200)
    price, sold = rest.price_in(db, org_id, item, order.get("section_id"))
    if not sold:
        raise _state(f"{item['name']} isn't sold in {order.get('section_name') or 'this section'}.")
    lines = _lines(db, org_id, order["id"])
    live = [ln for ln in lines if ln["status"] != "void"]
    same = next((ln for ln in live if ln["status"] == "new" and not ln.get("comp") and str(ln.get("menu_item_id")) == str(item["id"])
                 and (ln.get("note") or None) == note), None)
    from app.services import coin_service as coins                         # COINS-2: a free coin gives way to a bought one
    unsent_same = sum(int(ln["quantity"]) for ln in live if ln["status"] == "new" and not coins.is_offer(ln)
                      and str(ln.get("menu_item_id")) == str(item["id"]))
    if not same and len(live) >= MAX_LINES:
        raise _bad(f"An order can have up to {MAX_LINES} lines. Start a second order.", "menu_item_id")
    if (same["quantity"] if same else 0) + qty > 99:
        raise _bad("That is more than 99 of one dish.", "quantity")
    station = sp.station_for(order, item["outlet"], sp.rows(db, org_id, order["property_id"]), hosp.get_settings(db, org_id, order["property_id"]))
    _check_portions(db, org_id, item["id"], unsent_same + qty, item["name"], _point_row(db, org_id, order["property_id"], station))
    if same:
        db.table("pos_order_lines").update({"quantity": int(same["quantity"]) + qty}).eq("org_id", org_id).eq("id", same["id"]).execute()
    else:
        db.table("pos_order_lines").insert({"org_id": org_id, "order_id": order["id"], "menu_item_id": item["id"], "name": item["name"],
                                            "outlet": item["outlet"], "price_kobo": price, "quantity": qty, "note": note,
                                            "station_id": station, "status": "new", "created_at": _now()}).execute()
    if item["outlet"] == "games":
        _sync_free_coins(db, org_id, order)
    return _view(db, org_id, order)


def set_note(db, org_id: str, line_id: Any, note: Any) -> dict:
    """A word for the kitchen or bar on one dish ("No pepper"). Only before it is sent: after that the ticket is already out."""
    ln = _line(db, org_id, line_id)
    order = _order(db, org_id, ln["order_id"])
    _need_open(order)
    if ln["status"] != "new":
        raise _state("This item has already been sent, so its note can't be changed. Tell the kitchen or bar.")
    _not_the_free_coin(ln)
    db.table("pos_order_lines").update({"note": hosp._text(note, "note", 200)}).eq("org_id", org_id).eq("id", ln["id"]).execute()
    return _view(db, org_id, order)


def set_quantity(db, org_id: str, user_id: Optional[str], line_id: Any, quantity: Any) -> dict:
    ln = _line(db, org_id, line_id)
    order = _order(db, org_id, ln["order_id"])
    _need_open(order)
    if ln["status"] != "new":
        raise _state("This item has already been sent. Void it and add it again to change it.")
    _not_the_free_coin(ln)
    if ln.get("comp"):
        raise _state("This item is complimentary. Add another one to order more.")
    qty = hosp._int(quantity, "quantity", 1, 99)
    if ln.get("menu_item_id"):
        from app.services import coin_service as coins
        others = sum(int(x["quantity"]) for x in _lines(db, org_id, order["id"]) if x["id"] != ln["id"] and x["status"] == "new"
                     and not coins.is_offer(x) and str(x.get("menu_item_id")) == str(ln["menu_item_id"]))
        _check_portions(db, org_id, ln["menu_item_id"], others + qty, ln["name"], _point_row(db, org_id, order["property_id"], ln.get("station_id")))
    db.table("pos_order_lines").update({"quantity": qty}).eq("org_id", org_id).eq("id", ln["id"]).execute()
    if ln.get("outlet") == "games":
        _sync_free_coins(db, org_id, order)
    return _view(db, org_id, order)


def void_line(db, org_id: str, user_id: Optional[str], line_id: Any, reason: Any = None) -> dict:
    """A line that was never sent is simply removed. A sent line needs a reason and is recorded as wastage."""
    ln = _line(db, org_id, line_id)
    order = _order(db, org_id, ln["order_id"])
    _need_open(order)
    if ln["status"] == "void":
        raise _state("That item is already voided.")
    _not_the_free_coin(ln)
    if ln["status"] == "new":
        db.table("pos_order_lines").delete().eq("org_id", org_id).eq("id", ln["id"]).execute()
        if ln.get("outlet") == "games":
            _sync_free_coins(db, org_id, order)
        return _view(db, org_id, order)
    why = hosp._text(reason, "reason", 200)
    if not why or len(why) < 3:
        raise rs._bad("Say why it is being voided.", "reason")
    _waste(db, org_id, user_id, order, [ln], why)
    if ln.get("outlet") == "games":
        _sync_free_coins(db, org_id, order)
    return _view(db, org_id, order)


def _waste(db, org_id: str, user_id: Optional[str], order: dict, lines: list, why: str) -> None:
    """Sent lines being voided: the food was made. Stock already out stays out; stock not yet out (it leaves on payment) leaves now."""
    _take(db, org_id, user_id, order["property_id"], lines, "damaged", f"Wastage, order #{order['number']}: {why}"[:380])
    _patch_lines(db, org_id, [ln["id"] for ln in lines], {"status": "void", "wasted": True, "void_reason": why, "voided_by": user_id, "voided_at": _now()})


def send(db, org_id: str, user_id: Optional[str], order_id: Any) -> dict:
    order = _order(db, org_id, order_id)
    _need_open(order)
    if not _send_new(db, org_id, user_id, order):
        raise _state("There is nothing new to send.")
    return _view(db, org_id, order)


def _send_new(db, org_id: str, user_id: Optional[str], order: dict) -> int:
    lines = _lines(db, org_id, order["id"])
    if any(ln.get("outlet") == "games" and ln["status"] == "new" for ln in lines):   # COINS-2
        _sync_free_coins(db, org_id, order)
        lines = _lines(db, org_id, order["id"])
    new = [ln for ln in lines if ln["status"] == "new"]
    if not new:
        return 0
    s = hosp.get_settings(db, org_id, order["property_id"])
    due = [ln for ln in new if _deduct_mode(s, ln["outlet"]) == "sent"]
    _take(db, org_id, user_id, order["property_id"], due, "other", f"Restaurant order #{order['number']}" + (f", {order['table_name']}" if order.get("table_name") else ""))
    no_screen = s.get("kitchen_screen") is False                      # ORDER-DISC-1: nothing is sent to a screen here
    games = [ln for ln in new if ln.get("outlet") == "games" or no_screen]   # GAMES-1: handed over at the counter, nothing to make or carry
    ready, make = _split_by_prep(db, org_id, [ln for ln in new if ln not in games])
    now = _now()
    if games:
        _patch_lines(db, org_id, [ln["id"] for ln in games], {"status": "served", "sent_at": now, "ready_at": now, "served_at": now, "served_by": user_id, "needs_prep": False})
    if make:
        _patch_lines(db, org_id, [ln["id"] for ln in make], {"status": "sent", "sent_at": now, "needs_prep": True})
    if ready:                                                       # PREP-3: bottled or canned, nothing to make, ready to carry at once
        _patch_lines(db, org_id, [ln["id"] for ln in ready], {"status": "ready", "sent_at": now, "ready_at": now, "needs_prep": False})
    if make:
        alerts.new_for_kitchen(db, org_id, order, make, user_id)     # MENU-1: the kitchen's phones (only for what has to be made)
    return len(new)


def _split_by_prep(db, org_id: str, lines: list) -> tuple:
    """(ready at once, to make). A line with no menu item (a custom line) is always made."""
    ids = sorted({str(ln["menu_item_id"]) for ln in lines if ln.get("menu_item_id")})
    flags = {str(r["id"]): r.get("needs_prep") for r in rs._rows(db.table("menu_items").select("id, needs_prep").eq("org_id", org_id).in_("id", ids).execute())} if ids else {}
    ready = [ln for ln in lines if flags.get(str(ln.get("menu_item_id"))) is False]
    return ready, [ln for ln in lines if ln not in ready]


# ───────────────────────────── kitchen and bar tickets ─────────────────────────────

def set_line_status(db, org_id: str, user_id: Optional[str], line_id: Any, status: Any) -> dict:
    ln = _line(db, org_id, line_id)
    if status not in ("preparing", "ready", "served"):
        raise _bad("Choose preparing, ready or served.", "status")
    if ln["status"] not in ("sent", "preparing", "ready"):
        raise _state("Only items that were sent to the kitchen or bar can move on.")
    if KITCHEN_STEPS.index(status) <= KITCHEN_STEPS.index(ln["status"]):
        raise _state(f"That item is already {ln['status']}.")
    patch = {"status": status}
    if status == "preparing":                                        # KITCHEN-PROGRESS-1: who started it, and when
        patch["started_at"] = _now()
        patch["started_by"] = user_id
    if status == "ready":
        patch["ready_at"] = _now()
        patch["ready_by"] = user_id
    if status == "served":
        patch["served_at"] = _now()
        patch["served_by"] = user_id
        patch.setdefault("ready_at", ln.get("ready_at") or _now())
    try:
        _patch_lines(db, org_id, [ln["id"]], patch)
    except Exception:
        if "started_at" not in patch:
            raise
        logger.warning("kitchen progress columns missing: starting without the name", exc_info=True)   # the 2027_01_25 SQL has not run yet
        patch.pop("started_at"); patch.pop("started_by")
        _patch_lines(db, org_id, [ln["id"]], patch)
    if status == "ready":                                            # MENU-1: tell whoever took the order
        try:
            alerts.ready_to_carry(db, org_id, _order(db, org_id, ln["order_id"]), _lines(db, org_id, ln["order_id"]), user_id)
        except Exception:
            logger.warning("ready alert failed org=%s", org_id, exc_info=True)
    return _line_view({**ln, **patch})


def kitchen(db, org_id: str, property_id: Any, place: str = "kitchen", point_id: Any = None, acc: sp.Access = sp.ALL) -> list:
    """Tickets still being worked on, one per order, oldest first. place: kitchen (restaurant and room service) or bar;
    point_id: that sales point's own bar or kitchen, None = the main one."""
    prop = hosp._property(db, org_id, property_id)
    if place not in ("kitchen", "bar"):
        raise _bad("Choose kitchen or bar.", "place")
    station = str(point_id) if point_id else ""
    live = [ln for ln in rs._rows(db.table("pos_order_lines").select("*").eq("org_id", org_id).in_("status", ["sent", "preparing", "ready"]).execute())
            if _place_of(ln["outlet"]) == place and str(ln.get("station_id") or "") == station]
    if not live:
        return []
    orders = {str(o["id"]): o for o in rs._rows(db.table("pos_orders").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                                                 .in_("id", sorted({str(ln["order_id"]) for ln in live})).execute())
              if o.get("status") != "void" and sp.order_allowed(acc, o)}
    lines = [ln for ln in live if str(ln["order_id"]) in orders]
    by: dict = {}
    for ln in lines:
        by.setdefault(str(ln["order_id"]), []).append(ln)
    names = {}
    if orders:
        from app.services import invoice_service as inv
        names = inv.staff_names(db, org_id, [o.get("opened_by") for o in orders.values()])
    out = []
    for oid, ls in by.items():
        o = orders[oid]
        ls.sort(key=lambda x: (str(x.get("sent_at") or ""), str(x.get("created_at") or "")))
        out.append({"order_id": oid, "number": o["number"], "outlet": o["outlet"], "table_name": o.get("table_name"), "room_number": o.get("room_number"), "guest_name": o.get("guest_name"),
                    "section_name": o.get("section_name"), "taken_by": names.get(o.get("opened_by")),
                    "note": o.get("note"), "sent_at": ls[0].get("sent_at"), "lines": [_line_view(x) for x in ls]})
    out.sort(key=lambda t: str(t["sent_at"] or ""))
    return out


# ───────────────────────────── settle ─────────────────────────────

def in_house(db, org_id: str, property_id: Any) -> list:
    """Guests checked in now, with their room, for 'charge to room'."""
    prop = hosp._property(db, org_id, property_id)
    res = [r for r in rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("status", "checked_in").execute())]
    if not res:
        return []
    units = {str(u["id"]): u for u in rs._rows(db.table("units").select("id, number").eq("org_id", org_id).execute())}
    out = [{"reservation_id": r["id"], "guest_name": r.get("guest_name"), "room": (units.get(str(r.get("unit_id"))) or {}).get("number")} for r in res]
    out.sort(key=lambda x: str(x["room"] or ""))
    return out


def _close_free(db, org_id: str, user_id: Optional[str], order: dict, s: dict) -> dict:
    """A fully complimentary order is closed with no money: it still goes to the kitchen or bar and its stock still leaves."""
    _send_new(db, org_id, user_id, order)
    due = [ln for ln in _lines(db, org_id, order["id"]) if ln["status"] != "void" and _deduct_mode(s, ln["outlet"]) == "paid"]
    _take(db, org_id, user_id, order["property_id"], due, "other", f"Restaurant order #{order['number']} (complimentary)")
    _patch_order(db, org_id, order["id"], {"status": "paid", "total_kobo": 0, "charges": [], "settled_by": user_id, "settled_at": _now()})
    return get_order(db, org_id, order["id"])


def settle(db, org_id: str, user_id: Optional[str], order_id: Any, body: dict) -> dict:
    order = _order(db, org_id, order_id)
    _need_open(order)
    lines = _lines(db, org_id, order["id"])
    if not [ln for ln in lines if ln["status"] != "void"]:
        raise _bad("Add something to the order first.", "lines")
    mode = body.get("mode")
    if mode not in ("pay", "room"):
        raise _bad("Choose pay now or charge to a room.", "mode")
    s = hosp.get_settings(db, org_id, order["property_id"])
    if discounts().pending(db, org_id, order["id"]):
        raise _state("A discount on this order is waiting for a manager. Wait for the answer, or remove the request.")
    if corrections().pending(db, org_id, order["id"]):                          # ORDER-CORR-1
        raise _state("A change to this order is waiting for a manager. Wait for the answer first.")
    apply_discount(lines, order)
    t = totals(lines, s.get("charge_lines") or [])
    if order.get("discount_amount_kobo") or order.get("discount_percent"):
        full = gross(lines)
        if int(order.get("discount_amount_kobo") or 0) >= full > 0 or (
                not order.get("discount_approved_by") and t["discount_kobo"] > bf.allowed_discount_kobo(full, bf.discount_limit_pct(db, org_id, order["property_id"]))):
            raise _state("The order changed and the discount is now too big. Remove the discount and add it again.")
    if t["total_kobo"] <= 0:
        if all(ln.get("comp") for ln in lines if ln["status"] != "void"):       # REPORTS-4a: everything is complimentary
            return _close_free(db, org_id, user_id, order, s)
        raise _bad("There is nothing to pay on this order.", "lines")
    acct, res = None, None
    if mode == "pay":                                                           # every check before anything is saved
        method = body.get("method")
        if method not in folio.PAY_METHODS:
            raise _bad("Choose how the guest paid.", "method")
        acct = folio._pick_account(db, org_id, order["property_id"], method, body.get("payment_account_id"))
    else:
        rid = body.get("reservation_id") or (order.get("reservation_id") if order.get("outlet") == "room_service" else None)
        if not rid:
            raise _bad("Choose the guest's room.", "reservation_id")
        res = rs._reservation(db, org_id, rid)
        if str(res.get("property_id")) != str(order["property_id"]):
            raise hosp._missing("Booking")
        if res.get("status") != "checked_in":
            raise _state("Room charges are only possible for guests who are checked in.")
    _send_new(db, org_id, user_id, order)                                       # anything still unsent goes to the kitchen / bar now
    lines = _lines(db, org_id, order["id"])
    due = [ln for ln in lines if ln["status"] != "void" and _deduct_mode(s, ln["outlet"]) == "paid"]
    _take(db, org_id, user_id, order["property_id"], due, "other", f"Restaurant order #{order['number']}" + (f", {order['table_name']}" if order.get("table_name") else ""))
    label = f"Restaurant order #{order['number']}" + (f", {order['table_name']}" if order.get("table_name") else "")
    patch = {"total_kobo": t["total_kobo"], "charges": t["charges"], "settled_by": user_id, "settled_at": _now()}
    for ln in lines:                                                            # keep each line's share of the discount
        if ln.get("discount_kobo"):
            _patch_lines(db, org_id, [ln["id"]], {"discount_kobo": ln["discount_kobo"]})
    if mode == "pay":
        receipt = pay._insert_receipt(db, org_id, {
            "invoice_id": None, "lead_id": None, "customer_id": None, "customer_name": order.get("guest_name") or "Walk-in",
            "amount": t["total_kobo"] / 100, "currency": "NGN", "method": body["method"],
            "reference": (str(body.get("reference")).strip()[:200] or None) if body.get("reference") else None,
            "description": (label + (f" via {acct['label']}" if acct else ""))[:500], "paid_at": _now(), "recorded_by": user_id, "owner_id": user_id,
            "pos_order_id": order["id"],
            "payment_account_id": acct["id"] if acct else None, "payment_account_label": acct["label"] if acct else None})
        try:   # Sales Record: never stops a payment
            from app.services import invoice_sales_service as sales
            sales.sync_receipt(db, org_id, {**receipt, "_contact": {}})
        except Exception:
            logger.warning("restaurant payment: sales record sync failed order=%s", order["id"], exc_info=True)
        patch.update({"status": "paid", "receipt_id": receipt["id"]})
    else:
        unit = rs._rows(db.table("units").select("number").eq("org_id", org_id).eq("id", str(res.get("unit_id"))).limit(1).execute())
        room = unit[0]["number"] if unit else ""
        made = folio.add_entry(db, org_id, user_id, res["id"], "extra", f"{label} (room {room})", t["total_kobo"])
        patch.update({"status": "charged", "reservation_id": res["id"], "folio_entry_id": made["entry"]["id"]})
    _patch_order(db, org_id, order["id"], patch)
    try:                                                                        # COINS-2: never stops a payment
        owed, prod, offer = _coins_owed(db, org_id, order, lines)
        if owed:
            from app.services import coin_service as coins
            coins.record_owed(db, org_id, user_id, order, prod, owed, offer)
    except Exception:
        logger.warning("free coin owed not recorded order=%s", order["id"], exc_info=True)
    return get_order(db, org_id, order["id"])


def deliver(db, org_id: str, user_id: Optional[str], order_id: Any) -> dict:
    """Room service handed over: everything must be ready. The order is charged to the guest's room and closed."""
    order = _order(db, org_id, order_id)
    _need_open(order)
    if order.get("outlet") != "room_service" or not order.get("reservation_id"):
        raise _state("Only room-service orders are delivered to a room.")
    lines = [ln for ln in _lines(db, org_id, order["id"]) if ln["status"] != "void"]
    if not lines:
        raise _bad("Add something to the order first.", "lines")
    if any(ln["status"] == "new" for ln in lines):
        raise _state("Send the order to the kitchen or bar first.")
    waiting = [ln["name"] for ln in lines if ln["status"] not in ("ready", "served")]
    if waiting:
        raise _state("Not everything is ready yet: " + ", ".join(waiting[:4]) + ("…" if len(waiting) > 4 else "") + ".")
    done = settle(db, org_id, user_id, order["id"], {"mode": "room"})            # refused if the guest has left: nothing is marked delivered
    _patch_lines(db, org_id, [ln["id"] for ln in lines if ln["status"] == "ready"], {"status": "served", "served_at": _now()})
    _patch_order(db, org_id, order["id"], {"delivered_at": _now(), "delivered_by": user_id})
    return get_order(db, org_id, done["id"])


def delete_order(db, org_id: str, user_id: Optional[str], order_id: Any) -> dict:
    """Remove an order that has nothing on it. Anything ever sent to the kitchen or bar leaves a line behind (even when voided), and
    a paid or charged order is a money record: neither can be deleted. What was removed, and by whom, is kept in the audit log."""
    order = _order(db, org_id, order_id)
    if order.get("status") not in ("open", "void") or order.get("receipt_id") or order.get("folio_entry_id"):
        raise _state("A paid or room-billed order can't be deleted.")
    if _lines(db, org_id, order["id"]):
        raise _state("Only an order with nothing on it can be deleted. Remove its items, or cancel it instead.")
    db.table("pos_orders").delete().eq("org_id", org_id).eq("id", order["id"]).eq("status", order["status"]).execute()
    try:
        db.table("audit_logs").insert({"org_id": org_id, "user_id": user_id, "action": "pos_order.deleted", "resource_type": "pos_order", "resource_id": str(order["id"]),
                                       "old_value": {k: order.get(k) for k in ("number", "property_id", "table_name", "room_number", "section_name", "guest_name", "status", "opened_by", "opened_at")},
                                       "new_value": None}).execute()
    except Exception:
        logger.warning("audit write failed for deleted order %s", order["id"], exc_info=True)
    return {"deleted": True, "number": order["number"]}


def void_order(db, org_id: str, user_id: Optional[str], order_id: Any, reason: Any = None) -> dict:
    """Cancel a whole open order. Nothing sent: nothing happens to stock. Anything sent is wastage and needs a reason."""
    order = _order(db, org_id, order_id)
    _need_open(order)
    lines = _lines(db, org_id, order["id"])
    sent = [ln for ln in lines if ln["status"] in ("sent", "preparing", "ready", "served")]
    why = hosp._text(reason, "reason", 200)
    if sent and (not why or len(why) < 3):
        raise rs._bad("Say why the order is being cancelled.", "reason")
    if sent:
        _waste(db, org_id, user_id, order, sent, why)
    db.table("pos_order_lines").delete().eq("org_id", org_id).eq("order_id", order["id"]).eq("status", "new").execute()
    for q in discounts().pending(db, org_id, order["id"]):          # ORDER-DISC-1: nothing left to approve
        db.table("discount_requests").update({"status": "declined", "decided_by": user_id, "decided_at": _now(),
                                              "decision_note": "Order cancelled"}).eq("org_id", org_id).eq("id", q["id"]).execute()
    _patch_order(db, org_id, order["id"], {"status": "void", "void_reason": why, "settled_by": user_id, "settled_at": _now(), "total_kobo": 0, "charges": []})
    return get_order(db, org_id, order["id"])
