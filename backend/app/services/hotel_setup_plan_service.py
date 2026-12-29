"""
app/services/hotel_setup_plan_service.py
----------------------------------------
HOTEL-SETUP-PLAN-1: one saved setup plan per hotel. The owner fills it on the review screen, then creates everything at once.

Rules: the plan writes nothing by itself; the create step only calls the same services the screens use, only ADDS what is
missing (an existing record is left as it is, so pressing Create again makes nothing twice), never fills in a price, never
records a stock quantity, and staff set their own passwords.

HOTEL-SETUP-PLAN-3: up to 10 branches (each with its rooms, rules, times and bank account), a shared or own main store,
the branch each person works at, the plan's room limit checked for all branches before anything is made, and one reminder
email for a draft left unfinished.

HOTEL-SELL-POINTS-1: "Where you sell" (each branch's sales points: who keeps stock where and who sells) and the prices
that differ at a point. Both are optional. Creating them uses the Sales points and menu services the screens use.

HOTEL-SETUP-EXCEL-1: a selling price for drinks and shop items in the stock list, and "Update my hotel": while a created
hotel still waits for approval, the owner is shown what differs from the hotel and can apply exactly that.
"""
from __future__ import annotations

import logging
import re
from decimal import Decimal
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import httpx

from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

TABLE = "hotel_setup_plans"
MAX_MENU, MAX_STOCK, MAX_STAFF = 300, 300, 30
MAX_PRICE = 1_000_000_000
STALE = timedelta(minutes=5)
MAX_BRANCHES = 10
MAX_POINTS, MAX_PLACE_PRICES = 10, 3000
# places a branch already has for another job: a sales point of this name gets its own "... drinks" place
RESERVED_PLACES = ("main store", "linen room", "kitchen", "mini-bars")
SELLER_JOBS = ("Front desk", "Cashier", "Waiter", "Kitchen")     # the jobs Sales points can be limited to
REMIND_AFTER = timedelta(days=2)
ACCT_NO = re.compile(r"^\d{6,20}$")
TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
UPGRADE_EMAIL = "info@opsra.com.ng"
OUTLETS = ("restaurant", "bar", "room_service")
KINDS = ("ingredient", "drink", "shop", "consumable")
UNITS = ("pcs", "g", "ml")
EMAIL_RX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# The hotel jobs of the role builder (frontend RoleBuilder.jsx HOTEL_ROLES): name -> (template, permissions).
JOBS = {
    "Front desk": ("customer_success", ("front_desk",)),
    "Cashier": ("support_agent", ("pos_cashier",)),
    "Waiter": ("support_agent", ("order_taker",)),
    "Kitchen": ("support_agent", ("kitchen",)),
    "Guest services": ("support_agent", ("guest_services",)),
    "Cleaner": ("support_agent", ("housekeeping",)),
    "Housekeeping supervisor": ("support_agent", ("hk_supervisor", "housekeeping")),
    "Storekeeper": ("support_agent", ("storekeeper",)),
}

SECTIONS = (("hotel", "Hotel and branches"), ("rooms", "Rooms"), ("prices", "Prices and deposits"), ("rules", "Rules"),
            ("points", "Where you sell"), ("menu", "Menu"), ("place_prices", "Prices at each place"), ("stock", "Stock"), ("staff", "Staff"))


# ───────────────────────────── cleaning (what may be stored) ─────────────────────────────

def _s(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def _n(value: Any, hi: int) -> Optional[int]:
    """A whole number from 0 to hi, or None. None stays None: nothing is ever filled in for the owner."""
    if value in (None, "") or isinstance(value, bool):
        return None
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None
    return n if 0 <= n <= hi else None


def _rows_in(value: Any, limit: int, field: str) -> list:
    if value in (None, ""):
        return []
    if not isinstance(value, list) or any(not isinstance(v, dict) for v in value):
        raise hosp._bad("This section could not be read.", field)
    if len(value) > limit:
        raise hosp._bad(f"You can list up to {limit} here.", field)
    return value


def clean_hotel(value: Any) -> dict:
    v = value if isinstance(value, dict) else {}
    return {"name": _s(v.get("name"), 120), "kind": "shortlet" if v.get("kind") == "shortlet" else "hotel"}


def _ref(row: dict) -> dict:
    """SETUP-REOPEN-1: a line read from the live hotel keeps which record it is."""
    return {"ref": _s(row.get("ref"), 40)} if row.get("ref") else {}


def clean_room_types(value: Any) -> list:
    return [{**_ref(t), "name": _s(t.get("name"), 80), "count": _n(t.get("count"), 500), "prefix": _s(t.get("prefix"), 10),
             "start": _n(t.get("start"), 99999), "floor": _s(t.get("floor"), 20), "max_guests": _n(t.get("max_guests"), 50),
             "price_kobo": _n(t.get("price_kobo"), MAX_PRICE), "deposit_kobo": _n(t.get("deposit_kobo"), MAX_PRICE)}
            for t in _rows_in(value, hosp.MAX_TYPES, "room_types")]


def _pct(value: Any) -> Optional[float]:
    """0 to 100, or None when the owner has not answered."""
    if value in (None, "") or isinstance(value, bool):
        return None
    try:
        n = round(float(value), 2)
    except (TypeError, ValueError):
        return None
    return n if 0 <= n <= 100 else None


def _time(value: Any, default: str) -> str:
    text = str(value or "")[:5]
    return text if TIME.match(text) else default


def clean_points(value: Any) -> list:
    """The places of one branch where guests pay. A line with no name is not a place; the same name twice is one place."""
    out, seen = [], set()
    for p in _rows_in(value, MAX_POINTS, "points"):
        name = _s(p.get("name"), 40)
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())
        staff = p.get("staff") if isinstance(p.get("staff"), list) else []
        out.append({**_ref(p), "name": name, "stock": "own" if p.get("stock") == "own" else "main",
                    "staff_mode": "chosen" if p.get("staff_mode") == "chosen" else "all",
                    "staff": list(dict.fromkeys(e for e in (_s(x, 255).lower() for x in staff[:MAX_STAFF]) if e))})
    return out


def _stock_point(points: list, wanted: Any) -> str:
    """The point whose stock is the branch's own drinks place. It never counts as having a separate one."""
    name = _s(wanted, 40).lower()
    hit = next((p for p in points if p["name"].lower() == name), points[0] if points else None)
    if not hit:
        return ""
    hit["stock"] = "main"
    return hit["name"]


def clean_place_prices(value: Any) -> list:
    out, seen = [], set()
    for r in _rows_in(value, MAX_PLACE_PRICES, "place_prices"):
        row = {"branch": _s(r.get("branch"), 12), "point": _s(r.get("point"), 40), "item": _s(r.get("item"), 80),
               "price_kobo": _n(r.get("price_kobo"), MAX_PRICE), "not_sold": bool(r.get("not_sold"))}
        key = (row["branch"], row["point"].lower(), row["item"].lower())
        if row["not_sold"]:
            row["price_kobo"] = None
        if key in seen or not (row["point"] and row["item"]) or not (row["price_kobo"] or row["not_sold"]):
            continue          # an empty box means the normal price: nothing to keep
        seen.add(key)
        out.append(row)
    return out


PART_TYPES = ("", "percent", "fixed", "first_night")
REFUNDS = ("full_before_cutoff", "deposit_kept", "no_refund")


def clean_house_rules(b: dict) -> dict:
    """HOTEL-SETUP-GAPS-1: the hotel settings set-up now asks about. A list saved before has the standard answers."""
    part = b.get("part_type") if b.get("part_type") in PART_TYPES else ""
    hours = _n(b.get("cancel_hours"), 720)
    return {"charges": bool(b.get("charges")), "vat_pct": _pct(b.get("vat_pct")), "service_pct": _pct(b.get("service_pct")),
            "charges_inclusive": bool(b.get("charges_inclusive")),
            "short_stay": bool(b.get("short_stay")), "ss_hours": max(1, _n(b.get("ss_hours"), 23) or 2),
            "ss_price_kobo": _n(b.get("ss_price_kobo"), MAX_PRICE), "ss_extra_kobo": _n(b.get("ss_extra_kobo"), MAX_PRICE),
            "ss_caution_kobo": _n(b.get("ss_caution_kobo"), MAX_PRICE),
            "part_type": part, "part_pct": _n(b.get("part_pct"), 100), "part_kobo": _n(b.get("part_kobo"), MAX_PRICE),
            "cancel_hours": 24 if hours is None else hours,
            "refund_rule": b.get("refund_rule") if b.get("refund_rule") in REFUNDS else REFUNDS[0],
            "kitchen_screen": b.get("kitchen_screen") is not False,
            "guest_id": b.get("guest_id") if b.get("guest_id") in ("number", "photo") else "",
            "stayover_days": _n(b.get("stayover_days"), 7) or 0}


def clean_branches(value: Any) -> list:
    rows = _rows_in(value, MAX_BRANCHES, "branches") or [{}]
    out, used = [], set()
    for b in rows:
        key = _s(b.get("id"), 12)
        n = 1
        while not key or key in used:
            key, n = f"b{n}", n + 1
        used.add(key)
        # property_id: the branch already made from this line, so a new name never makes it a second time
        points = clean_points(b.get("points"))
        out.append({"points": points, "stock_point": _stock_point(points, b.get("stock_point")), "id": key, "property_id": _s(b.get("property_id"), 40), "name": _s(b.get("name"), 120), "city": _s(b.get("city"), 80), "phone": _s(b.get("phone"), 30),
                    "address": _s(b.get("address"), 300), "kitchen": bool(b.get("kitchen")), "bar": bool(b.get("bar")),
                    "minibars": bool(b.get("minibars")), "check_in_time": _time(b.get("check_in_time"), "14:00"),
                    "check_out_time": _time(b.get("check_out_time"), "12:00"), "bank_name": _s(b.get("bank_name"), 100),
                    "account_number": re.sub(r"\s+", "", str(b.get("account_number") or ""))[:20],
                    "account_name": _s(b.get("account_name"), 200), "discount_limit_pct": _pct(b.get("discount_limit_pct")),
                    "require_clean": b.get("require_clean") is not False, "inspect": b.get("inspect") is not False,
                    **clean_house_rules(b),
                    "room_types": clean_room_types(b.get("room_types"))})
    return out


def clean_menu(value: Any) -> list:
    return [{**_ref(m), "name": _s(m.get("name"), 80), "category": _s(m.get("category"), 40),
             "outlet": m.get("outlet") if m.get("outlet") in OUTLETS else "restaurant",
             "price_kobo": _n(m.get("price_kobo"), MAX_PRICE)} for m in _rows_in(value, MAX_MENU, "menu")]


_QTY = re.compile(r"^(\d{1,3}(,\d{3})+|\d{1,9})(\.\d{1,3})?$")
QTY_UNIT = {"pcs": "pcs", "g": "kg", "ml": "L"}      # the unit a quantity is typed in


def clean_stock(value: Any) -> list:
    out = []
    for i in _rows_in(value, MAX_STOCK, "stock"):
        unit = i.get("unit") if i.get("unit") in UNITS else "pcs"
        row = {**_ref(i), "name": _s(i.get("name"), 80), "kind": i.get("kind") if i.get("kind") in KINDS else "", "unit": unit}
        # HOTEL-OPENING-STOCK-1: how much they have. Only kept here; it is recorded after approval, once confirmed
        qty = str(i.get("qty") or "").strip()
        if _QTY.match(qty) and qty.strip("0.,"):
            amount = Decimal(qty.replace(",", ""))
            if i.get("qty_unit") in ("g", "ml"):              # always kept as pieces, kg or litres
                amount /= 1000
            row["qty"] = format(amount.normalize(), "f")
            row["qty_unit"] = QTY_UNIT[unit]
        sell = _n(i.get("sell_price_kobo"), MAX_PRICE)
        if sell and row["kind"] in ("drink", "shop", ""):
            row["sell_price_kobo"] = sell
        out.append(row)
    return out


def clean_staff(value: Any) -> list:
    return [{**_ref(p), "name": _s(p.get("name"), 80), "email": _s(p.get("email"), 255).lower(),
             "job": p.get("job") if p.get("job") in JOBS else _s(p.get("job"), 60) if p.get("ref") else "", "branch": _s(p.get("branch"), 12)} for p in _rows_in(value, MAX_STAFF, "staff")]


CLEANERS = {"hotel": clean_hotel, "main_store": lambda v: "shared" if v == "shared" else "own", "branches": clean_branches,
            "menu": clean_menu, "place_prices": clean_place_prices, "stock": clean_stock, "staff": clean_staff}


def clean_plan(plan: Any) -> dict:
    p = dict(plan) if isinstance(plan, dict) else {}
    if p.get("branches") is None:        # a draft saved before branches: one branch, named after the hotel
        old = p.get("hotel") if isinstance(p.get("hotel"), dict) else {}
        p["branches"] = [{**{k: old.get(k) for k in ("city", "phone", "address", "kitchen", "bar", "minibars")},
                          "name": "", "room_types": p.get("room_types")}]
    out = {key: fn(p.get(key)) for key, fn in CLEANERS.items()}
    ids = {b["id"] for b in out["branches"]}
    for person in out["staff"]:
        if person["branch"] not in ids:
            person["branch"] = ""        # "" = every branch
    # someone taken off Staff, or a price for a place or item that is gone, is not kept
    works_at = {p["email"]: p["branch"] for p in out["staff"] if p["email"]}
    for b in out["branches"]:
        for point in b["points"]:
            point["staff"] = [e for e in point["staff"] if e in works_at and works_at[e] in ("", b["id"])]
    places = {(b["id"], p["name"].lower()) for b in out["branches"] for p in b["points"]}
    items = {m["name"].lower() for m in out["menu"] if m["name"]}
    items |= {s["name"].lower() for s in out["stock"] if s["name"] and s.get("sell_price_kobo")}
    out["place_prices"] = [r for r in out["place_prices"] if (r["branch"], r["point"].lower()) in places and r["item"].lower() in items]
    return out


def branch_name(plan: dict, i: int) -> str:
    """A hotel with one branch needs no branch name of its own."""
    own = plan["branches"][i]["name"]
    return own or (plan["hotel"]["name"] if len(plan["branches"]) == 1 else "")


# ───────────────────────────── what is still missing ─────────────────────────────

def _twice(rows: list, key: str) -> list:
    seen, out = set(), []
    for i, r in enumerate(rows):
        v = str(r.get(key) or "").lower()
        if v and v in seen:
            out.append(i)
        seen.add(v)
    return out


def check(plan: dict) -> dict:
    """{sections:[{key,title,count,missing,problems:[{branch,index,text}],status}], can_create}. The only place these rules live."""
    hotel, branches = plan["hotel"], plan["branches"]
    many = len(branches) > 1
    found: dict = {k: [] for k, _ in SECTIONS}

    def need(section: str, index: int, text: str, branch: str = "") -> None:
        found[section].append({"branch": branch, "index": index, "text": text})

    if not hotel["name"]:
        need("hotel", 0, "Add your hotel's name.")
    named = [branch_name(plan, i).lower() for i in range(len(branches))]
    for i, b in enumerate(branches):
        name = branch_name(plan, i)
        title = name or f"Branch {i + 1}"
        at = f"{title}: " if many else ""
        if many and not name:
            need("hotel", i, f"Branch {i + 1} needs a name.", b["id"])
        elif name and named.index(name.lower()) != i:
            need("hotel", i, f"{name} is listed twice.", b["id"])
        if b["bank_name"] or b["account_number"] or b["account_name"]:
            if not b["bank_name"]:
                need("hotel", i, f"{at}add the bank's name.", b["id"])
            if not ACCT_NO.match(b["account_number"]):
                need("hotel", i, f"{at}the account number must be 6 to 20 digits.", b["id"])
        types = b["room_types"]
        if not types:
            need("rooms", 0, f"{at}add at least one room type.", b["id"])
            need("prices", 0, f"{at}prices are added for each room type.", b["id"])
        for n, t in enumerate(types):
            label = at + (t["name"] or f"Room type {n + 1}")
            if not t["name"]:
                need("rooms", n, f"{label} needs a name.", b["id"])
            if not t["count"]:
                need("rooms", n, f"{label}: how many rooms?", b["id"])
            if not t["price_kobo"]:
                need("prices", n, f"{label} needs a price per night.", b["id"])
        for n in _twice(types, "name"):
            need("rooms", n, f"{at}{types[n]['name']} is listed twice.", b["id"])
        if b["discount_limit_pct"] is None:
            need("rules", i, f"{at}enter the front desk discount limit (0 for none).", b["id"])
        if b["charges"] and not (b["vat_pct"] or b["service_pct"]):
            need("rules", i, f"{at}enter the VAT or service charge, or choose No.", b["id"])
        if b["short_stay"] and not b["ss_price_kobo"]:
            need("rules", i, f"{at}enter the short stay price, or choose No.", b["id"])
        if b["part_type"] == "percent" and not b["part_pct"]:
            need("rules", i, f"{at}enter the part payment percentage.", b["id"])
        if b["part_type"] == "fixed" and not b["part_kobo"]:
            need("rules", i, f"{at}enter the part payment amount.", b["id"])
        for n, point in enumerate(b["points"]):
            if point["staff_mode"] == "chosen" and not point["staff"]:
                need("points", n, f"{at}{point['name']}: choose who sells there, or let all staff sell.", b["id"])
    for i, m in enumerate(plan["menu"]):
        if not m["name"]:
            need("menu", i, f"Menu line {i + 1} needs a name.")
        elif not m["price_kobo"]:
            need("menu", i, f"{m['name']} needs a price.")
    for i in _twice(plan["menu"], "name"):
        need("menu", i, f"{plan['menu'][i]['name']} is listed twice.")
    for i, s in enumerate(plan["stock"]):
        if not s["name"]:
            need("stock", i, f"Stock line {i + 1} needs a name.")
        elif not s["kind"]:
            need("stock", i, f"{s['name']}: choose what kind of item it is.")
    for i in _twice(plan["stock"], "name"):
        need("stock", i, f"{plan['stock'][i]['name']} is listed twice.")
    for i, p in enumerate(plan["staff"]):
        label = p["name"] or f"Staff line {i + 1}"
        if not p["name"]:
            need("staff", i, f"{label} needs a name.")
        if not EMAIL_RX.match(p["email"]):
            need("staff", i, f"{label} needs an email address.")
        if not p["job"]:
            need("staff", i, f"{label}: choose a job.")
    for i in _twice(plan["staff"], "email"):
        need("staff", i, f"{plan['staff'][i]['email']} is listed twice.")

    room_types = sum(len(b["room_types"]) for b in branches)
    rooms = sum(t["count"] or 0 for b in branches for t in b["room_types"])
    counts = {"hotel": 1 if hotel["name"] else 0, "rooms": rooms, "prices": room_types, "rules": len(branches),
              "points": sum(len(b["points"]) for b in branches), "place_prices": len(plan["place_prices"]),
              "menu": len(plan["menu"]), "stock": len(plan["stock"]), "staff": len(plan["staff"])}
    sections = []
    for key, title in SECTIONS:
        problems = found[key]
        status = "missing" if problems else ("ready" if counts[key] else "empty")
        sections.append({"key": key, "title": title, "count": counts[key], "missing": len(problems), "problems": problems, "status": status})
    return {"sections": sections, "can_create": not any(s["missing"] for s in sections), "room_limit": None,
            "totals": {"branches": len(branches) if hotel["name"] else 0, "room_types": room_types, "rooms": rooms,
                       "points": counts["points"], "menu": counts["menu"], "stock": counts["stock"], "staff": counts["staff"]}}


# ───────────────────────────── the plan's room limit ─────────────────────────────

def _find_property(db, org_id: str, name: str) -> Optional[dict]:
    return next((p for p in hosp.list_properties(db, org_id, include_inactive=True)
                 if str(p["name"]).lower() == name.lower()), None)


def _branch_property(db, org_id: str, plan: dict, i: int) -> Optional[dict]:
    """The existing branch for a line: the one it was made as, else the one with its name. Only ever this hotel's own."""
    made_as = plan["branches"][i].get("property_id")
    if made_as:
        for p in hosp.list_properties(db, org_id, include_inactive=True):
            if str(p["id"]) == made_as:
                return p
    return _find_property(db, org_id, branch_name(plan, i))


def _rooms_to_add(db, org_id: str, plan: dict) -> int:
    """Rooms Create would make, over all branches: a type that already has its rooms adds none."""
    total = 0
    for i, b in enumerate(plan["branches"]):
        prop = _branch_property(db, org_id, plan, i)
        have: dict = {}
        if prop:
            names = {str(t["id"]): str(t["name"]).lower() for t in hosp.list_unit_types(db, org_id, prop["id"])}
            for u in rs._rows(db.table("units").select("unit_type_id").eq("org_id", org_id).eq("property_id", prop["id"]).execute()):
                key = names.get(str(u.get("unit_type_id")))
                have[key] = have.get(key, 0) + 1
        total += sum(t["count"] or 0 for t in b["room_types"] if have.get(t["name"].lower(), 0) < (t["count"] or 0))
    return total


def room_limit(db, org_id: str, plan: dict) -> Optional[dict]:
    """{limit, listed, rooms} when the plan's rooms don't fit what the hotel pays for, else None."""
    from app.services import hotel_plan_service as hotel_plan
    try:
        st = hotel_plan.state(db, org_id)
        if not st or st["mode"] != "live":
            return None
        limit = int(st["caps"].get("rooms") or 0)
        adding = _rooms_to_add(db, org_id, plan)
        if limit <= 0 or not adding:
            return None
        have = sum(1 for u in rs._rows(db.table("units").select("id, is_active").eq("org_id", org_id).limit(5000).execute())
                   if u.get("is_active") is not False)
        if have + adding <= limit:
            return None
        per = [{"name": branch_name(plan, i) or f"Branch {i + 1}", "rooms": sum(t["count"] or 0 for t in b["room_types"])}
               for i, b in enumerate(plan["branches"])]
        return {"limit": limit, "listed": have + adding, "branches": per, "email": UPGRADE_EMAIL}
    except Exception:
        logger.warning("setup plan: room limit not read org=%s", org_id, exc_info=True)
        return None          # the create step still asks the plan before it makes a room


# ───────────────────────────── the saved plan ─────────────────────────────

def _row(db, org_id: str) -> Optional[dict]:
    rows = rs._rows(db.table(TABLE).select("*").eq("org_id", org_id).limit(1).execute())
    return rows[0] if rows else None


def _first_draft(db, org_id: str) -> dict:
    """Start from what is already known: existing branches, else the set-up wizard's answers, else the business itself."""
    props = hosp.list_properties(db, org_id)
    if props:
        branches = []
        for p in props[:MAX_BRANCHES]:
            st = hosp.get_settings(db, org_id, p["id"])
            branches.append({**{k: p.get(k) for k in ("name", "address", "city", "phone")}, "property_id": str(p["id"]),
                             "discount_limit_pct": st.get("staff_discount_limit_pct"),
                             "check_in_time": st.get("check_in_time"), "check_out_time": st.get("check_out_time"),
                             "require_clean": st.get("hk_block_checkin") is not False,
                             "inspect": st.get("hk_requires_inspection") is not False})
        hotel = {"name": props[0].get("name"), "kind": props[0].get("kind")}
        rows = rs._rows(db.table("organisations").select("name").eq("id", org_id).limit(1).execute())
        if len(props) > 1 and rows and rows[0].get("name"):
            hotel["name"] = rows[0]["name"]
        return clean_plan({"hotel": hotel, "branches": branches})
    old = dict((hosp.get_onboarding(db, org_id)["answers"].get("property")) or {})
    if not old.get("name"):
        rows = rs._rows(db.table("organisations").select("name").eq("id", org_id).limit(1).execute())
        old["name"] = (rows[0] if rows else {}).get("name")
    return clean_plan({"hotel": old})


def get_plan(db, org_id: str) -> dict:
    row = _row(db, org_id)
    plan = clean_plan(row["plan"]) if row and row.get("plan") else _first_draft(db, org_id)
    for i, b in enumerate(plan["branches"]):
        if not b["property_id"]:
            made = _find_property(db, org_id, branch_name(plan, i))
            b["property_id"] = str(made["id"]) if made else ""
    found = check(plan)
    found["room_limit"] = room_limit(db, org_id, plan)
    if found["room_limit"]:
        found["can_create"] = False
    return {"plan": plan, "check": found, "result": (row or {}).get("result"), "jobs": list(JOBS)}


def _store(db, org_id: str, values: dict) -> None:
    if _row(db, org_id):
        db.table(TABLE).update(values).eq("org_id", org_id).execute()
    else:
        db.table(TABLE).insert({"org_id": org_id, **values}).execute()


def save_plan(db, org_id: str, user_id: str, changes: dict) -> dict:
    """Saves the sections sent; the others stay as they are."""
    plan = get_plan(db, org_id)["plan"]
    for key, value in (changes or {}).items():
        if key not in CLEANERS:
            raise hosp._bad("This section could not be read.", key)
        plan[key] = CLEANERS[key](value)
    _store(db, org_id, {"plan": plan, "updated_by": user_id, "updated_at": rs._now()})
    return get_plan(db, org_id)


# ───────────────────────────── create ─────────────────────────────

class _Report:
    def __init__(self):
        self.created: dict = {}
        self.existing: list = []
        self.failed: list = []
        self.notes: list = []

    def made(self, what: str, n: int = 1) -> None:
        if n:
            self.created[what] = self.created.get(what, 0) + n

    def data(self) -> dict:
        return {"created": self.created, "created_total": sum(self.created.values()), "existing": self.existing,
                "failed": self.failed, "notes": self.notes, "at": rs._now()}


def _message(exc: Exception) -> str:
    detail = getattr(exc, "detail", None)
    if isinstance(detail, dict) and detail.get("message"):
        return str(detail["message"])
    if type(exc).__name__ in ("HospError", "StockError"):
        return str(getattr(exc, "message", None) or exc)
    return "Something went wrong. Press Create again."


def _claim(db, org_id: str) -> None:
    """One create at a time, so a double press can't make anything twice."""
    now = datetime.now(timezone.utc)
    hit = rs._rows(db.table(TABLE).update({"applying": True, "applying_at": now.isoformat()})
                   .eq("org_id", org_id).eq("applying", False).execute())
    if hit:
        return
    row = _row(db, org_id) or {}
    try:
        since = datetime.fromisoformat(str(row.get("applying_at")).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        since = None
    if since and now - since < STALE:
        raise hosp.HospError("ALREADY_CREATING", "Your hotel is being created. Wait a moment, then look again.", 409)
    db.table(TABLE).update({"applying": True, "applying_at": now.isoformat()}).eq("org_id", org_id).execute()


def _room_answers(db, org_id: str, name: str, types: list, report: _Report) -> list:
    """The wizard's room_types. Start numbers are fixed here, and a type that already has its rooms is asked for none,
    so a second run can't add rooms (even if the owner has renamed some since)."""
    prop = _find_property(db, org_id, name)
    have_types = {str(t["name"]).lower(): t for t in hosp.list_unit_types(db, org_id, prop["id"])} if prop else {}
    units = rs._rows(db.table("units").select("unit_type_id").eq("org_id", org_id).eq("property_id", prop["id"]).execute()) if prop else []
    next_no: dict = {}
    out = []
    for t in types:
        key = t["prefix"].lower()
        start = max(t["start"] if t["start"] is not None else 1, next_no.get(key, 0))
        next_no[key] = start + t["count"]
        old = have_types.get(t["name"].lower())
        have = sum(1 for u in units if old and str(u.get("unit_type_id")) == str(old["id"]))
        count = t["count"] if have < t["count"] else 0
        if old:
            report.existing.append(f"Room type {t['name']}")
        out.append({"name": t["name"], "max_guests": t["max_guests"] or 2, "base_rate_kobo": t["price_kobo"],
                    "count": count, "start": start, "prefix": t["prefix"], "floor": t["floor"] or None})
    return out


def _has(plan: dict, branch: dict) -> tuple:
    """(kitchen, bar) for a branch. What the owner ticked; if no branch ticked one that the lists need, every branch gets it."""
    kinds = {s["kind"] for s in plan["stock"]}
    outlets = {m["outlet"] for m in plan["menu"]}
    any_kitchen = any(b["kitchen"] for b in plan["branches"])
    any_bar = any(b["bar"] for b in plan["branches"])
    kitchen = branch["kitchen"] or (not any_kitchen and ("ingredient" in kinds or "restaurant" in outlets))
    bar = bool(branch["points"]) or branch["bar"] or (not any_bar and (bool(kinds & {"drink", "shop"}) or "bar" in outlets))
    return kitchen, bar


def _bar_place(branch: dict) -> str:
    """What the branch's drinks place is called: the point that keeps them, so counting says "Front desk", not "Bar"."""
    name = branch["stock_point"]
    return f"{name} drinks" if name.lower() in RESERVED_PLACES else name


def _make_branch(db, org_id: str, plan: dict, i: int, report: _Report) -> str:
    """One branch with its room types, rooms and stock places, through the set-up wizard's own service."""
    branch, name = plan["branches"][i], branch_name(plan, i)
    existing = _branch_property(db, org_id, plan, i)
    if existing and str(existing["name"]).lower() != name.lower():
        report.notes.append(f"{existing['name']} is already set up and keeps its name. To rename it, use the hotel settings.")
        name = str(existing["name"])
    had = len(hosp.list_unit_types(db, org_id, existing["id"])) if existing else 0
    kitchen, bar = _has(plan, branch)
    floors = list(dict.fromkeys(t["floor"] for t in branch["room_types"] if t["floor"]))
    answers = {
        "property": {"name": name, "kind": plan["hotel"]["kind"], **{k: branch[k] for k in ("address", "city", "phone")}, "floors": floors},
        "room_types": _room_answers(db, org_id, name, branch["room_types"], report),
        "has_kitchen": kitchen, "has_bar": bar, "has_minibars": branch["minibars"], "settings": {},
        "stock_source": plan["main_store"] if len(plan["branches"]) > 1 else "own",
        "bar_place_name": _bar_place(branch),     # "" = the usual "Bar"
    }
    hosp.save_onboarding(db, org_id, 1, answers)
    done = hosp.apply_onboarding(db, org_id)
    pid = str(done["property_id"])
    if existing:
        report.existing.append(f"Branch {name}")
    else:
        report.made("Branches")
    report.made("Room types", len(hosp.list_unit_types(db, org_id, pid)) - had)
    report.made("Rooms", done["units_created"])
    return pid


def _rules_patch(cur: dict, branch: dict) -> dict:
    """The times and rules still at the standard value that the list sets differently."""
    patch: dict = {}
    for key, standard in (("check_in_time", "14:00"), ("check_out_time", "12:00")):
        if str(cur.get(key) or standard)[:5] == standard and branch[key] != standard:
            patch[key] = branch[key]
    if branch["discount_limit_pct"] and not float(cur.get("staff_discount_limit_pct") or 0):
        patch["staff_discount_limit_pct"] = branch["discount_limit_pct"]
    for key, field in (("hk_block_checkin", "require_clean"), ("hk_requires_inspection", "inspect"), ("kitchen_screen", "kitchen_screen")):
        if not branch[field] and cur.get(key) is not False:
            patch[key] = False
    lines = [{"name": name, "percent": branch[field], "applies_to": "all", "inclusive": branch["charges_inclusive"]}
             for name, field in (("VAT", "vat_pct"), ("Service charge", "service_pct")) if branch["charges"] and branch[field]]
    if lines and not cur.get("charge_lines"):
        patch["charge_lines"] = lines
    part = branch["part_type"]
    if part and not cur.get("deposit_required"):
        amount = branch["part_pct"] if part == "percent" else branch["part_kobo"] if part == "fixed" else 0
        if part == "first_night" or amount:
            patch.update(deposit_required=True, deposit_type=part, deposit_value=amount or 0)
    hours = cur.get("cancel_cutoff_hours")
    if (hours is None or int(hours) == 24) and branch["cancel_hours"] != 24:
        patch["cancel_cutoff_hours"] = branch["cancel_hours"]
    if str(cur.get("refund_rule") or REFUNDS[0]) == REFUNDS[0] and branch["refund_rule"] != REFUNDS[0]:
        patch["refund_rule"] = branch["refund_rule"]
    if branch["guest_id"] and not cur.get("id_details_enabled"):
        patch["id_details_enabled"] = True
        if branch["guest_id"] == "photo":
            patch["id_photo_enabled"] = True
    if branch["stayover_days"] and not cur.get("stayover_enabled"):
        patch.update(stayover_enabled=True, stayover_every_days=branch["stayover_days"])
    return patch


def _make_rules(db, org_id: str, pid: str, branch: dict, at: str, report: _Report) -> None:
    """Times and rules go in only where the branch still has the standard value, so later changes are never undone."""
    try:
        patch = _rules_patch(hosp.get_settings(db, org_id, pid), branch)
        if patch:
            hosp.update_settings(db, org_id, pid, patch)
    except Exception as exc:
        logger.warning("setup plan: rules failed org=%s", org_id, exc_info=True)
        report.failed.append({"item": f"{at}rules and times", "why": _message(exc)})


def _make_bank(db, org_id: str, user_id: str, pid: str, branch: dict, at: str, report: _Report) -> None:
    if not (branch["bank_name"] and branch["account_number"]):
        return
    from app.services import folio_service as folio
    try:
        if any(str(a.get("account_number")) == branch["account_number"] for a in folio.list_accounts(db, org_id, pid)):
            report.existing.append(f"{at}bank account")
            return
        folio.create_account(db, org_id, user_id, pid, {"kind": "bank", "bank_name": branch["bank_name"],
                                                       "account_number": branch["account_number"], "account_name": branch["account_name"]})
        report.made("Bank accounts")
    except Exception as exc:
        logger.warning("setup plan: bank account failed org=%s", org_id, exc_info=True)
        report.failed.append({"item": f"{at}bank account", "why": _message(exc)})


def _make_short_stay(db, org_id: str, pid: str, branch: dict, at: str, report: _Report) -> None:
    """One fixed-hours short stay plan, the same price for every room type. A branch that has a plan is left alone."""
    if not (branch["short_stay"] and branch["ss_price_kobo"]):
        return
    from app.services import short_stay_service as short
    try:
        if short._plans(db, org_id, pid):
            report.existing.append(f"{at}short stay prices (already set)")
            return
        hours = branch["ss_hours"]
        plan = short.create_plan(db, org_id, pid, {"name": f"{hours} hour{'' if hours == 1 else 's'}", "mode": "fixed", "hours": hours})
        short.set_prices(db, org_id, plan["id"], [{"unit_type_id": str(t["id"]), "price_kobo": branch["ss_price_kobo"]}
                                                  for t in hosp.list_unit_types(db, org_id, pid)])
        short.save_settings(db, org_id, pid, {"short_stay_enabled": True, "ss_extra_hour_kobo": branch["ss_extra_kobo"] or 0})
        report.made("Short stay prices")
    except Exception as exc:
        logger.warning("setup plan: short stay failed org=%s", org_id, exc_info=True)
        report.failed.append({"item": f"{at}short stay prices", "why": _message(exc)})


def _make_deposits(db, org_id: str, user: dict, pid: str, types: list, at: str, report: _Report, hours_kobo: int = 0) -> None:
    wanted = {t["name"].lower(): t["deposit_kobo"] for t in types if t["deposit_kobo"]}
    if not wanted and not hours_kobo:
        return
    from app.services import branch_access, hospitality_caution_service as caution
    if not branch_access.is_owner(user):
        report.failed.append({"item": f"{at}caution deposits", "why": "Only the owner can set caution deposits."})
        return
    try:
        if caution.rules(db, org_id, pid).get("enabled"):
            report.existing.append(f"{at}caution deposits (already set)")
            return
        by_type = {str(t["id"]): {"night_kobo": wanted.get(str(t["name"]).lower(), 0), "hours_kobo": hours_kobo}
                   for t in hosp.list_unit_types(db, org_id, pid) if hours_kobo or str(t["name"]).lower() in wanted}
        caution.save_rules(db, org_id, pid, {"enabled": True, "mode": "by_type", "by_type": by_type})
        report.made("Caution deposits", len(by_type))
    except Exception as exc:
        logger.warning("setup plan: deposits failed org=%s", org_id, exc_info=True)
        report.failed.append({"item": f"{at}caution deposits", "why": _message(exc)})


def _menu_wanted(plan: dict, branch: dict) -> list:
    """What this branch's menu should hold: the menu list, less what it has no kitchen or bar for, then the drinks and shop
    items that have a selling price in the stock list and are not on the menu list already."""
    kitchen, bar = _has(plan, branch)
    room = {"restaurant": kitchen, "bar": bar, "room_service": kitchen or bar or len(plan["branches"]) == 1}
    out = [{"name": m["name"], "category": m["category"], "outlet": m["outlet"], "price_kobo": m["price_kobo"]}
           for m in plan["menu"] if room[m["outlet"]]]
    listed = {m["name"].lower() for m in plan["menu"]}
    if bar:
        out += [{"name": s["name"], "category": "", "outlet": "bar", "price_kobo": s["sell_price_kobo"], "needs_prep": False}
                for s in plan["stock"] if s.get("sell_price_kobo") and s["kind"] in ("drink", "shop") and s["name"].lower() not in listed]
    return out


def _make_menu(db, org_id: str, pid: str, plan: dict, branch: dict, at: str, report: _Report) -> None:
    """The same menu at every branch, less what a branch has no kitchen or bar for."""
    from app.services import restaurant_service as menu
    have = {str(r.get("name") or "").lower() for r in
            rs._rows(db.table("menu_items").select("name").eq("org_id", org_id).eq("property_id", pid).execute())}
    for m in _menu_wanted(plan, branch):
        if m["name"].lower() in have:
            report.existing.append(f"{at}menu: {m['name']}")
            continue
        try:
            menu.create_item(db, org_id, pid, m)
            have.add(m["name"].lower())
            report.made("Menu items")
        except Exception as exc:
            logger.warning("setup plan: menu item failed org=%s", org_id, exc_info=True)
            report.failed.append({"item": f"{at}{m['name']}", "why": _message(exc)})


def _make_stock(db, org_id: str, user_id: str, pids: list, plan: dict, report: _Report) -> None:
    from app.services import hospitality_stock_service as hs
    have = {str(r.get("title") or "").lower() for r in hs._rows_all(db, org_id)}
    has = [_has(plan, b) for b in plan["branches"]]
    for s in plan["stock"]:
        if s["name"].lower() in have:
            report.existing.append(f"Stock: {s['name']}")
            continue
        # the item is shared; it is added from the first branch that has the place it is kept in
        at = 0 if s["kind"] == "ingredient" else 1 if s["kind"] in ("drink", "shop") else None
        pid = next((p for p, h in zip(pids, has) if at is None or h[at]), pids[0])
        try:    # no quantity, ever: counts are entered after approval
            hs.create_item(db, org_id, user_id, pid, {"name": s["name"], "kind": s["kind"], "unit": s["unit"]})
            have.add(s["name"].lower())
            report.made("Stock items")
        except Exception as exc:
            logger.warning("setup plan: stock item failed org=%s", org_id, exc_info=True)
            report.failed.append({"item": s["name"], "why": _message(exc)})


def _make_points(db, org_id: str, pid: str, plan: dict, branch: dict, at: str, report: _Report) -> None:
    """Sales points, after the staff exist. A point that is already there is left exactly as it is."""
    if not branch["points"]:
        return
    from app.services import restaurant_service as menu
    from app.services import sales_points_service as sales
    have = {str(r.get("name") or "").lower() for r in sales.rows(db, org_id, pid)}
    ids = {str(u.get("email") or "").lower(): str(u["id"])
           for u in rs._rows(db.table("users").select("id, email").eq("org_id", org_id).execute())}
    sellers = {u["id"] for u in sales.staff(db, org_id)}
    for point in branch["points"]:
        if point["name"].lower() in have:
            report.existing.append(f"{at}sales point {point['name']}")
            continue
        body = {"name": point["name"], "drinks_source": point["stock"], "food_source": "main", "staff_mode": "all"}
        if point["staff_mode"] == "chosen":
            chosen = [ids[e] for e in point["staff"] if ids.get(e) in sellers]
            if chosen:
                body.update(staff_mode="chosen", staff_ids=chosen)
            if len(chosen) < len(point["staff"]):
                who = "Only the chosen people who could be added sell there." if chosen else "All staff can sell there for now."
                report.notes.append(f"{at}{point['name']}: not everyone chosen could be added. {who} Change it under Sales points.")
        try:
            menu.create_section(db, org_id, pid, body)
            report.made("Sales points")
        except Exception as exc:
            logger.warning("setup plan: sales point failed org=%s", org_id, exc_info=True)
            report.failed.append({"item": f"{at}{point['name']}", "why": _message(exc)})


def _make_place_prices(db, org_id: str, pid: str, plan: dict, branch: dict, at: str, report: _Report) -> None:
    """Only the boxes the owner filled, and only where that item has no price of its own at that point yet."""
    wanted = [r for r in plan["place_prices"] if r["branch"] == branch["id"]]
    if not wanted:
        return
    from app.services import restaurant_service as menu
    from app.services import sales_points_service as sales
    points = {str(r.get("name") or "").lower(): str(r["id"]) for r in sales.rows(db, org_id, pid)}
    items = {str(r.get("name") or "").lower(): str(r["id"]) for r in
             rs._rows(db.table("menu_items").select("id, name").eq("org_id", org_id).eq("property_id", pid).execute())}
    by_item: dict = {}
    for r in wanted:
        item, point = items.get(r["item"].lower()), points.get(r["point"].lower())
        if item and point:
            by_item.setdefault((item, r["item"]), []).append(
                {"section_id": point, "price_kobo": r["price_kobo"], "not_sold": r["not_sold"]})
    for (item, name), prices in by_item.items():
        try:
            set_already = {str(x["section_id"]) for x in rs._rows(db.table("menu_section_prices").select("section_id")
                           .eq("org_id", org_id).eq("menu_item_id", item).execute())}
            new = [p for p in prices if p["section_id"] not in set_already]
            if new:
                menu.set_section_prices(db, org_id, item, new)
                report.made("Prices at a place", len(new))
        except Exception as exc:
            logger.warning("setup plan: place price failed org=%s", org_id, exc_info=True)
            report.failed.append({"item": f"{at}{name}: price at a place", "why": _message(exc)})


def _job_role(db, org_id: str, job: str) -> str:
    template, perms = JOBS[job]
    for r in rs._rows(db.table("roles").select("*").eq("org_id", org_id).execute()):
        if str(r.get("name") or "").lower() == job.lower() and r.get("template") != "owner":
            held = r.get("permissions") or {}
            if all(held.get(p) is True for p in perms):
                return r["id"]
            raise hosp._bad(f"You already have a role called {job} that does a different job. Add this person in Admin, Users.", "job")
    made = rs._rows(db.table("roles").insert({"org_id": org_id, "name": job, "template": template,
                                              "permissions": {p: True for p in perms}}).execute())
    return made[0]["id"]


def _make_login(email: str) -> str:
    """A login nobody knows the password of: the person sets their own from the sign-in page."""
    from app.services.org_provision_service import _admin_headers
    url, headers = _admin_headers()
    with httpx.Client(timeout=20) as client:
        resp = client.post(f"{url}/auth/v1/admin/users", headers=headers,
                           json={"email": email, "password": secrets.token_urlsafe(24) + "aA1!", "email_confirm": True})
    if resp.status_code in (409, 422):
        raise hosp._bad("This email already has an Opsra account.", "email")
    if resp.status_code not in (200, 201):
        raise RuntimeError(f"auth user creation failed ({resp.status_code})")
    return resp.json()["id"]


def _drop_login(user_id: str) -> None:
    from app.services.org_provision_service import _admin_headers
    try:
        url, headers = _admin_headers()
        with httpx.Client(timeout=20) as client:
            client.delete(f"{url}/auth/v1/admin/users/{user_id}", headers=headers)
    except Exception:
        logger.error("setup plan: unused login not removed %s", user_id, exc_info=True)


def _send_invite(email: str, name: str, hotel: str, job: str) -> bool:
    from app.services.hotel_signup_service import _send_email
    return _send_email(email, f"You've been added to {hotel} on Opsra",
                       f"Hi {name.split(' ')[0]},\n\n{hotel} added you to Opsra as {job}.\n\n"
                       "To set your password: go to the sign-in page at https://opsra.com.ng, press Forgot password, and enter this email address. "
                       "We'll send you a link to choose your own password.\n")


def _make_staff(db, org_id: str, user: dict, plan: dict, branch_ids: dict, report: _Report) -> None:
    if not plan["staff"]:
        return
    from app.services import plan_gate_service as gate
    perms = (user.get("roles") or {}).get("permissions") or {}
    if (user.get("roles") or {}).get("template") != "owner" and perms.get("manage_users") is not True:
        report.failed.append({"item": "Staff", "why": "Only someone who can manage users can add staff."})
        return
    have = {str(u.get("email") or "").lower() for u in rs._rows(db.table("users").select("email").eq("org_id", org_id).execute())}
    for p in plan["staff"]:
        if p["email"] in have:
            report.existing.append(f"Staff: {p['name']}")
            continue
        try:
            gate.check_can_add_user(db, org_id)
            role_id = _job_role(db, org_id, p["job"])
            new_id = _make_login(p["email"])
            try:
                db.table("users").upsert({"id": new_id, "org_id": org_id, "role_id": role_id, "email": p["email"], "full_name": p["name"],
                                          "is_active": True, "is_out_of_office": False}, on_conflict="id").execute()
            except Exception:
                _drop_login(new_id)
                raise
            have.add(p["email"])
            report.made("Staff")
            if len(plan["branches"]) > 1 and p["branch"] in branch_ids:
                _place_staff(db, org_id, user, new_id, p["name"], branch_ids[p["branch"]], report)
            if not _send_invite(p["email"], p["name"], plan["hotel"]["name"], p["job"]):
                report.notes.append(f"The email to {p['name']} didn't send. Ask them to use Forgot password on the sign-in page.")
        except Exception as exc:
            logger.warning("setup plan: staff failed org=%s", org_id, exc_info=True)
            report.failed.append({"item": p["name"], "why": _message(exc)})


def _place_staff(db, org_id: str, user: dict, new_id: str, name: str, pid: str, report: _Report) -> None:
    """Limits a new person to one branch (no row = every branch)."""
    from app.services import branch_access
    try:
        perms = (user.get("roles") or {}).get("permissions") or {}
        if not (branch_access.is_owner(user) or perms.get("manage_users") is True) or branch_access.allowed(db, user) is not None:
            raise PermissionError
        db.table("user_properties").insert({"org_id": org_id, "user_id": new_id, "property_id": pid, "created_by": user["id"]}).execute()
        branch_access.clear(new_id)
    except Exception:
        logger.warning("setup plan: branch not set org=%s", org_id, exc_info=True)
        report.notes.append(f"{name} can see every branch for now. Set their branch in Admin, Users.")


def apply_plan(db, org_id: str, user: dict) -> dict:
    current = get_plan(db, org_id)
    plan = current["plan"]
    if any(sec["missing"] for sec in current["check"]["sections"]):
        raise hosp._bad("Some sections still need something.", "plan")
    from app.services import hotel_plan_service as hotel_plan
    hotel_plan.check_room_limit(db, org_id, _rooms_to_add(db, org_id, plan))     # all branches, before anything is made
    _store(db, org_id, {"plan": plan, "updated_at": rs._now()})
    _claim(db, org_id)
    report = _Report()
    result = None
    try:
        pids = []
        for i, branch in enumerate(plan["branches"]):
            pid = _make_branch(db, org_id, plan, i, report)     # a refusal here stops everything after it
            branch["property_id"] = pid
            pids.append(pid)
            at = f"{branch_name(plan, i)}: " if len(plan["branches"]) > 1 else ""
            _make_rules(db, org_id, pid, branch, at, report)
            _make_bank(db, org_id, user["id"], pid, branch, at, report)
            _make_short_stay(db, org_id, pid, branch, at, report)
            _make_deposits(db, org_id, user, pid, branch["room_types"], at, report,
                           (branch["ss_caution_kobo"] or 0) if branch["short_stay"] else 0)
            _make_menu(db, org_id, pid, plan, branch, at, report)
        _make_stock(db, org_id, user["id"], pids, plan, report)
        _make_staff(db, org_id, user, plan, {b["id"]: p for b, p in zip(plan["branches"], pids)}, report)
        for i, (branch, pid) in enumerate(zip(plan["branches"], pids)):      # after staff, so chosen people exist
            at = f"{branch_name(plan, i)}: " if len(plan["branches"]) > 1 else ""
            _make_points(db, org_id, pid, plan, branch, at, report)
            _make_place_prices(db, org_id, pid, plan, branch, at, report)
        result = report.data()
        return result
    finally:
        values = {"applying": False, "plan": plan}
        if result is not None:
            values["result"] = result
        db.table(TABLE).update(values).eq("org_id", org_id).execute()


# ───────────────────────────── update a hotel that is created and still waiting ─────────────────────────────

def _waiting(db, org_id: str) -> bool:
    rows = rs._rows(db.table("organisations").select("approval_status").eq("id", org_id).limit(1).execute())
    return bool(rows) and rows[0].get("approval_status") == "pending"


def _made_branches(db, org_id: str, plan: dict) -> list:
    """[(index, branch, property id)] for the lines that are already real branches."""
    real = {str(p["id"]) for p in hosp.list_properties(db, org_id)}
    return [(i, b, b["property_id"]) for i, b in enumerate(plan["branches"]) if b["property_id"] in real]


def _branch_differences(db, org_id: str, pid: str, branch: dict, name: str, add) -> None:
    """Room types, rooms, times and rules, bank account and deposits that the list has and the branch does not."""
    from app.services import folio_service as folio
    from app.services import hospitality_caution_service as caution
    types = {str(t["name"]).lower(): t for t in hosp.list_unit_types(db, org_id, pid)}
    units = rs._rows(db.table("units").select("unit_type_id").eq("org_id", org_id).eq("property_id", pid).execute())
    for t in branch["room_types"]:
        old = types.get(t["name"].lower())
        if not old:
            add("room_type", t["name"], name, new_count=t["count"])
            continue
        have = sum(1 for u in units if str(u.get("unit_type_id")) == str(old["id"]))
        if have < t["count"]:
            add("rooms", t["name"], name, old_count=have, new_count=t["count"])
    if _rules_patch(hosp.get_settings(db, org_id, pid), branch):
        add("rules", "Times and rules", name)
    number = branch["account_number"]
    if branch["bank_name"] and number and not any(str(a.get("account_number")) == number for a in folio.list_accounts(db, org_id, pid)):
        add("bank", "Bank account", name)
    if any(t["deposit_kobo"] for t in branch["room_types"]) and not caution.rules(db, org_id, pid).get("enabled"):
        add("deposit", "Caution deposits", name)


def _differences(db, org_id: str, plan: dict, made: list) -> list:
    """What the list says that the hotel does not. Only additions and prices: nothing is ever removed or renamed."""
    from app.services import hospitality_stock_service as hs
    from app.services import sales_points_service as sales
    out: list = []

    def add(kind: str, item: str, branch: str = "", place: str = "", old=None, new=None, **keep) -> None:
        out.append({"kind": kind, "item": item, "branch": branch, "place": place, "old_kobo": old, "new_kobo": new, **keep})

    many = len(plan["branches"]) > 1
    built = {i for i, _, _ in made}
    for i in range(len(plan["branches"])):
        if i not in built:
            add("branch", branch_name(plan, i))
    emails = {str(u.get("email") or "").lower() for u in rs._rows(db.table("users").select("email").eq("org_id", org_id).execute())}
    for p in plan["staff"]:
        if p["email"] not in emails:
            add("staff", p["name"])
    for i, branch, pid in made:
        name = branch_name(plan, i) if many else ""
        _branch_differences(db, org_id, pid, branch, name, add)
        rows = {str(r.get("name") or "").lower(): r for r in
                rs._rows(db.table("menu_items").select("id, name, price_kobo").eq("org_id", org_id).eq("property_id", pid).execute())}
        for m in _menu_wanted(plan, branch):
            have = rows.get(m["name"].lower())
            if not have:
                add("new", m["name"], name, new=m["price_kobo"])
            elif m["price_kobo"] and m["price_kobo"] != have.get("price_kobo"):
                add("price", m["name"], name, old=have.get("price_kobo"), new=m["price_kobo"], id=str(have["id"]))
        points = {str(r.get("name") or "").lower(): str(r["id"]) for r in sales.rows(db, org_id, pid)}
        for point in branch["points"]:
            if point["name"].lower() not in points:
                add("point", point["name"], name)
        for r in plan["place_prices"]:
            if r["branch"] != branch["id"]:
                continue
            have, point = rows.get(r["item"].lower()), points.get(r["point"].lower())
            now: dict = {}
            if have and point:
                found = rs._rows(db.table("menu_section_prices").select("price_kobo, not_sold").eq("org_id", org_id)
                                 .eq("menu_item_id", have["id"]).eq("section_id", point).execute())
                now = found[0] if found else {}
                if bool(now.get("not_sold")) == r["not_sold"] and (r["not_sold"] or now.get("price_kobo") == r["price_kobo"]):
                    continue
            add("place", r["item"], name, r["point"], old=now.get("price_kobo"), new=r["price_kobo"], not_sold=r["not_sold"],
                **({"id": str(have["id"]), "section": point} if have and point else {}))
    stock = {str(r.get("title") or "").lower() for r in hs._rows_all(db, org_id)}
    for s in plan["stock"]:
        if s["name"] and s["kind"] and s["name"].lower() not in stock:
            add("stock", s["name"])
    return out


def changes(db, org_id: str) -> dict:
    """{applies, changes}. applies = the hotel is created and Opsra has not approved it yet."""
    plan = get_plan(db, org_id)["plan"]
    made = _made_branches(db, org_id, plan)
    if not made or not _waiting(db, org_id):
        return {"applies": False, "changes": []}
    found = _differences(db, org_id, plan, made)
    return {"applies": True, "changes": [{k: v for k, v in c.items() if k not in ("id", "section")} for c in found]}


def update_hotel(db, org_id: str, user: dict) -> dict:
    current = get_plan(db, org_id)
    plan = current["plan"]
    made = _made_branches(db, org_id, plan)
    if not made or not _waiting(db, org_id):
        raise hosp._bad("Updating from your list is only for a hotel that is created and waiting for approval.", "plan")
    from app.services import restaurant_service as menu
    before = _differences(db, org_id, plan, made)
    done = apply_plan(db, org_id, user)     # adds whatever is missing; refuses an unfinished list or a second press
    failed = list(done["failed"])
    for c in before:
        try:
            if c["kind"] == "price":
                menu.update_item(db, org_id, c["id"], {"price_kobo": c["new_kobo"]})
            elif c["kind"] == "place" and c.get("section"):
                menu.set_section_prices(db, org_id, c["id"], [{"section_id": c["section"], "price_kobo": c["new_kobo"], "not_sold": c["not_sold"]}])
        except Exception as exc:
            logger.warning("setup plan: update failed org=%s", org_id, exc_info=True)
            failed.append({"item": c["item"], "why": _message(exc)})
    plan = get_plan(db, org_id)["plan"]     # new branches are real now
    left = len(_differences(db, org_id, plan, _made_branches(db, org_id, plan)))
    return {"updated": max(len(before) - left, 0), "left": left, "failed": failed, "notes": done["notes"]}


# ───────────────────────────── one reminder for a draft left unfinished ─────────────────────────────

def _reminder_text(first: str, hotel: str, problems: list) -> str:
    if problems:
        lines = "\n".join(f"- {p}" for p in problems[:6]) + (f"\n- and {len(problems) - 6} more" if len(problems) > 6 else "")
        middle = f"Your setup for {hotel} is saved, but {'something is' if len(problems) == 1 else 'some things are'} still missing:\n{lines}"
    else:
        middle = f"Your setup for {hotel} is saved and complete. All that is left is to press Create my hotel."
    return (f"Hello {first},\n\n{middle}\n\nFinish my setup: https://opsra.com.ng\n\n"
            "Nothing is created until you press Create my hotel.\n")


def send_reminders(db, now: Optional[datetime] = None) -> int:
    """One email per hotel, when a draft that was never created has not changed for two days."""
    from app.services.hotel_signup_service import _send_email
    now = now or datetime.now(timezone.utc)
    rows = rs._rows(db.table(TABLE).select("*").is_("reminder_sent_at", "null").is_("result", "null")
                    .lt("updated_at", (now - REMIND_AFTER).isoformat()).limit(200).execute())
    sent = 0
    for row in rows:
        try:
            org_id = str(row["org_id"])
            org = rs._rows(db.table("organisations").select("approval_status").eq("id", org_id).limit(1).execute())
            if not org or org[0].get("approval_status") == "rejected":
                continue
            if org[0].get("approval_status") != "pending" and hosp.list_properties(db, org_id):
                continue          # already working: set up another way
            who = rs._rows(db.table("users").select("email, full_name, is_active").eq("org_id", org_id)
                           .eq("id", str(row.get("updated_by"))).limit(1).execute())
            if not who or who[0].get("is_active") is False or not who[0].get("email"):
                continue
            # claim it first, so two runs can't send two
            if not rs._rows(db.table(TABLE).update({"reminder_sent_at": now.isoformat()})
                            .eq("org_id", org_id).is_("reminder_sent_at", "null").execute()):
                continue
            plan = clean_plan(row.get("plan"))
            problems = [p["text"] for s in check(plan)["sections"] for p in s["problems"]]
            first = (str(who[0].get("full_name") or "").split() or ["there"])[0]
            if _send_email(who[0]["email"], "Your hotel setup is almost done",
                           _reminder_text(first, plan["hotel"]["name"] or "your hotel", problems)):
                sent += 1
            else:
                db.table(TABLE).update({"reminder_sent_at": None}).eq("org_id", org_id).execute()
        except Exception:
            logger.warning("setup plan: reminder failed org=%s", row.get("org_id"), exc_info=True)
    return sent
