"""
app/services/hotel_setup_plan_service.py
----------------------------------------
HOTEL-SETUP-PLAN-1: one saved setup plan per hotel. The owner fills it on the review screen, then creates everything at once.

Rules: the plan writes nothing by itself; the create step only calls the same services the screens use, only ADDS what is
missing (an existing record is left as it is, so pressing Create again makes nothing twice), never fills in a price, never
records a stock quantity, and staff set their own passwords.
"""
from __future__ import annotations

import logging
import re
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

SECTIONS = (("hotel", "Hotel and branches"), ("rooms", "Rooms"), ("prices", "Prices and deposits"),
            ("menu", "Menu"), ("stock", "Stock"), ("staff", "Staff"))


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
    return {"name": _s(v.get("name"), 120), "kind": "shortlet" if v.get("kind") == "shortlet" else "hotel",
            "address": _s(v.get("address"), 300), "city": _s(v.get("city"), 80), "phone": _s(v.get("phone"), 30),
            "kitchen": bool(v.get("kitchen")), "bar": bool(v.get("bar")), "minibars": bool(v.get("minibars"))}


def clean_room_types(value: Any) -> list:
    return [{"name": _s(t.get("name"), 80), "count": _n(t.get("count"), 500), "prefix": _s(t.get("prefix"), 10),
             "start": _n(t.get("start"), 99999), "floor": _s(t.get("floor"), 20), "max_guests": _n(t.get("max_guests"), 50),
             "price_kobo": _n(t.get("price_kobo"), MAX_PRICE), "deposit_kobo": _n(t.get("deposit_kobo"), MAX_PRICE)}
            for t in _rows_in(value, hosp.MAX_TYPES, "room_types")]


def clean_menu(value: Any) -> list:
    return [{"name": _s(m.get("name"), 80), "category": _s(m.get("category"), 40),
             "outlet": m.get("outlet") if m.get("outlet") in OUTLETS else "restaurant",
             "price_kobo": _n(m.get("price_kobo"), MAX_PRICE)} for m in _rows_in(value, MAX_MENU, "menu")]


def clean_stock(value: Any) -> list:
    return [{"name": _s(i.get("name"), 80), "kind": i.get("kind") if i.get("kind") in KINDS else "",
             "unit": i.get("unit") if i.get("unit") in UNITS else "pcs"} for i in _rows_in(value, MAX_STOCK, "stock")]


def clean_staff(value: Any) -> list:
    return [{"name": _s(p.get("name"), 80), "email": _s(p.get("email"), 255).lower(),
             "job": p.get("job") if p.get("job") in JOBS else ""} for p in _rows_in(value, MAX_STAFF, "staff")]


CLEANERS = {"hotel": clean_hotel, "room_types": clean_room_types, "menu": clean_menu, "stock": clean_stock, "staff": clean_staff}


def clean_plan(plan: Any) -> dict:
    p = plan if isinstance(plan, dict) else {}
    return {key: fn(p.get(key)) for key, fn in CLEANERS.items()}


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
    """{sections:[{key,title,count,missing,problems:[{index,text}],status}], can_create}. The only place these rules live."""
    hotel, types = plan["hotel"], plan["room_types"]
    found: dict = {k: [] for k, _ in SECTIONS}

    def need(section: str, index: int, text: str) -> None:
        found[section].append({"index": index, "text": text})

    if not hotel["name"]:
        need("hotel", 0, "Add your hotel's name.")
    if not types:
        need("rooms", 0, "Add at least one room type.")
        need("prices", 0, "Prices are added for each room type.")
    for i, t in enumerate(types):
        label = t["name"] or f"Room type {i + 1}"
        if not t["name"]:
            need("rooms", i, f"{label} needs a name.")
        if not t["count"]:
            need("rooms", i, f"{label}: how many rooms?")
        if not t["price_kobo"]:
            need("prices", i, f"{label} needs a price per night.")
    for i in _twice(types, "name"):
        need("rooms", i, f"{types[i]['name']} is listed twice.")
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

    counts = {"hotel": 1 if hotel["name"] else 0, "rooms": sum(t["count"] or 0 for t in types), "prices": len(types),
              "menu": len(plan["menu"]), "stock": len(plan["stock"]), "staff": len(plan["staff"])}
    sections = []
    for key, title in SECTIONS:
        problems = found[key]
        status = "missing" if problems else ("ready" if counts[key] else "empty")
        sections.append({"key": key, "title": title, "count": counts[key], "missing": len(problems), "problems": problems, "status": status})
    return {"sections": sections, "can_create": not any(s["missing"] for s in sections),
            "totals": {"branches": counts["hotel"], "room_types": len(types), "rooms": counts["rooms"], "menu": counts["menu"],
                       "stock": counts["stock"], "staff": counts["staff"]}}


# ───────────────────────────── the saved plan ─────────────────────────────

def _row(db, org_id: str) -> Optional[dict]:
    rows = rs._rows(db.table(TABLE).select("*").eq("org_id", org_id).limit(1).execute())
    return rows[0] if rows else None


def _first_draft(db, org_id: str) -> dict:
    """Start from what is already known: an existing branch, else the set-up wizard's answers, else the business itself."""
    hotel: dict = {}
    props = hosp.list_properties(db, org_id)
    if props:
        hotel = {k: props[0].get(k) for k in ("name", "kind", "address", "city", "phone")}
    else:
        hotel = dict((hosp.get_onboarding(db, org_id)["answers"].get("property")) or {})
        if not hotel.get("name"):
            rows = rs._rows(db.table("organisations").select("name").eq("id", org_id).limit(1).execute())
            hotel["name"] = (rows[0] if rows else {}).get("name")
    return clean_plan({"hotel": hotel})


def get_plan(db, org_id: str) -> dict:
    row = _row(db, org_id)
    plan = clean_plan(row["plan"]) if row and row.get("plan") else _first_draft(db, org_id)
    return {"plan": plan, "check": check(plan), "result": (row or {}).get("result"), "jobs": list(JOBS)}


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


def _room_answers(db, org_id: str, plan: dict, report: _Report) -> list:
    """The wizard's room_types. Start numbers are fixed here, and a type that already has its rooms is asked for none,
    so a second run can't add rooms (even if the owner has renamed some since)."""
    name = plan["hotel"]["name"].lower()
    prop = next((p for p in hosp.list_properties(db, org_id, include_inactive=True) if str(p["name"]).lower() == name), None)
    have_types = {str(t["name"]).lower(): t for t in hosp.list_unit_types(db, org_id, prop["id"])} if prop else {}
    units = rs._rows(db.table("units").select("unit_type_id").eq("org_id", org_id).eq("property_id", prop["id"]).execute()) if prop else []
    next_no: dict = {}
    out = []
    for t in plan["room_types"]:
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


def _make_hotel(db, org_id: str, plan: dict, report: _Report) -> str:
    """Branch, room types, rooms and stock places, through the set-up wizard's own service."""
    hotel = plan["hotel"]
    before_props = hosp.list_properties(db, org_id, include_inactive=True)
    existing = next((p for p in before_props if str(p["name"]).lower() == hotel["name"].lower()), None)
    had = len(hosp.list_unit_types(db, org_id, existing["id"])) if existing else 0
    kinds = {s["kind"] for s in plan["stock"]}
    outlets = {m["outlet"] for m in plan["menu"]}
    floors = list(dict.fromkeys(t["floor"] for t in plan["room_types"] if t["floor"]))
    answers = {
        "property": {**{k: hotel[k] for k in ("name", "kind", "address", "city", "phone")}, "floors": floors},
        "room_types": _room_answers(db, org_id, plan, report),
        "has_kitchen": hotel["kitchen"] or "ingredient" in kinds or "restaurant" in outlets,
        "has_bar": hotel["bar"] or bool(kinds & {"drink", "shop"}) or "bar" in outlets,
        "has_minibars": hotel["minibars"], "settings": {}, "stock_source": "own",
    }
    hosp.save_onboarding(db, org_id, 1, answers)
    done = hosp.apply_onboarding(db, org_id)
    pid = str(done["property_id"])
    if existing:
        report.existing.append(f"Branch {hotel['name']}")
    else:
        report.made("Branches")
    report.made("Room types", len(hosp.list_unit_types(db, org_id, pid)) - had)
    report.made("Rooms", done["units_created"])
    return pid


def _make_deposits(db, org_id: str, user: dict, pid: str, plan: dict, report: _Report) -> None:
    wanted = {t["name"].lower(): t["deposit_kobo"] for t in plan["room_types"] if t["deposit_kobo"]}
    if not wanted:
        return
    from app.services import branch_access, hospitality_caution_service as caution
    if not branch_access.is_owner(user):
        report.failed.append({"item": "Caution deposits", "why": "Only the owner can set caution deposits."})
        return
    try:
        if caution.rules(db, org_id, pid).get("enabled"):
            report.existing.append("Caution deposits (already set)")
            return
        by_type = {str(t["id"]): {"night_kobo": wanted[str(t["name"]).lower()], "hours_kobo": 0}
                   for t in hosp.list_unit_types(db, org_id, pid) if str(t["name"]).lower() in wanted}
        caution.save_rules(db, org_id, pid, {"enabled": True, "mode": "by_type", "by_type": by_type})
        report.made("Caution deposits", len(by_type))
    except Exception as exc:
        logger.warning("setup plan: deposits failed org=%s", org_id, exc_info=True)
        report.failed.append({"item": "Caution deposits", "why": _message(exc)})


def _make_menu(db, org_id: str, pid: str, plan: dict, report: _Report) -> None:
    from app.services import restaurant_service as menu
    have = {str(r.get("name") or "").lower() for r in
            rs._rows(db.table("menu_items").select("name").eq("org_id", org_id).eq("property_id", pid).execute())}
    for m in plan["menu"]:
        if m["name"].lower() in have:
            report.existing.append(f"Menu: {m['name']}")
            continue
        try:
            menu.create_item(db, org_id, pid, {"name": m["name"], "category": m["category"], "outlet": m["outlet"], "price_kobo": m["price_kobo"]})
            have.add(m["name"].lower())
            report.made("Menu items")
        except Exception as exc:
            logger.warning("setup plan: menu item failed org=%s", org_id, exc_info=True)
            report.failed.append({"item": m["name"], "why": _message(exc)})


def _make_stock(db, org_id: str, user_id: str, pid: str, plan: dict, report: _Report) -> None:
    from app.services import hospitality_stock_service as hs
    have = {str(r.get("title") or "").lower() for r in hs._rows_all(db, org_id)}
    for s in plan["stock"]:
        if s["name"].lower() in have:
            report.existing.append(f"Stock: {s['name']}")
            continue
        try:    # no quantity, ever: counts are entered after approval
            hs.create_item(db, org_id, user_id, pid, {"name": s["name"], "kind": s["kind"], "unit": s["unit"]})
            have.add(s["name"].lower())
            report.made("Stock items")
        except Exception as exc:
            logger.warning("setup plan: stock item failed org=%s", org_id, exc_info=True)
            report.failed.append({"item": s["name"], "why": _message(exc)})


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


def _make_staff(db, org_id: str, user: dict, plan: dict, report: _Report) -> None:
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
            if not _send_invite(p["email"], p["name"], plan["hotel"]["name"], p["job"]):
                report.notes.append(f"The email to {p['name']} didn't send. Ask them to use Forgot password on the sign-in page.")
        except Exception as exc:
            logger.warning("setup plan: staff failed org=%s", org_id, exc_info=True)
            report.failed.append({"item": p["name"], "why": _message(exc)})


def apply_plan(db, org_id: str, user: dict) -> dict:
    current = get_plan(db, org_id)
    plan = current["plan"]
    if not current["check"]["can_create"]:
        raise hosp._bad("Some sections still need something.", "plan")
    _store(db, org_id, {"plan": plan, "updated_at": rs._now()})
    _claim(db, org_id)
    report = _Report()
    result = None
    try:
        pid = _make_hotel(db, org_id, plan, report)     # a refusal here (for example the plan's room limit) stops everything
        _make_deposits(db, org_id, user, pid, plan, report)
        _make_menu(db, org_id, pid, plan, report)
        _make_stock(db, org_id, user["id"], pid, plan, report)
        _make_staff(db, org_id, user, plan, report)
        result = report.data()
        return result
    finally:
        values = {"applying": False}
        if result is not None:
            values["result"] = result
        db.table(TABLE).update(values).eq("org_id", org_id).execute()
