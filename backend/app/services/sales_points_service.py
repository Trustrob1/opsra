"""
backend/app/services/sales_points_service.py
POS-1 - sales points (Restaurant, Lounge, Rooftop...). A sales point is a hotel_sections row; it already has its own tables and
prices. Here it also says where its drinks and food are made (the main bar / kitchen, or its own with its own stock place and
ticket screen) and who may sell there.

Who sees what: managers see everything. Someone chosen on a point sees only the points they are chosen on (and takes no room
orders). Anyone else sees every point that is open to all staff.

A "station" is somewhere tickets are made: the main kitchen, the main bar, or a point's own. An order line's station_id is the
sales point whose own bar or kitchen makes it; null means the main one.
"""
from __future__ import annotations

import logging
import time
from typing import Any, NamedTuple, Optional

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

SOURCES = ("main", "own")
_OWN = {"bar": ("drinks_source", "bar_location_id", "drink"), "kitchen": ("food_source", "kitchen_location_id", "ingredient")}


class Access(NamedTuple):
    points: Optional[frozenset]     # None = every sales point
    chosen: bool                    # True = limited to the points they are chosen on

    def can(self, section_id: Any) -> bool:
        if self.points is None:
            return True
        if not section_id:
            return not self.chosen
        return str(section_id) in self.points

    @property
    def rooms(self) -> bool:
        return not self.chosen


ALL = Access(None, False)


def rows(db, org_id: str, property_id: Any) -> list:
    """Every sales point row of the property, hidden ones too, in the hotel's order. Empty if the feature is not set up."""
    try:
        got = rs._rows(db.table("hotel_sections").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).execute())
    except Exception:
        logger.warning("sales points could not be read", exc_info=True)
        return []
    got.sort(key=lambda r: (int(r.get("position") or 0), str(r.get("name") or "").lower()))
    return got


def _staff_ids(row: dict) -> list:
    return [str(x) for x in (row.get("staff_ids") or []) if x]


def _screens_only(row: dict) -> list:
    """SALES-LOGIN-1: the cashiers limited to this point's screens."""
    return [str(x) for x in (row.get("screens_only_ids") or []) if x]


_PO_SECONDS = 30
_po_cache: dict = {}


def forget_point_only() -> None:
    _po_cache.clear()


def is_point_only(db, org_ctx: Optional[dict]) -> bool:
    """SALES-LOGIN-1: a cashier ticked "Only this point's screens" on a point they are chosen for. Managers and front desk never."""
    org_ctx = org_ctx or {}
    role = org_ctx.get("roles") or {}
    perms = role.get("permissions") or {}
    me, org_id = str(org_ctx.get("id") or ""), str(org_ctx.get("org_id") or "")
    if not me or not org_id or hosp.can_manage(org_ctx) or perms.get("pos_cashier") is not True or perms.get("front_desk") is True:
        return False
    hit, now = _po_cache.get((org_id, me)), time.monotonic()
    if hit and now - hit[0] < _PO_SECONDS:
        return hit[1]
    try:
        got = rs._rows(db.table("hotel_sections").select("staff_mode, staff_ids, screens_only_ids, is_active").eq("org_id", org_id).execute())
    except Exception:           # the column is not there yet: nobody is limited
        got = []
    value = any(r.get("is_active", True) and r.get("staff_mode") == "chosen" and me in _staff_ids(r) and me in _screens_only(r) for r in got)
    if len(_po_cache) > 500:
        _po_cache.clear()
    _po_cache[(org_id, me)] = (now, value)
    return value


def _sold_from(row: dict) -> list:
    """SELL-FOR-1: the other points whose staff may also ring up this point's sales (empty for every hotel until set)."""
    v = row.get("sold_from_ids")
    return [str(x) for x in v if x] if isinstance(v, list) else []


def _also(points: list, base: frozenset) -> frozenset:
    """The points a person may use, plus every point that lists one of them as allowed to ring up its sales."""
    return base | frozenset(str(r["id"]) for r in points if any(b in base for b in _sold_from(r)))


def opened_from(db, org_id: str, property_id: Any, order: dict) -> Optional[str]:
    """TRAIL-1: the name of the person's own sales point when they rang this order up for a different one (the central cashier
    ringing up a Lounge order), else None. Nothing is stored: it is worked out from who opened it and who is chosen where.
    None as well when the hotel has no chosen-staff points, so nothing changes for a hotel that does not use them."""
    if not order.get("section_id") or not order.get("opened_by"):
        return None
    return opened_from_in(rows(db, org_id, property_id), order)


def opened_from_in(all_points: list, order: dict) -> Optional[str]:
    """opened_from() for a list of orders: the property's points are read once by the caller."""
    section_id, user_id = order.get("section_id"), order.get("opened_by")
    if not section_id or not user_id:
        return None
    points = [r for r in all_points if r.get("is_active", True)]
    if not any(r.get("staff_mode") == "chosen" for r in points):
        return None
    me = str(user_id)
    own = [r for r in points if r.get("staff_mode") == "chosen" and me in _staff_ids(r)] or [r for r in points if r.get("staff_mode") != "chosen"]
    if not own or any(str(r["id"]) == str(section_id) for r in own):
        return None
    return own[0].get("name")


def access(db, org_ctx: dict, property_id: Any) -> Access:
    if hosp.can_manage(org_ctx):
        return ALL
    points = [r for r in rows(db, org_ctx["org_id"], property_id) if r.get("is_active", True)]
    me = str(org_ctx.get("id") or "")
    mine = frozenset(str(r["id"]) for r in points if r.get("staff_mode") == "chosen" and me in _staff_ids(r))
    if mine:
        return Access(_also(points, mine), True)
    if not any(r.get("staff_mode") == "chosen" for r in points):
        return ALL
    return Access(_also(points, frozenset(str(r["id"]) for r in points if r.get("staff_mode") != "chosen")), False)


def order_allowed(acc: Access, order: dict) -> bool:
    if order.get("outlet") == "room_service" and not order.get("section_id"):
        return acc.rooms
    return acc.can(order.get("section_id"))


def need(acc: Access, order: dict) -> None:
    if not order_allowed(acc, order):
        raise hosp.HospError("FORBIDDEN", "This order belongs to a sales point you are not assigned to.", 403)


def new_order_check(db, org_id: str, property_id: Any, acc: Access, body: dict) -> None:
    """Refuse a new order at a point the person is not assigned to. The table's point wins over the one sent."""
    if acc.points is None:
        return
    section_id = body.get("section_id")
    if body.get("table_id"):
        t = rs._rows(db.table("dining_tables").select("section_id").eq("org_id", org_id).eq("property_id", str(property_id))
                     .eq("id", str(body["table_id"])).limit(1).execute())
        if t and t[0].get("section_id"):
            section_id = t[0]["section_id"]
    need(acc, {"outlet": body.get("outlet"), "section_id": section_id})


# ───────────────────────────── stations ─────────────────────────────

def station_name(row: Optional[dict], place: str) -> str:
    return f"Main {place}" if row is None else f"{row.get('name')} {place}"


def station_for(order: dict, line_outlet: str, points: list, settings: dict) -> Optional[str]:
    """Which own bar or kitchen makes this line (the sales point's id), or None for the main one."""
    if line_outlet == "games":                                       # GAMES-1: nothing is made, so there is no ticket
        return None
    place = "bar" if line_outlet == "bar" else "kitchen"
    section_id = order.get("section_id")
    if not section_id and order.get("outlet") == "room_service":
        section_id = settings.get("room_drinks_section_id" if place == "bar" else "room_food_section_id")
    row = next((p for p in points if str(p["id"]) == str(section_id) and p.get("is_active", True)), None)
    return str(row["id"]) if row and row.get(_OWN[place][0]) == "own" else None


def station_places(row: Optional[dict]) -> dict:
    """{stock kind: stock place id} that this point's own bar and kitchen replace the main ones with."""
    out = {}
    if row:
        for source, column, kind in _OWN.values():
            if row.get(source) == "own" and row.get(column):
                out[kind] = str(row[column])
                if kind == "drink":          # SHOP-1
                    out["shop"] = str(row[column])
    return out


def own_places(db, org_id: str, property_id: Any) -> list:
    """[(kind, location_id, name, point_id)] for every own bar and kitchen, hidden points too (their stock still exists)."""
    out = []
    for r in rows(db, org_id, property_id):
        for place, (source, column, kind) in _OWN.items():
            if r.get(source) == "own" and r.get(column):
                out.append((kind, str(r[column]), station_name(r, place), str(r["id"])))
                if kind == "drink":          # SHOP-1: a point's own drinks place keeps its shop goods too
                    out.append(("shop", str(r[column]), station_name(r, place), str(r["id"])))
    return out


def stations(db, org_id: str, property_id: Any, acc: Access = ALL) -> list:
    """The ticket screens: main kitchen, main bar, then each own one. Someone limited to some points sees the ones those use."""
    points = [r for r in rows(db, org_id, property_id) if r.get("is_active", True)]
    mine = [p for p in points if acc.points is None or str(p["id"]) in acc.points]
    out, extra = [], []
    for place in ("kitchen", "bar"):                      # the main ones first, then each own one
        source = _OWN[place][0]
        if acc.points is None or acc.rooms or any(p.get(source) != "own" for p in mine):
            out.append({"place": place, "point_id": None, "name": station_name(None, place)})
        extra += [{"place": place, "point_id": str(p["id"]), "name": station_name(p, place)} for p in mine if p.get(source) == "own"]
    return out + extra


# ───────────────────────────── set-up ─────────────────────────────

def _location(db, org_id: str, value: Any, field: str) -> str:
    try:
        row = stock._location(db, org_id, value)
    except stock.StockError:
        raise hosp._bad("Choose one of your stock places.", field)
    if row.get("is_active") is False:
        raise hosp._bad("Choose a stock place that is turned on.", field)
    return str(row["id"])


def clean(db, org_id: str, property_id: Any, body: dict, current: Optional[dict] = None) -> dict:
    """The sales point settings in a create / update body, checked. Only the keys that were sent are returned."""
    current = current or {}
    out: dict = {}
    for key in ("drinks_source", "food_source"):
        if body.get(key) is not None:
            if body[key] not in SOURCES:
                raise hosp._bad("Choose the main one or its own.", key)
            out[key] = body[key]
    settings = hosp.get_settings(db, org_id, property_id)
    main_places = {str(settings.get(c)) for c in hs.KIND_SETTING.values() if settings.get(c)}
    store = _store_or_none(db, org_id, property_id)                  # SHOP-2: a point's own place is never the main store
    if store:
        main_places.add(store)
    make: list = []
    taken = {loc: name for _kind, loc, name, pid in own_places(db, org_id, property_id) if pid != str(current.get("id"))}
    for place, (source, column, _kind) in _OWN.items():
        src = out.get(source, current.get(source) or "main")
        if column in body:
            out[column] = _location(db, org_id, body[column], column) if body[column] else None
        loc = out.get(column, current.get(column))
        if src == "own" and (source in out or column in out):
            if not loc:                                              # SHOP-2: none chosen = Opsra makes one, after all checks pass
                make.append((column, place))
                continue
            if str(loc) in main_places:
                raise hosp._bad("That stock place is already used by your main stock. Choose another, or use the main one.", column)
            if str(loc) in taken:
                raise hosp._bad(f"That stock place is already used by {taken[str(loc)]}.", column)
    if out.get("drinks_source") == "own" or out.get("food_source") == "own":
        bar = out.get("bar_location_id", current.get("bar_location_id"))
        kit = out.get("kitchen_location_id", current.get("kitchen_location_id"))
        if out.get("drinks_source", current.get("drinks_source")) == "own" and out.get("food_source", current.get("food_source")) == "own" and bar and bar == kit:
            raise hosp._bad("Its own bar and its own kitchen need separate stock places.", "kitchen_location_id")
    mode = body.get("staff_mode")
    if mode is not None:
        if mode not in ("all", "chosen"):
            raise hosp._bad("Choose all staff or only chosen staff.", "staff_mode")
        out["staff_mode"] = mode
    if body.get("staff_ids") is not None:
        known = {str(u["id"]) for u in staff(db, org_id)}
        ids = list(dict.fromkeys(str(x) for x in body["staff_ids"]))
        if any(i not in known for i in ids):
            raise hosp._bad("Choose people from your staff list.", "staff_ids")
        out["staff_ids"] = ids
    if body.get("sold_from_ids") is not None:      # SELL-FOR-1: only written when it changes, so a plain save never touches the column
        others = {str(r["id"]) for r in rows(db, org_id, property_id) if str(r["id"]) != str(current.get("id"))}
        ids = list(dict.fromkeys(str(x) for x in body["sold_from_ids"]))
        if any(i not in others for i in ids):
            raise hosp._bad("Choose from your other sales points.", "sold_from_ids")
        if ids != _sold_from(current):
            out["sold_from_ids"] = ids
    if body.get("staff_ids") is not None or body.get("screens_only_ids") is not None:      # SALES-LOGIN-1: only written when it changes
        people = staff(db, org_id)
        cashiers = {u["id"] for u in people if u.get("job") == "cashier"}
        want = body["screens_only_ids"] if body.get("screens_only_ids") is not None else _screens_only(current)
        want = list(dict.fromkeys(str(x) for x in want))
        if body.get("screens_only_ids") is not None and any(i not in cashiers for i in want):
            raise hosp._bad("Only a cashier can be limited to this point's screens.", "screens_only_ids")
        final = out.get("staff_ids", _staff_ids(current))
        keep = [i for i in want if i in final]
        if keep != _screens_only(current):
            out["screens_only_ids"] = keep
    if out.get("staff_mode", current.get("staff_mode")) == "chosen" and ("staff_mode" in out or "staff_ids" in out) and not out.get("staff_ids", _staff_ids(current)):
        raise hosp._bad("Choose at least one person, or let all staff sell here.", "staff_ids")
    for column, place in make:
        name = " ".join(str(body.get("name") or current.get("name") or "").split())
        out[column] = _make_place(db, org_id, property_id, name, place, main_places | set(taken) | {str(v) for v in out.values() if isinstance(v, str)})
    return out


def _store_or_none(db, org_id: str, property_id: Any) -> Optional[str]:
    try:
        return hs.main_store(db, org_id, property_id)
    except hosp.HospError:
        return None


def _make_place(db, org_id: str, property_id: Any, point_name: str, place: str, used: set) -> str:
    """SHOP-2: the stock place of a sales point that keeps its own supply. A free place of that name in this branch is used again."""
    from app.services import inventory_service as inv
    base = f"{point_name} {'stock' if place == 'bar' else 'kitchen'}".strip()
    found = rs._rows(db.table("stock_locations").select("id, name, is_active, property_id").eq("org_id", org_id).execute())
    names = {str(r.get("name") or "").strip().lower(): r for r in found}
    name, n = base, 1
    while name.lower() in names:
        r = names[name.lower()]
        if r.get("is_active", True) and str(r.get("property_id") or "") == str(property_id) and str(r["id"]) not in used:
            return str(r["id"])
        n += 1
        name = f"{base} {n}"
    made = hs._stock_call(inv.create_location, db, org_id, {"name": name, "role": "bar" if place == "bar" else "kitchen", "property_id": str(property_id)})
    return str(made["id"])


def place_names(db, org_id: str, property_id: Any) -> dict:
    """SHOP-2: what the business calls its stock places, so screens can use those names. None = not chosen."""
    s = hosp.get_settings(db, org_id, property_id)
    names = {str(r["id"]): r.get("name") for r in rs._rows(db.table("stock_locations").select("id, name").eq("org_id", org_id).execute())}
    store = _store_or_none(db, org_id, property_id)
    bar, kit = s.get("bar_stock_location_id"), s.get("kitchen_stock_location_id")
    return {"store": names.get(store) if store else None, "bar": names.get(str(bar)) if bar else None,
            "kitchen": names.get(str(kit)) if kit else None}


def staff(db, org_id: str) -> list:
    """People who can be assigned: active staff who take orders or work in a kitchen. Managers are left out: they see everything."""
    try:
        got = (db.table("users").select("id, full_name, email, is_active, roles(template, permissions)").eq("org_id", org_id)
               .eq("is_active", True).execute().data or [])
    except Exception:
        logger.warning("sales points: staff list failed org=%s", org_id, exc_info=True)
        return []
    out = []
    for r in got:
        role = (r or {}).get("roles") or {}
        perms = role.get("permissions") or {}
        if not r.get("id") or hosp.can_manage({"roles": role}) or not any(perms.get(k) is True for k in ("front_desk", "pos_cashier", "order_taker", "kitchen")):
            continue
        job = "front_desk" if perms.get("front_desk") is True else "cashier" if perms.get("pos_cashier") is True else "waiter" if perms.get("order_taker") is True else "kitchen"
        out.append({"id": str(r["id"]), "name": r.get("full_name") or r.get("email") or "Staff", "job": job})
    out.sort(key=lambda r: str(r["name"]).lower())
    return out


def overview(db, org_ctx: dict, property_id: Any) -> dict:
    """What the Restaurant & Bar screens need: the person's sales points and ticket screens; managers also get the set-up."""
    org_id = org_ctx["org_id"]
    prop = hosp._property(db, org_id, property_id)
    manage = hosp.can_manage(org_ctx)
    acc = access(db, org_ctx, prop["id"])
    tables: dict = {}
    if manage:
        for t in rs._rows(db.table("dining_tables").select("section_id, is_active").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()):
            if t.get("section_id") and t.get("is_active", True):
                tables[str(t["section_id"])] = tables.get(str(t["section_id"]), 0) + 1
    points = []
    for r in rows(db, org_id, prop["id"]):
        if not (manage or (r.get("is_active", True) and acc.can(r["id"]))):
            continue
        p = {"id": r["id"], "name": r["name"], "is_active": r.get("is_active", True),
             "drinks_source": r.get("drinks_source") or "main", "food_source": r.get("food_source") or "main"}
        if manage:
            p.update({"bar_location_id": r.get("bar_location_id"), "kitchen_location_id": r.get("kitchen_location_id"),
                      "staff_mode": r.get("staff_mode") or "all", "staff_ids": _staff_ids(r), "tables": tables.get(str(r["id"]), 0),
                      "sold_from_ids": _sold_from(r), "screens_only_ids": _screens_only(r)})
        points.append(p)
    out = {"points": points, "stations": stations(db, org_id, prop["id"], acc), "chosen": acc.chosen, "rooms": acc.rooms,
           "restricted": acc.points is not None, "point_only": is_point_only(db, org_ctx),
           "places": place_names(db, org_id, prop["id"])}
    s = hosp.get_settings(db, org_id, prop["id"])
    out.update({"manager": manage, "kitchen_screen": s.get("kitchen_screen") is not False,
                "discount_limit_pct": float(s.get("staff_discount_limit_pct") or 0)})
    if manage:
        out.update({"staff": staff(db, org_id), "room_food_point_id": s.get("room_food_section_id"),
                    "room_drinks_point_id": s.get("room_drinks_section_id")})
    return out


JOBS = {"cashier": ("Cashier", "pos_cashier"), "waiter": ("Waiter", "order_taker")}


def person_role_id(db, org_id: str, job: str) -> str:
    """SALES-LOGIN-1: the org's Cashier or Waiter role: the one named that way that ticks only the job, else a new one."""
    name, key = JOBS[job]
    for r in rs._rows(db.table("roles").select("id, name, template, permissions").eq("org_id", org_id).execute()):
        perms = r.get("permissions") or {}
        if r.get("template") == "owner" or perms.get(key) is not True or any(perms.get(k) is True for k in ("is_admin", "manage_property_settings", "manage_users", "manage_roles")):
            continue
        if str(r.get("name") or "").strip().lower() == name.lower():
            return str(r["id"])
    try:
        made = rs._rows(db.table("roles").insert({"org_id": org_id, "name": name, "template": "support_agent", "permissions": {key: True}}).execute())[0]
    except Exception:
        logger.warning("sales login: could not make the %s role org=%s", name, org_id, exc_info=True)
        raise hosp._bad(f"Make a {name} role in Admin \u2192 Roles first.", "job")
    return str(made["id"])


def chosen_point(db, org_id: str, section_id: Any) -> dict:
    """The point a new person is added to. It must already be limited to chosen staff: switching it would lock the others out."""
    got = rs._rows(db.table("hotel_sections").select("*").eq("org_id", org_id).eq("id", str(section_id)).limit(1).execute())
    if not got:
        raise hosp._missing("Sales point")
    if got[0].get("staff_mode") != "chosen":
        raise hosp._bad(f"Set {got[0].get('name') or 'this point'} to Only chosen staff first, then add people.", "staff_mode")
    return got[0]


def attach_person(db, org_id: str, point: dict, user_id: str, screens_only: bool) -> None:
    ids = list(dict.fromkeys(_staff_ids(point) + [str(user_id)]))
    f: dict = {"staff_ids": ids}
    if screens_only:
        f["screens_only_ids"] = list(dict.fromkeys(_screens_only(point) + [str(user_id)]))
    db.table("hotel_sections").update(f).eq("org_id", org_id).eq("id", point["id"]).execute()
    forget_point_only()


def set_room_orders(db, org_ctx: dict, property_id: Any, body: dict) -> dict:
    """Which kitchen and bar make room orders: None = the main one, or a point with its own."""
    org_id = org_ctx["org_id"]
    prop = hosp._property(db, org_id, property_id)
    hosp.get_settings(db, org_id, prop["id"])
    points = {str(r["id"]): r for r in rows(db, org_id, prop["id"]) if r.get("is_active", True)}
    patch = {}
    for key, column, source in (("food_point_id", "room_food_section_id", "food_source"), ("drinks_point_id", "room_drinks_section_id", "drinks_source")):
        value = body.get(key)
        if value and (points.get(str(value)) or {}).get(source) != "own":
            raise hosp._bad("Choose the main one, or a sales point that has its own.", key)
        patch[column] = str(value) if value else None
    db.table("hospitality_settings").update(patch).eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()
    return overview(db, org_ctx, prop["id"])


# ───────────────────────────── moving stock ─────────────────────────────

def move_stock(db, org_id: str, user_id: Optional[str], property_id: Any, point_id: Any, product_id: Any, quantity: Any,
               unit: Optional[str] = None, back: bool = False) -> dict:
    """Move stock from the main store to a point's own place (or back). It leaves one place and arrives in the other.
    SHOP-2: without a main store, the main bar or kitchen supplies it, as before."""
    prop = hosp._property(db, org_id, property_id)
    point = next((r for r in rows(db, org_id, prop["id"]) if str(r["id"]) == str(point_id)), None)
    if not point:
        raise hosp._missing("Sales point")
    prod = next((r for r in hs._rows_all(db, org_id) if str(r["id"]) == str(product_id)), None)
    if not prod:
        raise hosp._missing("Item")
    m = hs.meta(prod)
    own = station_places(point).get(m["kind"])
    if not own:
        raise hosp._bad(f"{point.get('name')} does not keep this kind of stock itself.", "product_id")
    main = _store_or_none(db, org_id, prop["id"]) or hs.require_place(db, org_id, prop["id"], m["kind"])
    if main == own:
        raise hosp._bad("The main store and this point's stock are the same place. Choose a different one.", "point_id")
    unit_in = unit or m["unit"]
    if unit_in == "pack":
        if not m["pack_size"]:
            raise hosp._bad("Set this item's pack size first, or move it in pieces, kg or litres.", "unit")
        qty = hs.pack_to_base(quantity, m["pack_size"])
    else:
        qty = hs.to_base(quantity, unit_in, m["unit"])
    src, dst = (own, main) if back else (main, own)
    from app.services import stock_transfer_service as transfers
    from app.services import hospitality_batch_service as hb
    sent = hs._stock_call(transfers.send, db, org_id, user_id, {
        "from_location_id": src, "to_location_id": dst, "note": f"{'Back from' if back else 'To'} {point.get('name')}",
        "lines": [{"product_id": prod["id"], "variant": "", "quantity": qty}]})
    hs._stock_call(transfers.receive, db, org_id, user_id, sent["id"], [{"line_id": ln["id"], "quantity": qty} for ln in sent["lines"]])
    hb.moved(db, org_id, src, dst, prod["id"], qty)
    return {"product_id": prod["id"], "label": prod.get("title"), "moved": qty,
            "moved_label": hs.label_qty(qty, m["unit"]) + (" pcs" if m["unit"] == "pcs" else "")}
