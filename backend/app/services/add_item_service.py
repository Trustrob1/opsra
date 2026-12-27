"""
ADD-ITEM-1 - one "Add new item" flow for a hotel: drink, shop item, food ingredient, room supply, dish or game.
It only joins what already exists: the stock item, the delivery into the main store, the moves to the selling places,
the barcode and the menu price. Everything is checked before anything is saved.
Owner and manager create items and set selling prices; a storekeeper only adds stock (and may enter the cost).
"""
from __future__ import annotations

import difflib
import re
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Optional

from app.services import branch_access
from app.services import hospitality_batch_service as hb
from app.services import hospitality_guest_services as services
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as inv
from app.services import reservation_service as rs
from app.services import restaurant_service as rest
from app.services import stock_transfer_service as transfers

STOCK_KINDS = ("drink", "shop", "ingredient", "consumable")
MENU_KINDS = ("drink", "shop", "dish", "game")
OUTLET = {"drink": "bar", "shop": "bar", "dish": "restaurant", "game": "games"}
_COMMON = {"big", "small", "medium", "large", "bottle", "can", "pack", "the", "and"}


def _branches(db, org: dict, org_id: str) -> list:
    return branch_access.only(org, hosp.list_properties(db, org_id))


def _names(db, org_id: str) -> dict:
    return {str(r["id"]): r.get("name") for r in rs._rows(db.table("stock_locations").select("id, name").eq("org_id", org_id).execute())}


def _store(db, org_id: str, property_id: Any) -> Optional[str]:
    try:
        return str(hs.main_store(db, org_id, property_id))
    except hosp.HospError:
        return None


def _places(db, org: dict, org_id: str, property_id: Any) -> dict:
    """The main store (if any) and, for each kind, the places in each branch that goods can be sent to."""
    store = _store(db, org_id, property_id)
    names = _names(db, org_id)
    branches = _branches(db, org, org_id)
    settings = {str(p["id"]): hosp.get_settings(db, org_id, p["id"]) for p in branches}
    out = {}
    for kind in STOCK_KINDS:
        out[kind] = []
        for p in branches:
            loc = settings[str(p["id"])].get(hs.KIND_SETTING[kind])
            if loc and str(loc) != store:
                out[kind].append({"property_id": str(p["id"]), "property": p.get("name"), "location_id": str(loc), "place": names.get(str(loc)) or p.get("name")})
    return {"store": {"id": store, "name": names.get(store)} if store else None, "destinations": out, "branches": [{"id": str(p["id"]), "name": p.get("name")} for p in branches]}


def setup(db, org: dict, org_id: str, property_id: Any) -> dict:
    hosp._property(db, org_id, property_id)
    manage = hosp.can_manage(org)
    cats = sorted({str(r.get("name")) for r in rs._rows(db.table("product_categories").select("name, parent_id").eq("org_id", org_id).execute()) if not r.get("parent_id")})
    return {**_places(db, org, org_id, property_id), "categories": cats, "can_create": manage}


def _words(name: str) -> list:
    return sorted(re.findall(r"[a-z0-9]+", str(name or "").lower()))


def _likeness(q: str, name: str) -> float:
    a, b = _words(q), _words(name)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    x, y = " ".join(a), " ".join(b)
    ratio = difflib.SequenceMatcher(None, x, y).ratio()
    if any(w for w in set(a) & set(b) if len(w) >= 4 and w not in _COMMON):
        ratio = max(ratio, 0.7)
    if len(q.strip()) >= 3 and q.strip().lower() in str(name).lower():
        ratio = max(ratio, 0.75)
    return ratio


def _barcode_owner(db, org_id: str, code: str) -> Optional[str]:
    got = rs._rows(db.table("stock_items").select("product_id").eq("org_id", org_id).eq("barcode", code).limit(1).execute())
    return str(got[0]["product_id"]) if got else None


def search(db, org: dict, org_id: str, property_id: Any, q: str) -> dict:
    q = " ".join(str(q or "").split())[:100]
    if len(q) < 2:
        return {"matches": [], "exact": False}
    manage = hosp.can_manage(org)
    scanned = _barcode_owner(db, org_id, q) if re.fullmatch(r"[0-9A-Za-z\-]{6,}", q) else None
    places = _places(db, org, org_id, property_id)
    active, gone = hs._rows_all(db, org_id), hs._rows_all(db, org_id, archived=True)
    found = []
    for rows, removed in ((active, False), (gone, True)):
        for r in rows:
            score = 2.0 if str(r["id"]) == scanned else _likeness(q, r.get("title"))
            if score >= 0.7:
                m = hs.meta(r)
                found.append({"score": score, "type": "stock", "product_id": str(r["id"]), "name": r.get("title"), "kind": m["kind"], "unit": m["unit"],
                              "pack_size": m["pack_size"], "track_expiry": m["track_expiry"], "removed": removed})
    stock_names = {str(r.get("title") or "").lower() for r in active}
    seen: set = set()
    for p in places["branches"]:
        for m in rs._rows(db.table("menu_items").select("id, name, outlet, price_kobo").eq("org_id", org_id).eq("property_id", p["id"]).execute()):
            low = str(m.get("name") or "").lower()
            if low in seen or low in stock_names:
                continue
            seen.add(low)
            score = _likeness(q, m.get("name"))
            if score >= 0.7:
                found.append({"score": score, "type": "menu", "name": m.get("name"), "kind": "game" if m.get("outlet") == "games" else "dish",
                              "removed": False, **({"price_kobo": m.get("price_kobo")} if manage else {})})
        for s in services.list_services(db, org_id, p["id"], include_inactive=False):
            low = str(s.get("name") or "").lower()
            score = _likeness(q, s.get("name"))
            if score >= 0.7 and ("service", low) not in seen:
                seen.add(("service", low))
                found.append({"score": score, "type": "service", "name": s.get("name"), "kind": "service", "removed": False})
    found.sort(key=lambda x: (-x["score"], x["removed"], str(x["name"]).lower()))
    found = found[:5]
    stocked = [f for f in found if f["type"] == "stock"]
    if stocked:
        ids = [f["product_id"] for f in stocked]
        in_store = hs.available_map(db, org_id, places["store"]["id"], ids) if places["store"] else {}
        prices: dict = {}
        if manage:
            lines = rs._rows(db.table("recipe_lines").select("menu_item_id, product_id").eq("org_id", org_id).in_("product_id", ids).execute())
            items = {str(m["id"]): m for m in rs._rows(db.table("menu_items").select("id, price_kobo").eq("org_id", org_id).in_("id", [str(x["menu_item_id"]) for x in lines]).execute())} if lines else {}
            for ln in lines:
                if str(ln["menu_item_id"]) in items:
                    prices.setdefault(str(ln["product_id"]), items[str(ln["menu_item_id"])].get("price_kobo"))
        for f in stocked:
            f["in_store"] = in_store.get(f["product_id"], 0)
            if f["product_id"] in prices:
                f["price_kobo"] = prices[f["product_id"]]
    exact = any(f["score"] >= 1.0 and not f["removed"] for f in found)
    for f in found:
        f.pop("score")
    return {"matches": found, "exact": exact}


def _money(value: Any, field: str) -> Optional[Decimal]:
    if value in (None, ""):
        return None
    try:
        d = Decimal(str(value).strip().replace(",", ""))
    except (InvalidOperation, ValueError):
        raise hosp._bad("Enter an amount.", field)
    if d < 0 or d > 1_000_000_000:
        raise hosp._bad("Enter an amount of 0 or more.", field)
    return d


def _bought(body: dict, base: str) -> tuple:
    """(quantity in the smallest unit, cost per smallest unit or None) from "2 cartons of 24 at 13,200" or "50 kg for 75,000"."""
    qty_raw = body.get("quantity")
    if qty_raw in (None, "", 0, "0"):
        return 0, None
    if body.get("pack_size"):
        size = hosp._int(body["pack_size"], "pack_size", 2, 1_000_000)
        qty = hs.pack_to_base(qty_raw, size)
        per_pack = _money(body.get("pack_cost"), "pack_cost")
        return qty, None if per_pack is None else (per_pack / size).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    unit = str(body.get("quantity_unit") or base).lower()
    qty = hs.to_base(qty_raw, unit, base)
    total = _money(body.get("total_cost"), "total_cost")
    if total is not None:
        each = (total / qty).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        return qty, Decimal("0.01") if total > 0 and each == 0 else each
    return qty, hs.cost_per_base(body.get("unit_cost"), unit, base)


def _plan_sends(db, org_id: str, places: dict, kind: str, body: dict, have: int) -> list:
    """The moves asked for, checked: known places in the person's own branches, and no more than there is."""
    out, total = [], 0
    allowed = {d["property_id"]: d for d in places["destinations"].get(kind, [])}
    for s in body.get("sends") or []:
        if s.get("quantity") in (None, "", 0, "0"):
            continue
        d = allowed.get(str(s.get("property_id")))
        if not d or not places["store"]:
            raise hosp._bad("Choose a place this item can be sent to.", "sends")
        qty = hs.to_base(s["quantity"], str(s.get("unit") or body.get("base_unit") or "pcs"), str(body.get("base_unit") or "pcs"), "sends")
        total += qty
        out.append((d, qty))
    if total > have:
        raise hosp._bad(f"You are sending more than there is ({have}). Reduce a number.", "sends")
    return out


def _move(db, org_id: str, user_id: Optional[str], store: str, sends: list, product_id: str, title: str) -> list:
    done = []
    for d, qty in sends:
        sent = hs._stock_call(transfers.send, db, org_id, user_id, {"from_location_id": store, "to_location_id": d["location_id"], "note": f"To {d['place']}: {title}",
                                                                    "lines": [{"product_id": product_id, "variant": "", "quantity": qty}]})
        hs._stock_call(transfers.receive, db, org_id, user_id, sent["id"], [{"line_id": x["id"], "quantity": qty} for x in sent["lines"]])
        hb.moved(db, org_id, store, d["location_id"], product_id, qty)
        done.append({"place": d["place"], "quantity": qty})
    return done


def _sell_at(places: dict, body: dict) -> list:
    ids = [b["id"] for b in places["branches"]]
    chosen = [str(x) for x in (body.get("sell_at") or ids)]
    if not chosen or any(c not in ids for c in chosen):
        raise hosp._bad("Choose where it is sold.", "sell_at")
    return chosen


def create(db, org: dict, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    hosp._property(db, org_id, property_id)
    kind = str(body.get("kind") or "")
    if kind not in STOCK_KINDS + ("dish", "game"):
        raise hosp._bad("Choose what it is.", "kind")
    name = hosp._text(body.get("name"), "name", 80, required=True)
    category = " ".join(str(body.get("category") or "").split())[:40] or None
    places = _places(db, org, org_id, property_id)
    sells = kind in MENU_KINDS
    price = None
    if sells:
        price = hosp._int(body.get("price_kobo"), "price_kobo", 1, 1_000_000_000)
    sell_at = _sell_at(places, body) if sells else []
    prices = {pid: hosp._int((body.get("prices") or {}).get(pid) or price, "price_kobo", 1, 1_000_000_000) for pid in sell_at}
    for pid in sell_at:       # a name already on a menu there stops everything before anything is saved
        if any(str(m.get("name") or "").lower() == name.lower() for m in rs._rows(db.table("menu_items").select("name").eq("org_id", org_id).eq("property_id", pid).execute())):
            raise hosp._bad("That name is already on the menu.", "name")

    if kind in ("dish", "game"):
        recipe = (body.get("recipe") or []) if kind == "dish" else []
        rest._clean_lines(db, org_id, recipe)          # a bad ingredient line stops it before any branch gets the dish
        for pid in sell_at:
            rest.create_item(db, org_id, pid, {"name": name, "outlet": OUTLET[kind], "price_kobo": prices[pid], "recipe": recipe,
                                               **({"category": category} if category and kind == "dish" else {})})
        return {"kind": kind, "name": name, "price_kobo": price, "product_id": None, "placed": [], "in_store": None, "total": None}

    base = str(body.get("base_unit") or "pcs")
    if base not in hs.BASE_UNITS or (kind in ("drink", "shop") and base != "pcs"):
        raise hosp._bad("Drinks and shop items are counted in pieces.", "base_unit")
    if any(str(r.get("title") or "").lower() == name.lower() for r in hs._rows_all(db, org_id)):
        raise hosp._bad("You already have an item with this name.", "name")
    barcode = str(body.get("barcode") or "").strip()[:100] or None
    if barcode and _barcode_owner(db, org_id, barcode):
        raise hosp._bad("Another item already has that barcode.", "barcode")
    qty, cost = _bought(body, base)
    from app.services import hotel_approval_service as approval   # HOTEL-SIGNUP-1
    approval.refuse_stock(db, org_id, qty)
    receive_into = places["store"]["id"] if places["store"] else None
    if not receive_into:
        receive_into = hs.require_place(db, org_id, property_id, kind)
    sends = _plan_sends(db, org_id, places, kind, {**body, "base_unit": base}, qty)
    pack = {"pack_size": body.get("pack_size"), "pack_name": body.get("pack_name")} if body.get("pack_size") else {}
    packf = hs.pack_fields(pack)
    hs._stock_call(hs.stock._require_on, db, org_id)

    product = hs.make_product(db, org_id, name, kind, base, packf, category_id=hs.category_id_for(db, org_id, kind, category))
    pid = str(product["id"])
    if qty:
        hs._stock_call(hs.stock.receive, db, org_id, user_id, {"location_id": receive_into, "note": f"Starting stock: {name}",
                       "lines": [{"product_id": pid, "variant": "", "quantity": qty, **({"unit_cost": str(cost)} if cost is not None else {})}]})
    if barcode:
        hs._stock_call(inv.update_item, db, org_id, {"product_id": pid, "variant": "", "barcode": barcode}, user_id=user_id)
    if body.get("low_at") not in (None, "", 0, "0"):
        hs.update_item(db, org_id, user_id, pid, {"low_at": body["low_at"], "low_unit": base})
    placed = _move(db, org_id, user_id, receive_into, sends, pid, name)
    for p in sell_at:
        rest.create_item(db, org_id, p, {"name": name, "outlet": OUTLET[kind], "price_kobo": prices[p], "needs_prep": False,
                                         "recipe": [{"product_id": pid, "quantity": "1", "unit": "pcs"}], **({"category": category} if category and kind == "drink" else {})})
    return {"kind": kind, "name": name, "price_kobo": price, "product_id": pid, "unit": base, "total": qty,
            "placed": placed, "in_store": qty - sum(q for _, q in sends) if places["store"] else None, "store": (places["store"] or {}).get("name")}


def add_stock(db, org: dict, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    hosp._property(db, org_id, property_id)
    prod = next((r for r in hs._rows_all(db, org_id) if str(r["id"]) == str(body.get("product_id"))), None)
    if not prod:
        raise hosp._missing("Item")
    m = hs.meta(prod)
    qty, cost = _bought(body, m["unit"])
    if qty <= 0:
        raise hosp._bad("Enter how many arrived.", "quantity")
    places = _places(db, org, org_id, property_id)
    store = places["store"]["id"] if places["store"] else None
    have = (hs.available_map(db, org_id, store, [str(prod["id"])]).get(str(prod["id"]), 0) if store else 0) + qty
    sends = _plan_sends(db, org_id, places, m["kind"], {**body, "base_unit": m["unit"]}, have)
    hs.receive_item(db, org_id, user_id, property_id, {"product_id": str(prod["id"]), "quantity": qty, "unit": m["unit"], "to_store": bool(store),
                    **({"unit_cost": str(cost), "cost_unit": m["unit"]} if cost is not None else {}),
                    **({"expiry_date": body["expiry_date"]} if body.get("expiry_date") else {})})
    if body.get("pack_size") and not m["pack_size"]:
        hs.update_item(db, org_id, user_id, prod["id"], {"pack_size": body["pack_size"], "pack_name": body.get("pack_name")})
    placed = _move(db, org_id, user_id, store, sends, str(prod["id"]), str(prod.get("title")))
    return {"kind": m["kind"], "name": prod.get("title"), "product_id": str(prod["id"]), "unit": m["unit"], "total": qty, "placed": placed,
            "in_store": have - sum(q for _, q in sends) if store else None, "store": (places["store"] or {}).get("name")}
