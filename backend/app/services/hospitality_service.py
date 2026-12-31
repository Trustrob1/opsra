"""
app/services/hospitality_service.py
-----------------------------------
HOSP-1 - hospitality foundation: the business's vertical, properties, per-property settings, unit types with rates,
units (rooms / apartments) and the onboarding wizard. Staff routes live in app/routers/hospitality.py.

Rules
  * org_id always comes from get_current_org (S1); every id from a request is checked against the org here.
  * Money is kobo (integer). Settings are the admin's choice, each with a default.
  * apply_onboarding is idempotent: running it twice never doubles properties, types, units or stock locations.
"""
from __future__ import annotations

import logging
import re
from datetime import date, datetime, timezone
from typing import Any, Optional

from app.services import inventory_service as stock

logger = logging.getLogger(__name__)

VERTICALS = ("general", "hospitality", "laundry")
KINDS = ("hotel", "shortlet")
MAX_UNITS_PER_CALL = 500
MAX_TOTAL_ROOMS = 5000
MAX_FLOORS = 60
MAX_ROOM_NAME = 40
MAX_TYPES = 200   # ROOMS-FLOW-1: a room with its own price is a type of one room, so a hotel can need many
MAX_PROPERTIES = 50

SETTING_DEFAULTS: dict = {
    "check_in_time": "14:00", "check_out_time": "12:00", "currency": "NGN", "charge_lines": [],
    "deposit_required": False, "deposit_type": "percent", "deposit_value": 0, "cancel_cutoff_hours": 24,
    "refund_rule": "full_before_cutoff", "same_day_online": "ready_by_arrival",
    "stock_deduct_on": {"kitchen": "sent", "bar": "sent"},
    "id_details_enabled": False, "id_photo_enabled": False, "id_photo_retention_days": 90,
    "hk_requires_inspection": True,
    "staff_discount_limit_pct": 0,
    "kitchen_screen": True,
    "hk_stock_location_id": None, "hk_default_supplies": [],
    "kitchen_stock_location_id": None, "bar_stock_location_id": None,
    "store_stock_location_id": None,          # STOREREQ-1: the main store, where deliveries arrive first
    "stayover_enabled": False, "stayover_every_days": 1, "stayover_time": "07:00", "stayover_last_run": None,   # STAYOVER-1
    "late_minutes_kitchen": 15, "late_minutes_bar": 15,   # LIVE-1: an order waiting longer than this turns red on Live orders
}
_TIME = re.compile(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
_DEPOSIT_TYPES = ("percent", "fixed", "first_night")
_REFUND_RULES = ("full_before_cutoff", "deposit_kept", "no_refund")
_SAME_DAY = ("off", "ready_by_arrival", "always")
_APPLIES_TO = ("room", "food", "drinks", "all")
_OUTLETS = ("kitchen", "bar")


class HospError(Exception):
    def __init__(self, code: str, message: str, status: int = 422, field: Optional[str] = None):
        super().__init__(message)
        self.code, self.message, self.status, self.field = code, message, status, field


def _bad(message: str, field: Optional[str] = None) -> HospError:
    return HospError("VALIDATION_ERROR", message, 422, field)


def _missing(what: str) -> HospError:
    return HospError("NOT_FOUND", f"{what} not found.", 404)


def _rows(res) -> list:
    data = getattr(res, "data", None)
    if data is None:
        return []
    return data if isinstance(data, list) else [data]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def can_manage(org_ctx: Optional[dict]) -> bool:
    """Owner, operations manager, admin, or a role granted manage_property_settings."""
    role = (org_ctx or {}).get("roles") or {}
    return stock.is_manager(org_ctx) or (role.get("permissions") or {}).get("manage_property_settings") is True


def hotel_staff(org_ctx: Optional[dict]) -> bool:
    """Anyone who works in the hotel: a manager or a role with any hotel permission. Plain CRM roles are not."""
    perms = ((org_ctx or {}).get("roles") or {}).get("permissions") or {}
    keys = ("front_desk", "housekeeping", "hk_supervisor", "guest_services", "pos_cashier", "order_taker", "kitchen", "storekeeper", "view_guest_id")
    return can_manage(org_ctx) or any(perms.get(k) is True for k in keys) or bool(stock.can_handle(org_ctx))


def _text(v: Any, field: str, maxlen: int, required: bool = False) -> Optional[str]:
    s = " ".join(str(v or "").split())
    if not s:
        if required:
            raise _bad("Enter a name.", field)
        return None
    if len(s) > maxlen:
        raise _bad(f"Keep this to {maxlen} characters or fewer.", field)
    return s


def _int(v: Any, field: str, lo: int, hi: int) -> int:
    try:
        if isinstance(v, bool) or (isinstance(v, float) and v != int(v)):
            raise ValueError
        n = int(v)
    except (TypeError, ValueError):
        raise _bad("Enter a whole number.", field)
    if n < lo or n > hi:
        raise _bad(f"Enter a number from {lo} to {hi}.", field)
    return n


# ---------------------------------------------------------------- vertical
def get_vertical(db, org_id: str) -> str:
    """'general' for any business not switched on, and if the column is not there yet (never an error)."""
    try:
        rows = _rows(db.table("organisations").select("vertical").eq("id", org_id).limit(1).execute())
        v = (rows[0].get("vertical") if rows else None) or "general"
        return v if v in VERTICALS else "general"
    except Exception:
        logger.warning("hospitality: vertical lookup failed org=%s", org_id, exc_info=True)
        return "general"


def set_vertical(db, org_id: str, vertical: str) -> dict:
    if vertical not in VERTICALS:
        raise _bad("Choose general, hospitality or laundry.", "vertical")
    rows = _rows(db.table("organisations").select("id").eq("id", org_id).limit(1).execute())
    if not rows:
        raise _missing("Business")
    db.table("organisations").update({"vertical": vertical}).eq("id", org_id).execute()
    return {"org_id": org_id, "vertical": vertical}


# ---------------------------------------------------------------- properties
def list_properties(db, org_id: str, include_inactive: bool = False) -> list:
    rows = _rows(db.table("properties").select("*").eq("org_id", org_id).execute())
    if not include_inactive:
        rows = [r for r in rows if r.get("is_active", True)]
    rows.sort(key=lambda r: str(r.get("name") or "").lower())
    return rows


def _property(db, org_id: str, property_id: Any) -> dict:
    rows = _rows(db.table("properties").select("*").eq("org_id", org_id).eq("id", str(property_id)).limit(1).execute())
    if not rows:
        raise _missing("Property")
    return rows[0]


def _clean_property(body: dict, partial: bool) -> dict:
    out: dict = {}
    if not partial or body.get("name") is not None:
        out["name"] = _text(body.get("name"), "name", 120, required=True)
    if "kind" in body and body["kind"] is not None or not partial:
        kind = body.get("kind") or "hotel"
        if kind not in KINDS:
            raise _bad("Choose hotel or shortlet.", "kind")
        out["kind"] = kind
    for key, mx in (("address", 300), ("city", 80), ("phone", 40), ("email", 200)):
        if key in body:
            out[key] = _text(body.get(key), key, mx)
    if body.get("timezone") is not None:
        out["timezone"] = _text(body["timezone"], "timezone", 60, required=True)
    if "is_active" in body and body["is_active"] is not None:
        out["is_active"] = bool(body["is_active"])
    if "total_rooms" in body:
        out["total_rooms"] = None if body["total_rooms"] is None else _int(body["total_rooms"], "total_rooms", 0, MAX_TOTAL_ROOMS)
    if body.get("floors") is not None:
        out["floors"] = _clean_floors(body["floors"])
    return out


def _clean_floors(floors: Any) -> list:
    """The hotel's floor names, in order, e.g. ["Ground floor", "1st floor"]. Duplicates (ignoring case) are dropped."""
    if not isinstance(floors, list) or len(floors) > MAX_FLOORS:
        raise _bad(f"Add up to {MAX_FLOORS} floors.", "floors")
    out: list = []
    for f in floors:
        name = _text(f, "floors", 20)
        if name and name.lower() not in {x.lower() for x in out}:
            out.append(name)
    return out


def _name_taken(db, org_id: str, table: str, name: str, scope: dict, skip_id: Optional[str] = None) -> bool:
    q = db.table(table).select("id, name").eq("org_id", org_id)
    for k, v in scope.items():
        q = q.eq(k, v)
    return any(str(r.get("name") or "").lower() == name.lower() and str(r["id"]) != str(skip_id)
               for r in _rows(q.execute()))


def create_property(db, org_id: str, body: dict) -> dict:
    data = _clean_property(body, partial=False)
    if len(list_properties(db, org_id, include_inactive=True)) >= MAX_PROPERTIES:
        raise _bad(f"You can have up to {MAX_PROPERTIES} properties.")
    if _name_taken(db, org_id, "properties", data["name"], {}):
        raise _bad("You already have a property with this name.", "name")
    row = {"org_id": org_id, "created_at": _now(), "updated_at": _now(), **data}
    prop = _rows(db.table("properties").insert(row).execute())[0]
    ensure_settings(db, org_id, prop["id"])
    return prop


def update_property(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = _property(db, org_id, property_id)
    patch = _clean_property(body, partial=True)
    if "name" in patch and _name_taken(db, org_id, "properties", patch["name"], {}, skip_id=prop["id"]):
        raise _bad("You already have a property with this name.", "name")
    if not patch:
        return prop
    patch["updated_at"] = _now()
    db.table("properties").update(patch).eq("org_id", org_id).eq("id", prop["id"]).execute()
    return {**prop, **patch}


# ---------------------------------------------------------------- settings
def _clean_charge_lines(lines: Any) -> list:
    if not isinstance(lines, list) or len(lines) > 10:
        raise _bad("Add up to 10 charge lines.", "charge_lines")
    out = []
    for ln in lines:
        if not isinstance(ln, dict):
            raise _bad("Each charge line needs a name and a percentage.", "charge_lines")
        name = _text(ln.get("name"), "charge_lines", 40, required=True)
        try:
            pct = float(ln.get("percent"))
        except (TypeError, ValueError):
            raise _bad("Enter the percentage as a number.", "charge_lines")
        if pct < 0 or pct > 100:
            raise _bad("A percentage is from 0 to 100.", "charge_lines")
        applies = ln.get("applies_to") or "all"
        if applies not in _APPLIES_TO:
            raise _bad("Choose room, food, drinks or all.", "charge_lines")
        out.append({"name": name, "percent": round(pct, 2), "applies_to": applies, "inclusive": bool(ln.get("inclusive"))})
    return out


def _clean_settings(body: dict) -> dict:
    out: dict = {}
    for key in ("check_in_time", "check_out_time"):
        if body.get(key) is not None:
            if not _TIME.match(str(body[key])):
                raise _bad("Use a time like 14:00.", key)
            out[key] = str(body[key])
    if body.get("currency") is not None:
        cur = str(body["currency"]).upper().strip()
        if len(cur) != 3 or not cur.isalpha():
            raise _bad("Use a 3-letter currency code, like NGN.", "currency")
        out["currency"] = cur
    if body.get("charge_lines") is not None:
        out["charge_lines"] = _clean_charge_lines(body["charge_lines"])
    for key in ("deposit_required", "id_details_enabled", "id_photo_enabled", "hk_requires_inspection"):
        if body.get(key) is not None:
            out[key] = bool(body[key])
    if body.get("deposit_type") is not None:
        if body["deposit_type"] not in _DEPOSIT_TYPES:
            raise _bad("Choose percent, fixed or first night.", "deposit_type")
        out["deposit_type"] = body["deposit_type"]
    if body.get("deposit_value") is not None:
        out["deposit_value"] = _int(body["deposit_value"], "deposit_value", 0, 100_000_000_000)
    if body.get("stayover_enabled") is not None:                              # STAYOVER-1
        out["stayover_enabled"] = bool(body["stayover_enabled"])
    if body.get("stayover_every_days") is not None:
        out["stayover_every_days"] = _int(body["stayover_every_days"], "stayover_every_days", 1, 7)
    if body.get("stayover_time") is not None:
        if not _TIME.match(str(body["stayover_time"])):
            raise _bad("Use a time like 07:00.", "stayover_time")
        out["stayover_time"] = str(body["stayover_time"])
    for key in ("late_minutes_kitchen", "late_minutes_bar"):                  # LIVE-1
        if body.get(key) is not None:
            out[key] = _int(body[key], key, 1, 240)
    if body.get("cancel_cutoff_hours") is not None:
        out["cancel_cutoff_hours"] = _int(body["cancel_cutoff_hours"], "cancel_cutoff_hours", 0, 720)
    if body.get("refund_rule") is not None:
        if body["refund_rule"] not in _REFUND_RULES:
            raise _bad("Choose a refund rule from the list.", "refund_rule")
        out["refund_rule"] = body["refund_rule"]
    if body.get("same_day_online") is not None:
        if body["same_day_online"] not in _SAME_DAY:
            raise _bad("Choose off, ready by arrival or always.", "same_day_online")
        out["same_day_online"] = body["same_day_online"]
    if body.get("stock_deduct_on") is not None:
        sd = body["stock_deduct_on"]
        if not isinstance(sd, dict) or any(k not in _OUTLETS or v not in ("sent", "paid") for k, v in sd.items()):
            raise _bad("For the kitchen and the bar, choose sent or paid.", "stock_deduct_on")
        out["stock_deduct_on"] = {**SETTING_DEFAULTS["stock_deduct_on"], **sd}
    for key in ("hk_stock_location_id", "kitchen_stock_location_id", "bar_stock_location_id", "store_stock_location_id"):
        if key in body:
            out[key] = str(body[key]) if body[key] else None
    if body.get("hk_default_supplies") is not None:
        out["hk_default_supplies"] = _clean_supplies(body["hk_default_supplies"], "hk_default_supplies")
    if body.get("hk_block_checkin") is not None:
        out["hk_block_checkin"] = bool(body["hk_block_checkin"])
    if body.get("kitchen_screen") is not None:
        out["kitchen_screen"] = bool(body["kitchen_screen"])
    if body.get("staff_discount_limit_pct") is not None:
        try:
            pct = round(float(body["staff_discount_limit_pct"]), 2)
        except (TypeError, ValueError):
            raise _bad("Enter the discount limit as a number, like 5.", "staff_discount_limit_pct")
        if not 0 <= pct <= 100:
            raise _bad("The discount limit must be between 0 and 100.", "staff_discount_limit_pct")
        out["staff_discount_limit_pct"] = pct
    if "payment_message_template" in body:
        t = str(body.get("payment_message_template") or "").strip()
        if len(t) > 1000:
            raise _bad("Keep the payment message under 1000 characters.", "payment_message_template")
        out["payment_message_template"] = t or None
    if body.get("id_photo_retention_days") is not None:
        out["id_photo_retention_days"] = _int(body["id_photo_retention_days"], "id_photo_retention_days", 1, 3650)
    return out


def _clean_supplies(lines: Any, field: str) -> list:
    """[{product_id, variant, quantity}] for housekeeping supplies. Product ids are checked against the business when used."""
    if not isinstance(lines, list) or len(lines) > 30:
        raise _bad("Add up to 30 supplies.", field)
    out, seen = [], set()
    for n, ln in enumerate(lines):
        if not isinstance(ln, dict) or not ln.get("product_id"):
            raise _bad(f"Supply {n + 1}: choose a product.", field)
        variant = " ".join(str(ln.get("variant") or "").split())[:60]
        key = (str(ln["product_id"]), variant)
        if key in seen:
            raise _bad("A product is in the list twice. Put it on one line.", field)
        seen.add(key)
        out.append({"product_id": str(ln["product_id"]), "variant": variant, "quantity": _int(ln.get("quantity"), field, 1, 1000)})
    return out


def ensure_settings(db, org_id: str, property_id: Any) -> dict:
    rows = _rows(db.table("hospitality_settings").select("*").eq("org_id", org_id)
                 .eq("property_id", str(property_id)).limit(1).execute())
    if rows:
        return rows[0]
    row = {"property_id": str(property_id), "org_id": org_id, **SETTING_DEFAULTS, "updated_at": _now()}
    created = _rows(db.table("hospitality_settings").insert(row).execute())
    return created[0] if created else row


def get_settings(db, org_id: str, property_id: Any) -> dict:
    _property(db, org_id, property_id)
    return {**SETTING_DEFAULTS, **ensure_settings(db, org_id, property_id)}


PLACE_SETTING = {"store": "store_stock_location_id", "kitchen": "kitchen_stock_location_id", "bar": "bar_stock_location_id",
                 "housekeeping": "hk_stock_location_id"}   # LOC-ROLE-1


def autopick_places(db, org_id: str, location: dict) -> int:
    """A stock place whose role is kitchen, bar, housekeeping or store becomes that property setting where it is still empty.
    Never replaces a choice someone already made. Returns how many settings were filled."""
    key = PLACE_SETTING.get(location.get("role") or "")
    if not key or not location.get("is_active", True):
        return 0
    filled = 0
    for prop in list_properties(db, org_id):
        if location.get("property_id") and str(location["property_id"]) != str(prop["id"]):
            continue   # BRANCHES-3b: a branch's own place only fills that branch's settings
        current = ensure_settings(db, org_id, prop["id"])
        if current.get(key):
            continue
        db.table("hospitality_settings").update({key: str(location["id"]), "updated_at": _now()}) \
            .eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()
        filled += 1
    return filled


def update_settings(db, org_id: str, property_id: Any, body: dict) -> dict:
    _property(db, org_id, property_id)
    current = ensure_settings(db, org_id, property_id)
    patch = _clean_settings(body)
    final = {**SETTING_DEFAULTS, **current, **patch}
    for key in ("hk_stock_location_id", "kitchen_stock_location_id", "bar_stock_location_id", "store_stock_location_id"):
        if final.get(key) and key in patch:
            try:
                stock._location(db, org_id, final[key])
            except stock.StockError:
                raise _bad("Choose one of your stock places.", key)
    if final["id_photo_enabled"] and not final["id_details_enabled"]:
        raise _bad("Turn on ID details first; the ID photo goes with them.", "id_photo_enabled")
    if final["deposit_required"] and final["deposit_type"] == "percent" and not 0 <= final["deposit_value"] <= 100:
        raise _bad("A percentage deposit is from 0 to 100.", "deposit_value")
    if patch:
        patch["updated_at"] = _now()
        db.table("hospitality_settings").update(patch).eq("org_id", org_id).eq("property_id", str(property_id)).execute()
    return {**final, "updated_at": patch.get("updated_at") or current.get("updated_at")}


# ---------------------------------------------------------------- unit types and rates
def list_unit_types(db, org_id: str, property_id: Any) -> list:
    _property(db, org_id, property_id)
    rows = [r for r in _rows(db.table("unit_types").select("*").eq("org_id", org_id)
                             .eq("property_id", str(property_id)).execute()) if r.get("is_active", True)]
    rows.sort(key=lambda r: (int(r.get("position") or 0), str(r.get("name") or "").lower()))
    return rows


def _unit_type(db, org_id: str, type_id: Any) -> dict:
    rows = _rows(db.table("unit_types").select("*").eq("org_id", org_id).eq("id", str(type_id)).limit(1).execute())
    if not rows:
        raise _missing("Room type")
    return rows[0]


def _clean_type(body: dict, partial: bool) -> dict:
    out: dict = {}
    if not partial or body.get("name") is not None:
        out["name"] = _text(body.get("name"), "name", 80, required=True)
    if "description" in body:
        out["description"] = _text(body.get("description"), "description", 2000)
    if body.get("max_guests") is not None:
        out["max_guests"] = _int(body["max_guests"], "max_guests", 1, 50)
    if body.get("base_rate_kobo") is not None:
        out["base_rate_kobo"] = _int(body["base_rate_kobo"], "base_rate_kobo", 0, 100_000_000_000)
    return out


def create_unit_type(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = _property(db, org_id, property_id)
    data = _clean_type(body, partial=False)
    existing = list_unit_types(db, org_id, prop["id"])
    if len(existing) >= MAX_TYPES:
        raise _bad(f"You can have up to {MAX_TYPES} room types.")
    if any(str(t["name"]).lower() == data["name"].lower() for t in existing):
        raise _bad("You already have a room type with this name.", "name")
    row = {"org_id": org_id, "property_id": prop["id"], "position": len(existing),
           "max_guests": 2, "base_rate_kobo": 0, "created_at": _now(), "updated_at": _now(), **data}
    return _rows(db.table("unit_types").insert(row).execute())[0]


def update_unit_type(db, org_id: str, type_id: Any, body: dict) -> dict:
    ut = _unit_type(db, org_id, type_id)
    patch = _clean_type(body, partial=True)
    if "name" in patch and _name_taken(db, org_id, "unit_types", patch["name"], {"property_id": ut["property_id"]}, ut["id"]):
        raise _bad("You already have a room type with this name.", "name")
    if body.get("is_active") is False:
        if any(u.get("is_active", True) for u in _rows(db.table("units").select("id, is_active").eq("org_id", org_id)
                                                       .eq("unit_type_id", ut["id"]).execute())):
            raise _bad("Move or turn off the rooms of this type first.", "is_active")
        patch["is_active"] = False
    elif body.get("is_active") is True:
        patch["is_active"] = True
    if not patch:
        return ut
    patch["updated_at"] = _now()
    db.table("unit_types").update(patch).eq("org_id", org_id).eq("id", ut["id"]).execute()
    return {**ut, **patch}


def _date(v: Any, field: str) -> date:
    try:
        return date.fromisoformat(str(v))
    except ValueError:
        raise _bad("Use a date like 2026-12-24.", field)


def list_rate_overrides(db, org_id: str, type_id: Any) -> list:
    ut = _unit_type(db, org_id, type_id)
    rows = _rows(db.table("rate_overrides").select("*").eq("org_id", org_id).eq("unit_type_id", ut["id"]).execute())
    rows.sort(key=lambda r: str(r.get("start_date")))
    return rows


def add_rate_override(db, org_id: str, type_id: Any, body: dict) -> dict:
    ut = _unit_type(db, org_id, type_id)
    start, end = _date(body.get("start_date"), "start_date"), _date(body.get("end_date"), "end_date")
    if end < start:
        raise _bad("The end date can't be before the start date.", "end_date")
    rate = _int(body.get("rate_kobo"), "rate_kobo", 0, 100_000_000_000)
    for o in list_rate_overrides(db, org_id, ut["id"]):   # overlapping ranges would make the price ambiguous
        if start <= date.fromisoformat(str(o["end_date"])) and end >= date.fromisoformat(str(o["start_date"])):
            raise _bad("These dates overlap another special rate. Change or remove that one first.", "start_date")
    row = {"org_id": org_id, "unit_type_id": ut["id"], "label": _text(body.get("label"), "label", 80),
           "start_date": start.isoformat(), "end_date": end.isoformat(), "rate_kobo": rate, "created_at": _now()}
    return _rows(db.table("rate_overrides").insert(row).execute())[0]


def delete_rate_override(db, org_id: str, override_id: Any) -> None:
    rows = _rows(db.table("rate_overrides").select("id").eq("org_id", org_id).eq("id", str(override_id)).limit(1).execute())
    if not rows:
        raise _missing("Special rate")
    db.table("rate_overrides").delete().eq("org_id", org_id).eq("id", str(override_id)).execute()


def rate_for_night(db, org_id: str, type_id: Any, night: date) -> int:
    """The nightly rate in kobo: a special rate covering that night, else the type's base rate."""
    ut = _unit_type(db, org_id, type_id)
    for o in list_rate_overrides(db, org_id, ut["id"]):
        if date.fromisoformat(str(o["start_date"])) <= night <= date.fromisoformat(str(o["end_date"])):
            return int(o["rate_kobo"])
    return int(ut.get("base_rate_kobo") or 0)


# ---------------------------------------------------------------- units
def number_units(prefix: str = "", start: int = 1, count: int = 1, floors: int = 0, per_floor: int = 0) -> list:
    """Unit numbers. Two ways:
       - a run:    prefix + start..start+count-1            ("A", 1, 3 -> A1, A2, A3)
       - by floor: floor * 100 + 1..per_floor, for floors 1..floors   (2 floors x 3 -> 101,102,103,201,202,203)"""
    prefix = (prefix or "").strip()
    if floors:
        if per_floor < 1 or per_floor > 99 or floors > 99:
            raise _bad("Use 1 to 99 rooms per floor and up to 99 floors.", "per_floor")
        out = [f"{prefix}{f * 100 + n}" for f in range(1, floors + 1) for n in range(1, per_floor + 1)]
    else:
        if count < 1:
            raise _bad("Add at least one room.", "count")
        out = [f"{prefix}{n}" for n in range(start, start + count)]
    if len(out) > MAX_UNITS_PER_CALL:
        raise _bad(f"Add up to {MAX_UNITS_PER_CALL} rooms at a time.", "count")
    if any(len(n) > 20 for n in out):
        raise _bad("A room number can be up to 20 characters.", "prefix")
    return out


def clean_room_names(names: Any) -> list:
    """Room names typed by the owner (one per room), e.g. "Garden View". Blank lines and repeats are ignored."""
    if not isinstance(names, list):
        raise _bad("Send the room names as a list.", "names")
    out: list = []
    for n in names:
        name = " ".join(str(n or "").split())
        if not name:
            continue
        if len(name) > MAX_ROOM_NAME:
            raise _bad(f"A room name can be up to {MAX_ROOM_NAME} characters.", "names")
        if name.lower() not in {x.lower() for x in out}:
            out.append(name)
    if not out:
        raise _bad("Add at least one room name.", "names")
    if len(out) > MAX_UNITS_PER_CALL:
        raise _bad(f"Add up to {MAX_UNITS_PER_CALL} rooms at a time.", "names")
    return out


def list_units(db, org_id: str, property_id: Any) -> list:
    _property(db, org_id, property_id)
    rows = [r for r in _rows(db.table("units").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).execute())
            if r.get("is_active", True)]
    rows.sort(key=lambda r: ([int(p) if p.isdigit() else 0 for p in re.findall(r"\d+", str(r["number"]))], str(r["number"])))
    return rows


def create_units(db, org_id: str, property_id: Any, type_id: Any, body: dict) -> dict:
    """Add rooms of one type. Numbers already used in the property are skipped (idempotent), never duplicated."""
    prop = _property(db, org_id, property_id)
    ut = _unit_type(db, org_id, type_id)
    if str(ut["property_id"]) != str(prop["id"]):
        raise _bad("This room type belongs to another property.", "unit_type_id")
    if body.get("names") is not None:
        numbers = clean_room_names(body["names"])
    else:
        numbers = number_units(body.get("prefix") or "", _int(body.get("start", 1), "start", 0, 99999),
                               _int(body.get("count", 1), "count", 0, MAX_UNITS_PER_CALL) if not body.get("floors") else 1,
                               _int(body.get("floors") or 0, "floors", 0, 99), _int(body.get("per_floor") or 0, "per_floor", 0, 99))
    taken = {str(u["number"]).lower() for u in _rows(db.table("units").select("number").eq("org_id", org_id)
                                                    .eq("property_id", prop["id"]).execute())}
    new = [n for n in numbers if n.lower() not in taken]
    from app.services import hotel_plan_service as hotel_plan   # PLAN-HOTEL-1: rooms the plan includes
    hotel_plan.check_room_limit(db, org_id, len(new))
    created = []
    for n in new:
        created.append(_rows(db.table("units").insert({
            "org_id": org_id, "property_id": prop["id"], "unit_type_id": ut["id"], "number": n,
            "floor": _text(body.get("floor"), "floor", 20), "hk_status": "clean", "is_active": True,
            "created_at": _now(), "updated_at": _now()}).execute())[0])
    return {"created": created, "skipped": [n for n in numbers if n.lower() in taken]}


def update_unit(db, org_id: str, unit_id: Any, body: dict) -> dict:
    rows = _rows(db.table("units").select("*").eq("org_id", org_id).eq("id", str(unit_id)).limit(1).execute())
    if not rows:
        raise _missing("Room")
    unit, patch = rows[0], {}
    if body.get("number") is not None:
        num = _text(body["number"], "number", MAX_ROOM_NAME, required=True)
        clash = any(str(u["number"]).lower() == num.lower() and str(u["id"]) != str(unit["id"])
                    for u in _rows(db.table("units").select("id, number").eq("org_id", org_id)
                                   .eq("property_id", unit["property_id"]).execute()))
        if clash:
            raise _bad("Another room already has this number.", "number")
        patch["number"] = num
    if body.get("unit_type_id") is not None:
        ut = _unit_type(db, org_id, body["unit_type_id"])
        if str(ut["property_id"]) != str(unit["property_id"]):
            raise _bad("This room type belongs to another property.", "unit_type_id")
        patch["unit_type_id"] = ut["id"]
    if "floor" in body:
        patch["floor"] = _text(body.get("floor"), "floor", 20)
    if body.get("is_active") is not None:
        patch["is_active"] = bool(body["is_active"])
        if patch["is_active"] and unit.get("is_active") is False:   # PLAN-HOTEL-1: bringing a room back counts
            from app.services import hotel_plan_service as hotel_plan
            hotel_plan.check_room_limit(db, org_id, 1)
    if not patch:
        return unit
    patch["updated_at"] = _now()
    db.table("units").update(patch).eq("org_id", org_id).eq("id", unit["id"]).execute()
    return {**unit, **patch}


# ---------------------------------------------------------------- onboarding
STEPS = 7   # property, room types, rooms, stock places, team, payments, review


def get_onboarding(db, org_id: str) -> dict:
    rows = _rows(db.table("hospitality_onboarding").select("*").eq("org_id", org_id).limit(1).execute())
    if rows:
        r = rows[0]
        return {"step": r.get("step") or 1, "answers": r.get("answers") or {}, "property_id": r.get("property_id"),
                "completed": bool(r.get("completed_at")), "total_steps": STEPS}
    return {"step": 1, "answers": {}, "property_id": None, "completed": False, "total_steps": STEPS}


def save_onboarding(db, org_id: str, step: int, answers: dict) -> dict:
    """Saves progress. Answers are merged into what is already saved, so skipping a step loses nothing.
    Once a set-up has been finished, the next save starts a new one (another property): nothing carries over."""
    step = _int(step, "step", 1, STEPS)
    if not isinstance(answers, dict) or len(str(answers)) > 20000:
        raise _bad("These answers are too long.", "answers")
    cur = get_onboarding(db, org_id)
    merged = {**({} if cur["completed"] else cur["answers"]), **answers}
    row = {"org_id": org_id, "step": step, "answers": merged, "updated_at": _now()}
    if cur["completed"]:
        row.update({"completed_at": None, "property_id": None})
    exists = _rows(db.table("hospitality_onboarding").select("org_id").eq("org_id", org_id).limit(1).execute())
    if exists:
        db.table("hospitality_onboarding").update({k: v for k, v in row.items() if k != "org_id"}).eq("org_id", org_id).execute()
    else:
        db.table("hospitality_onboarding").insert(row).execute()
    return get_onboarding(db, org_id)


def _stock_places(answers: dict) -> list:
    places = ["Main store", "Linen room"]
    if answers.get("has_kitchen"):
        places.append("Kitchen")
    if answers.get("has_bar"):
        places.append("Bar")
    if answers.get("has_minibars"):
        places.append("Mini-bars")
    return places


_PLACE_ROLE = {"Main store": "store", "Linen room": "housekeeping", "Kitchen": "kitchen", "Bar": "bar", "Mini-bars": "frontdesk"}


def _place_branches(db, org_id: str, places: list, others: list, shared: bool) -> None:
    """BRANCHES-3b, when a property is added: places nobody has given a branch become the first property's (only when
    there was just one, so it is certain whose they are). With a shared store, that property's stores are shared by all."""
    for loc in places:
        is_store = loc.get("role") == "store" or loc.get("kind") == "warehouse"
        if shared and is_store:
            if loc.get("property_id"):
                stock.update_location(db, org_id, loc["id"], {"property_id": None})
                loc["property_id"] = None
        elif not loc.get("property_id") and len(others) == 1:
            stock.update_location(db, org_id, loc["id"], {"property_id": others[0]["id"]})
            loc["property_id"] = others[0]["id"]


def plan_setup_rooms(types: list, floors: list) -> list:
    """The room numbers the set-up will make, per room type: [[(floor name or None, [numbers]), ...], ...].
    Numbers carry on from one type to the next, so two types on the same floor never both start at 101.
    Worked out from the answers alone, so running the set-up twice makes nothing new.
    Mirrored on screen by planSetupRooms in roomLogic.js."""
    on_level: dict = {}     # (prefix, floor number) -> rooms already numbered there
    running: dict = {}      # prefix -> highest running number used
    out = []
    for t in types:
        prefix = str(t.get("prefix") or "")[:10]
        key = prefix.lower()
        groups: list = []
        nf = _int(t.get("floors") or 0, "floors", 0, 99)
        if nf:
            per = _int(t.get("per_floor") or 0, "per_floor", 0, 99)
            first = _int(t.get("first_floor") or 0, "floors", 0, MAX_FLOORS - 1)
            if per < 1:
                raise _bad("Use 1 to 99 rooms per floor and up to 99 floors.", "per_floor")
            for i in range(first, first + nf):
                done = on_level.get((key, i), 0)
                if done + per > 99:
                    raise _bad("One floor can have up to 99 numbered rooms.", "per_floor")
                on_level[(key, i)] = done + per
                groups.append((floors[i] if i < len(floors) else None,
                               [f"{prefix}{(i + 1) * 100 + done + n}" for n in range(1, per + 1)]))
        else:
            count = _int(t.get("count") or 0, "count", 0, MAX_UNITS_PER_CALL)
            if count:
                start = max(_int(t.get("start", 1), "start", 0, 99999), running.get(key, -1) + 1)
                running[key] = start + count - 1
                groups.append((t.get("floor") or None, [f"{prefix}{n}" for n in range(start, start + count)]))
        out.append(groups)
    return out


def apply_onboarding(db, org_id: str) -> dict:
    """Creates what the saved answers describe. Idempotent: an existing property, type, room number or stock place is
    reused, never duplicated. Answers: property{name,kind,address,city,phone,floors[names]}, room_types[{name,max_guests,
    base_rate_kobo, floors,per_floor,first_floor | count,start,floor, prefix}], has_kitchen/has_bar/has_minibars, settings{...}."""
    state = get_onboarding(db, org_id)
    a = state["answers"]
    prop_in = a.get("property") or {}
    if not prop_in.get("name"):
        raise _bad("Add your property's name first.", "property")
    existing = next((p for p in list_properties(db, org_id, include_inactive=True)
                     if str(p["name"]).lower() == str(prop_in["name"]).strip().lower()), None)
    # Work out every room first, and ask the plan about all of them, so a refusal leaves nothing half set up
    types = (a.get("room_types") or [])[:MAX_TYPES]
    planned = plan_setup_rooms(types, _clean_floors(prop_in.get("floors") or []))
    wanted = {n.lower() for groups in planned for _, numbers in groups for n in numbers}
    if existing:
        wanted -= {str(u["number"]).lower() for u in _rows(db.table("units").select("number").eq("org_id", org_id)
                                                          .eq("property_id", existing["id"]).execute())}
    from app.services import hotel_plan_service as hotel_plan
    hotel_plan.check_room_limit(db, org_id, len(wanted))
    prop = existing or create_property(db, org_id, prop_in)
    if a.get("settings"):
        update_settings(db, org_id, prop["id"], a["settings"])
    created_units = 0
    for t, groups in zip(types, planned):
        name = _text(t.get("name"), "room_types", 80, required=True)
        ut = next((x for x in list_unit_types(db, org_id, prop["id"]) if str(x["name"]).lower() == name.lower()), None)
        if not ut:
            ut = create_unit_type(db, org_id, prop["id"], {
                "name": name, "max_guests": t.get("max_guests", 2), "base_rate_kobo": t.get("base_rate_kobo", 0)})
        for floor, numbers in groups:
            created_units += len(create_units(db, org_id, prop["id"], ut["id"], {"names": numbers, "floor": floor})["created"])
    places = []
    rows = stock.list_locations(db, org_id)
    # BRANCHES-3b: another property is another branch - it gets its own places, or restocks from a shared store
    others = [p for p in list_properties(db, org_id) if str(p["id"]) != str(prop["id"])]
    shared = bool(others) and a.get("stock_source") == "shared"
    if others:
        _place_branches(db, org_id, rows, others, shared)
    have = {str(l.get("name") or "").lower(): l for l in rows}
    for kind in _stock_places(a):
        if shared and kind == "Main store":
            continue
        # HOTEL-SELL-POINTS-1: the drinks place can be named after the sales point that keeps them ("Front desk")
        label = (str(a.get("bar_place_name") or "").strip() or kind) if kind == "Bar" else kind
        name = f"{label} - {prop['name']}"[:100] if others else label
        # HOTEL-SETUP-PLAN-3: a first branch's place keeps its plain name after a second branch is added; don't make it twice
        loc = have.get(name.lower()) or next((l for l in rows if str(l.get("name") or "").lower() == label.lower()
                                              and str(l.get("property_id")) == str(prop["id"])), None)
        if not loc and kind == "Bar":      # the branch already has a bar place (maybe under another name): never a second one
            loc = next((l for l in rows if l.get("role") == "bar" and str(l.get("property_id")) == str(prop["id"])), None)
        if not loc:
            # STOCK-IMPORT-3: each place says what it is for (so the kitchen, bar and housekeeping settings fill in by themselves)
            # and keeps the old behaviour: no owner-approval tick.
            loc = stock.create_location(db, org_id, {"name": name, "role": _PLACE_ROLE.get(kind), "needs_approval": False,
                                                     "property_id": prop["id"]})
        if loc.get("role") in PLACE_SETTING:
            autopick_places(db, org_id, loc)
        places.append(name)
    if shared:   # the new branch's store setting points at a shared store, when there is one
        for loc in stock.list_locations(db, org_id):
            if loc.get("role") == "store" and not loc.get("property_id"):
                autopick_places(db, org_id, loc)
                break
    stock_on = False
    try:   # the hotel's stock places exist now: switch stock on (a new hotel has nothing to copy in)
        if not stock.stock_on(db, org_id):
            stock.save_settings(db, org_id, None, {"enabled": True})
        stock_on = True
    except Exception:
        logging.getLogger(__name__).warning("stock not switched on during set-up", exc_info=True)
    now = _now()
    db.table("hospitality_onboarding").update({"property_id": prop["id"], "step": STEPS, "completed_at": now,
                                               "updated_at": now}).eq("org_id", org_id).execute()
    return {"property_id": prop["id"], "units_created": created_units, "stock_places": places, "stock_on": stock_on, "completed": True}
