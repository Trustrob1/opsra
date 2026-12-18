"""HOSP-9b: guest services asked for from the QR code in the room: laundry, car wash and other hotel services, housekeeping requests (towels,
a clean room) and problem reports. The hotel switches services on or off and sets their prices. The guest proves who they are with their surname.
Services and housekeeping requests wait for staff; a problem report goes straight onto the housekeeping problems list. Money travels as kobo."""
from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import hotel_alerts as alerts
from app.services import folio_service as folio
from app.services import hospitality_guest_calls as gcalls
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
KINDS = ("laundry", "car_wash", "other")
PRICE_MODES = ("per_item", "flat", "on_request")
PICKUPS = {"now": "Now", "this_evening": "This evening", "tomorrow": "Tomorrow"}
HK_TYPES = {"towels": "Extra towels", "pillows": "Extra pillows", "blanket": "Extra blanket", "toiletries": "Toiletries", "clean_room": "Please clean my room"}
PROBLEMS = {"ac": "Air conditioner", "tv": "TV or remote", "water": "Water or plumbing", "power": "Lights or power", "wifi": "Wi-Fi", "noise": "Noise", "other": "Something else"}
MAX_WAITING, MAX_ISSUES = 5, 3


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash(v: str) -> str:
    return hashlib.sha256(str(v).encode("utf-8")).hexdigest()


def _tell(db, org_id: str, text: str, ref_id: Any = None, kind: str = "service") -> None:
    """MENU-1: housekeeping asks go to housekeeping, the rest to the front desk; the manager still hears too."""
    jobs, screen = (("housekeeping", "hk_supervisor"), "hosp-hk") if kind == "housekeeping" else (("front_desk",), "hosp-res")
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
            raise hosp._bad("Choose laundry, car wash or other.", "kind")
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
    return f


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
    _check_priced({**cur[0], **f})
    got = rs._rows(db.table("hotel_services").update(f).eq("org_id", org_id).eq("id", cur[0]["id"]).execute())
    return got[0] if got else {**cur[0], **f}


def public_services(db, org_id: str, property_id: Any) -> list:
    """What a guest sees: only active services, only the fields the page needs."""
    return [{"id": s["id"], "kind": s["kind"], "name": s["name"], "description": s.get("description"), "price_mode": s["price_mode"], "flat_price_kobo": int(s.get("flat_price_kobo") or 0),
             "items": s.get("items") or [], "options": s.get("options") or [], "asks_plate": bool(s.get("asks_plate"))}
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
    return m


def _count_open(db, org_id: str, res: dict) -> int:
    return len(rs._rows(db.table("hotel_guest_requests").select("id").eq("org_id", org_id).eq("reservation_id", str(res["id"])).in_("status", ["waiting", "confirmed"]).execute()))


def _plate(v: Any) -> Optional[str]:
    t = "".join(ch for ch in str(v or "").upper() if ch.isalnum() or ch in "- ")[:14].strip()
    return t or None


def _service_request(db, org_id: str, prop: dict, body: dict) -> dict:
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
    return {"service_id": s["id"], "title": s["name"], "lines": lines, "option": option, "plate": plate, "pickup": pickup, "total_kobo": total, "kind": "service"}


def _hk_request(body: dict) -> dict:
    t = body.get("hk_type")
    if t not in HK_TYPES:
        raise hosp._bad("Choose what you need.", "hk_type")
    qty = hosp._int(body.get("quantity", 1), "quantity", 1, 5)
    return {"service_id": None, "title": HK_TYPES[t], "lines": [] if t == "clean_room" else [{"name": HK_TYPES[t], "quantity": qty, "price_kobo": 0}], "option": None, "plate": None, "pickup": "now", "total_kobo": 0, "kind": "housekeeping"}


def place(db, token: str, body: dict) -> dict:
    unit, org_id, prop = ro._room(db, token)
    res = ro._stay(db, org_id, unit, body.get("surname"), body.get("phone"), body.get("session"), strict=True)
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
    tok = secrets.token_urlsafe(18)
    row = {"org_id": org_id, "property_id": str(prop["id"]), "reservation_id": str(res["id"]), "unit_id": str(unit["id"]), "room_number": unit.get("number"), "guest_name": res.get("guest_name"),
           "note": hosp._text(body.get("note"), "note", 300), "status": "waiting", "token_hash": _hash(tok), "created_at": _now(), "updated_at": _now(), **req}
    made = rs._rows(db.table("hotel_guest_requests").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "We couldn't send your request. Please try again.", 503)
    _tell(db, org_id, f"Room {unit.get('number')} asked for: {req['title']}.", made[0]["id"], req.get("kind") or "service")
    return {"token": tok, "status": "waiting", "total_kobo": req["total_kobo"]}


def _by_token(db, token: str) -> dict:
    rows = rs._rows(db.table("hotel_guest_requests").select("*").eq("token_hash", _hash(str(token))).limit(1).execute()) if token and len(token) <= 80 else []
    if not rows:
        raise hosp._missing("Request")
    return rows[0]


def _guest_view(r: dict) -> dict:
    return {"status": r["status"], "kind": r["kind"], "title": r["title"], "option": r.get("option"), "plate": r.get("plate"), "pickup": PICKUPS.get(r.get("pickup") or "", None),
            "lines": [{"name": x["name"], "quantity": x["quantity"]} for x in r.get("lines") or []], "total_kobo": int(r.get("total_kobo") or 0), "reason": r.get("decline_reason"),
            "can_cancel": r["status"] == "waiting"}


def status(db, rtoken: str) -> dict:
    return _guest_view(_by_token(db, rtoken))


def cancel_by_guest(db, rtoken: str) -> dict:
    r = _by_token(db, rtoken)
    got = rs._rows(db.table("hotel_guest_requests").update({"status": "cancelled", "updated_at": _now()}).eq("id", r["id"]).eq("status", "waiting").execute())
    if not got:
        raise hosp.HospError("INVALID_STATE", "The team has already picked this up, so it can't be cancelled here. Please call reception.", 409)
    return {"cancelled": True}


# ------------------------------------------------------------------ staff
def list_requests(db, org_id: str, property_id: Any, scope: str) -> list:
    prop = hosp._property(db, org_id, property_id)
    kind = "housekeeping" if scope == "housekeeping" else "service"
    rows = [r for r in rs._rows(db.table("hotel_guest_requests").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("kind", kind).in_("status", ["waiting", "confirmed"]).execute())]
    rows.sort(key=lambda r: str(r.get("created_at")))
    return [{"id": r["id"], "kind": r["kind"], "title": r["title"], "room": r.get("room_number"), "guest_name": r.get("guest_name"), "lines": r.get("lines") or [], "option": r.get("option"),
             "plate": r.get("plate"), "pickup": PICKUPS.get(r.get("pickup") or ""), "note": r.get("note"), "total_kobo": int(r.get("total_kobo") or 0), "status": r["status"],
             "on_request": bool(r["kind"] == "service" and int(r.get("total_kobo") or 0) == 0), "created_at": r.get("created_at")} for r in rows]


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
    return {"declined": True}


def finish(db, org_id: str, user_id: Optional[str], rid: Any, amount_kobo: Any = None) -> dict:
    """Done. A paid service is added to the guest's room bill (the amount can be set when the price was 'on request')."""
    r = _mine(db, org_id, rid)
    if r["status"] not in ("waiting", "confirmed"):
        raise hosp.HospError("INVALID_STATE", "This request has already been dealt with.", 409)
    amt = int(r.get("total_kobo") or 0)
    if amount_kobo not in (None, ""):
        amt = hosp._int(amount_kobo, "amount", 0, 100_000_000)
    entry = None
    if r["kind"] == "service" and amt > 0:                       # refused if the guest has left: nothing is marked done
        made = folio.add_entry(db, org_id, user_id, r["reservation_id"], "extra", f"{r['title']} (room {r.get('room_number')})", amt)
        entry = made["entry"]["id"]
    _move(db, org_id, r, ["waiting", "confirmed"], {"status": "done", "total_kobo": amt, "folio_entry_id": entry, "handled_by": user_id})
    return {"done": True, "charged_kobo": amt if entry else 0}
