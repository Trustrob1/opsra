"""
app/services/laundry_service.py
-------------------------------
LAUNDRY-1 - a laundry's setup: services and prices, speeds, pickup and visit times, delivery areas and fees.

Money is naira (up to 2 decimals). On a service, an empty price means "priced after we see it"; an empty
ironing or starch amount means the choice is not offered, and 0 means offered at no charge.
The first time a laundry's setup is opened it is filled with its printed price list. Ironing and starch amounts
start at 0, Urgent and Emergency start off, and heavy-duty prices start empty: the owner fills them in.
"""
from __future__ import annotations

import logging
import math
from datetime import datetime, timezone
from typing import Any, Optional

logger = logging.getLogger(__name__)

CATEGORIES = ("Bedding & linen", "Native wear", "General clothing", "Accessories", "Heavy duty cleaning")
SPEEDS = (("regular", "Regular"), ("urgent", "Urgent"), ("emergency", "Emergency"))
FEE_TO = ("rider", "laundry")
PAY_WHEN = ("count", "order", "delivery")
MAX_MONEY = 10_000_000
MAX_SERVICES = 200
MAX_AREAS = 60
MAX_SLOTS = 12


class LaundryError(Exception):
    def __init__(self, code: str, message: str, status: int = 422, field: Optional[str] = None):
        super().__init__(message)
        self.code, self.message, self.status, self.field = code, message, status, field


def _bad(message: str, field: Optional[str] = None) -> LaundryError:
    return LaundryError("VALIDATION_ERROR", message, 422, field)


def _rows(res) -> list:
    data = getattr(res, "data", None)
    if data is None:
        return []
    return data if isinstance(data, list) else [data]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------- the printed price list
# (category, name, price, has ironing, has starch, cleaned at the customer's place)
_B, _N, _G, _A, _H = CATEGORIES
PRICE_LIST = (
    (_B, "Duvet (small)", 3500, True, False, False),
    (_B, "Duvet (large)", 4000, True, False, False),
    (_B, "Bedsheet (medium)", 1000, True, True, False),
    (_B, "Bedsheet (large)", 1500, True, True, False),
    (_B, "Pillowcase", 500, True, False, False),
    (_B, "Blanket", 3000, True, False, False),
    (_N, "Coloured (up & down)", 1750, True, True, False),
    (_N, "White (up & down)", 2000, True, True, False),
    (_G, "Trouser", 1000, True, True, False),
    (_G, "Jeans trouser", 1500, True, True, False),
    (_G, "T-shirt", 700, True, True, False),
    (_G, "Short nika", 700, True, True, False),
    (_G, "Armless top", 600, True, True, False),
    (_G, "Singlet", 500, True, False, False),
    (_G, "Boxer", 500, True, False, False),
    (_G, "Suit (complete)", 2500, True, True, False),
    (_G, "Agbada", 2000, True, True, False),
    (_G, "Gown (small)", 800, True, True, False),
    (_G, "Gown (large)", 1200, True, True, False),
    (_G, "Skirt (small)", 500, True, True, False),
    (_G, "Skirt (large)", 1000, True, True, False),
    (_G, "Head tie", 300, True, False, False),
    (_A, "Shoes (pair)", 2500, False, False, False),
    (_A, "Sandals (pair)", 1500, False, False, False),
    (_A, "Socks (pair)", 300, False, False, False),
    (_H, "Rug (small)", None, False, False, False),
    (_H, "Rug (large)", None, False, False, False),
    (_H, "Curtain (per panel)", None, True, False, False),
    (_H, "Sofa (per seat)", None, False, False, True),
    (_H, "Chair", None, False, False, True),
    (_H, "Other item", None, False, False, False),
)


def _default_speeds() -> list:
    return [{"key": k, "name": n, "on": k == "regular", "percent": 0, "ready_days": None} for k, n in SPEEDS]


def _slug(db, org_id: str) -> str:
    rows = _rows(db.table("organisations").select("slug").eq("id", org_id).limit(1).execute())
    return (rows[0].get("slug") if rows else None) or f"laundry-{str(org_id)[:8]}"


def ensure_setup(db, org_id: str) -> dict:
    """The laundry's settings row. Created, with the price list, the first time it is asked for."""
    rows = _rows(db.table("laundry_settings").select("*").eq("org_id", org_id).limit(1).execute())
    if rows:
        return rows[0]
    row = {"org_id": org_id, "slug": _slug(db, org_id), "is_live": False, "delivery_fee_to": "rider", "pay_when": "count",
           "speeds": _default_speeds(), "pickup_slots": [], "visit_slots": [], "visit_fee": 0}
    try:
        db.table("laundry_settings").insert(row).execute()
    except Exception:
        # another request created it first; that one loads the price list
        again = _rows(db.table("laundry_settings").select("*").eq("org_id", org_id).limit(1).execute())
        if again:
            return again[0]
        raise
    if not _rows(db.table("laundry_services").select("id").eq("org_id", org_id).limit(1).execute()):
        db.table("laundry_services").insert([
            {"org_id": org_id, "category": c, "name": n, "price": p, "no_iron_less": 0 if iron else None,
             "light_starch": 0 if starch else None, "heavy_starch": 0 if starch else None,
             "at_customer": visit, "is_active": True, "sort": i}
            for i, (c, n, p, iron, starch, visit) in enumerate(PRICE_LIST)]).execute()
    return row


def list_services(db, org_id: str) -> list:
    rows = _rows(db.table("laundry_services").select("*").eq("org_id", org_id).execute())
    return sorted(rows, key=lambda r: (CATEGORIES.index(r["category"]) if r.get("category") in CATEGORIES else len(CATEGORIES),
                                       r.get("sort") or 0, r.get("name") or ""))


def list_areas(db, org_id: str) -> list:
    rows = _rows(db.table("laundry_areas").select("*").eq("org_id", org_id).execute())
    return sorted(rows, key=lambda r: (r.get("sort") or 0, r.get("name") or ""))


def get_setup(db, org_id: str) -> dict:
    settings = ensure_setup(db, org_id)
    return {"settings": settings, "services": list_services(db, org_id), "areas": list_areas(db, org_id),
            "categories": list(CATEGORIES)}


# ---------------------------------------------------------------- checks
def _money(v: Any, field: str, label: str, empty_ok: bool = True) -> Optional[float]:
    if v is None or (isinstance(v, str) and not v.strip()):
        if empty_ok:
            return None
        raise _bad(f"Enter {label}.", field)
    try:
        if isinstance(v, bool):
            raise ValueError
        n = float(v)
    except (TypeError, ValueError):
        raise _bad(f"{label} must be a number.", field)
    if not math.isfinite(n) or n < 0 or n > MAX_MONEY:
        raise _bad(f"{label} must be from 0 to {MAX_MONEY:,}.", field)
    return round(n, 2)


def _name(v: Any, field: str, what: str) -> str:
    s = " ".join(str(v or "").split())
    if not s:
        raise _bad(f"Enter a name for each {what}.", field)
    if len(s) > 80:
        raise _bad(f"Keep the {what} name under 80 characters.", field)
    return s


# ---------------------------------------------------------------- services and prices
def save_services(db, org_id: str, items: list) -> list:
    """Save the whole price table: rows with an id are updated, rows without are added, missing rows are removed.
    Everything is checked before anything is written."""
    ensure_setup(db, org_id)
    if len(items) > MAX_SERVICES:
        raise _bad(f"You can have up to {MAX_SERVICES} services.", "services")
    have = {str(r["id"]): r for r in list_services(db, org_id)}
    clean, seen = [], set()
    for i, it in enumerate(items):
        sid = str(it.get("id") or "") or None
        if sid and sid not in have:
            raise _bad("One of these services no longer exists. Reload the page and try again.", "services")
        category = it.get("category")
        if category not in CATEGORIES:
            raise _bad("Choose a category for each service.", "category")
        name = _name(it.get("name"), "name", "service")
        key = (category, name.lower())
        if key in seen:
            raise _bad(f"'{name}' is listed twice under {category}.", "name")
        seen.add(key)
        clean.append((sid, {
            "category": category, "name": name,
            "price": _money(it.get("price"), "price", f"the price of {name}"),
            "no_iron_less": _money(it.get("no_iron_less"), "no_iron_less", f"the no-ironing amount for {name}"),
            "light_starch": _money(it.get("light_starch"), "light_starch", f"light starch for {name}"),
            "heavy_starch": _money(it.get("heavy_starch"), "heavy_starch", f"heavy starch for {name}"),
            "for_who": it.get("for_who") if it.get("for_who") in ("men", "women") else None,
            "at_customer": bool(it.get("at_customer")), "is_active": it.get("is_active") is not False, "sort": i,
        }))
        row = clean[-1][1]
        if row["price"] is not None and row["no_iron_less"] is not None and row["no_iron_less"] > row["price"]:
            raise _bad(f"The no-ironing amount for {name} is more than its price.", "no_iron_less")
    keep = {sid for sid, _ in clean if sid}
    new = []
    for sid, row in clean:
        if not sid:
            new.append({"org_id": org_id, **row})
        elif any(have[sid].get(k) != v for k, v in row.items()):
            db.table("laundry_services").update({**row, "updated_at": _now()}).eq("org_id", org_id).eq("id", sid).execute()
    if new:
        db.table("laundry_services").insert(new).execute()
    for sid in have:
        if sid not in keep:
            db.table("laundry_services").delete().eq("org_id", org_id).eq("id", sid).execute()
    return list_services(db, org_id)


# ---------------------------------------------------------------- fees and delivery
def _speeds(items: list) -> list:
    given = {str(s.get("key")): s for s in items or []}
    out = []
    for key, label in SPEEDS:
        s = given.get(key) or {}
        on = key == "regular" or bool(s.get("on"))
        percent = 0 if key == "regular" else (_money(s.get("percent"), f"{key}_percent", f"the {label} extra fee") or 0)
        if percent > 500:
            raise _bad(f"The {label} extra fee cannot be more than 500%.", f"{key}_percent")
        days = s.get("ready_days")
        if days is None or days == "":
            days = None
        else:
            try:
                if isinstance(days, bool) or float(days) != int(float(days)):
                    raise ValueError
                days = int(float(days))
            except (TypeError, ValueError, OverflowError):
                raise _bad(f"Enter whole days for {label}.", f"{key}_days")
            if not 0 <= days <= 60:
                raise _bad(f"{label} must be ready in 0 to 60 days.", f"{key}_days")
        if on and key != "regular" and days is None:
            raise _bad(f"Say how many days {label} takes, or switch it off.", f"{key}_days")
        out.append({"key": key, "name": label, "on": on, "percent": percent, "ready_days": days})
    return out


def _slots(items: list, field: str) -> list:
    out = []
    for s in items or []:
        label = " ".join(str(s or "").split())
        if not label:
            continue
        if len(label) > 40:
            raise _bad("Keep each time under 40 characters.", field)
        if label not in out:
            out.append(label)
    if len(out) > MAX_SLOTS:
        raise _bad(f"You can have up to {MAX_SLOTS} times.", field)
    return out


def _phone(v: Any, field: str, label: str) -> Optional[str]:
    """An empty box hides that button on the booking page."""
    from app.services.webchat_service import normalise_phone
    if not str(v or "").strip():
        return None
    digits = normalise_phone(v)
    if not digits:
        raise _bad(f"The {label} number does not look right.", field)
    return "+" + digits


def page_info(db, org_id: str) -> dict:
    """The booking page's link, whether it takes orders, and what is still missing before it can."""
    settings = ensure_setup(db, org_id)
    missing = []
    if not any(s.get("is_active") and s.get("price") is not None for s in list_services(db, org_id)):
        missing.append("at least one service with a price")
    if not settings.get("pickup_slots"):
        missing.append("at least one pickup time (under Fees and delivery)")
    return {"slug": settings["slug"], "is_live": bool(settings.get("is_live")), "missing": missing,
            "has_contacts": bool(settings.get("call_phone") or settings.get("whatsapp_phone"))}


def set_live(db, org_id: str, live: bool) -> dict:
    info = page_info(db, org_id)
    if live and info["missing"]:
        raise _bad("Before switching the page on, add " + " and ".join(info["missing"]) + ".", "is_live")
    db.table("laundry_settings").update({"is_live": bool(live), "updated_at": _now()}).eq("org_id", org_id).execute()
    return page_info(db, org_id)


def save_fees(db, org_id: str, data: dict) -> dict:
    ensure_setup(db, org_id)
    if data.get("delivery_fee_to") not in FEE_TO:
        raise _bad("Choose who gets the delivery fee.", "delivery_fee_to")
    if data.get("pay_when") not in PAY_WHEN:
        raise _bad("Choose when the customer pays.", "pay_when")
    areas, seen = [], set()
    for i, a in enumerate(data.get("areas") or []):
        name = _name(a.get("name"), "areas", "area")
        if name.lower() in seen:
            raise _bad(f"'{name}' is listed twice.", "areas")
        seen.add(name.lower())
        areas.append({"org_id": org_id, "name": name, "sort": i,
                      "fee": _money(a.get("fee"), "areas", f"the delivery fee for {name}", empty_ok=False)})
    if len(areas) > MAX_AREAS:
        raise _bad(f"You can have up to {MAX_AREAS} areas.", "areas")
    row = {"delivery_fee_to": data["delivery_fee_to"], "pay_when": data["pay_when"], "speeds": _speeds(data.get("speeds")),
           "pickup_slots": _slots(data.get("pickup_slots"), "pickup_slots"),
           "visit_slots": _slots(data.get("visit_slots"), "visit_slots"),
           "visit_fee": _money(data.get("visit_fee"), "visit_fee", "the visit fee") or 0,
           "call_phone": _phone(data.get("call_phone"), "call_phone", "call"),
           "whatsapp_phone": _phone(data.get("whatsapp_phone"), "whatsapp_phone", "WhatsApp"), "updated_at": _now()}
    db.table("laundry_settings").update(row).eq("org_id", org_id).execute()
    # nothing refers to an area row yet (orders keep the area's name and fee), so replace the list
    db.table("laundry_areas").delete().eq("org_id", org_id).execute()
    if areas:
        db.table("laundry_areas").insert(areas).execute()
    return get_setup(db, org_id)
