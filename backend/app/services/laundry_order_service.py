"""
app/services/laundry_order_service.py
-------------------------------------
LAUNDRY-2 - the booking page: what a customer sees, and the order they place.

The phone only says WHAT was chosen (service ids, quantities, ironing, starch, speed, area, times). Every price is
worked out here from the laundry's own settings, and each order line keeps a copy of the service's name and price,
so later price changes do not alter old orders. A rider's delivery fee is stored to be shown, and is never part of
the total.
"""
from __future__ import annotations

import logging
import re
import secrets
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import laundry_discount_service as discounts
from app.services import laundry_service as base
from app.services.laundry_service import LaundryError, _bad, _rows

logger = logging.getLogger(__name__)

PICKUP_DAYS = 7          # today and the next six days
MAX_QTY = 200            # of one item
MAX_PIECES = 500         # in one order
STARCH = ("none", "light", "heavy")
_LAGOS = timezone(timedelta(hours=1))


def today() -> date:
    return datetime.now(_LAGOS).date()


def _missing(what: str = "This page does not exist.") -> LaundryError:
    return LaundryError("NOT_FOUND", what, 404)


def _text(v: Any, limit: int) -> str:
    return " ".join(str(v or "").split())[:limit]


def _business(db, org_id: str) -> Optional[dict]:
    rows = _rows(db.table("organisations").select("name, vertical").eq("id", org_id).limit(1).execute())
    return rows[0] if rows and rows[0].get("vertical") == "laundry" else None


def _by_slug(db, slug: str) -> tuple[dict, dict]:
    rows = _rows(db.table("laundry_settings").select("*").eq("slug", str(slug or "").lower()).limit(1).execute())
    biz = _business(db, rows[0]["org_id"]) if rows else None
    if not biz:
        raise _missing()
    return rows[0], biz


def _contacts(settings: dict, biz: dict) -> dict:
    return {"name": biz.get("name") or "Laundry", "call_phone": settings.get("call_phone"),
            "whatsapp_phone": settings.get("whatsapp_phone")}


def page(db, slug: str) -> dict:
    """What the booking page shows. Nothing but the contacts while the page is switched off."""
    settings, biz = _by_slug(db, slug)
    out = {**_contacts(settings, biz), "live": bool(settings.get("is_live"))}
    if not out["live"]:
        return out
    org_id = settings["org_id"]
    fields = ("id", "category", "name", "price", "no_iron_less", "light_starch", "heavy_starch", "at_customer", "for_who")
    services = [{k: s.get(k) for k in fields} for s in base.list_services(db, org_id) if s.get("is_active")]
    first = today()
    out.update({
        "categories": [c for c in base.CATEGORIES if any(s["category"] == c for s in services)],
        "services": services,
        "areas": [{"name": a["name"], "fee": a["fee"]} for a in base.list_areas(db, org_id)],
        "speeds": [{k: s.get(k) for k in ("key", "name", "percent", "ready_days")}
                   for s in settings.get("speeds") or [] if s.get("on")],
        "pickup_slots": settings.get("pickup_slots") or [],
        "visit_slots": settings.get("visit_slots") or [],
        "visit_fee": settings.get("visit_fee") or 0,
        "delivery_fee_to": settings.get("delivery_fee_to") or "rider",
        "pay_when": settings.get("pay_when") or "count",
        "days": [(first + timedelta(days=i)).isoformat() for i in range(PICKUP_DAYS)],
        "offers": discounts.public_offers(db, org_id, settings),
    })
    return out


# ---------------------------------------------------------------- placing an order
def _lines(services: dict, items: list) -> list:
    if not items:
        raise _bad("Choose at least one item.", "items")
    out, seen, pieces = [], set(), 0
    for i, it in enumerate(items):
        s = services.get(str(it.get("service_id") or ""))
        if not s:
            raise LaundryError("CHANGED", "The price list has changed. Reload the page and choose again.", 409, "items")
        if s["id"] in seen:
            raise _bad(f"{s['name']} is listed twice.", "items")
        seen.add(s["id"])
        qty = it.get("qty")
        if not isinstance(qty, int) or isinstance(qty, bool) or not 1 <= qty <= MAX_QTY:
            raise _bad(f"Choose from 1 to {MAX_QTY} of {s['name']}.", "items")
        pieces += qty
        ironing = it.get("ironing") is not False
        starch = it.get("starch") or "none"
        if starch not in STARCH:
            raise _bad("Choose none, light or heavy starch.", "items")
        if not ironing and s.get("no_iron_less") is None:
            raise _bad(f"{s['name']} cannot be ordered without ironing.", "items")
        extra = 0.0
        if starch != "none":
            extra = s.get(f"{starch}_starch")
            if extra is None:
                raise _bad(f"{starch.title()} starch is not offered for {s['name']}.", "items")
        unit = None
        if s.get("price") is not None:
            unit = float(s["price"]) + float(extra) - (0.0 if ironing else float(s["no_iron_less"]))
            unit = round(max(unit, 0.0), 2)
        out.append({"service_id": s["id"], "category": s["category"], "name": s["name"],
                    "at_customer": bool(s.get("at_customer")), "qty": qty,
                    "price": s.get("price"), "ironing": ironing, "starch": starch, "unit_total": unit,
                    "line_total": None if unit is None else round(unit * qty, 2),
                    "note": _text(it.get("note"), 200) or None, "sort": i})
    if pieces > MAX_PIECES:
        raise _bad(f"An order can have up to {MAX_PIECES} pieces. Please call us for a bigger job.", "items")
    return out


def _day(v: Any, field: str, what: str) -> date:
    try:
        d = date.fromisoformat(str(v))
    except ValueError:
        raise _bad(f"Choose the {what}.", field)
    if not today() <= d < today() + timedelta(days=PICKUP_DAYS):
        raise _bad(f"Choose a {what} in the next {PICKUP_DAYS} days.", field)
    return d


def _slot(v: Any, slots: list, field: str, what: str) -> Optional[str]:
    if not slots:
        return None
    if v not in slots:
        raise _bad(f"Choose the {what}.", field)
    return v


def price_order(settings: dict, services: list, areas: list, data: dict, rules: Optional[list] = None,
                allow_empty: bool = False) -> dict:
    """Check the choices and work out the money. Writes nothing. allow_empty is a staff "pickup only" order:
    no items until the clothes are counted."""
    items = data.get("items") or []
    lines = [] if allow_empty and not items else _lines({s["id"]: s for s in services if s.get("is_active")}, items)
    take = [x for x in lines if not x["at_customer"]]
    visit = [x for x in lines if x["at_customer"]]
    order: dict = {"speed": "regular", "area_name": None, "pickup_date": None, "pickup_slot": None, "visit_date": None,
                   "visit_slot": None, "ready_by": None, "speed_fee": 0, "visit_fee": 0, "delivery_fee": 0,
                   "delivery_fee_to": settings.get("delivery_fee_to") or "rider", "pay_when": settings.get("pay_when") or "count"}
    order["items_total"] = round(sum(x["line_total"] or 0 for x in lines), 2)
    if take or not lines:
        speed = next((s for s in settings.get("speeds") or [] if s.get("key") == (data.get("speed") or "regular") and s.get("on")), None)
        if not speed:
            raise LaundryError("CHANGED", "That service speed is no longer offered. Reload the page and choose again.", 409, "speed")
        order["speed"] = speed["key"]
        taken = sum(x["line_total"] or 0 for x in take)
        order["speed_fee"] = round(taken * float(speed.get("percent") or 0) / 100, 2)
        pickup = _day(data.get("pickup_date"), "pickup_date", "pickup day")
        order["pickup_date"] = pickup.isoformat()
        order["pickup_slot"] = _slot(data.get("pickup_slot"), settings.get("pickup_slots") or [], "pickup_slot", "pickup time")
        if speed.get("ready_days") is not None:
            order["ready_by"] = (pickup + timedelta(days=int(speed["ready_days"]))).isoformat()
        if areas:
            area = next((a for a in areas if a["name"] == data.get("area")), None)
            if not area:
                raise _bad("Choose your area.", "area")
            order["area_name"], order["delivery_fee"] = area["name"], float(area["fee"] or 0)
    if visit:
        order["visit_date"] = _day(data.get("visit_date"), "visit_date", "visit day").isoformat()
        order["visit_slot"] = _slot(data.get("visit_slot"), settings.get("visit_slots") or [], "visit_slot", "visit time")
        order["visit_fee"] = float(settings.get("visit_fee") or 0)
    order["discount_rules"] = rules or []
    order.update(discounts.money(order))
    order["has_quote"] = not lines or any(x["line_total"] is None for x in lines)
    return {"order": order, "lines": lines}


def _customer(data: dict) -> dict:
    from app.services.webchat_service import normalise_phone
    name = _text(data.get("name"), 80)
    if len(name) < 2:
        raise _bad("Please tell us your name.", "name")
    phone = normalise_phone(data.get("phone"))
    if not phone:
        raise _bad("That phone number does not look right.", "phone")
    address = _text(data.get("address"), 250)
    if len(address) < 5:
        raise _bad("Please give the address we should come to.", "address")
    return {"customer_name": name, "customer_phone": phone, "address": address}


def _find_key(db, org_id: str, key: str) -> Optional[dict]:
    rows = _rows(db.table("laundry_orders").select("public_token, number").eq("org_id", org_id).eq("client_key", key).limit(1).execute())
    return rows[0] if rows else None


def place(db, slug: str, data: dict, on_new=None) -> dict:
    """on_new(org_id, order_id) is called once, only when this call created the order."""
    settings, _biz = _by_slug(db, slug)
    if not settings.get("is_live"):
        raise LaundryError("CLOSED", "We are not taking bookings on this page yet. Please call us.", 409)
    org_id = settings["org_id"]
    key = str(data.get("client_key") or "")
    if not re.fullmatch(r"[A-Za-z0-9-]{16,64}", key):
        raise _bad("Reload the page and try again.", "client_key")
    done = _find_key(db, org_id, key)
    if done:
        return {"token": done["public_token"], "number": done["number"]}
    who = _customer(data)
    rules = discounts.rules_for(db, org_id, settings, who["customer_phone"], data.get("promo_code"), online=True)
    priced = price_order(settings, base.list_services(db, org_id), base.list_areas(db, org_id), data, rules)
    saved = _insert(db, org_id, key, who, priced)
    if not saved.pop("already", False) and on_new:
        on_new(org_id, saved["id"])
    return {"token": saved["public_token"], "number": saved["number"]}


def _insert(db, org_id: str, key: str, who: dict, priced: dict, by_user: Optional[str] = None,
            extra: Optional[dict] = None) -> dict:
    """Save the order, its lines and the first history line. {"already": True} when this key was saved before."""
    row = {"org_id": org_id, "client_key": key, "public_token": secrets.token_urlsafe(32), "status": "new",
           "payment_status": "unpaid", "amount_paid": 0, **who, **priced["order"], **(extra or {})}
    saved = None
    for _try in range(5):                                    # two orders at once can ask for the same number
        last = _rows(db.table("laundry_orders").select("number").eq("org_id", org_id).order("number", desc=True).limit(1).execute())
        row["number"] = (last[0]["number"] if last else 0) + 1
        try:
            saved = _rows(db.table("laundry_orders").insert(dict(row)).execute())[0]
            break
        except Exception as exc:
            done = _find_key(db, org_id, key)
            if done:
                return {**done, "already": True}
            logger.warning("laundry order insert failed: %s", exc)
    if not saved:
        raise LaundryError("TRY_AGAIN", "We could not save your order. Please try again.", 503)
    try:
        if priced["lines"]:
            db.table("laundry_order_lines").insert([{"org_id": org_id, "order_id": saved["id"], **x} for x in priced["lines"]]).execute()
    except Exception:
        db.table("laundry_orders").delete().eq("org_id", org_id).eq("id", saved["id"]).execute()   # no order without its items
        raise
    try:
        db.table("laundry_order_events").insert({"org_id": org_id, "order_id": saved["id"], "status": "new", "by_user": by_user}).execute()
    except Exception as exc:  # S14 - the history line never loses an order
        logger.warning("laundry order event failed: %s", exc)
    return saved


# ---------------------------------------------------------------- an order taken by staff (phone or WhatsApp)
SOURCES = ("phone", "whatsapp")


def lookup(db, org_id: str, phone: Any) -> dict:
    """A returning customer's details and last items, by phone number. Only this business's orders."""
    from app.services.webchat_service import normalise_phone
    number = normalise_phone(phone)
    if not number:
        return {"found": False}
    rows = _rows(db.table("laundry_orders").select("*").eq("org_id", org_id).eq("customer_phone", number)
                 .neq("status", "cancelled").order("number", desc=True).limit(20).execute())
    if not rows:
        return {"found": False}
    active = {s["id"]: s for s in base.list_services(db, org_id) if s.get("is_active")}
    items, last = [], None
    for order in rows:                       # a "pickup only" order not yet counted has no items: look further back
        lines = _rows(db.table("laundry_order_lines").select("*").eq("org_id", org_id).eq("order_id", order["id"]).execute())
        if not lines:
            continue
        last = order
        for x in sorted(lines, key=lambda x: x.get("sort") or 0):
            s = active.get(x.get("service_id"))
            if not s:
                continue
            starch = x.get("starch") or "none"
            if starch != "none" and s.get(f"{starch}_starch") is None:
                starch = "none"
            items.append({"service_id": s["id"], "name": s["name"], "qty": x["qty"], "starch": starch,
                          "ironing": x.get("ironing") is not False or s.get("no_iron_less") is None})
        break
    newest = rows[0]
    return {"found": True, "name": newest.get("customer_name"), "address": newest.get("address"),
            "area": newest.get("area_name"), "items": items,
            "last_total": (last or {}).get("total"), "last_pieces": sum(x["qty"] for x in items)}


def create_by_staff(db, org_id: str, data: dict, user_id: Optional[str]) -> dict:
    """Same prices and discounts as the booking page. With no items it is a "pickup only" order. Works while the
    booking page is switched off. Returns {"id", "new"}."""
    source = data.get("source")
    if source not in SOURCES:
        raise _bad("Choose Phone or WhatsApp.", "source")
    key = str(data.get("client_key") or "")
    if not re.fullmatch(r"[A-Za-z0-9-]{16,64}", key):
        raise _bad("Reload the page and try again.", "client_key")

    def existing():
        return _rows(db.table("laundry_orders").select("id").eq("org_id", org_id).eq("client_key", key).limit(1).execute())
    done = existing()
    if done:
        return {"id": done[0]["id"], "new": False}
    who = _customer(data)
    settings = base.ensure_setup(db, org_id)
    if not data.get("pickup_slot"):
        settings = {**settings, "pickup_slots": []}      # on a call, a time of day is optional
    if not data.get("visit_slot"):
        settings = {**settings, "visit_slots": []}
    rules = discounts.rules_for(db, org_id, settings, who["customer_phone"], None)
    priced = price_order(settings, base.list_services(db, org_id), base.list_areas(db, org_id),
                         {**data, "visit_date": data.get("pickup_date")}, rules, allow_empty=True)
    saved = _insert(db, org_id, key, who, priced, by_user=user_id, extra={"source": source, "created_by": user_id})
    if saved.pop("already", False):
        return {"id": existing()[0]["id"], "new": False}
    return {"id": saved["id"], "new": True}


# ---------------------------------------------------------------- the customer's order page
ORDER_FIELDS = ("number", "status", "customer_name", "area_name", "speed", "pickup_date", "pickup_slot", "visit_date",
                "visit_slot", "ready_by", "items_total", "speed_fee", "visit_fee", "delivery_fee", "delivery_fee_to",
                "total", "has_quote", "pay_when", "payment_status", "created_at", "discount", "discount_label",
                "staff_discount")
LINE_FIELDS = ("service_id", "name", "qty", "ironing", "starch", "unit_total", "line_total", "at_customer", "note")


def track(db, token: str) -> dict:
    rows = _rows(db.table("laundry_orders").select("*").eq("public_token", token).limit(1).execute())
    if not rows:
        raise _missing("We could not find that order.")
    order = rows[0]
    settings = _rows(db.table("laundry_settings").select("*").eq("org_id", order["org_id"]).limit(1).execute())
    biz = _business(db, order["org_id"])
    if not settings or not biz:
        raise _missing("We could not find that order.")
    lines = _rows(db.table("laundry_order_lines").select("*").eq("order_id", order["id"]).execute())
    events = _rows(db.table("laundry_order_events").select("status, created_at").eq("order_id", order["id"]).execute())
    bank = {k: settings[0].get(f"bank_{k}") for k in ("name", "account_name", "account_number")}
    owed = order.get("payment_status") != "paid" and order.get("status") != "cancelled"
    # reward progress shows only once a booking-page order is delivered, so typing someone's number reveals nothing
    reward = discounts.reward_state(db, order["org_id"], settings[0], order.get("customer_phone")) \
        if order.get("status") == "delivered" and (order.get("source") or "online") == "online" else None
    return {**_contacts(settings[0], biz), "slug": settings[0]["slug"], "reward": reward,
            "bank": {"bank": bank["name"], "account_name": bank["account_name"], "account_number": bank["account_number"]}
                    if owed and bank["account_number"] else None,
            "order": {k: order.get(k) for k in ORDER_FIELDS},
            "lines": [{k: x.get(k) for k in LINE_FIELDS} for x in sorted(lines, key=lambda x: x.get("sort") or 0)],
            "events": [{"status": e["status"], "at": e.get("created_at")} for e in events]}
