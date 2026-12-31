"""
app/services/laundry_discount_service.py
----------------------------------------
LAUNDRY-4 - discounts. Only one of promo code, first order or bulk applies to an order: the one that saves the
customer most. A staff discount is added on top. Discounts come off the items only, never off the speed, visit or
delivery fees. An order keeps what it qualified for, so the amount is worked out again after the items are counted.
"""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import laundry_service as base
from app.services.laundry_service import LaundryError, _bad, _money, _now, _rows

KINDS = ("percent", "amount")
MAX_PROMOS = 30
_LAGOS = timezone(timedelta(hours=1))


def _today() -> date:
    return datetime.now(_LAGOS).date()


def _code(v: Any) -> str:
    return re.sub(r"\s+", "", str(v or "")).upper()


def _percent(v: Any, field: str, what: str) -> float:
    n = _money(v, field, what) or 0
    if n > 100:
        raise _bad(f"{what} cannot be more than 100%.", field)
    return n


# ---------------------------------------------------------------- the arithmetic
def amount_of(kind: str, value: Any, on: float) -> float:
    on = max(float(on), 0.0)
    off = on * float(value or 0) / 100 if kind == "percent" else float(value or 0)
    return round(min(max(off, 0.0), on), 2)


def best(rules: list, items_total: float) -> tuple[float, Optional[dict]]:
    """The rule that takes the most off these items (bulk only once the items reach its amount)."""
    top, chosen = 0.0, None
    for r in rules or []:
        if r.get("source") == "bulk" and float(items_total) < float(r.get("min") or 0):
            continue
        off = amount_of(r.get("kind"), r.get("value"), items_total)
        if off > top:
            top, chosen = off, r
    return top, chosen


def money(order: dict) -> dict:
    """discount, staff_discount and total for an order's items and fees. A rider's fee is never in the total."""
    items = float(order.get("items_total") or 0)
    off, rule = best(order.get("discount_rules") or [], items)
    staff = 0.0
    if order.get("staff_discount_type"):
        asked = amount_of(order["staff_discount_type"], order.get("staff_discount_value"), items)
        staff = round(min(asked, items - off), 2)
    ours = float(order.get("delivery_fee") or 0) if order.get("delivery_fee_to") == "laundry" else 0
    total = items - off - staff + float(order.get("speed_fee") or 0) + float(order.get("visit_fee") or 0) + ours
    return {"discount": off, "discount_label": rule.get("label") if rule else None,
            "discount_code": rule.get("code") if rule else None, "staff_discount": staff, "total": round(max(total, 0), 2)}


# ---------------------------------------------------------------- what an order qualifies for
def _promos(db, org_id: str) -> list:
    rows = _rows(db.table("laundry_promos").select("*").eq("org_id", org_id).execute())
    return sorted(rows, key=lambda r: r.get("code") or "")


def _usable(promo: dict) -> bool:
    ends = promo.get("ends_on")
    return bool(promo.get("is_active")) and (not ends or str(ends)[:10] >= _today().isoformat())


def find_promo(db, org_id: str, code: Any) -> dict:
    wanted = _code(code)
    for p in _promos(db, org_id):
        if p["code"] == wanted and _usable(p):
            return {"code": p["code"], "kind": p["kind"], "value": float(p["value"])}
    raise _bad("That promo code is not valid or has ended.", "promo_code")


def _label(source: str, kind: str, value: float, code: str = "") -> str:
    off = f"{value:g}% off items" if kind == "percent" else f"₦{value:,.0f} off items"
    name = {"promo": f"Code {code}", "first": "First order", "bulk": "Bulk discount"}[source]
    return f"{name}, {off}"


def rules_for(db, org_id: str, settings: dict, phone: str, promo_code: Any) -> list:
    out = []
    if _code(promo_code):
        p = find_promo(db, org_id, promo_code)
        out.append({"source": "promo", **p, "label": _label("promo", p["kind"], p["value"], p["code"])})
    first = float(settings.get("first_order_percent") or 0)
    if settings.get("first_order_on") and first > 0:
        had = _rows(db.table("laundry_orders").select("id").eq("org_id", org_id).eq("customer_phone", phone)
                    .neq("status", "cancelled").limit(1).execute())
        if not had:
            out.append({"source": "first", "kind": "percent", "value": first, "label": _label("first", "percent", first)})
    bulk = float(settings.get("bulk_percent") or 0)
    if settings.get("bulk_on") and bulk > 0:
        out.append({"source": "bulk", "kind": "percent", "value": bulk, "min": float(settings.get("bulk_min") or 0),
                    "label": _label("bulk", "percent", bulk)})
    return out


def public_offers(db, org_id: str, settings: dict) -> dict:
    """What the booking page may show. Never says whether a phone number has ordered before."""
    bulk = float(settings.get("bulk_percent") or 0)
    first = float(settings.get("first_order_percent") or 0)
    return {"has_promo": any(_usable(p) for p in _promos(db, org_id)),
            "first_percent": first if settings.get("first_order_on") else 0,
            "bulk": {"percent": bulk, "min": float(settings.get("bulk_min") or 0)}
                    if settings.get("bulk_on") and bulk > 0 else None}


# ---------------------------------------------------------------- the owner's discount screen
def get(db, org_id: str) -> dict:
    s = base.ensure_setup(db, org_id)
    used: dict = {}
    for o in _rows(db.table("laundry_orders").select("discount_code, status").eq("org_id", org_id)
                   .neq("status", "cancelled").limit(5000).execute()):
        if o.get("discount_code"):
            used[o["discount_code"]] = used.get(o["discount_code"], 0) + 1
    return {"promos": [{"code": p["code"], "kind": p["kind"], "value": float(p["value"]), "ends_on": p.get("ends_on"),
                        "is_active": bool(p.get("is_active")), "used": used.get(p["code"], 0)} for p in _promos(db, org_id)],
            "first_order_on": bool(s.get("first_order_on")), "first_order_percent": float(s.get("first_order_percent") or 0),
            "bulk_on": bool(s.get("bulk_on")), "bulk_min": float(s.get("bulk_min") or 0),
            "bulk_percent": float(s.get("bulk_percent") or 0)}


def save(db, org_id: str, data: dict) -> dict:
    """Everything is checked before anything is written."""
    base.ensure_setup(db, org_id)
    promos, seen = [], set()
    for p in data.get("promos") or []:
        code = _code(p.get("code"))
        if not re.fullmatch(r"[A-Z0-9]{3,20}", code):
            raise _bad("A promo code is 3 to 20 letters or numbers.", "promos")
        if code in seen:
            raise _bad(f"{code} is listed twice.", "promos")
        seen.add(code)
        kind = p.get("kind")
        if kind not in KINDS:
            raise _bad(f"Choose percent or amount for {code}.", "promos")
        value = _percent(p.get("value"), "promos", f"The discount for {code}") if kind == "percent" \
            else (_money(p.get("value"), "promos", f"the discount for {code}") or 0)
        if value <= 0:
            raise _bad(f"Enter the discount for {code}.", "promos")
        ends = str(p.get("ends_on") or "").strip() or None
        if ends:
            try:
                ends = date.fromisoformat(ends).isoformat()
            except ValueError:
                raise _bad(f"Choose a proper end date for {code}.", "promos")
        promos.append({"org_id": org_id, "code": code, "kind": kind, "value": value, "ends_on": ends,
                       "is_active": p.get("is_active") is not False})
    if len(promos) > MAX_PROMOS:
        raise _bad(f"You can have up to {MAX_PROMOS} promo codes.", "promos")
    first = _percent(data.get("first_order_percent"), "first_order_percent", "The first order discount")
    bulk = _percent(data.get("bulk_percent"), "bulk_percent", "The bulk discount")
    bulk_min = _money(data.get("bulk_min"), "bulk_min", "the bulk amount") or 0
    if data.get("first_order_on") and first <= 0:
        raise _bad("Enter the first order percentage, or switch it off.", "first_order_percent")
    if data.get("bulk_on") and (bulk <= 0 or bulk_min <= 0):
        raise _bad("Enter the bulk amount and percentage, or switch it off.", "bulk_percent")
    db.table("laundry_settings").update({
        "first_order_on": bool(data.get("first_order_on")), "first_order_percent": first,
        "bulk_on": bool(data.get("bulk_on")), "bulk_min": bulk_min, "bulk_percent": bulk, "updated_at": _now(),
    }).eq("org_id", org_id).execute()
    db.table("laundry_promos").delete().eq("org_id", org_id).execute()
    if promos:
        db.table("laundry_promos").insert(promos).execute()
    return get(db, org_id)


# ---------------------------------------------------------------- staff discount on one order
def set_staff(db, org_id: str, order_id: str, kind: Any, value: Any, reason: Any, user_id: Optional[str]) -> None:
    """kind None removes it."""
    rows = _rows(db.table("laundry_orders").select("*").eq("org_id", org_id).eq("id", order_id).limit(1).execute())
    if not rows:
        raise LaundryError("NOT_FOUND", "That order was not found.", 404)
    order = rows[0]
    if order["status"] == "cancelled":
        raise _bad("This order was cancelled.", "staff_discount")
    if order["payment_status"] == "paid":
        raise _bad("This order is marked paid. Undo the payment before changing the discount.", "staff_discount")
    if kind is None:
        row = {"staff_discount_type": None, "staff_discount_value": None, "staff_discount_reason": None, "staff_discount_by": None}
    else:
        if kind not in KINDS:
            raise _bad("Choose amount or percent.", "staff_discount")
        amount = _percent(value, "staff_discount", "The discount") if kind == "percent" \
            else (_money(value, "staff_discount", "the discount") or 0)
        if amount <= 0:
            raise _bad("Enter how much to take off.", "staff_discount")
        why = " ".join(str(reason or "").split())[:200]
        if len(why) < 3:
            raise _bad("Say why you are giving this discount.", "reason")
        row = {"staff_discount_type": kind, "staff_discount_value": amount, "staff_discount_reason": why,
               "staff_discount_by": user_id}
    worked = money({**order, **row})
    db.table("laundry_orders").update({**row, **worked, "updated_at": _now()}).eq("org_id", org_id).eq("id", order_id).execute()
