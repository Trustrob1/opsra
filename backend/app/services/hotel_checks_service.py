"""
app/services/hotel_checks_service.py
------------------------------------
HOTEL-CHECKS-1. What is checked before Opsra approves a hotel that set itself up, and the practice booking and order.
Reads the hotel's real records. Practice saves no booking, order, money or stock: only that it was done.
"""
from __future__ import annotations

import logging
from collections import Counter
from datetime import timedelta
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_caution_service as caution
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

PRACTICE = ("booking", "order")


def _rows(db, table: str, org_id: str) -> list:
    return rs._rows(db.table(table).select("*").eq("org_id", org_id).execute())


def _names(items: list, most: int = 3) -> str:
    items = list(dict.fromkeys(items))
    more = len(items) - most
    return ", ".join(items[:most]) + (f" and {more} more" if more > 0 else "")


def _item(key: str, title: str, ok: bool, detail: str = "", fix: Optional[str] = None) -> dict:
    return {"key": key, "title": title, "ok": ok, "detail": detail, "fix": None if ok else fix}


def _plan(db, org_id: str) -> Optional[dict]:
    try:
        rows = rs._rows(db.table("hotel_setup_plans").select("plan, result").eq("org_id", org_id).limit(1).execute())
    except Exception:
        logger.warning("checks: setup plan not read org=%s", org_id, exc_info=True)
        return None
    return rows[0] if rows else None


def _rooms(db, org_id: str, props: list, units: list) -> dict:
    title = "Rooms match your setup"
    if not props:
        return _item("rooms", title, False, "Your hotel isn't created yet.", "create")
    have = Counter(str(u.get("property_id")) for u in units)
    plan = (_plan(db, org_id) or {}).get("plan") or {}
    planned: dict = {}
    for b in plan.get("branches") or []:
        count = sum(int(t.get("count") or 0) for t in b.get("room_types") or [])
        if b.get("property_id") and count:
            planned[str(b["property_id"])] = count
    parts, short = [], False
    for p in props:
        got, want = have[str(p["id"])], planned.get(str(p["id"]))
        short = short or got == 0 or bool(want and got < want)
        parts.append(f"{p['name']} {got} of {want}" if want else f"{p['name']} {got} room{'' if got == 1 else 's'}")
    return _item("rooms", title, not short, ", ".join(parts), "rooms")


def _prices(types: list) -> dict:
    title = "Every room type has a price"
    if not types:
        return _item("prices", title, False, "No room types yet.", "rooms")
    bad = [str(t.get("name")) for t in types if int(t.get("base_rate_kobo") or 0) <= 0]
    n = len(types)
    return _item("prices", title, not bad, f"No price: {_names(bad)}" if bad else f"{n} room type{'' if n == 1 else 's'}", "rooms")


def _menu(menu: list) -> dict:
    title = "Every dish has a price and a category"
    bad = []
    for m in menu:
        gap = [w for w, empty in (("price", int(m.get("price_kobo") or 0) <= 0), ("category", not str(m.get("category") or "").strip())) if empty]
        if gap:
            bad.append(f"{m.get('name')} has no {' or '.join(gap)}")
    detail = _names(bad) if bad else f"{len(menu)} menu item{'' if len(menu) == 1 else 's'}" if menu else "No menu added"
    return _item("menu", title, not bad, detail, "menu")


def _staff(db, org_id: str, props: list) -> dict:
    title = "Every staff member has a job and a branch"
    roles = {str(r["id"]): r for r in _rows(db, "roles", org_id)}
    people = [u for u in _rows(db, "users", org_id) if u.get("is_active", True) and not u.get("is_system_user")]
    placed = {str(x.get("user_id")) for x in _rows(db, "user_properties", org_id)} if len(props) > 1 else set()
    # No branch row means every branch, which the owner may choose. Only someone the plan put at one branch can be missing it.
    plan = (_plan(db, org_id) or {}).get("plan") or {}
    one_branch = {str(p.get("email") or "").strip().lower() for p in plan.get("staff") or [] if p.get("branch")}
    no_job, no_branch, count = [], [], 0
    for u in people:
        role = roles.get(str(u.get("role_id")))
        if role and (str(role.get("template") or "").lower() == "owner"):
            continue
        count += 1
        name = str(u.get("full_name") or u.get("email") or "Someone")
        if not role:
            no_job.append(name)
            continue
        if len(props) > 1 and str(u.get("email") or "").lower() in one_branch and str(u["id"]) not in placed:
            no_branch.append(name)
    wrong = ([f"No job: {_names(no_job)}"] if no_job else []) + ([f"No branch: {_names(no_branch)}"] if no_branch else [])
    detail = "; ".join(wrong) if wrong else (f"{count} {'person' if count == 1 else 'people'}" if count else "No staff added yet")
    return _item("staff", title, not wrong, detail, "staff")


def _menu_gaps(props: list, menu: list) -> Optional[dict]:
    """Dishes sold in some branches only, comparing only branches that sell from that outlet at all."""
    if len(props) < 2:
        return None
    names = {str(p["id"]): str(p["name"]) for p in props}
    found = []
    for outlet in {str(m.get("outlet")) for m in menu}:
        where: dict = {}
        for m in menu:
            if str(m.get("outlet")) == outlet and str(m.get("property_id")) in names:
                where.setdefault(str(m.get("name")).strip().lower(), (m.get("name"), set()))[1].add(str(m["property_id"]))
        branches = set().union(*(w for _n, w in where.values())) if where else set()
        for label, sold in where.values():
            if len(branches) > 1 and sold != branches:
                found.append(f"{label} is sold in {_names([names[i] for i in sorted(sold)])} only")
    return _item("menu_gaps", "Menu is the same between branches" if not found else "Menu is different between branches",
                 not found, _names(sorted(found)), "menu")


def _banks(db, org_id: str, props: list) -> dict:
    have = {str(a.get("property_id")) for a in _rows(db, "payment_accounts", org_id) if a.get("kind") == "bank" and a.get("active", True)}
    missing = [str(p["name"]) for p in props if str(p["id"]) not in have]
    return _item("bank", "Every branch has a bank account" if not missing else "Bank account missing", not missing,
                 f"None for {_names(missing)}, so guests can't be shown where to transfer" if missing else "", "accounts")


def _duplicates(db, org_id: str, menu: list) -> dict:
    dishes = Counter((str(m.get("property_id")), str(m.get("name") or "").strip().lower()) for m in menu)
    stock = Counter(str(p.get("title") or "").strip().lower() for p in _rows(db, "products", org_id) if p.get("is_active", True))
    twice = sorted({k[1] for k, n in dishes.items() if n > 1} | {k for k, n in stock.items() if n > 1 and k})
    return _item("duplicates", "No duplicate dishes or stock items" if not twice else "Possible duplicates", not twice,
                 _names(twice), "menu" if any(n > 1 for n in dishes.values()) else "stock")


def _practice(db, org_id: str) -> dict:
    try:
        rows = rs._rows(db.table("organisations").select("practice_checks").eq("id", org_id).limit(1).execute())
    except Exception:          # before the database change is run
        return {}
    return (rows[0].get("practice_checks") if rows else None) or {}


def checks(db, org_id: str) -> dict:
    props = hosp.list_properties(db, org_id)
    live = {str(p["id"]) for p in props}

    def here(table: str) -> list:
        return [r for r in _rows(db, table, org_id) if str(r.get("property_id")) in live and r.get("is_active", True)]

    units, types, menu = here("units"), here("unit_types"), here("menu_items")
    required = [_rooms(db, org_id, props, units), _prices(types), _menu(menu), _staff(db, org_id, props)]
    advice = [x for x in (_menu_gaps(props, menu), _banks(db, org_id, props) if props else None, _duplicates(db, org_id, menu)) if x]
    done = _practice(db, org_id)
    must = sum(1 for c in required if not c["ok"])
    return {"ok": must == 0, "must_fix": must, "required": required, "advice": advice,
            "practice": {k: bool(done.get(k)) for k in PRACTICE}}


def practice_data(db, org_id: str, property_id: Any = None) -> dict:
    """What the practice screen chooses from. No property given = the first."""
    props = hosp.list_properties(db, org_id)
    if not props:
        raise hosp._bad("Create your hotel first.", "property_id")
    prop = rs._property(db, org_id, property_id) if property_id else props[0]
    pid = str(prop["id"])
    today = rs.today_for(prop)
    menu = [m for m in _rows(db, "menu_items", org_id) if str(m.get("property_id")) == pid and m.get("is_active", True)]
    return {"property_id": pid, "branches": [{"id": str(p["id"]), "name": p["name"]} for p in props],
            "arrive": (today + timedelta(days=1)).isoformat(), "leave": (today + timedelta(days=3)).isoformat(),
            "types": [{"id": str(t["id"]), "name": t["name"]} for t in hosp.list_unit_types(db, org_id, pid) if t.get("is_active", True)],
            "menu": sorted(({"id": str(m["id"]), "name": m["name"], "outlet": m.get("outlet"), "price_kobo": int(m.get("price_kobo") or 0)}
                            for m in menu), key=lambda m: str(m["name"]).lower())}


def quote(db, org_id: str, property_id: Any, unit_type_id: Any, check_in: Any, check_out: Any) -> dict:
    """The price of a stay, worked out the way a real booking works it out. Saves nothing."""
    prop = rs._property(db, org_id, property_id)
    ut = rs._unit_type(db, org_id, unit_type_id)
    if str(ut["property_id"]) != str(prop["id"]):
        raise hosp._bad("That room type is at another branch.", "unit_type_id")
    ci, co = rs._date(check_in, "check_in"), rs._date(check_out, "check_out")
    rs._stay(ci, co)
    nights = rs._rates_for(db, org_id, ut, rs._nights_of(ci, co))
    total = sum(n["rate_kobo"] for n in nights)
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, prop["id"])}
    held = caution.due_for(caution.rules(db, org_id, prop["id"]), {"unit_type_id": ut["id"]})
    bank = next((a for a in folio.list_accounts(db, org_id, prop["id"], active_only=True) if a.get("kind") == "bank"), None)
    return {"nights": len(nights), "rates_kobo": [n["rate_kobo"] for n in nights], "total_kobo": total,
            "to_book_kobo": rs._deposit_due(settings, nights), "caution_kobo": held,
            "check_in_time": str(settings.get("check_in_time") or "14:00")[:5],
            "check_out_time": str(settings.get("check_out_time") or "12:00")[:5],
            "bank": f"{bank.get('bank_name')} {bank.get('account_number')}" if bank else None}


def save_practice(db, org_id: str, done: list) -> dict:
    kinds = [k for k in done if k in PRACTICE]
    if not kinds:
        raise hosp._bad("Nothing to save.", "done")
    try:
        marked = {**_practice(db, org_id), **{k: rs._now() for k in kinds}}
        db.table("organisations").update({"practice_checks": marked}).eq("id", org_id).execute()
    except Exception:
        logger.warning("checks: practice not saved org=%s", org_id, exc_info=True)
        raise hosp.HospError("SERVICE_UNAVAILABLE", "Could not save this. Please try again.", 503)
    return checks(db, org_id)
