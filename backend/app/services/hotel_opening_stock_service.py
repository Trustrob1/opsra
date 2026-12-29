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

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hotel_finish_service as finish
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


def _opening_figures(db, org_id: str) -> dict:
    """SETUP-EDIT-1: (item, place) -> what the set-up count put there, in base units. Later changes to the count are
    recorded under the same note, so the sum is always the figure the owner last saved."""
    items = {str(r["id"]): str(r.get("product_id"))
             for r in _paged(db.table("stock_items").select("id, product_id, variant").eq("org_id", org_id)) if not r.get("variant")}
    out: dict = {}
    for m in _paged(db.table("stock_moves").select("id, item_id, location_id, d_on_hand, reason").eq("org_id", org_id)
                    .like("reason", f"{NOTE}%")):
        item = items.get(str(m.get("item_id")))
        if item:
            key = (item, str(m.get("location_id")))
            out[key] = out.get(key, 0) + int(m.get("d_on_hand") or 0)
    return out


def _paged(query) -> list:
    out: list = []
    query = query.order("id")
    while True:
        page = rs._rows(query.range(len(out), len(out) + 999).execute())
        out += page
        if len(page) < 1000:
            return out


def _as_typed(qty: int, unit: str, base: str) -> str:
    """A base-unit figure written in the unit the owner types."""
    if unit.lower() == base.lower():
        return str(qty)
    return f"{qty / 1000:.3f}".rstrip("0").rstrip(".")


def _branches(db, org_id: str, recorded: set, saved_branches: set) -> list:
    sheet = _from_sheet(_plan(db, org_id))
    items = [r for r in hs._rows_all(db, org_id) if _countable(r)]
    ids = [str(r["id"]) for r in items]
    names = _location_names(db, org_id)
    figures = _opening_figures(db, org_id)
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
        groups, saved = [], []
        for key, kinds in GROUPS:
            locs: list = []
            for kind in kinds:
                locs += [x for x in places.get(kind) or [] if x not in locs and x != places[STORE]]
            lines, kept_lines = [], []
            for r in items:          # SETUP-EDIT-1: what was counted before, so it can be opened again and changed
                m = hs.meta(r)
                if m["kind"] not in kinds:
                    continue
                mine = [x for x in places.get(m["kind"]) or [] if x != places[STORE]]
                unit = _EASY_UNIT.get(m["unit"], m["unit"])
                got = {box: _as_typed(figures[(str(r["id"]), loc)], unit, m["unit"])
                       for box, loc in [(x, x) for x in mine] + ([(STORE, store)] if store else [])
                       if (str(r["id"]), loc) in figures}
                if got:
                    kept_lines.append({"product_id": str(r["id"]), "name": r.get("title"), "kind": m["kind"], "unit": unit,
                                       "places": mine, "store": bool(store), "sheet_qty": "", "saved": got})
            if kept_lines:
                kept_lines.sort(key=lambda x: str(x["name"]).lower())
                saved.append({"key": key, "places": [{"id": x, "name": names.get(x) or "Stock place"} for x in locs], "items": kept_lines})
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
                    "has_store": any(i["store"] for g in groups + saved for i in g["items"]), "counted": counted, "saved": saved,
                    "keeps": [k for k in ("drink", "shop", "ingredient", "consumable") if places.get(k)]})
    return out


# ───────────────────────────── selling ─────────────────────────────

def _points(db, org_id: str, properties: list) -> list:
    """HOTEL-SELL-POINTS-1: the sales points a price can differ at, with their branch."""
    out = []
    for prop in properties:
        for r in sp.rows(db, org_id, prop["id"]):
            if r.get("is_active", True):
                name = f"{r.get('name')} · {prop.get('name')}" if len(properties) > 1 else r.get("name")
                out.append({"id": str(r["id"]), "name": name, "short": r.get("name"), "property_id": str(prop["id"])})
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


# ───────────────────────────── endpoints ─────────────────────────────

def _keep(db, org_id: str, row: dict, extra: dict) -> None:
    row["result"] = {**(row.get("result") or {}), **extra}
    db.table(opening.PLANS).update({"result": row["result"]}).eq("org_id", org_id).execute()


def status(db, org_id: str, user: dict) -> dict:
    row = opening._open_row(db, org_id, user, datetime.now(timezone.utc))
    nothing = {"available": False, "banner": False, "branches": [], "sales": [], "points": [], "todo": [], "draft": None}
    if not row:
        # HOTEL-SETUP-GAPS-1: the list on Home stays until it is done, and managers see it
        kept = finish.open_row(db, org_id, user)
        if not kept:
            return nothing
        sales = _sales(db, org_id, set((kept.get("result") or {}).get(NOT_SOLD) or []))
        return {**nothing, "todo": _list(db, org_id, user, kept, [], sales, False), "todo_hidden": finish.hidden(kept)}
    result = row.get("result") or {}
    branches = _branches(db, org_id, set(result.get(RECORDED) or []), set(result.get(COUNTED) or []))
    sales = _sales(db, org_id, set(result.get(NOT_SOLD) or []))
    waiting = any(b["items"] and not b["counted"] for b in branches) or any(not s["priced"] and not s["not_sold"] for s in sales)
    return {"available": True, "banner": waiting and not result.get(CLOSED), "waiting": waiting, "branches": branches,
            "sales": sales, "points": _points(db, org_id, hosp.list_properties(db, org_id)) if sales else [],
            "todo": _list(db, org_id, user, row, branches, sales, True), "todo_hidden": finish.hidden(row), "draft": result.get(DRAFT)}


def _list(db, org_id: str, user: dict, row: dict, branches: list, sales: list, opening_open: bool) -> list:
    try:
        return finish.todo(db, org_id, user, row, branches, sales, opening_open)
    except Exception:
        logger.warning("opening stock: to-do list not made org=%s", org_id, exc_info=True)
        return []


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


def _check_changes(db, org_id: str, changes: list, products: dict, recorded: set) -> tuple:
    """SETUP-EDIT-1: ([(item, name, place, new figure)], failed). Nothing is changed here."""
    figures = _opening_figures(db, org_id)
    ready, failed = [], []
    for line in changes:
        line = line if isinstance(line, dict) else {}
        pid, item = str(line.get("property_id") or ""), str(line.get("product_id") or "")
        name = (products.get(item) or {}).get("title") or "Item"
        try:
            rs._property(db, org_id, pid)
            if item not in products:
                raise hosp._missing("Item")
            where = _places(db, org_id, pid)
            m = hs.meta(products[item])
            mine = list(where.get(m["kind"]) or []) + ([where[STORE]] if where[STORE] else [])
            if f"{pid}:{item}" not in recorded and not any((item, x) in figures for x in mine):
                raise hosp._bad("This item has no saved count here yet.", "counts")
            unit = str(line.get("unit") or m["unit"])
            for key, value in (line.get("counts") if isinstance(line.get("counts"), dict) else {}).items():
                loc = where[STORE] if key == STORE else key if key in (where.get(m["kind"]) or []) else None
                if not loc:
                    raise hosp._bad("That place does not keep this kind of stock.", "counts")
                text = str(value or "").strip()
                new = hs.to_base(text, unit, m["unit"]) if text.strip("0.,") else 0
                if new != figures.get((item, loc), 0):
                    ready.append((item, name, loc, new, new - figures.get((item, loc), 0)))
        except hosp.HospError as exc:
            failed.append({"item": name, "why": exc.message})
    return ready, failed


def _change(db, org_id: str, user_id: Any, ready: list, failed: list) -> int:
    """Only the difference moves, so sales and moves since the first count stay as they are."""
    done: set = set()
    for item, name, loc, _new, diff in ready:
        level = hs.stock._level(db, org_id, item, "", loc)
        free = int(level.get("on_hand") or 0) - int(level.get("held") or 0) - int(level.get("sold_pending") or 0)
        if diff < 0 and free < -diff:
            failed.append({"item": name, "why": "Some of it has already been sold, used or moved. Use Count stock to say what is there now."})
            continue
        try:
            hs._stock_call(hs.stock.apply, db, org_id, user_id, item, "", loc, "adjust", on_hand=diff, reason=f"{NOTE}: {name} (changed)")
            done.add(item)
        except Exception as exc:
            logger.warning("opening stock not changed org=%s item=%s", org_id, item, exc_info=True)
            failed.append({"item": name, "why": getattr(exc, "message", None) or "Could not be changed. Please try again."})
    return len(done)


def save(db, org_id: str, user: dict, lines: list, sales: Optional[list] = None, changes: Optional[list] = None) -> dict:
    """lines: [{property_id, product_id, unit, counts: {place id or "store": quantity}, cost}];
    sales: [{product_id, price, not_sold, places: {point id: price}}]. Everything typed is checked before anything is saved."""
    row = _need_open(db, org_id, user)
    result = row.get("result") or {}
    recorded = set(result.get(RECORDED) or [])
    not_sold = set(result.get(NOT_SOLD) or [])
    lines, sales, changes = lines or [], sales or [], changes or []
    if len(lines) > MAX_LINES or len(sales) > MAX_LINES or len(changes) > MAX_LINES:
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

    changing, not_changed = _check_changes(db, org_id, changes, products, recorded) if changes else ([], [])
    failed += not_changed

    saved = 0
    if ready or changing:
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
    changed = _change(db, org_id, user.get("id"), changing, failed)
    # changing a saved count leaves a half-typed "finish later" list alone
    _keep(db, org_id, row, {NOT_SOLD: sorted(not_sold), COUNTED: sorted(counted), **({} if changes and not lines else {DRAFT: None})})
    failed += _link(db, org_id, recorded, not_sold, typed)
    failed += _price_at_points(db, org_id, at_points)
    return {"saved": saved, "changed": changed, "priced": len(typed), "failed": failed, **status(db, org_id, user)}


def add_item(db, org_id: str, user: dict, body: dict) -> dict:
    """SETUP-EDIT-2: an item that was not on the list. No quantity here: it is counted and saved with the rest."""
    _need_open(db, org_id, user)
    pid = str(body.get("property_id") or "")
    rs._property(db, org_id, pid)
    kind = str(body.get("kind") or "")
    if kind not in ("drink", "shop", "ingredient", "consumable"):
        raise hosp._bad("Choose what type of item this is.", "kind")
    made = hs.create_item(db, org_id, user.get("id"), pid,
                          {"name": body.get("name"), "kind": kind, "unit": body.get("unit") if kind == "ingredient" else "pcs"})
    return {"added": made["product_id"], **status(db, org_id, user)}


# ───────────────────────────── SETUP-EDIT-3: correct or delete an item ─────────────────────────────

def _item_row(db, org_id: str, product_id: str) -> dict:
    row = next((r for r in hs._rows_all(db, org_id) if str(r["id"]) == str(product_id)), None)
    if not row:
        raise hosp._missing("Item")
    return row


def _menu_named(db, org_id: str, title: str) -> list:
    """Every branch's menu item of this name (games aside): the one a drink or shop item is sold as."""
    rows = rs._rows(db.table("menu_items").select("id, name, outlet, is_active").eq("org_id", org_id).execute())
    return [r for r in rows if _title({"title": r.get("name")}) == title and r.get("outlet") != "games"]


def rename_item(db, org_id: str, user: dict, product_id: str, name: Any) -> dict:
    _need_open(db, org_id, user)
    _rename(db, org_id, user, product_id, name)
    return status(db, org_id, user)


def finish_rename_item(db, org_id: str, user: dict, product_id: str, name: Any) -> dict:
    """SETUP-EDIT-5: the same from the room supplies and dish ingredients windows (owner or manager, no time limit)."""
    finish._need(db, org_id, user)
    return {"name": _rename(db, org_id, user, product_id, name)}


def _rename(db, org_id: str, user: dict, product_id: str, name: Any) -> str:
    prod = _item_row(db, org_id, product_id)
    old = _title(prod)
    on_menu = _menu_named(db, org_id, old) if hs.meta(prod)["kind"] in _SELLABLE else []
    done = hs.update_item(db, org_id, user.get("id"), product_id, {"name": name})
    for row in on_menu:          # the menu is matched to stock by name, so it is renamed with it
        menu.update_item(db, org_id, row["id"], {"name": done["label"]})
    return done["label"]


def delete_item(db, org_id: str, user: dict, product_id: str) -> dict:
    """An item that should not be there. Refused once it has been sold, moved or used; its set-up figures are taken out
    and it is archived, so the history stays and it can be restored from Stock."""
    _need_open(db, org_id, user)
    _delete(db, org_id, user, product_id)
    return status(db, org_id, user)


def finish_delete_item(db, org_id: str, user: dict, product_id: str) -> dict:
    """SETUP-EDIT-5: as above, and it also leaves the usual room supplies, which these windows are there to change."""
    finish._need(db, org_id, user)
    _delete(db, org_id, user, product_id, leave_supplies=True)
    return {"deleted": str(product_id)}


def _delete(db, org_id: str, user: dict, product_id: str, leave_supplies: bool = False) -> None:
    prod = _item_row(db, org_id, product_id)
    name, pid = prod.get("title"), str(prod["id"])
    ids = [str(r["id"]) for r in rs._rows(db.table("stock_items").select("id").eq("org_id", org_id).eq("product_id", pid).execute())]
    if ids:
        moves = _paged(db.table("stock_moves").select("id, reason").eq("org_id", org_id).in_("item_id", ids))
        if any(not str(m.get("reason") or "").startswith((NOTE, "Starting stock")) for m in moves):
            raise hosp._bad(f"{name} has already been sold, moved or used, so it can't be deleted here. Set its count to 0 instead.", "product_id")
    if not leave_supplies and hs._hk_uses(db, org_id, pid):
        raise hosp._bad(f"{name} is in your room supplies list. Take it out there first.", "product_id")
    own = _menu_named(db, org_id, _title(prod)) if hs.meta(prod)["kind"] in _SELLABLE else []
    mine = {str(r["id"]) for r in own}
    used = {str(r["menu_item_id"]) for r in rs._rows(db.table("recipe_lines").select("menu_item_id").eq("org_id", org_id).eq("product_id", pid).execute())}
    if used - mine:
        raise hosp._bad(f"{name} is in a dish's ingredients. Take it out there first.", "product_id")
    for level in (rs._rows(db.table("stock_levels").select("location_id, on_hand").eq("org_id", org_id).in_("item_id", ids).execute()) if ids else []):
        qty = int(level.get("on_hand") or 0)
        if qty:
            hs._stock_call(hs.stock.apply, db, org_id, user.get("id"), pid, "", str(level["location_id"]), "adjust",
                           on_hand=-qty, reason=f"{NOTE}: {name} (deleted)")
    for row in own:
        menu.update_item(db, org_id, row["id"], {"recipe": [], "is_active": False})
    if leave_supplies:
        for prop in hosp.list_properties(db, org_id):
            usual = hosp.get_settings(db, org_id, prop["id"]).get("hk_default_supplies") or []
            kept = [x for x in usual if str(x.get("product_id")) != pid]
            if len(kept) != len(usual):
                hosp.update_settings(db, org_id, prop["id"], {"hk_default_supplies": kept})
    hs.archive_item(db, org_id, user.get("id"), pid)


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
