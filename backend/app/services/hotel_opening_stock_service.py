"""
app/services/hotel_opening_stock_service.py
-------------------------------------------
HOTEL-OPENING-STOCK-1 / 2. What a hotel has in stock when it starts on Opsra, and what it sells it for. Set-up only keeps
the numbers from the sheet (nothing is recorded before approval). After approval the owner counts, branch by branch, what
is at each place that uses it (bar, kitchen, linen room, a sales point's own place) and what is spare in the store, gives
drinks and shop items a selling price, checks, and saves. An item counted in a branch is never added to it a second time.
Selling prices put the item on the menu (or link the menu item of the same name), one piece per sale.
Same owner, approval and 30-day rules as "guests already staying".
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hotel_opening_service as opening
from app.services import reservation_service as rs
from app.services import restaurant_service as menu
from app.services import sales_points_service as sp

logger = logging.getLogger(__name__)

CLOSED = "stock_opening_closed_at"       # all kept in the set-up plan's result, so no database change is needed
RECORDED = "stock_opening_recorded"      # "branch:item" already saved here, so a used-up item is never offered again
NOT_SOLD = "stock_not_sold"              # drinks or shop items the owner said are not for sale
DRAFT = "stock_opening_draft"            # "Finish later": what was typed
COUNTED = "stock_counted_branches"       # branches the owner has saved a count for; a blank box there means none
MAX_LINES = 600
MAX_PRICE_NAIRA = 10_000_000
_EASY_UNIT = {"g": "kg", "ml": "L"}      # typing 25 kg is easier than 25000 g
_SELLABLE = ("drink", "shop")
STORE = "store"
NOTE = "Opening stock"
GROUPS = (("sell", ("drink", "shop")), ("ingredient", ("ingredient",)), ("consumable", ("consumable",)))


def _main_store(db, org_id: str, property_id: str) -> Optional[str]:
    try:
        return str(hs.main_store(db, org_id, property_id))
    except hosp.HospError:
        return None


def _places(db, org_id: str, property_id: str) -> dict:
    """Where a branch keeps each kind: {"store": id or None, kind: [location ids that use it]}."""
    store = _main_store(db, org_id, property_id)
    out: dict = {STORE: store}
    for kind in hs.KINDS:
        loc = hs.place_for(db, org_id, property_id, kind)
        out[kind] = [str(loc)] if loc else []
    for kind, loc, _name, _point in sp.own_places(db, org_id, property_id):
        if loc not in out.get(kind, []):
            out.setdefault(kind, []).append(loc)
    return out


def _use_places(places: dict) -> list:
    """The places that sell or use stock. The main store is left out: two branches can share it."""
    found: set = set()
    for kind in hs.KINDS:
        found |= set(places.get(kind) or [])
    return sorted(found - {places[STORE]})


def _stocked(db, org_id: str, property_id: str, ids: list) -> set:
    have: set = set()
    for loc in _use_places(_places(db, org_id, property_id)):
        have |= {str(k) for k, v in hs.available_map(db, org_id, loc, ids).items() if v}
    return have


def _location_names(db, org_id: str) -> dict:
    return {str(r["id"]): r.get("name") for r in rs._rows(db.table("stock_locations").select("id, name").eq("org_id", org_id).execute())}


def _from_sheet(row: dict) -> dict:
    lines = ((row or {}).get("plan") or {}).get("stock") or []
    return {str(s.get("name") or "").strip().lower(): s for s in lines if s.get("qty")}


def _plan(db, org_id: str) -> dict:
    rows = rs._rows(db.table(opening.PLANS).select("plan").eq("org_id", org_id).limit(1).execute())
    return rows[0] if rows else {}


def _title(row: dict) -> str:
    return str(row.get("title") or "").strip().lower()


def _countable(row: dict) -> bool:
    m = hs.meta(row)
    return not (m["prepared"] or m["track_expiry"])


def _branches(db, org_id: str, recorded: set, saved_branches: set) -> list:
    sheet = _from_sheet(_plan(db, org_id))
    items = [r for r in hs._rows_all(db, org_id) if _countable(r)]
    ids = [str(r["id"]) for r in items]
    names = _location_names(db, org_id)
    out = []
    stores: set = set()        # a store two branches share is counted once, under the first of them
    for n, prop in enumerate(hosp.list_properties(db, org_id)):
        pid = str(prop["id"])
        places = _places(db, org_id, pid)
        done = _stocked(db, org_id, pid, ids)
        store = places[STORE] if places[STORE] not in stores else None
        stores.add(places[STORE])
        in_store = {str(k) for k, v in hs.available_map(db, org_id, store, ids).items() if v} if store else set()
        counted = pid in saved_branches or bool(done) or any(k.startswith(f"{pid}:") for k in recorded)
        groups = []
        for key, kinds in GROUPS:
            locs: list = []
            for kind in kinds:
                locs += [x for x in places.get(kind) or [] if x not in locs and x != places[STORE]]
            lines = []
            for r in items:
                m = hs.meta(r)
                if m["kind"] not in kinds or str(r["id"]) in done or f'{pid}:{r["id"]}' in recorded:
                    continue
                # one sheet for the whole hotel: its numbers are offered under the first branch only, so nothing counts twice
                kept = sheet.get(_title(r)) if n == 0 else None
                mine = [x for x in places.get(m["kind"]) or [] if x != places[STORE]]
                spare = bool(store) and str(r["id"]) not in in_store
                if not mine and not spare:
                    continue
                lines.append({"product_id": str(r["id"]), "name": r.get("title"), "kind": m["kind"],
                              "unit": (kept or {}).get("qty_unit") or _EASY_UNIT.get(m["unit"], m["unit"]),
                              "places": mine, "store": spare, "sheet_qty": (kept or {}).get("qty") or ""})
            if not lines:
                continue
            lines.sort(key=lambda x: str(x["name"]).lower())
            groups.append({"key": key, "places": [{"id": x, "name": names.get(x) or "Stock place"} for x in locs], "items": lines})
        out.append({"id": pid, "name": prop.get("name"), "groups": groups, "items": sum(len(g["items"]) for g in groups),
                    "has_store": any(i["store"] for g in groups for i in g["items"]), "counted": counted})
    return out


# ───────────────────────────── selling ─────────────────────────────

def _points(db, org_id: str, properties: list) -> list:
    """HOTEL-SELL-POINTS-1: the sales points a price can differ at, with their branch."""
    out = []
    for prop in properties:
        for r in sp.rows(db, org_id, prop["id"]):
            if r.get("is_active", True):
                name = f"{r.get('name')} · {prop.get('name')}" if len(properties) > 1 else r.get("name")
                out.append({"id": str(r["id"]), "name": name, "property_id": str(prop["id"])})
    return out


def _point_prices(db, org_id: str, menus: dict, points: list, title: str) -> dict:
    """{point id: naira text} of the prices already set for one item."""
    out: dict = {}
    for point in points:
        found = menus.get(point["property_id"], {}).get(title)
        if not found:
            continue
        for row in rs._rows(db.table("menu_section_prices").select("price_kobo, not_sold").eq("org_id", org_id)
                            .eq("menu_item_id", found[0]["id"]).eq("section_id", point["id"]).execute()):
            if row.get("price_kobo"):
                out[point["id"]] = _naira(row["price_kobo"])
    return out


def _naira(kobo: int) -> str:
    return f"{kobo / 100:.2f}" if kobo % 100 else str(kobo // 100)


def _price_at_points(db, org_id: str, at_points: dict) -> list:
    """at_points = {product id: {point id: kobo}}. Run after the items are on the menus."""
    if not at_points:
        return []
    properties = hosp.list_properties(db, org_id)
    menus = _menus(db, org_id, properties)
    where = {p["id"]: p["property_id"] for p in _points(db, org_id, properties)}
    titles = {str(r["id"]): r for r in _sellable(db, org_id)}
    failed: list = []
    for item, prices in at_points.items():
        row = titles.get(item)
        if not row:
            continue
        for point, kobo in prices.items():
            found = menus.get(where.get(point, ""), {}).get(_title(row))
            if not found:
                continue
            try:
                menu.set_section_prices(db, org_id, found[0]["id"], [{"section_id": point, "price_kobo": kobo}])
            except hosp.HospError as exc:
                failed.append({"item": row.get("title"), "why": exc.message})
            except Exception:
                logger.warning("opening stock: price at a point not saved org=%s item=%s", org_id, item, exc_info=True)
                failed.append({"item": row.get("title"), "why": "Its price at one place could not be saved."})
    return failed

def _menus(db, org_id: str, properties: list) -> dict:
    """property id -> {lowercased name: (menu item, has ingredients)}."""
    out: dict = {}
    for prop in properties:
        pid = str(prop["id"])
        rows = rs._rows(db.table("menu_items").select("id, name, outlet, price_kobo, is_active").eq("org_id", org_id).eq("property_id", pid).execute())
        ids = [r["id"] for r in rows]
        linked = set()
        for n in range(0, len(ids), 150):
            linked |= {str(x["menu_item_id"]) for x in rs._rows(db.table("recipe_lines").select("menu_item_id").eq("org_id", org_id).in_("menu_item_id", ids[n:n + 150]).execute())}
        out[pid] = {str(r.get("name") or "").strip().lower(): (r, str(r["id"]) in linked) for r in rows}
    return out


def _sellable(db, org_id: str) -> list:
    return [r for r in hs._rows_all(db, org_id) if _countable(r) and hs.meta(r)["kind"] in _SELLABLE and hs.meta(r)["unit"] == "pcs"]


def _sales(db, org_id: str, not_sold: set) -> list:
    """Drinks and shop items with their price. priced = on the menu in every branch."""
    properties = hosp.list_properties(db, org_id)
    menus = _menus(db, org_id, properties)
    points = _points(db, org_id, properties)
    out = []
    for r in _sellable(db, org_id):
        found = [menus[str(p["id"])].get(_title(r)) for p in properties]
        price = next((m[0].get("price_kobo") for m in found if m and m[0].get("price_kobo")), None)
        out.append({"product_id": str(r["id"]), "name": r.get("title"), "kind": hs.meta(r)["kind"],
                    "price": "" if not price else f"{price / 100:g}" if price % 100 else str(price // 100),
                    "on_menu": any(found), "priced": bool(found) and all(m and m[0].get("price_kobo") for m in found),
                    "not_sold": str(r["id"]) in not_sold,
                    "places": _point_prices(db, org_id, menus, points, _title(r))})
    out.sort(key=lambda x: str(x["name"]).lower())
    return out


def _link(db, org_id: str, recorded: set, not_sold: set, typed: dict) -> list:
    """Put priced drinks and shop items on each branch's menu, and make each sale take one piece where the branch has been
    counted (before that there is no figure to take from, so it sells without touching stock). typed = {product id: kobo}."""
    properties = hosp.list_properties(db, org_id)
    menus = _menus(db, org_id, properties)
    items = _sellable(db, org_id)
    failed: list = []
    for prop in properties:
        pid = str(prop["id"])
        places = _places(db, org_id, pid)
        counted = any(k.startswith(f"{pid}:") for k in recorded) or bool(_stocked(db, org_id, pid, [str(r["id"]) for r in items]))
        for r in items:
            item = str(r["id"])
            if item in not_sold or not places.get(hs.meta(r)["kind"]):
                continue
            price = typed.get(item)
            found = menus[pid].get(_title(r))
            one = [{"product_id": item, "quantity": "1", "unit": "pcs"}]
            try:
                if found:
                    row, linked = found
                    if row.get("outlet") == "games":
                        continue
                    change: dict = {}
                    if price and price != row.get("price_kobo"):
                        change["price_kobo"] = price
                    if not linked and counted:
                        change.update(recipe=one, needs_prep=False)
                    if change:
                        menu.update_item(db, org_id, row["id"], change)
                else:
                    other = next((menus[str(p["id"])][_title(r)][0].get("price_kobo") for p in properties if _title(r) in menus[str(p["id"])]), None)
                    price = price or other
                    if price:
                        menu.create_item(db, org_id, pid, {"name": r.get("title"), "outlet": "bar", "price_kobo": price, "needs_prep": False,
                                                           **({"recipe": one} if counted else {})})
            except hosp.HospError as exc:
                failed.append({"item": r.get("title"), "why": exc.message})
            except Exception:
                logger.warning("opening stock: not put on sale org=%s item=%s", org_id, item, exc_info=True)
                failed.append({"item": r.get("title"), "why": "Could not be put on sale. Please try again."})
    return failed


# ───────────────────────────── what is left to do ─────────────────────────────

def _todo(db, org_id: str, row: dict, branches: list, sales: list) -> list:
    """The "Finish setting up" list on Home, the things that stop selling first."""
    properties = hosp.list_properties(db, org_id)
    out: list = []

    def add(key: str, title: str, text: str, done: bool, action: str = "", target: str = "", branch: str = "") -> None:
        out.append({"key": key, "title": title, "text": text, "done": done, "action": "" if done else action, "target": target, "branch": branch})

    unpriced = [s for s in sales if not s["priced"] and not s["not_sold"]]
    if sales:
        names = ", ".join(str(s["name"]) for s in unpriced[:3]) + (f" and {len(unpriced) - 3} more" if len(unpriced) > 3 else "")
        add("prices", f"Add a price for {names}" if unpriced else "Selling prices",
            "It cannot be sold until it has a price." if unpriced else "Every drink and shop item has one.", not unpriced, "Add price", "prices")
    for b in branches:
        left = 0 if b["counted"] else b["items"]
        label = b["name"] if len(branches) > 1 else "your hotel"
        add(f"count:{b['id']}", f"Count the stock in {label}" if left else f"Stock in {label}",
            "Nothing is counted there yet." if left else "Counted and saved.",
            not left, "Count now", "count", b["id"])
    missing = []
    for p in properties:
        if not any(a.get("kind") == "bank" and a.get("active") for a in folio.list_accounts(db, org_id, p["id"])):
            missing.append(p)
    add("bank", "Add a bank account" if missing else "Bank accounts",
        "Guests need it to pay by transfer: " + ", ".join(str(p.get("name")) for p in missing) + "." if missing else "Every branch has one.",
        not missing, "Add account", "accounts", str(missing[0]["id"]) if missing else "")
    closed = bool(row.get("opening_closed_at"))
    add("guests", "Guests already staying", "Done." if closed else "List anyone in a room since before Opsra.", closed, "List guests", "guests")
    menus = _menus(db, org_id, properties)
    stock_names = {_title(r) for r in _sellable(db, org_id)}
    dishes = [m for found in menus.values() for name, (m, linked) in found.items()
              if not linked and m.get("outlet") not in ("games",) and name not in stock_names and m.get("outlet") != "bar"]
    if any(m.get("outlet") != "games" for found in menus.values() for m, _ in found.values()):
        first = dishes[0].get("name") if dishes else None
        add("recipes", f"Say what goes into {first}" if first else "Ingredients of your dishes",
            "Then each plate takes its ingredients from the kitchen. You can do this any day." if first else "Set.", not dishes, "Add ingredients", "menu")
    supplies = [p for p in properties if not hosp.get_settings(db, org_id, p["id"]).get("hk_default_supplies")]
    add("supplies", "Say what a room clean uses" if supplies else "Supplies per room clean",
        "Then tissue, towels and the like are counted down by themselves." if supplies else "Set.", not supplies, "Set supplies", "settings",
        str(supplies[0]["id"]) if supplies else "")
    return out


# ───────────────────────────── endpoints ─────────────────────────────

def _keep(db, org_id: str, row: dict, extra: dict) -> None:
    row["result"] = {**(row.get("result") or {}), **extra}
    db.table(opening.PLANS).update({"result": row["result"]}).eq("org_id", org_id).execute()


def status(db, org_id: str, user: dict) -> dict:
    row = opening._open_row(db, org_id, user, datetime.now(timezone.utc))
    if not row:
        return {"available": False, "banner": False, "branches": [], "sales": [], "points": [], "todo": [], "draft": None}
    result = row.get("result") or {}
    branches = _branches(db, org_id, set(result.get(RECORDED) or []), set(result.get(COUNTED) or []))
    sales = _sales(db, org_id, set(result.get(NOT_SOLD) or []))
    waiting = any(b["items"] and not b["counted"] for b in branches) or any(not s["priced"] and not s["not_sold"] for s in sales)
    try:
        todo = _todo(db, org_id, row, branches, sales)
    except Exception:
        logger.warning("opening stock: to-do list not made org=%s", org_id, exc_info=True)
        todo = []
    return {"available": True, "banner": waiting and not result.get(CLOSED), "waiting": waiting, "branches": branches,
            "sales": sales, "points": _points(db, org_id, hosp.list_properties(db, org_id)) if sales else [],
            "todo": todo, "draft": result.get(DRAFT)}


def _need_open(db, org_id: str, user: dict) -> dict:
    row = opening._open_row(db, org_id, user, datetime.now(timezone.utc))
    if not row:
        raise opening._err("NOT_AVAILABLE", "Only the owner can add opening stock, in the first 30 days after approval.", 403)
    return row


def _price_kobo(value: Any) -> Optional[int]:
    text = str(value or "").strip().replace(",", "")
    if not text.strip("0."):
        return None
    try:
        n = float(text)
    except ValueError:
        raise hosp._bad("Write each price as a number, for example 500.", "price")
    if not 0 < n <= MAX_PRICE_NAIRA:
        raise hosp._bad("Write each price as a number, for example 500.", "price")
    return int(round(n * 100))


def _receive(db, org_id: str, user_id: Any, location_id: str, name: str, item: str, qty: int, cost) -> None:
    line = {"product_id": item, "variant": "", "quantity": qty, **({"unit_cost": str(cost)} if cost is not None else {})}
    hs._stock_call(hs.stock.receive, db, org_id, user_id, {"location_id": location_id, "note": f"{NOTE}: {name}", "lines": [line]})


def save(db, org_id: str, user: dict, lines: list, sales: Optional[list] = None) -> dict:
    """lines: [{property_id, product_id, unit, counts: {place id or "store": quantity}, cost}];
    sales: [{product_id, price, not_sold, places: {point id: price}}]. Everything typed is checked before anything is saved."""
    row = _need_open(db, org_id, user)
    result = row.get("result") or {}
    recorded = set(result.get(RECORDED) or [])
    not_sold = set(result.get(NOT_SOLD) or [])
    lines, sales = lines or [], sales or []
    if len(lines) > MAX_LINES or len(sales) > MAX_LINES:
        raise hosp._bad("That is too many at once.", "lines")
    products = {str(r["id"]): r for r in hs._rows_all(db, org_id)}

    typed: dict = {}
    at_points: dict = {}
    known = {p["id"] for p in _points(db, org_id, hosp.list_properties(db, org_id))} if sales else set()
    for s in sales:
        s = s if isinstance(s, dict) else {}
        item = str(s.get("product_id") or "")
        if item not in products:
            raise hosp._missing("Item")
        if s.get("not_sold"):
            not_sold.add(item)
            continue
        not_sold.discard(item)
        price = _price_kobo(s.get("price"))
        if price:
            typed[item] = price
        for point, value in (s.get("places") if isinstance(s.get("places"), dict) else {}).items():
            kobo = _price_kobo(value)
            if kobo:
                if point not in known:
                    raise hosp._missing("Sales point")
                at_points.setdefault(item, {})[point] = kobo

    ready, failed, places = [], [], {}
    for line in lines:
        line = line if isinstance(line, dict) else {}
        pid, item = str(line.get("property_id") or ""), str(line.get("product_id") or "")
        counts = line.get("counts") if isinstance(line.get("counts"), dict) else {}
        counts = {k: str(v).strip() for k, v in counts.items() if str(v or "").strip().strip("0.,")}
        if not counts:
            continue
        name = (products.get(item) or {}).get("title") or "Item"
        try:
            rs._property(db, org_id, pid)
            if item not in products:
                raise hosp._missing("Item")
            if pid not in places:
                places[pid] = (_places(db, org_id, pid), _stocked(db, org_id, pid, list(products)))
            where, done = places[pid]
            if item in done or f"{pid}:{item}" in recorded:
                continue
            m = hs.meta(products[item])
            unit = str(line.get("unit") or m["unit"])
            cost = hs.cost_per_base(str(line.get("cost") or "").strip().replace(",", "") or None, unit, m["unit"])
            moves = []
            for key, value in counts.items():
                loc = where[STORE] if key == STORE else key if key in (where.get(m["kind"]) or []) else None
                if not loc:
                    raise hosp._bad("That place does not keep this kind of stock.", "counts")
                moves.append((loc, hs.to_base(value, unit, m["unit"])))
            ready.append((pid, item, name, moves, cost if cost is None or cost > 0 else None))
        except hosp.HospError as exc:
            failed.append({"item": name, "why": exc.message})

    saved = 0
    if ready:
        hs._stock_call(hs.stock._require_on, db, org_id)
    for pid, item, name, moves, cost in ready:
        if f"{pid}:{item}" in recorded:
            continue
        got = 0
        try:
            for loc, qty in moves:
                _receive(db, org_id, user.get("id"), loc, name, item, qty, cost)
                got += 1
        except Exception as exc:
            logger.warning("opening stock not saved org=%s item=%s", org_id, item, exc_info=True)
            why = getattr(exc, "message", None) or "Could not be saved. Please try again."
            failed.append({"item": name, "why": why + (" Part of it was saved; add the rest in Stock." if got else "")})
        if got:
            saved += 1
            recorded.add(f"{pid}:{item}")
            _keep(db, org_id, row, {RECORDED: sorted(recorded)})      # after every item, so a stopped save is remembered

    counted = set(result.get(COUNTED) or []) | {pid for pid, *_ in ready if any(k.startswith(f"{pid}:") for k in recorded)}
    _keep(db, org_id, row, {NOT_SOLD: sorted(not_sold), DRAFT: None, COUNTED: sorted(counted)})
    failed += _link(db, org_id, recorded, not_sold, typed)
    failed += _price_at_points(db, org_id, at_points)
    return {"saved": saved, "priced": len(typed), "failed": failed, **status(db, org_id, user)}


def keep_draft(db, org_id: str, user: dict, draft: dict) -> dict:
    """"Finish later": what was typed waits, on any device. Nothing becomes stock or goes on sale."""
    row = _need_open(db, org_id, user)
    draft = draft if isinstance(draft, dict) else {}
    kept = {k: draft.get(k) for k in ("counts", "costs", "prices") if isinstance(draft.get(k), dict)}
    if len(str(kept)) > 100_000:
        raise hosp._bad("That is too much to keep. Save what you have.", "draft")
    _keep(db, org_id, row, {DRAFT: kept, CLOSED: rs._now()})
    return {"banner": False}


def close(db, org_id: str, user: dict) -> dict:
    """"Skip for now" or "Done": the screen stops opening by itself. What is left stays on Home."""
    row = _need_open(db, org_id, user)
    _keep(db, org_id, row, {CLOSED: rs._now()})
    return {"banner": False}
