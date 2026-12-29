"""
app/services/hotel_finish_service.py
------------------------------------
HOTEL-SETUP-GAPS-1. "Finish setting up" on Home, for a hotel that set itself up: the list stays until it is done, managers
see it (their own branches), and its two guided windows: what one room clean uses, and what goes into each dish. Opening
stock and guests already staying keep their own rules (owner, first 30 days) in the two opening services.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import branch_access
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hotel_plan_service as plans
from app.services import hotel_opening_service as opening
from app.services import housekeeping_service as hk
from app.services import reservation_service as rs
from app.services import restaurant_service as menu

NOT_TRACKED = "supplies_not_tracked"     # branch ids the owner said keep no count of room supplies
NO_STOCK = "recipe_none"                 # dish names (lower case) that take nothing from stock
DISH_OUTLETS = ("restaurant", "room_service")
EXTRAS_DONE = "extras_done"              # SETUP-EXTRAS-1: optional extras finished in their guided window
GUIDED_EXTRAS = ("qr", "kitchen", "hr", "accounting", "low")   # online booking ticks itself when it is turned on
HIDDEN = "finish_hidden"              # FINISH-GROUPS-1: the list was put away once everything compulsory was done
NOW, SOON, EXTRA = "now", "soon", "optional"


def open_row(db, org_id: str, user: dict) -> Optional[dict]:
    """The hotel's set-up row for the owner or a manager, once approved. No time limit. None otherwise."""
    if not (branch_access.is_owner(user) or hosp.can_manage(user)):
        return None
    org = rs._rows(db.table("organisations").select("approval_status").eq("id", org_id).limit(1).execute())
    if not org or org[0].get("approval_status") in ("pending", "rejected"):
        return None
    row = opening._plan_row(db, org_id)
    return row if row and row.get("result") else None


def _need(db, org_id: str, user: dict) -> dict:
    row = open_row(db, org_id, user)
    if not row:
        raise hosp.HospError("NOT_AVAILABLE", "Only the owner or a manager can do this, once the hotel is approved.", 403)
    return row


def _keep(db, org_id: str, row: dict, key: str, values: set) -> None:
    row["result"] = {**(row.get("result") or {}), key: sorted(values)}
    db.table(opening.PLANS).update({"result": row["result"]}).eq("org_id", org_id).execute()


def _mine(db, org_id: str, user: dict) -> list:
    limit = branch_access.allowed(db, {**user, "org_id": org_id})
    return [p for p in hosp.list_properties(db, org_id) if limit is None or str(p["id"]) in limit]


def _names(props: list) -> str:
    names = [str(p.get("name") or "") for p in props]
    return "".join(names) if len(names) < 2 else ", ".join(names[:-1]) + " and " + names[-1]


def _kitchens(db, org_id: str, properties: list) -> list:
    return [p for p in properties if hosp.get_settings(db, org_id, p["id"]).get("kitchen_stock_location_id")]


def dishes(db, org_id: str, row: dict, kitchens: list, everything: bool = False) -> list:
    """Food on a kitchen branch's menu with no ingredients yet, one line per name. A bar-only hotel has none."""
    skip = set((row.get("result") or {}).get(NO_STOCK) or [])
    sold_as_is = {str(r.get("title") or "").strip().lower() for r in hs._rows_all(db, org_id) if hs.meta(r)["kind"] in ("drink", "shop")}
    found: dict = {}
    for prop in kitchens:
        rows = rs._rows(db.table("menu_items").select("id, name, outlet, is_active").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
        rows = [r for r in rows if r.get("is_active", True) and r.get("outlet") in DISH_OUTLETS]
        ids = [r["id"] for r in rows]
        linked = set()
        for n in range(0, len(ids), 150):
            linked |= {str(x["menu_item_id"]) for x in rs._rows(db.table("recipe_lines").select("menu_item_id").eq("org_id", org_id).in_("menu_item_id", ids[n:n + 150]).execute())}
        for r in rows:
            name = str(r.get("name") or "").strip()
            key = name.lower()
            if key in sold_as_is or (not everything and (str(r["id"]) in linked or key in skip)):
                continue
            d = found.setdefault(key, {"key": key, "name": name, "ids": [], "branches": []})
            d["ids"].append(str(r["id"]))
            d["branches"].append(str(prop.get("name") or ""))
    return sorted(found.values(), key=lambda d: d["key"])


def _supplies_left(db, org_id: str, row: dict, properties: list) -> list:
    off = set((row.get("result") or {}).get(NOT_TRACKED) or [])
    return [p for p in properties if str(p["id"]) not in off and not hosp.get_settings(db, org_id, p["id"]).get("hk_default_supplies")]


# ───────────────────────────── the list on Home ─────────────────────────────

def _has(db, org_id: str):
    """What the hotel's plan opens. A business the plan rules do not apply to has everything."""
    st = plans.state(db, org_id)
    return lambda key: st is None or key in st["features"]


def _days_left(row: dict) -> str:
    try:
        opened = datetime.fromisoformat(str(row["opening_opened_at"]).replace("Z", "+00:00"))
        left = max((opened + timedelta(days=opening.WINDOW_DAYS) - datetime.now(timezone.utc)).days, 1)
    except (KeyError, TypeError, ValueError):
        return ""
    return f" {left} day{'' if left == 1 else 's'} left."


def hidden(row: dict) -> bool:
    return bool((row.get("result") or {}).get(HIDDEN))


def set_hidden(db, org_id: str, user: dict, value: bool) -> dict:
    row = _need(db, org_id, user)
    row["result"] = {**(row.get("result") or {}), HIDDEN: bool(value)}
    db.table(opening.PLANS).update({"result": row["result"]}).eq("org_id", org_id).execute()
    return {"hidden": bool(value)}


def mark_extra(db, org_id: str, user: dict, key: str) -> dict:
    """SETUP-EXTRAS-1: the owner pressed Finish in one of the guided windows, so its line is ticked."""
    row = _need(db, org_id, user)
    if key not in GUIDED_EXTRAS:
        raise hosp._bad("That set-up step was not found.", "key")
    done = sorted(set((row.get("result") or {}).get(EXTRAS_DONE) or []) | {key})
    row["result"] = {**(row.get("result") or {}), EXTRAS_DONE: done}
    db.table(opening.PLANS).update({"result": row["result"]}).eq("org_id", org_id).execute()
    return {"done": done}


def todo(db, org_id: str, user: dict, row: dict, branches: list, sales: list, opening_open: bool) -> list:
    """In the order they are done. branches/sales: from the opening stock service (empty once its 30 days are over)."""
    properties = _mine(db, org_id, user)
    owner = branch_access.is_owner(user)
    out: list = []

    has = _has(db, org_id)
    finished = set((row.get("result") or {}).get(EXTRAS_DONE) or [])   # SETUP-EXTRAS-1

    def add(key, title, text, done, action="", target="", branch="", group=NOW, more=False):
        out.append({"key": key, "title": title, "text": text, "done": done, "action": "Edit" if done else action,   # FINISH-EDIT-1: done lines can be changed
                    "target": target, "branch": branch, "optional": group == EXTRA, "group": group, "more": more})

    add("setup", "Set up when you signed up", "Branches, rooms and prices, rules and staff.", True,
        target="signup" if owner else "rooms")          # SETUP-REOPEN-1: the owner gets the sign-up form again

    # SETUP-ORDER-1: stock first, then prices - the same order as the guided steps
    if opening_open and owner:
        for b in branches:
            left = 0 if b["counted"] else b["items"]
            label = b["name"] if len(branches) > 1 else "your hotel"
            add(f"count:{b['id']}", f"Count the stock in {label}" if left else f"Stock in {label}",
                f"Nothing is counted there yet.{_days_left(row)}" if left else "Counted and saved.", not left, "Count now", "count" if left else "stock", b["id"], SOON)
    if sales:
        unpriced = [s for s in sales if not s["priced"] and not s["not_sold"]]
        names = ", ".join(str(s["name"]) for s in unpriced[:3]) + (f" and {len(unpriced) - 3} more" if len(unpriced) > 3 else "")
        add("prices", f"Add a price for {names}" if unpriced else "Selling prices",
            "It cannot be sold until it has a price." if unpriced else "Every drink and shop item has one.", not unpriced,
            "Add price", "prices" if opening_open and owner else "menu", group=SOON if opening_open and owner else NOW)
    missing = [p for p in properties if not any(a.get("kind") == "bank" and a.get("active") for a in folio.list_accounts(db, org_id, p["id"]))]
    add("bank", "Add a bank account" if missing else "Bank accounts",
        f"Guests need it to pay by transfer: {_names(missing)}." if missing else "Every branch has one.",
        not missing, "Add account", "accounts", str(missing[0]["id"]) if missing else "")
    if opening_open and owner:
        closed = bool(row.get("opening_closed_at"))
        add("guests", "Guests already staying", "Done." if closed else "List anyone in a room since before Opsra.", closed, "List guests", "guests")
    # Optional extras: only what the plan opens. None of them counts towards the set-up.
    kitchens = _kitchens(db, org_id, properties)
    if kitchens:
        left = dishes(db, org_id, row, kitchens)
        where = f" {_names(kitchens)}." if len(properties) > 1 else ""
        add("recipes", "Dish ingredients", f"Kitchen stock goes down when a dish is sold. {len(left)} left, next: {left[0]['name']}.{where}"
            if left else "Done.", not left, "Set up", "recipes", group=EXTRA)
    if has("hotel_housekeeping"):
        bare = _supplies_left(db, org_id, row, properties)
        add("supplies", "Room supplies per clean", ("Towels, soap and tissue count down by themselves."
            + (f" {_names(bare)}." if len(properties) > 1 else "")) if bare else "Done.",
            not bare, "Set up", "supplies", str(bare[0]["id"]) if bare else "", EXTRA)
    if has("hotel_online_booking"):
        offline = [p for p in properties if not p.get("online_booking_enabled")]
        if properties:
            on = len(offline) < len(properties)
            add("online", "Online booking", "Done." if on else "Guests book and pay on your own page.", on, "Set up", "guide",
                str(offline[0]["id"]) if offline else "", EXTRA)
    first = str(properties[0]["id"]) if properties else ""
    if has("hotel_guest_qr"):
        add("qr", "Guest QR ordering", "Guests order from their room or table.", "qr" in finished, "Set up", "guide", first, EXTRA)
    if kitchens and has("hotel_kitchen_screen"):
        add("kitchen", "Kitchen screen", "Orders show in the kitchen as they come in.", "kitchen" in finished, "Set up", "guide", str(kitchens[0]["id"]), EXTRA, True)
    if has("hotel_hr"):
        add("hr", "HR", "Staff records, roster, leave and attendance.", "hr" in finished, "Set up", "guide", "", EXTRA, True)
    if has("hotel_accounting"):
        add("accounting", "Accounting", "Expenses, petty cash, supplier bills and money reports.", "accounting" in finished, "Set up", "guide", "", EXTRA, True)
    add("low", "Low-stock warnings", "Be told before an item runs out.", "low" in finished, "Set up", "guide", "", EXTRA, True)
    return out


# ───────────────────────────── what one room clean uses ─────────────────────────────

def _places(db, org_id: str, pid: str) -> list:
    """Stock places this branch can use: its own and the shared ones."""
    return [l for l in hs.stock.list_locations(db, org_id)
            if l.get("is_active", True) and (not l.get("property_id") or str(l["property_id"]) == pid)]


def supplies(db, org_id: str, user: dict) -> dict:
    row = _need(db, org_id, user)
    off = set((row.get("result") or {}).get(NOT_TRACKED) or [])
    out = []
    for p in _mine(db, org_id, user):
        pid = str(p["id"])
        s = hosp.get_settings(db, org_id, pid)
        places = [{"id": str(l["id"]), "name": l.get("name")} for l in _places(db, org_id, pid)]
        out.append({"id": pid, "name": p.get("name"), "location_id": s.get("hk_stock_location_id"), "locations": places,
                    "items": hk.list_supplies(db, org_id, pid), "lines": s.get("hk_default_supplies") or [],
                    "done": bool(s.get("hk_default_supplies")) or pid in off})
    return {"branches": out}


# ───────────────────────────── SETUP-EDIT-4: the branch's stock places ─────────────────────────────

_USED_FOR = {"store_stock_location_id": "main store", "kitchen_stock_location_id": "kitchen", "bar_stock_location_id": "bar"}


def _branch(db, org_id: str, user: dict, pid: str) -> str:
    _need(db, org_id, user)
    if not any(str(p["id"]) == pid for p in _mine(db, org_id, user)):
        raise hosp._missing("Property")
    return pid


def _own_place(db, org_id: str, user: dict, pid: str, place_id: str) -> dict:
    loc = next((l for l in _places(db, org_id, _branch(db, org_id, user, pid)) if str(l["id"]) == place_id), None)
    if not loc:
        raise hosp._missing("Place")
    if not loc.get("property_id") and len(_mine(db, org_id, user)) < len(hosp.list_properties(db, org_id)):
        raise hosp._bad("This place is shared by all branches, so only someone who works at all of them can change it.", "place")
    return loc


def _place_list(db, org_id: str, pid: str) -> list:
    return [{"id": str(l["id"]), "name": l.get("name")} for l in _places(db, org_id, pid)]


def add_place(db, org_id: str, user: dict, pid: str, name: Any) -> dict:
    _branch(db, org_id, user, pid)
    text = " ".join(str(name or "").split())
    old = next((l for l in hs.stock.list_locations(db, org_id) if not l.get("is_active", True)
                and str(l.get("name") or "").strip().lower() == text.lower() and str(l.get("property_id") or "") == pid), None)
    if old:      # removed earlier: bring it back rather than refuse the name
        made = hs._stock_call(hs.stock.update_location, db, org_id, old["id"], {"is_active": True})
    else:
        made = hs._stock_call(hs.stock.create_location, db, org_id, {"name": text, "property_id": pid, "needs_approval": False})
    return {"places": _place_list(db, org_id, pid), "added": str(made["id"])}


def rename_place(db, org_id: str, user: dict, pid: str, place_id: str, name: Any) -> dict:
    loc = _own_place(db, org_id, user, pid, place_id)
    hosp.autopick_places(db, org_id, loc)     # settings point at the place itself before its name changes
    hs._stock_call(hs.stock.update_location, db, org_id, loc["id"], {"name": name})
    return {"places": _place_list(db, org_id, pid)}


def remove_place(db, org_id: str, user: dict, pid: str, place_id: str) -> dict:
    loc = _own_place(db, org_id, user, pid, place_id)
    props = [str(p["id"]) for p in hosp.list_properties(db, org_id)]
    settings = {p: hosp.get_settings(db, org_id, p) for p in props}
    for s in settings.values():
        for key, word in _USED_FOR.items():
            if str(s.get(key) or "") == place_id:
                raise hosp._bad(f"{loc.get('name')} is set as your {word}. You can rename it, or choose another {word} in Setup first.", "place")
    hs._stock_call(hs.stock.update_location, db, org_id, loc["id"], {"is_active": False})   # refused while it holds stock
    for p, s in settings.items():
        if str(s.get("hk_stock_location_id") or "") == place_id:
            hosp.update_settings(db, org_id, p, {"hk_stock_location_id": None})
    return {"places": _place_list(db, org_id, pid)}


def _count(value: Any, label: str, lo: int, hi: int) -> int:
    text = str(value if value is not None else "").strip().replace(",", "")
    if not text.isdigit() or not lo <= int(text) <= hi:
        raise hosp._bad(f"{label}: enter a whole number from {lo} to {hi}.", "lines")
    return int(text)


def save_supplies(db, org_id: str, user: dict, body: dict) -> dict:
    """{property_id, location_id, lines:[{product_id|name, per, have}], also:[property ids], none}."""
    row = _need(db, org_id, user)
    mine = {str(p["id"]) for p in _mine(db, org_id, user)}
    pid = str(body.get("property_id") or "")
    if pid not in mine:
        raise hosp._missing("Property")
    also = [str(x) for x in (body.get("also") or []) if str(x) in mine and str(x) != pid]
    off = set((row.get("result") or {}).get(NOT_TRACKED) or [])
    if body.get("none"):
        _keep(db, org_id, row, NOT_TRACKED, off | {pid, *also})
        return {"saved": 0}
    lines = body.get("lines") if isinstance(body.get("lines"), list) else []
    if not 1 <= len(lines) <= 30:
        raise hosp._bad("Tick at least one item, up to 30.", "lines")
    place = str(body.get("location_id") or "")
    chosen = next((l for l in _places(db, org_id, pid) if str(l["id"]) == place), None)
    if not chosen:
        raise hosp._bad("Choose where the supplies are kept.", "location_id")
    known = {str(i["product_id"]): i for i in hk.list_supplies(db, org_id, pid)}
    by_name = {str(i["label"]).strip().lower(): str(i["product_id"]) for i in known.values()}
    checked = []        # everything typed is checked before anything is made
    for ln in lines:
        ln = ln if isinstance(ln, dict) else {}
        item = str(ln.get("product_id") or "")
        name = " ".join(str(ln.get("name") or "").split())[:80]
        item = item or by_name.get(name.lower(), "")
        if item and item not in known:
            raise hosp._missing("Supply")
        if not item and not name:
            raise hosp._bad("Give each new item a name.", "lines")
        label = known[item]["label"] if item else name
        have = str(ln.get("have") or "").strip()
        checked.append((item, name, _count(ln.get("per"), f"{label}, in one room", 1, 1000),
                        _count(have, f"{label}, you have now", 0, 100000) if have else 0))
    hosp.update_settings(db, org_id, pid, {"hk_stock_location_id": place})
    saved = []
    for item, name, per, have in checked:
        if not item:
            item = str(hk.create_supply(db, org_id, user.get("id"), pid, {"name": name, "quantity": have or 0})["product_id"])
        elif have and not int(known[item].get("on_hand") or 0):
            # only an empty shelf takes a typed number, so a figure already counted is never added to
            hk.receive_supply(db, org_id, user.get("id"), pid, {"product_id": item, "quantity": have})
        saved.append({"product_id": item, "variant": "", "quantity": per})
    hosp.update_settings(db, org_id, pid, {"hk_default_supplies": saved})
    for other in also:
        s = hosp.get_settings(db, org_id, other)
        if s.get("hk_default_supplies"):
            continue
        # keep its own place; if none, the shared one chosen here, or its own place of the same name
        spot = s.get("hk_stock_location_id") or next((str(l["id"]) for l in _places(db, org_id, other)
                                                      if str(l["id"]) == place or l.get("name") == chosen.get("name")), None)
        if spot:
            hosp.update_settings(db, org_id, other, {"hk_stock_location_id": spot, "hk_default_supplies": saved})
    _keep(db, org_id, row, NOT_TRACKED, off - {pid, *also})
    return {"saved": len(saved)}


# ───────────────────────────── what goes into each dish ─────────────────────────────

def _saved_lines(db, org_id: str, found: list, units: dict) -> None:
    """SETUP-EDIT-1: put each dish's saved ingredients on it, and say when its branches do not match."""
    ids = [i for d in found for i in d["ids"]]
    lines: dict = {}
    for n in range(0, len(ids), 150):
        for x in rs._rows(db.table("recipe_lines").select("menu_item_id, product_id, quantity").eq("org_id", org_id)
                          .in_("menu_item_id", ids[n:n + 150]).execute()):
            lines.setdefault(str(x["menu_item_id"]), []).append(
                {"product_id": str(x["product_id"]), "quantity": f'{float(x.get("quantity") or 0):g}', "unit": units.get(str(x["product_id"]), "pcs")})
    for d in found:
        each = [sorted(lines.get(i, []), key=lambda ln: ln["product_id"]) for i in d["ids"]]
        d["lines"] = next((e for e in each if e), [])
        d["differs"] = any(e != each[0] for e in each)


def recipes(db, org_id: str, user: dict, edit: bool = False) -> dict:
    row = _need(db, org_id, user)
    kitchens = _kitchens(db, org_id, _mine(db, org_id, user))
    places = {str(hosp.get_settings(db, org_id, p["id"])["kitchen_stock_location_id"]) for p in kitchens}
    items = []
    for r in hs._rows_all(db, org_id):
        m = hs.meta(r)
        if m["kind"] != "ingredient" or r.get("is_active") is False or not (r.get("custom_fields") or {}).get("internal_supply"):
            continue
        have = sum(int(hs.stock._level(db, org_id, r["id"], "", loc).get("on_hand") or 0) for loc in places)
        items.append({"product_id": str(r["id"]), "name": r.get("title"), "unit": m["unit"], "on_hand": have})
    items.sort(key=lambda i: str(i["name"]).lower())
    found = dishes(db, org_id, row, kitchens, edit)
    if edit:
        _saved_lines(db, org_id, found, {i["product_id"]: i["unit"] for i in items})
    keys = ("key", "name", "branches") + (("lines", "differs") if edit else ())
    return {"dishes": [{k: d[k] for k in keys} for d in found],
            "ingredients": items, "property_id": str(kitchens[0]["id"]) if kitchens else ""}


def save_recipe(db, org_id: str, user: dict, body: dict) -> dict:
    """{dish, lines:[{product_id, quantity, unit}], nothing, edit}. Goes on the dish of that name at every kitchen branch without
    one; with edit, at every kitchen branch."""
    row = _need(db, org_id, user)
    key = str(body.get("dish") or "").strip().lower()
    found = next((d for d in dishes(db, org_id, row, _kitchens(db, org_id, _mine(db, org_id, user)), bool(body.get("edit")))
                  if d["key"] == key), None)
    if not found:
        raise hosp._missing("Dish")
    if body.get("nothing"):
        _keep(db, org_id, row, NO_STOCK, set((row.get("result") or {}).get(NO_STOCK) or []) | {key})
        if body.get("edit"):
            for item_id in found["ids"]:
                menu.update_item(db, org_id, item_id, {"recipe": []})
        return {"saved": 0}
    lines = [l for l in (body.get("lines") or []) if isinstance(l, dict) and l.get("product_id")]
    if not lines:
        raise hosp._bad("Add at least one ingredient.", "lines")
    for item_id in found["ids"]:
        menu.update_item(db, org_id, item_id, {"recipe": lines})
    skipped = set((row.get("result") or {}).get(NO_STOCK) or [])
    if key in skipped:
        _keep(db, org_id, row, NO_STOCK, skipped - {key})
    return {"saved": len(found["ids"])}


def add_ingredient(db, org_id: str, user: dict, body: dict) -> dict:
    """An ingredient that was not on the uploaded list. No quantity: it is counted on the Stock screen."""
    _need(db, org_id, user)
    kitchens = _kitchens(db, org_id, _mine(db, org_id, user))
    if not kitchens:
        raise hosp._bad("This hotel has no kitchen.", "name")
    made = hs.create_item(db, org_id, user.get("id"), kitchens[0]["id"], {"name": body.get("name"), "kind": "ingredient", "unit": body.get("unit") or "pcs"})
    return {"product_id": made["product_id"], "name": made["label"], "unit": made["unit"], "on_hand": 0}
