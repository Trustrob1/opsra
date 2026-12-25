"""HOSP-9b: guest services asked for from the QR code in the room: laundry, car wash and other hotel services, housekeeping requests (towels,
a clean room) and problem reports. The hotel switches services on or off and sets their prices. The guest proves who they are with their surname.
Services and housekeeping requests wait for staff; a problem report goes straight onto the housekeeping problems list. Money travels as kobo."""
from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import hotel_alerts as alerts
from app.services import folio_service as folio
from app.services import hospitality_guest_calls as gcalls
from app.services import hospitality_online_service as online
from app.services import hospitality_online_topup_service as tu
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
KINDS = ("laundry", "car_wash", "airport_pickup", "shuttle", "taxi", "other")
TRANSPORT = ("airport_pickup", "shuttle", "taxi")
HANDLERS = ("front_desk", "housekeeping", "guest_services")           # ROOM-REQ-1: which job handles a service
TIMINGS = ("before", "after", "deposit")                              # when the guest pays
PAY_CHOICES = ("room_bill", "cash", "card", "bank_transfer", "pos")   # how the guest pays
ACCEPTS = ("cash", "bank_transfer", "pos")                            # what an outside provider takes
DESK_PAY = ("room_bill", "cash", "bank_transfer", "pos")              # what the desk can record when it marks a request done
PAY_WORDS = {"room_bill": "room bill", "cash": "cash", "card": "card", "bank_transfer": "bank transfer", "pos": "POS"}
PROVIDER_STEPS = {"accept": ("sent", "accepted"), "on_way": ("accepted",), "picked_up": ("on_way", "accepted"), "done": ("accepted", "on_way", "picked_up")}
LINK_DAYS = 3
PRICE_MODES = ("per_item", "flat", "on_request")
PICKUPS = {"now": "Now", "this_evening": "This evening", "tomorrow": "Tomorrow"}
HK_TYPES = {"towels": "Extra towels", "pillows": "Extra pillows", "blanket": "Extra blanket", "toiletries": "Toiletries", "clean_room": "Please clean my room"}
PROBLEMS = {"ac": "Air conditioner", "tv": "TV or remote", "water": "Water or plumbing", "power": "Lights or power", "wifi": "Wi-Fi", "noise": "Noise", "other": "Something else"}
MAX_WAITING, MAX_ISSUES = 5, 3


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash(v: str) -> str:
    return hashlib.sha256(str(v).encode("utf-8")).hexdigest()


def _tell(db, org_id: str, text: str, ref_id: Any = None, kind: str = "service", job: Optional[str] = None) -> None:
    """MENU-1: housekeeping asks go to housekeeping, the rest to the front desk (or the job the hotel chose for that service); the manager still hears too."""
    if kind == "housekeeping":
        jobs, screen = ("housekeeping", "hk_supervisor"), "hosp-hk"
    else:
        jobs, screen = ((job,) if job in HANDLERS else ("front_desk",)), "hosp-res"
    alerts.tell(db, org_id, jobs, "A guest needs something", text, "hotel_guest_request", screen, ref_id, with_manager=True)


# ------------------------------------------------------------------ the hotel's list of services (manager)
def _clean_items(raw: Any) -> list:
    if raw in (None, ""):
        return []
    if not isinstance(raw, list) or len(raw) > 30:
        raise hosp._bad("A service can have up to 30 priced items.", "items")
    out, seen = [], set()
    for x in raw:
        name = hosp._text((x or {}).get("name"), "name", 40)
        if not name:
            raise hosp._bad("Every item needs a name.", "items")
        if name.lower() in seen:
            raise hosp._bad(f"{name} is listed twice.", "items")
        seen.add(name.lower())
        out.append({"name": name, "price_kobo": hosp._int((x or {}).get("price_kobo", 0), "price", 0, 100_000_000)})
    return out


def _clean_options(raw: Any) -> list:
    if raw in (None, ""):
        return []
    if not isinstance(raw, list) or len(raw) > 8:
        raise hosp._bad("A service can have up to 8 choices.", "options")
    out = []
    for x in raw:
        t = hosp._text(x, "options", 30)
        if t and t not in out:
            out.append(t)
    return out


def _fields(body: dict, partial: bool) -> dict:
    f: dict = {}
    if not partial or "kind" in body:
        if body.get("kind") not in KINDS:
            raise hosp._bad("Choose what kind of service this is.", "kind")
        f["kind"] = body["kind"]
    if not partial or "name" in body:
        name = hosp._text(body.get("name"), "name", 60)
        if not name:
            raise hosp._bad("Give the service a name.", "name")
        f["name"] = name
    if "description" in body:
        f["description"] = hosp._text(body.get("description"), "description", 200)
    if not partial or "price_mode" in body:
        if body.get("price_mode") not in PRICE_MODES:
            raise hosp._bad("Choose per item, one price, or price on request.", "price_mode")
        f["price_mode"] = body["price_mode"]
    if "flat_price_kobo" in body:
        f["flat_price_kobo"] = hosp._int(body.get("flat_price_kobo", 0), "price", 0, 100_000_000)
    if "items" in body:
        f["items"] = _clean_items(body.get("items"))
    if "options" in body:
        f["options"] = _clean_options(body.get("options"))
    if "asks_plate" in body:
        f["asks_plate"] = bool(body.get("asks_plate"))
    if "is_active" in body:
        f["is_active"] = bool(body.get("is_active"))
    if "handled_by" in body:
        if body["handled_by"] not in HANDLERS:
            raise hosp._bad("Choose who handles this service.", "handled_by")
        f["handled_by"] = body["handled_by"]
    if "provider" in body:
        if body["provider"] not in ("hotel", "outside"):
            raise hosp._bad("Choose whether the hotel or an outside provider does this.", "provider")
        f["provider"] = body["provider"]
    if "pay_timings" in body:
        f["pay_timings"] = _pick(body["pay_timings"], TIMINGS, "pay_timings", True)
    if "pay_methods" in body:
        f["pay_methods"] = _pick(body["pay_methods"], PAY_CHOICES, "pay_methods", True)
    if "deposit_min_pct" in body:
        f["deposit_min_pct"] = hosp._int(body.get("deposit_min_pct", 50), "deposit", 1, 99)
    for k, n in (("provider_name", 60), ("provider_phone", 25), ("provider_account", 100)):
        if k in body:
            f[k] = hosp._text(body.get(k), k, n)
    if "provider_accepts" in body:
        f["provider_accepts"] = _pick(body["provider_accepts"], ACCEPTS, "provider_accepts", False)
    return f


def _pick(raw: Any, allowed: tuple, field: str, need_one: bool) -> list:
    if not isinstance(raw, list):
        raise hosp._bad("Choose from the list.", field)
    out = [x for x in allowed if x in raw]
    if any(x not in allowed for x in raw):
        raise hosp._bad("One of those choices is not available.", field)
    if need_one and not out:
        raise hosp._bad("Choose at least one.", field)
    return out


def _rules(row: dict, f: dict) -> None:
    """An outside provider sets their own price with the guest: the hotel holds no price and takes no money. The hotel's own service is paid to the hotel."""
    if row.get("provider") == "outside":
        f.update({"pay_to": "provider", "price_mode": "on_request", "flat_price_kobo": 0, "items": []})
    else:
        f["pay_to"] = "hotel"


def _check_priced(row: dict) -> None:
    if row.get("price_mode") == "per_item" and not row.get("items"):
        raise hosp._bad("Add at least one priced item, or choose another way to price it.", "items")
    if row.get("price_mode") == "flat" and int(row.get("flat_price_kobo") or 0) <= 0:
        raise hosp._bad("Enter the price.", "flat_price_kobo")


def list_services(db, org_id: str, property_id: Any, include_inactive: bool = True) -> list:
    prop = hosp._property(db, org_id, property_id)
    rows = rs._rows(db.table("hotel_services").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    rows = [r for r in rows if include_inactive or r.get("is_active", True)]
    rows.sort(key=lambda r: (int(r.get("sort") or 0), str(r.get("created_at") or ""), str(r.get("name") or "").lower()))
    return rows


def create_service(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    f = _fields(body, False)
    f.setdefault("flat_price_kobo", 0)
    f.setdefault("items", [])
    f.setdefault("options", [])
    f.setdefault("is_active", True)
    f.setdefault("handled_by", "front_desk")
    f.setdefault("provider", "hotel")
    f.setdefault("pay_timings", ["after"])
    f.setdefault("pay_methods", ["room_bill"])
    f.setdefault("deposit_min_pct", 50)
    _rules(f, f)
    _check_priced(f)
    if len(list_services(db, org_id, prop["id"])) >= 20:
        raise hosp._bad("That is the most services one hotel can list.", "name")
    row = {"org_id": org_id, "property_id": str(prop["id"]), "created_at": _now(), **f}
    made = rs._rows(db.table("hotel_services").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save that. Please try again.", 503)
    return made[0]


def update_service(db, org_id: str, service_id: Any, body: dict) -> dict:
    cur = rs._rows(db.table("hotel_services").select("*").eq("org_id", org_id).eq("id", str(service_id)).limit(1).execute())
    if not cur:
        raise hosp._missing("Service")
    f = _fields(body, True)
    if not f:
        return cur[0]
    _rules({**cur[0], **f}, f)
    _check_priced({**cur[0], **f})
    got = rs._rows(db.table("hotel_services").update(f).eq("org_id", org_id).eq("id", cur[0]["id"]).execute())
    return got[0] if got else {**cur[0], **f}


def public_services(db, org_id: str, property_id: Any) -> list:
    """What a guest sees: only active services, only the fields the page needs."""
    return [{"id": s["id"], "kind": s["kind"], "name": s["name"], "description": s.get("description"), "price_mode": s["price_mode"], "flat_price_kobo": int(s.get("flat_price_kobo") or 0),
             "items": s.get("items") or [], "options": s.get("options") or [], "asks_plate": bool(s.get("asks_plate")),
             "provider": s.get("provider") or "hotel", "pay_to": s.get("pay_to") or "hotel", "pay_timings": s.get("pay_timings") or ["after"], "pay_methods": s.get("pay_methods") or ["room_bill"],
             "deposit_min_pct": int(s.get("deposit_min_pct") or 50), "provider_name": s.get("provider_name"), "provider_phone": s.get("provider_phone"),
             "provider_accepts": s.get("provider_accepts") or []}
            for s in list_services(db, org_id, property_id, include_inactive=False)]


# ------------------------------------------------------------------ the guest asks
def menu(db, token: str) -> dict:
    """What the room page shows: the food menu, the hotel's own services, and the fixed housekeeping and problem choices."""
    unit, org_id, prop = ro._room(db, token)
    m = ro.menu(db, token)
    m["services"] = public_services(db, org_id, prop["id"])
    m["housekeeping"] = [{"key": k, "label": v} for k, v in HK_TYPES.items()]
    m["problems"] = [{"key": k, "label": v} for k, v in PROBLEMS.items()]
    m["info"] = gcalls.public_info(db, org_id, prop["id"])
    m["pay_online"] = _online_ways(db, org_id, prop)
    return m


def _online_ways(db, org_id: str, prop: dict) -> dict:
    """Which of card and bank transfer the hotel can take online right now (the same switches as online booking)."""
    try:
        st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, prop["id"])}
        return {"card": bool(online._secret(db, org_id)),
                "bank_transfer": bool(st.get("online_bank_transfer") and online._bank_account(db, org_id, prop["id"], st))}
    except Exception:
        logger.warning("guest services: online ways unavailable", exc_info=True)
        return {"card": False, "bank_transfer": False}


def _count_open(db, org_id: str, res: dict) -> int:
    return len(rs._rows(db.table("hotel_guest_requests").select("id").eq("org_id", org_id).eq("reservation_id", str(res["id"])).in_("status", ["waiting", "confirmed"]).execute()))


def _plate(v: Any) -> Optional[str]:
    t = "".join(ch for ch in str(v or "").upper() if ch.isalnum() or ch in "- ")[:14].strip()
    return t or None


def _service_request(db, org_id: str, prop: dict, body: dict, desk: bool = False) -> dict:
    svc = rs._rows(db.table("hotel_services").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("id", str(body.get("service_id") or "")).limit(1).execute())
    if not svc or svc[0].get("is_active") is False:
        raise hosp._bad("That service is not available right now.", "service_id")
    s = svc[0]
    lines, total = [], 0
    if s["price_mode"] == "per_item":
        priced = {i["name"]: int(i["price_kobo"]) for i in s.get("items") or []}
        raw = body.get("lines")
        if not isinstance(raw, list) or not raw or len(raw) > 30:
            raise hosp._bad("Choose how many of each item.", "lines")
        for ln in raw:
            name = str((ln or {}).get("name") or "")
            if name not in priced:
                raise hosp._bad("One of those items is not on the list.", "lines")
            qty = hosp._int((ln or {}).get("quantity", 1), "quantity", 1, 30)
            lines.append({"name": name, "quantity": qty, "price_kobo": priced[name]})
            total += priced[name] * qty
    elif s["price_mode"] == "flat":
        total = int(s.get("flat_price_kobo") or 0)
    option = None
    if s.get("options"):
        option = hosp._text(body.get("option"), "option", 30)
        if option not in s["options"]:
            raise hosp._bad("Choose one of the options.", "option")
    plate = _plate(body.get("plate")) if s.get("asks_plate") else None
    if s.get("asks_plate") and not plate:
        raise hosp._bad("Enter the car's plate number.", "plate")
    pickup = body.get("pickup") or "now"
    if pickup not in PICKUPS:
        raise hosp._bad("Choose when.", "pickup")
    out = {"service_id": s["id"], "title": s["name"], "lines": lines, "option": option, "plate": plate, "pickup": pickup, "total_kobo": total, "kind": "service",
           "handled_job": s.get("handled_by") or "front_desk", **(_desk_pay(s) if desk else _pay_choice(s, body, total))}
    if s.get("provider") == "outside":
        out.update({"provider_name": s.get("provider_name"), "provider_phone": s.get("provider_phone")})
    return out


def _desk_pay(s: dict) -> dict:
    """SERVICES-1: taken at the desk, so nothing is paid first. How the guest pays is chosen when it is done."""
    if s.get("provider") == "outside" or s.get("pay_to") == "provider":
        return {"pay_to": "provider", "pay_when": "after", "pay_method": "cash", "deposit_kobo": 0}
    return {"pay_to": "hotel", "pay_when": "after", "pay_method": "room_bill", "deposit_kobo": 0}


def desk_form(db, org_id: str, property_id: Any) -> dict:
    """SERVICES-1: what the desk needs to take a request: who is checked in here and which services are switched on."""
    prop = hosp._property(db, org_id, property_id)
    stays = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("status", "checked_in").execute())
    units = {str(u["id"]): u.get("number") for u in rs._rows(db.table("units").select("id, number").eq("org_id", org_id).execute())} if stays else {}
    guests = [{"reservation_id": r["id"], "guest_name": r.get("guest_name"), "room": units.get(str(r.get("unit_id"))), "check_out": r.get("check_out")} for r in stays]
    guests.sort(key=lambda g: str(g["room"] or ""))
    return {"guests": guests, "services": [s for s in list_services(db, org_id, prop["id"]) if s.get("is_active") is not False]}


def place_at_desk(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    """SERVICES-1: the front desk enters a request for a checked-in guest. It starts as accepted; money is dealt with when it is done."""
    prop = hosp._property(db, org_id, property_id)
    found = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("id", str(body.get("reservation_id") or "")).limit(1).execute())
    if not found or found[0].get("status") != "checked_in":
        raise hosp._bad("Choose a guest who is checked in.", "reservation_id")
    res = found[0]
    req = _service_request(db, org_id, prop, body, desk=True)
    unit = rs._rows(db.table("units").select("number").eq("org_id", org_id).eq("id", str(res.get("unit_id"))).limit(1).execute())
    number = unit[0].get("number") if unit else None
    row = {"org_id": org_id, "property_id": str(prop["id"]), "reservation_id": str(res["id"]), "unit_id": str(res.get("unit_id")) if res.get("unit_id") else None,
           "room_number": number, "guest_name": res.get("guest_name"), "note": hosp._text(body.get("note"), "note", 300, required=False), "status": "confirmed",
           "handled_by": user_id, "token_hash": _hash(secrets.token_urlsafe(18)), "created_at": _now(), "updated_at": _now(), **req}
    made = rs._rows(db.table("hotel_guest_requests").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "We couldn't save that. Please try again.", 503)
    if req["handled_job"] != "front_desk":
        _tell(db, org_id, f"Room {number}: {req['title']} to do.", made[0]["id"], "service", req["handled_job"])
    return {"id": made[0]["id"], "total_kobo": req["total_kobo"], "title": req["title"]}


def _pay_choice(s: dict, body: dict, total: int) -> dict:
    """When and how the guest pays. A service paid to an outside provider has no price and no payment here. Money only moves online for card and bank transfer."""
    if s.get("provider") == "outside" or s.get("pay_to") == "provider":
        return {"pay_to": "provider", "pay_when": "after", "pay_method": "cash", "deposit_kobo": 0}
    when, method = body.get("pay_when") or "after", body.get("pay_method") or "room_bill"
    if when not in TIMINGS or method not in PAY_CHOICES:
        raise hosp._bad("Choose when and how you want to pay.", "pay_method")
    if when not in (s.get("pay_timings") or ["after"]) or method not in (s.get("pay_methods") or ["room_bill"]):
        raise hosp._bad("That way of paying is not offered for this service.", "pay_method")
    base = {"pay_to": "hotel", "pay_when": when, "pay_method": method, "deposit_kobo": 0}
    if total <= 0:                                             # priced by the desk when done: nothing can be paid first
        if when != "after" or method == "card":
            raise hosp._bad("The hotel prices this service when it is done, so you pay afterwards.", "pay_when")
        return base
    if method == "room_bill" and when != "after":
        raise hosp._bad("The room bill is for paying after the service.", "pay_method")
    if method == "card" and when == "after":
        raise hosp._bad("A card is paid online, before the service or as a deposit.", "pay_method")
    if when == "deposit":
        if method not in ("card", "bank_transfer"):
            raise hosp._bad("A deposit is paid by card or bank transfer.", "pay_method")
        try:
            dep = int(round(float(body.get("deposit_kobo"))))
        except (TypeError, ValueError):
            raise hosp._bad("Enter the deposit you want to pay now.", "deposit_kobo")
        least = -(-total * int(s.get("deposit_min_pct") or 50) // 100)
        if dep < least or dep >= total:
            raise hosp._bad(f"The deposit must be at least {folio._money(least)} and less than the full price.", "deposit_kobo")
        base["deposit_kobo"] = dep
    elif when == "before" and method in ("card", "bank_transfer"):
        base["deposit_kobo"] = total
    return base


def _hk_request(body: dict) -> dict:
    t = body.get("hk_type")
    if t not in HK_TYPES:
        raise hosp._bad("Choose what you need.", "hk_type")
    qty = hosp._int(body.get("quantity", 1), "quantity", 1, 5)
    return {"service_id": None, "title": HK_TYPES[t], "lines": [] if t == "clean_room" else [{"name": HK_TYPES[t], "quantity": qty, "price_kobo": 0}], "option": None, "plate": None, "pickup": "now", "total_kobo": 0, "kind": "housekeeping", "handled_job": "housekeeping"}


def place(db, token: str, body: dict) -> dict:
    unit, org_id, prop = ro._room(db, token)
    res = ro._stay(db, org_id, unit, session=body.get("session"), strict=True, pin=body.get("pin"))
    kind = body.get("kind")
    if kind == "problem":
        cat = body.get("category")
        if cat not in PROBLEMS:
            raise hosp._bad("Choose what is wrong.", "category")
        mine = [i for i in rs._rows(db.table("hk_issues").select("id, title").eq("org_id", org_id).eq("unit_id", str(unit["id"])).eq("status", "open").execute()) if str(i.get("title") or "").startswith("Guest:")]
        if len(mine) >= MAX_ISSUES:
            raise hosp.HospError("TOO_MANY", "We already have several reports from your room. Please call reception.", 429)
        hk.report_issue(db, org_id, None, unit["id"], {"kind": "maintenance", "title": f"Guest: {PROBLEMS[cat]}", "details": hosp._text(body.get("note"), "note", 500)})
        _tell(db, org_id, f"Room {unit.get('number')}: the guest reported a problem ({PROBLEMS[cat]}).", unit["id"])
        return {"reported": True}
    if kind == "service":
        req = _service_request(db, org_id, prop, body)
    elif kind == "housekeeping":
        req = _hk_request(body)
    else:
        raise hosp._bad("Choose what you would like.", "kind")
    if _count_open(db, org_id, res) >= MAX_WAITING:
        raise hosp.HospError("TOO_MANY", "You already have several requests with the team. Please wait for them to be handled.", 429)
    pay = _start_payment(db, org_id, res, prop, req, token)
    tok = secrets.token_urlsafe(18)
    row = {"org_id": org_id, "property_id": str(prop["id"]), "reservation_id": str(res["id"]), "unit_id": str(unit["id"]), "room_number": unit.get("number"), "guest_name": res.get("guest_name"),
           "note": hosp._text(body.get("note"), "note", 300), "status": "waiting", "token_hash": _hash(tok), "created_at": _now(), "updated_at": _now(), **req}
    if pay:
        row["pay_reference"] = pay["reference"]
    made = rs._rows(db.table("hotel_guest_requests").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "We couldn't send your request. Please try again.", 503)
    _tell(db, org_id, f"Room {unit.get('number')} asked for: {req['title']}.", made[0]["id"], req.get("kind") or "service", req.get("handled_job"))
    out = {"token": tok, "status": "waiting", "total_kobo": req["total_kobo"]}
    if pay:
        out["payment"] = pay
    return out


def _start_payment(db, org_id: str, res: dict, prop: dict, req: dict, token: str) -> Optional[dict]:
    """A card or bank transfer paid up front (the whole price, or a deposit) is an online payment on the stay, the same as a spending-money top-up."""
    amount = int(req.get("deposit_kobo") or 0)
    if amount <= 0:
        return None
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, prop["id"])}
    method = "bank_transfer" if req.get("pay_method") == "bank_transfer" else "paystack"
    return tu.add_money_for(db, res, org_id, st, f"{online.public_base()}/room/{token}?topup=1", {"amount_kobo": amount, "method": method}, for_service=True)


def _by_token(db, token: str) -> dict:
    rows = rs._rows(db.table("hotel_guest_requests").select("*").eq("token_hash", _hash(str(token))).limit(1).execute()) if token and len(token) <= 80 else []
    if not rows:
        raise hosp._missing("Request")
    return rows[0]


def _guest_view(r: dict) -> dict:
    return {"status": r["status"], "kind": r["kind"], "title": r["title"], "option": r.get("option"), "plate": r.get("plate"), "pickup": PICKUPS.get(r.get("pickup") or "", None),
            "lines": [{"name": x["name"], "quantity": x["quantity"]} for x in r.get("lines") or []], "total_kobo": int(r.get("total_kobo") or 0), "reason": r.get("decline_reason"),
            "can_cancel": r["status"] == "waiting", "pay_to": r.get("pay_to") or "hotel", "pay_when": r.get("pay_when") or "after", "pay_method": r.get("pay_method") or "room_bill",
            "provider_name": r.get("provider_name"), "provider_phone": r.get("provider_phone"), "provider_status": r.get("provider_status")}


def _pay_block(db, r: dict) -> Optional[dict]:
    """The card or transfer the guest paid (or still has to pay) up front for this request: what to show on their request page."""
    ref = r.get("pay_reference")
    if not ref:
        return None
    p = next((x for x in rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", r["org_id"]).eq("reference", ref).execute())), None)
    if not p:
        return None
    st = p.get("status")
    state = "paid" if st == "paid" else "cancelled" if st in ("cancelled", "expired", "failed") else "returned" if st in ("refund_due", "refunded") else "claimed" if p.get("guest_paid_at") else "waiting"
    out = {"reference": ref, "method": "bank_transfer" if p.get("method") == "bank_transfer" else "card", "amount_kobo": int(p.get("amount_kobo") or 0), "state": state, "pay_url": None, "bank": None}
    if state == "waiting" and out["method"] == "card":
        out["pay_url"] = p.get("pay_url")
    if state == "waiting" and out["method"] == "bank_transfer":
        out["bank"] = online._bank_block(online._account_by_id(db, r["org_id"], p.get("payment_account_id")), ref, p.get("amount_kobo"))
    return out


def status(db, rtoken: str) -> dict:
    r = _by_token(db, rtoken)
    return {**_guest_view(r), "payment": _pay_block(db, r)}


def _reservation(db, r: dict) -> dict:
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", r["org_id"]).eq("id", str(r["reservation_id"])).limit(1).execute())
    if not rows:
        raise hosp._missing("Booking")
    return rows[0]


def claim_payment(db, rtoken: str, data: Optional[bytes] = None, mime: Optional[str] = None) -> dict:
    """The guest says they sent the transfer for this request. The desk is told to look for it."""
    r = _by_token(db, rtoken)
    if not r.get("pay_reference"):
        raise hosp.HospError("INVALID_STATE", "This request has no payment waiting.", 409)
    tu.claim_for(db, _reservation(db, r), r["org_id"], r["pay_reference"], data, mime)
    return status(db, rtoken)


def cancel_by_guest(db, rtoken: str) -> dict:
    r = _by_token(db, rtoken)
    if r.get("pay_reference"):
        blk = _pay_block(db, r)
        if blk and blk["state"] == "claimed":
            raise hosp.HospError("INVALID_STATE", "You already sent the transfer, so please ask reception to cancel this and sort out the money.", 409)
    got = rs._rows(db.table("hotel_guest_requests").update({"status": "cancelled", "updated_at": _now()}).eq("id", r["id"]).eq("status", "waiting").execute())
    if not got:
        raise hosp.HospError("INVALID_STATE", "The team has already picked this up, so it can't be cancelled here. Please call reception.", 409)
    if r.get("pay_reference") and (_pay_block(db, r) or {}).get("state") == "waiting":
        try:
            tu.cancel_for(db, _reservation(db, r), r["org_id"], r["pay_reference"])
        except Exception:                                     # the request is cancelled either way; a leftover unpaid code simply lapses
            logger.warning("could not cancel the waiting payment of a cancelled request")
    return {"cancelled": True}


# ------------------------------------------------------------------ staff
def list_requests(db, org_id: str, property_id: Any, scope: str, job: Optional[str] = None) -> list:
    """Open requests. scope: desk (services), housekeeping, or all (both, for the Requests tab). job: show only requests handled by that job."""
    prop = hosp._property(db, org_id, property_id)
    q = db.table("hotel_guest_requests").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).in_("status", ["waiting", "confirmed"])
    if scope != "all":
        q = q.eq("kind", "housekeeping" if scope == "housekeeping" else "service")
    rows = _only_job(rs._rows(q.execute()), job)
    rows.sort(key=lambda r: str(r.get("created_at")))
    return _rows_out(db, org_id, rows)


def _only_job(rows: list, job: Optional[str]) -> list:
    return [r for r in rows if (r.get("handled_job") or "front_desk") == job] if job else rows


def _kinds(db, org_id: str, rows: list) -> dict:
    ids = sorted({str(r["service_id"]) for r in rows if r.get("service_id")})
    if not ids:
        return {}
    got = rs._rows(db.table("hotel_services").select("id, kind").eq("org_id", org_id).in_("id", ids).execute())
    return {str(g["id"]): g["kind"] for g in got}


def _pay_states(db, org_id: str, rows: list) -> dict:
    refs = sorted({r["pay_reference"] for r in rows if r.get("pay_reference")})
    if not refs:
        return {}
    got = rs._rows(db.table("hotel_online_payments").select("reference, status, method, amount_kobo, guest_paid_at, rejected_reason").eq("org_id", org_id).in_("reference", refs).execute())
    out = {}
    for p in got:
        st = p.get("status")
        state = "paid" if st == "paid" else "returned" if st in ("refund_due", "refunded") else "not_received" if st in ("cancelled", "expired") else "claimed" if p.get("guest_paid_at") else "waiting"
        out[p["reference"]] = {"state": state, "method": "bank_transfer" if p.get("method") == "bank_transfer" else "card", "amount_kobo": int(p.get("amount_kobo") or 0)}
    return out


def _pay_label(r: dict, pay: Optional[dict]) -> tuple:
    """The short line staff read on a request, and its colour: bill, paid, ask (nothing to collect) or late (needs attention)."""
    m, total = folio._money, int(r.get("total_kobo") or 0)
    if r.get("pay_to") == "provider":
        return "Paid direct to driver", "ask"
    if r["kind"] != "service":
        return "No charge", "ask"
    if r["status"] == "done":
        how, got = r.get("paid_how"), int(r.get("paid_kobo") or 0)
        if how in (None, "room_bill"):
            return (f"Added to bill {m(total)}" if total else "Done"), "paid"
        return f"{PAY_WORDS.get(how, how).capitalize()} {m(got or total)}", "paid"
    if total <= 0:
        return "Price on request", "ask"
    if pay:
        way = "transfer" if pay["method"] == "bank_transfer" else "card"
        left = total - pay["amount_kobo"]
        if pay["state"] == "paid":
            return (f"Paid by {way} {m(total)}" if left <= 0 else f"Deposit {m(pay['amount_kobo'])} paid · {m(left)} after"), ("paid" if left <= 0 else "bill")
        if pay["state"] == "claimed":
            return f"Guest says paid {m(pay['amount_kobo'])} by {way}", "late"
        if pay["state"] == "waiting":
            return f"Waiting for {way} payment {m(pay['amount_kobo'])}", "late"
        return f"{way.capitalize()} payment {m(pay['amount_kobo'])} not received", "late"
    if r.get("pay_method") in (None, "room_bill"):
        return f"To room bill {m(total)}", "bill"
    return f"Guest pays {PAY_WORDS.get(r['pay_method'], r['pay_method'])} {m(total)}", "bill"


def _rows_out(db, org_id: str, rows: list) -> list:
    kinds, pays = _kinds(db, org_id, rows), _pay_states(db, org_id, rows)
    out = []
    for r in rows:
        pay = pays.get(r.get("pay_reference"))
        label, tone = _pay_label(r, pay)
        out.append({"id": r["id"], "property_id": r.get("property_id"), "kind": r["kind"], "type": "housekeeping" if r["kind"] == "housekeeping" else kinds.get(str(r.get("service_id")), "other"),
                    "title": r["title"], "room": r.get("room_number"), "guest_name": r.get("guest_name"), "lines": r.get("lines") or [], "option": r.get("option"),
                    "plate": r.get("plate"), "pickup": PICKUPS.get(r.get("pickup") or ""), "note": r.get("note"), "total_kobo": int(r.get("total_kobo") or 0), "status": r["status"],
                    "on_request": bool(r["kind"] == "service" and int(r.get("total_kobo") or 0) == 0 and r.get("pay_to") != "provider"),
                    "created_at": r.get("created_at"), "updated_at": r.get("updated_at"), "handled_job": r.get("handled_job") or "front_desk",
                    "pay_to": r.get("pay_to") or "hotel", "pay_when": r.get("pay_when") or "after", "pay_method": r.get("pay_method") or "room_bill",
                    "deposit_kobo": int(r.get("deposit_kobo") or 0), "paid_how": r.get("paid_how"), "paid_kobo": int(r.get("paid_kobo") or 0),
                    "pay": pay, "pay_label": label, "pay_tone": tone, "decline_reason": r.get("decline_reason"),
                    "provider": ({"name": r.get("provider_name"), "phone": r.get("provider_phone"), "status": r.get("provider_status"), "fare_kobo": r.get("provider_fare_kobo")}
                                 if r.get("pay_to") == "provider" else None)})
    return out


def _mine(db, org_id: str, rid: Any) -> dict:
    rows = rs._rows(db.table("hotel_guest_requests").select("*").eq("org_id", org_id).eq("id", str(rid)).limit(1).execute())
    if not rows:
        raise hosp._missing("Request")
    return rows[0]


def _move(db, org_id: str, r: dict, frm: list, patch: dict) -> dict:
    got = rs._rows(db.table("hotel_guest_requests").update({**patch, "updated_at": _now()}).eq("id", r["id"]).in_("status", frm).execute())
    if not got:
        raise hosp.HospError("INVALID_STATE", "This request has already been dealt with.", 409)
    return got[0]


def confirm(db, org_id: str, user_id: Optional[str], rid: Any) -> dict:
    r = _mine(db, org_id, rid)
    _move(db, org_id, r, ["waiting"], {"status": "confirmed", "handled_by": user_id})
    return {"confirmed": True}


def decline(db, org_id: str, user_id: Optional[str], rid: Any, reason: Any = None) -> dict:
    r = _mine(db, org_id, rid)
    why = hosp._text(reason, "reason", 200) or "Sorry, we can't do this right now."
    _move(db, org_id, r, ["waiting", "confirmed"], {"status": "declined", "decline_reason": why, "handled_by": user_id})
    pay = _pay_states(db, org_id, [r]).get(r.get("pay_reference")) if r.get("pay_reference") else None
    return {"declined": True, "kept_as_spending_kobo": pay["amount_kobo"] if pay and pay["state"] == "paid" else 0}   # money paid online stays on the guest's stay as spending money


def finish(db, org_id: str, user_id: Optional[str], rid: Any, amount_kobo: Any = None, pay_method: Any = None, received_kobo: Any = None,
           payment_account_id: Any = None) -> dict:
    """Done. The price goes on the guest's bill as a charge. Whatever the guest paid up front online counts against it; the rest is taken the way the
    desk says (room bill, cash, transfer or POS) and shows on the statement as a payment, so the guest owes nothing more for it. A service paid straight
    to an outside provider is only closed: the hotel records no money."""
    r = _mine(db, org_id, rid)
    if r["status"] not in ("waiting", "confirmed"):
        raise hosp.HospError("INVALID_STATE", "This request has already been dealt with.", 409)
    if r.get("pay_to") == "provider":
        _move(db, org_id, r, ["waiting", "confirmed"], {"status": "done", "handled_by": user_id, "provider_status": "done" if r.get("provider_status") else None})
        return {"done": True, "charged_kobo": 0, "received_kobo": 0}
    amt = int(r.get("total_kobo") or 0)
    if amount_kobo not in (None, ""):
        amt = hosp._int(amount_kobo, "amount", 0, 100_000_000)
    pay = _pay_states(db, org_id, [r]).get(r.get("pay_reference"))
    if r.get("pay_reference") and (not pay or pay["state"] != "paid"):
        raise hosp.HospError("INVALID_STATE", "The guest's online payment has not arrived yet. Wait for it, or decline the request.", 409)
    up_front = min(amt, pay["amount_kobo"]) if pay else 0
    left = amt - up_front
    how = pay_method or (r.get("pay_method") if r.get("pay_method") in DESK_PAY else "room_bill")
    if how not in DESK_PAY:
        raise hosp._bad("Choose room bill, cash, bank transfer or POS.", "pay_method")
    got = 0
    if left > 0 and how != "room_bill":
        got = left if received_kobo in (None, "") else hosp._int(received_kobo, "received", 0, left)
    if got > 0:                       # PAY-DONE-1: the terminal or account is checked before anything is saved
        stay = rs._reservation(db, org_id, r["reservation_id"])
        folio._pick_account(db, org_id, stay["property_id"], how, payment_account_id)
    entry = None
    if r["kind"] == "service" and amt > 0:                       # refused if the guest has left: nothing is marked done
        made = folio.add_entry(db, org_id, user_id, r["reservation_id"], "extra", f"{r['title']} (room {r.get('room_number')})", amt)
        entry = made["entry"]["id"]
    problem, receipt_id = False, None
    if got > 0:
        try:
            paid = folio.record_payment(db, org_id, user_id, r["reservation_id"], got, {"cash": "cash", "pos": "pos", "bank_transfer": "bank_transfer"}[how],
                                 note=f"{PAY_WORDS[how].capitalize()} received: {r['title']} (room {r.get('room_number')})", advance=True,
                                        payment_account_id=payment_account_id)
        except Exception:
            problem = True
            logger.error("guest request: payment could not be recorded req=%s", r["id"], exc_info=True)
            _tell(db, org_id, f"Room {r.get('room_number')}: {r['title']} was marked done, but the {folio._money(got)} {PAY_WORDS[how]} payment could not be recorded. Please add it on the bill by hand.", r["id"])
            got = 0
        else:
            receipt_id = (paid.get("receipt") or {}).get("id")          # PRINT-AUTO-1: the desk prints it straight away
    _move(db, org_id, r, ["waiting", "confirmed"], {"status": "done", "total_kobo": amt, "folio_entry_id": entry, "handled_by": user_id,
                                                      "paid_how": (how if got > 0 else (pay["method"] if up_front else "room_bill")), "paid_kobo": got + up_front})
    return {"done": True, "charged_kobo": amt if entry else 0, "received_kobo": got, "paid_online_kobo": up_front, "payment_problem": problem, "receipt_id": receipt_id}


# ------------------------------------------------------------------ the log: every request, with paging (ROOM-REQ-1)
TYPE_GROUPS = {"laundry": ("laundry",), "car_wash": ("car_wash",), "transport": TRANSPORT, "housekeeping": ("housekeeping",), "other": ("other",)}
STATUS_GROUPS = {"new": ("waiting",), "accepted": ("confirmed",), "open": ("waiting", "confirmed"), "done": ("done",), "declined": ("declined", "cancelled")}


def all_requests(db, org_id: str, property_id: Any, status: str = "all", typ: str = "all", q: str = "", days: int = 30, page: int = 1, per_page: int = 12, job: Optional[str] = None) -> dict:
    """Every request in the last `days`, newest first, one page at a time, with the counts the filters show."""
    prop = hosp._property(db, org_id, property_id)
    days, per_page = max(1, min(int(days or 30), 366)), max(1, min(int(per_page or 12), 50))
    cut = datetime.now(timezone.utc) - timedelta(days=days)
    rows = _only_job(rs._rows(db.table("hotel_guest_requests").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()), job)
    rows = [r for r in rows if _when(r.get("created_at")) >= cut]
    rows.sort(key=lambda r: str(r.get("created_at")), reverse=True)
    kinds = _kinds(db, org_id, rows)
    kind_of = lambda r: "housekeeping" if r["kind"] == "housekeeping" else kinds.get(str(r.get("service_id")), "other")   # noqa: E731
    needle = " ".join(str(q or "").lower().split())
    if needle:
        rows = [r for r in rows if needle in " ".join(str(x or "") for x in (r.get("room_number"), r.get("guest_name"), r.get("title"), r.get("note"))).lower()]
    counts = {k: sum(1 for r in rows if r["status"] in v) for k, v in STATUS_GROUPS.items()}
    counts["all"] = len(rows)
    in_status = [r for r in rows if status in STATUS_GROUPS and r["status"] in STATUS_GROUPS[status]] if status != "all" else rows
    types = {"all": len(in_status), **{k: sum(1 for r in in_status if kind_of(r) in v) for k, v in TYPE_GROUPS.items()}}
    shown = [r for r in in_status if kind_of(r) in TYPE_GROUPS[typ]] if typ in TYPE_GROUPS else in_status
    pages = max(1, -(-len(shown) // per_page))
    page = max(1, min(int(page or 1), pages))
    chunk = _rows_out(db, org_id, shown[(page - 1) * per_page: page * per_page])
    billed = sum(int(r.get("total_kobo") or 0) for r in rows if r["status"] == "done" and r.get("pay_to") != "provider" and (r.get("paid_how") or "room_bill") == "room_bill")
    paid_other = sum(int(r.get("paid_kobo") or 0) for r in rows if r["status"] == "done" and r.get("pay_to") != "provider" and (r.get("paid_how") or "room_bill") != "room_bill")
    return {"rows": chunk, "total": len(shown), "page": page, "pages": pages, "per_page": per_page, "counts": counts, "types": types,
            "money": {"billed_kobo": billed, "paid_other_kobo": paid_other}}


def _when(iso: Any) -> datetime:
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return datetime.min.replace(tzinfo=timezone.utc)


# ------------------------------------------------------------------ outside providers: a link, no login (ROOM-REQ-1)
def provider_link(db, org_id: str, user_id: Optional[str], rid: Any) -> dict:
    """The desk sends a request to the outside provider. Each send makes a new link and stops the old one working."""
    r = _mine(db, org_id, rid)
    if r.get("pay_to") != "provider":
        raise hosp.HospError("INVALID_STATE", "This service is done by the hotel, so there is no one to send it to.", 409)
    if r["status"] not in ("waiting", "confirmed"):
        raise hosp.HospError("INVALID_STATE", "This request has already been dealt with.", 409)
    tok = secrets.token_urlsafe(18)
    patch = {"provider_token_hash": _hash(tok), "provider_sent_at": _now(), "updated_at": _now()}
    if r.get("provider_status") in (None, "declined"):
        patch["provider_status"] = "sent"
    db.table("hotel_guest_requests").update(patch).eq("id", r["id"]).execute()
    url = f"{online.public_base()}/trip/{tok}"
    first = str(r.get("guest_name") or "the guest").split()[0]
    hotel = hosp._property(db, org_id, r["property_id"]).get("name") or "The hotel"
    text = f"{hotel} trip request: {r['title']} for {first}, room {r.get('room_number')}. Open to accept: {url}"
    return {"url": url, "text": text, "phone": r.get("provider_phone"), "name": r.get("provider_name")}


def _trip(db, token: str) -> dict:
    rows = rs._rows(db.table("hotel_guest_requests").select("*").eq("provider_token_hash", _hash(str(token))).limit(1).execute()) if token and len(token) <= 80 else []
    if not rows:
        raise hosp._missing("Trip")
    r = rows[0]
    sent = _when(r.get("provider_sent_at"))
    if r["status"] in ("done", "declined", "cancelled") or datetime.now(timezone.utc) - sent > timedelta(days=LINK_DAYS):
        raise hosp.HospError("LINK_ENDED", "This trip is finished, so the link no longer works. Thank you.", 410)
    return r


def trip_view(db, token: str) -> dict:
    r = _trip(db, token)
    prop = hosp._property(db, r["org_id"], r["property_id"])
    return {"property": prop.get("name"), "address": prop.get("address"), "title": r["title"], "when": PICKUPS.get(r.get("pickup") or "", None), "option": r.get("option"), "note": r.get("note"),
            "guest": str(r.get("guest_name") or "").split()[0] if r.get("guest_name") else None, "room": r.get("room_number"), "status": r.get("provider_status") or "sent",
            "fare_kobo": r.get("provider_fare_kobo"), "accepts": [], "steps": ["accepted", "on_way", "picked_up", "done"]}


def trip_act(db, token: str, body: dict) -> dict:
    r = _trip(db, token)
    action = body.get("action")
    now_status = r.get("provider_status") or "sent"
    fare = body.get("fare_kobo")
    patch: dict = {"updated_at": _now()}
    if fare not in (None, ""):
        patch["provider_fare_kobo"] = hosp._int(fare, "fare", 0, 100_000_000)
    if action == "decline":
        if now_status not in ("sent", "accepted"):
            raise hosp.HospError("INVALID_STATE", "You can only say you cannot do it before the trip starts.", 409)
        patch["provider_status"] = "declined"
        patch["provider_token_hash"] = None
        db.table("hotel_guest_requests").update(patch).eq("id", r["id"]).execute()
        _tell(db, org_id=r["org_id"], text=f"Room {r.get('room_number')}: {r.get('provider_name') or 'the provider'} cannot do {r['title']}. Please send it to someone else.", ref_id=r["id"], kind="service", job=r.get("handled_job"))
        return {"status": "declined"}
    if action not in PROVIDER_STEPS or now_status not in PROVIDER_STEPS[action]:
        raise hosp.HospError("INVALID_STATE", "That step is not available now.", 409)
    nxt = {"accept": "accepted", "on_way": "on_way", "picked_up": "picked_up", "done": "done"}[action]
    patch["provider_status"] = nxt
    db.table("hotel_guest_requests").update(patch).eq("id", r["id"]).execute()
    if action == "accept" and r["status"] == "waiting":
        db.table("hotel_guest_requests").update({"status": "confirmed", "updated_at": _now()}).eq("id", r["id"]).eq("status", "waiting").execute()
    if action == "done":
        db.table("hotel_guest_requests").update({"status": "done", "updated_at": _now()}).eq("id", r["id"]).in_("status", ["waiting", "confirmed"]).execute()
    if action in ("accept", "done"):
        _tell(db, org_id=r["org_id"], text=f"Room {r.get('room_number')}: {r.get('provider_name') or 'the provider'} {'accepted' if action == 'accept' else 'finished'} {r['title']}.", ref_id=r["id"], kind="service", job=r.get("handled_job"))
    return {"status": nxt}
