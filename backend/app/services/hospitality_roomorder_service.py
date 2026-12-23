"""HOSP-3k: a guest scans the QR code in their room and orders room service. The room is known from the code; the guest proves they are
the person staying with their surname. Every order waits for staff, who confirm it (it then goes to the kitchen or bar through the normal
room-service flow) or decline it. Payment: charged to the room bill when staff confirm, or paid now on Paystack (refunded if declined)."""
from __future__ import annotations

import hashlib
import logging
import re
import secrets
import unicodedata
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import hotel_alerts as alerts
from app.services import folio_service as folio
from app.services import hospitality_online_service as online
from app.services import hospitality_roompin_service as roompin
from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp

logger = logging.getLogger(__name__)
MAX_LINES, MAX_QTY, WAIT_MINUTES_PAY = 20, 10, 60


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash(v: str) -> str:
    return hashlib.sha256(str(v).encode("utf-8")).hexdigest()


def _norm(v: Any) -> str:
    s = unicodedata.normalize("NFKD", str(v or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z]", "", s.lower())


# ------------------------------------------------------------------ room codes (staff)
def _base() -> str:
    return online.public_base()


def room_codes(db, org_id: str, property_id: Any) -> list:
    """Every room with its QR link, making codes for rooms that have none yet."""
    prop = hosp._property(db, org_id, property_id)
    out = []
    for u in sorted(hosp.list_units(db, org_id, prop["id"]), key=lambda x: str(x.get("number"))):
        tok = u.get("order_token")
        if not tok:
            tok = secrets.token_urlsafe(18)
            db.table("units").update({"order_token": tok}).eq("org_id", org_id).eq("id", u["id"]).execute()
        out.append({"unit_id": u["id"], "number": u.get("number"), "url": f"{_base()}/room/{tok}"})
    return out


def rotate_code(db, org_id: str, unit_id: Any) -> dict:
    u = rs._rows(db.table("units").select("id, number, property_id").eq("org_id", org_id).eq("id", str(unit_id)).limit(1).execute())
    if not u:
        raise hosp._missing("Room")
    tok = secrets.token_urlsafe(18)
    db.table("units").update({"order_token": tok}).eq("org_id", org_id).eq("id", u[0]["id"]).execute()
    return {"unit_id": u[0]["id"], "number": u[0]["number"], "url": f"{_base()}/room/{tok}"}


def qr_svg(url: str) -> bytes:
    import io
    import segno
    buf = io.BytesIO()
    segno.make(url, error="m").save(buf, kind="svg", scale=10, border=2, dark="#0F1B2D", xmldecl=False)
    svg = buf.getvalue().decode()
    # Keep the real size for the download, and add a viewBox so the code can be shown smaller without being cropped.
    m = re.search(r'width="(\d+)" height="(\d+)"', svg)
    if m and "viewBox" not in svg:
        svg = svg.replace("<svg ", f'<svg viewBox="0 0 {m.group(1)} {m.group(2)}" ', 1)
    return svg.encode()


# ------------------------------------------------------------------ finding the room and the guest
def _room(db, token: str) -> tuple:
    """(unit, org_id, property) for a QR token. Same answer for a wrong or retired code."""
    if not token or len(token) < 16 or len(token) > 80:
        raise hosp._missing("Room")
    u = rs._rows(db.table("units").select("*").eq("order_token", token).limit(1).execute())
    if not u:
        raise hosp._missing("Room")
    org_id = str(u[0]["org_id"])
    from app.services import hotel_plan_service as hotel_plan   # PLAN-HOTEL-1
    if not hotel_plan.allowed(db, org_id, "hotel_guest_qr"):
        raise hosp._missing("Room")
    return u[0], org_id, hosp._property(db, org_id, u[0]["property_id"])


SESSION_HOURS = 24          # a verified guest stays signed in on their phone for a day, and only while the booking is checked in


def _digits(v: Any) -> str:
    d = re.sub(r"\D", "", str(v or ""))
    return d[-10:] if len(d) >= 7 else ""


def _sig(payload: str) -> str:
    import base64
    import hmac
    from app.config import settings
    mac = hmac.new(str(settings.SECRET_KEY).encode("utf-8"), f"roomgate:{payload}".encode("utf-8"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode().rstrip("=")


def make_session(res: dict, unit: dict) -> str:
    import time
    payload = f"{res['id']}.{unit['id']}.{int(time.time()) + SESSION_HOURS * 3600}"
    return f"{payload}.{_sig(payload)}"


def _from_session(db, org_id: str, unit: dict, session: Any) -> Optional[dict]:
    """ROOM-GATE-1: the booking a signed session belongs to, only while it is still checked in to THIS room."""
    import hmac
    import time
    parts = str(session or "").split(".")
    if len(parts) != 4:
        return None
    payload = ".".join(parts[:3])
    if not hmac.compare_digest(_sig(payload), parts[3]):
        return None
    try:
        if int(parts[2]) < time.time() or str(parts[1]) != str(unit["id"]):
            return None
    except ValueError:
        return None
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("id", parts[0]).execute())
    r = rows[0] if rows else None
    if not r or r.get("status") != "checked_in" or str(r.get("unit_id")) != str(unit["id"]):
        return None
    return r


def _stay(db, org_id: str, unit: dict, surname: Any = None, phone: Any = None, session: Any = None, strict: bool = False, pin: Any = None) -> dict:
    """ROOMPIN-1: the checked-in booking for this room. From the room QR code (strict) the guest needs a signed session, or the room PIN of the booking.
    (The surname and phone arguments are no longer used for the room QR code.) Never says which part was wrong."""
    if session:
        r = _from_session(db, org_id, unit, session)
        if r:
            return r
        raise hosp.HospError("SESSION_ENDED", "Please enter your PIN again to continue.", 403, "session")
    if strict:
        return roompin.verify(db, org_id, unit, pin)
    raise hosp.HospError("NOT_VERIFIED", "We couldn't verify you. Please enter your room PIN.", 403, "pin")


# ------------------------------------------------------------------ the menu (public)
def menu(db, token: str) -> dict:
    unit, org_id, prop = _room(db, token)
    items = [i for i in rest.list_menu(db, org_id, prop["id"]) if i.get("outlet") == "room_service" and i.get("is_active", True) and i.get("stock_status") != "out"]
    return {"property": prop.get("name"), "currency": "NGN",
            "items": [{"id": i["id"], "name": i["name"], "category": i.get("category"), "price_kobo": int(i.get("price_kobo") or 0), "photo": i.get("photo")} for i in items],
            "can_pay_online": bool(online._secret(db, org_id))}


# ------------------------------------------------------------------ placing an order (public)
def _clean(db, org_id: str, prop: dict, raw: Any, outlets: tuple = ("room_service",)) -> tuple:
    if not isinstance(raw, list) or not raw:
        raise hosp._bad("Choose something to order.", "lines")
    if len(raw) > MAX_LINES:
        raise hosp._bad("That is too many different dishes in one order.", "lines")
    lines, seen = [], set()
    for ln in raw:
        mid = str((ln or {}).get("menu_item_id") or "")
        qty = hosp._int((ln or {}).get("quantity", 1), "quantity", 1, MAX_QTY)
        row = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("id", mid).limit(1).execute())
        if not row or row[0].get("is_active") is False or row[0].get("outlet") not in outlets:
            raise hosp._bad("One of the dishes is no longer on the menu.", "lines")
        if mid in seen:
            raise hosp._bad("Each dish should appear once. Change its quantity instead.", "lines")
        seen.add(mid)
        orders._check_portions(db, org_id, mid, qty, row[0]["name"])
        price, sold = rest.price_in(db, org_id, row[0], None)
        lines.append({"menu_item_id": mid, "name": row[0]["name"], "outlet": row[0]["outlet"], "price_kobo": price, "quantity": qty, "note": hosp._text((ln or {}).get("note"), "note", 120)})
    s = hosp.get_settings(db, org_id, prop["id"])
    return lines, orders.totals([{**ln, "status": "new"} for ln in lines], s.get("charge_lines") or [])["total_kobo"]


def place(db, token: str, body: dict) -> dict:
    unit, org_id, prop = _room(db, token)
    res = _stay(db, org_id, unit, session=body.get("session"), strict=True, pin=body.get("pin"))
    choice = body.get("pay")
    if choice not in ("room", "paystack"):
        raise hosp._bad("Choose to charge it to your room or pay now.", "pay")
    lines, total = _clean(db, org_id, prop, body.get("lines"))
    if total <= 0:
        raise hosp._bad("There is nothing to pay on this order.", "lines")
    if choice == "paystack" and not (res.get("guest_email") or "").strip():
        raise hosp._bad("To pay now we need an email on your booking. Please charge it to your room or ask reception.", "pay")
    open_ones = rs._rows(db.table("hotel_guest_orders").select("id").eq("org_id", org_id).eq("reservation_id", str(res["id"])).in_("status", ["waiting", "awaiting_payment"]).execute())
    if len(open_ones) >= 3:
        raise hosp.HospError("TOO_MANY", "You already have orders waiting for the team. Please wait for them to be confirmed.", 429)
    tok = secrets.token_urlsafe(18)
    row = {"org_id": org_id, "property_id": str(prop["id"]), "reservation_id": str(res["id"]), "unit_id": str(unit["id"]), "room_number": unit.get("number"),
           "guest_name": res.get("guest_name"), "lines": lines, "note": hosp._text(body.get("note"), "note", 300), "pay_choice": choice, "total_kobo": total,
           "source": "room", "status": "awaiting_payment" if choice == "paystack" else "waiting", "token_hash": _hash(tok), "created_at": _now(), "updated_at": _now()}
    made = rs._rows(db.table("hotel_guest_orders").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "We couldn't place the order. Please try again.", 503)
    out = {"token": tok, "status": row["status"], "total_kobo": total, "session": make_session(res, unit)}
    if choice == "paystack":
        ref = f"hotelfood_{uuid.uuid4().hex[:18]}"
        try:
            out["pay_url"] = online._init_paystack(db, org_id, res, "room_service", total, ref, f"{_base()}/room/order/{tok}?paid=1")
        except Exception:
            db.table("hotel_guest_orders").delete().eq("id", made[0]["id"]).execute()
            raise
        db.table("hotel_guest_orders").update({"pay_reference": ref}).eq("id", made[0]["id"]).execute()
    else:
        _tell(db, org_id, made[0])
    return out


def _may_confirm(db, org_id: str, o: dict):
    """Only the cashiers of the sales point the order came from (the front desk too)."""
    def can(user: dict) -> bool:
        return allowed(db, org_id, o, sp.access(db, user, o.get("property_id")))
    return can


def _tell(db, org_id: str, o: dict) -> None:
    try:
        alerts.tell(db, org_id, ("front_desk", "pos_cashier"), f"Room {o.get('room_number')} wants to order",
                    f"{o.get('guest_name') or 'A guest'} in room {o.get('room_number')} ordered room service ({folio._money(int(o['total_kobo']))}). Confirm it to send it to the kitchen.",
                    "hotel_room_order", "hosp-rb", o.get("id"), with_manager=True, allow=_may_confirm(db, org_id, o))
    except Exception:
        logger.warning("room order notify failed", exc_info=True)


def _by_token(db, token: str) -> dict:
    rows = rs._rows(db.table("hotel_guest_orders").select("*").eq("token_hash", _hash(str(token))).limit(1).execute()) if token and len(token) <= 80 else []
    if not rows:
        raise hosp._missing("Order")
    return rows[0]


STEPS = {"sent": 1, "preparing": 2, "ready": 3, "served": 4}
STEP_KEYS = {1: "received", 2: "preparing", 3: "ready", 4: "served"}


def _progress(db, o: dict) -> Optional[str]:
    """Where the kitchen or bar is with this guest's order: the slowest item decides. None until the order has gone to the kitchen."""
    ids = o.get("pos_line_ids") or []
    if o.get("status") != "confirmed" or not ids:
        return None
    try:
        rows = rs._rows(db.table("pos_order_lines").select("status").eq("org_id", o["org_id"]).in_("id", [str(i) for i in ids[:60]]).execute())
    except Exception:
        return None
    live = [STEPS[r["status"]] for r in rows if r.get("status") in STEPS]
    return STEP_KEYS[min(live)] if live else None


def _new_line_ids(db, org_id: str, order_id: Any) -> list:
    rows = rs._rows(db.table("pos_order_lines").select("id, status").eq("org_id", org_id).eq("order_id", str(order_id)).eq("status", "new").execute())
    return [str(r["id"]) for r in rows]


def _guest_view(o: dict, progress: Optional[str] = None) -> dict:
    return {"progress": progress, "status": o["status"], "total_kobo": int(o.get("total_kobo") or 0), "pay": o["pay_choice"], "lines": [{"name": x["name"], "quantity": x["quantity"]} for x in o.get("lines") or []],
            "reason": o.get("decline_reason"), "refund": bool(o.get("refunded")), "source": o.get("source") or "room", "table": o.get("table_name"),
            "can_cancel": o["status"] in ("awaiting_payment", "awaiting_approval", "waiting"),
            "approval": {"by": o.get("approval_by_name"), "expires_at": o.get("approval_expires_at")} if o["status"] == "awaiting_approval" else None}


def status(db, otoken: str) -> dict:
    """What the guest sees. A pay-now order is checked with Paystack here, so it moves on as soon as the money is in."""
    o = _by_token(db, otoken)
    o = _expire_approval(db, o)
    if o["status"] == "awaiting_payment" and o.get("pay_reference"):
        p = {"reference": o["pay_reference"], "amount_kobo": o["total_kobo"]}
        if online._paystack_paid(db, o["org_id"], p):
            got = rs._rows(db.table("hotel_guest_orders").update({"status": "waiting", "paid_kobo": o["total_kobo"], "updated_at": _now()}).eq("id", o["id"]).eq("status", "awaiting_payment").execute())
            if got:
                o = got[0]
                _tell(db, o["org_id"], o)
    return _guest_view(o, _progress(db, o))


# ------------------------------------------------------------------ staff
def allowed(db, org_id: str, o: dict, acc: sp.Access) -> bool:
    """Whether someone limited to some sales points may see and act on this guest order."""
    if acc.points is None:
        return True
    if o.get("source") != "table":
        return acc.rooms
    t = rs._rows(db.table("dining_tables").select("section_id").eq("org_id", org_id).eq("id", str(o.get("table_id"))).limit(1).execute())
    return acc.can(t[0].get("section_id") if t else None)


def check_access(db, org_id: str, oid: Any, acc: sp.Access) -> None:
    if not allowed(db, org_id, _mine(db, org_id, oid), acc):
        raise hosp.HospError("FORBIDDEN", "This order belongs to a sales point you are not assigned to.", 403)


def waiting(db, org_id: str, property_id: Any, acc: sp.Access = sp.ALL) -> list:
    prop = hosp._property(db, org_id, property_id)
    rows = [r for r in rs._rows(db.table("hotel_guest_orders").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("status", "waiting").execute())
            if allowed(db, org_id, r, acc)]
    rows.sort(key=lambda r: str(r.get("created_at")))
    return [{"id": r["id"], "room": r.get("room_number"), "table": r.get("table_name"), "source": r.get("source") or "room", "guest_name": r.get("guest_name"), "lines": r.get("lines") or [],
             "note": r.get("note"), "pay": r["pay_choice"], "paid": r["pay_choice"] == "paystack", "total_kobo": int(r.get("total_kobo") or 0), "created_at": r.get("created_at")} for r in rows]


def _mine(db, org_id: str, oid: Any) -> dict:
    rows = rs._rows(db.table("hotel_guest_orders").select("*").eq("org_id", org_id).eq("id", str(oid)).limit(1).execute())
    if not rows:
        raise hosp._missing("Order")
    return rows[0]


def confirm(db, org_id: str, user_id: Optional[str], oid: Any) -> dict:
    """Make the real room-service order, send it to the kitchen or bar and take the money. Safe to tap twice."""
    o = _mine(db, org_id, oid)
    if o["status"] != "waiting":
        raise hosp.HospError("INVALID_STATE", "This order has already been dealt with.", 409)
    claimed = rs._rows(db.table("hotel_guest_orders").update({"status": "confirmed", "confirmed_by": user_id, "confirmed_at": _now(), "updated_at": _now()}).eq("id", o["id"]).eq("status", "waiting").execute())
    if not claimed:
        raise hosp.HospError("INVALID_STATE", "This order has already been dealt with.", 409)
    try:
        if o.get("source") == "table":
            done, line_ids = _confirm_table(db, org_id, user_id, o)
        else:
            order = orders.open_order(db, org_id, user_id, o["property_id"], {"outlet": "room_service", "reservation_id": o["reservation_id"], "note": o.get("note")})
            for ln in o.get("lines") or []:
                orders.add_line(db, org_id, user_id, order["id"], {"menu_item_id": ln["menu_item_id"], "quantity": ln["quantity"], "note": ln.get("note")})
            line_ids = _new_line_ids(db, org_id, order["id"])
            if o["pay_choice"] == "room":
                done = orders.settle(db, org_id, user_id, order["id"], {"mode": "room"})
            else:
                done = orders.settle(db, org_id, user_id, order["id"], {"mode": "pay", "method": "other", "reference": o.get("pay_reference")})
    except Exception:
        db.table("hotel_guest_orders").update({"status": "waiting", "confirmed_by": None, "confirmed_at": None, "updated_at": _now()}).eq("id", o["id"]).execute()
        raise
    db.table("hotel_guest_orders").update({"pos_order_id": done.get("id"), "pos_line_ids": line_ids}).eq("id", o["id"]).execute()
    return {"confirmed": True, "order_number": done.get("number")}


def decline(db, org_id: str, user_id: Optional[str], oid: Any, reason: Any = None) -> dict:
    o = _mine(db, org_id, oid)
    why = hosp._text(reason, "reason", 200) or "Sorry, we can't prepare this order right now."
    got = rs._rows(db.table("hotel_guest_orders").update({"status": "declined", "decline_reason": why, "updated_at": _now()}).eq("id", o["id"]).eq("status", "waiting").execute())
    if not got:
        raise hosp.HospError("INVALID_STATE", "This order has already been dealt with.", 409)
    refunded = False
    if o["pay_choice"] == "paystack" and int(o.get("paid_kobo") or 0) > 0:
        refunded = online._paystack_refund(db, org_id, o["pay_reference"], int(o["paid_kobo"]))
        if refunded:
            db.table("hotel_guest_orders").update({"refunded": True}).eq("id", o["id"]).execute()
        else:
            online._tell_manager(db, org_id, f"Room {o.get('room_number')}'s room-service order was declined but the Paystack refund of {folio._money(int(o['paid_kobo']))} failed. Refund it by hand.", o["id"])
    return {"declined": True, "refunded": refunded}


# ------------------------------------------------------------------ HOSP-9a: the guest changes their mind
def cancel_by_guest(db, otoken: str) -> dict:
    """The guest cancels while the team has not confirmed yet. A pay-now order that was already paid is refunded."""
    o = _by_token(db, otoken)
    got = rs._rows(db.table("hotel_guest_orders").update({"status": "cancelled", "updated_at": _now()}).eq("id", o["id"]).in_("status", ["awaiting_payment", "awaiting_approval", "waiting"]).execute())
    if not got:
        raise hosp.HospError("INVALID_STATE", "The team has already picked this order up, so it can't be cancelled here. Please call reception.", 409)
    refunded = False
    if o["pay_choice"] == "paystack" and int(o.get("paid_kobo") or 0) > 0:
        refunded = online._paystack_refund(db, o["org_id"], o["pay_reference"], int(o["paid_kobo"]))
        if refunded:
            db.table("hotel_guest_orders").update({"refunded": True}).eq("id", o["id"]).execute()
        else:
            online._tell_manager(db, o["org_id"], f"A guest cancelled a paid room-service order but the Paystack refund of {folio._money(int(o['paid_kobo']))} failed. Refund it by hand.", o["id"])
    return {"cancelled": True, "refunded": refunded}


# ------------------------------------------------------------------ HOSP-9a: scanning the code on a restaurant table
TABLE_OUTLETS = ("restaurant", "bar")


def table_codes(db, org_id: str, property_id: Any) -> list:
    """Every active table with its QR link, making codes for tables that have none yet."""
    prop = hosp._property(db, org_id, property_id)
    out = []
    rows = [r for r in rs._rows(db.table("dining_tables").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()) if r.get("is_active", True)]
    for t in sorted(rows, key=lambda x: str(x.get("name"))):
        tok = t.get("order_token")
        if not tok:
            tok = secrets.token_urlsafe(18)
            db.table("dining_tables").update({"order_token": tok}).eq("org_id", org_id).eq("id", t["id"]).execute()
        out.append({"table_id": t["id"], "name": t.get("name"), "url": f"{_base()}/table/{tok}"})
    return out


def rotate_table_code(db, org_id: str, table_id: Any) -> dict:
    t = rs._rows(db.table("dining_tables").select("id, name").eq("org_id", org_id).eq("id", str(table_id)).limit(1).execute())
    if not t:
        raise hosp._missing("Table")
    tok = secrets.token_urlsafe(18)
    db.table("dining_tables").update({"order_token": tok}).eq("org_id", org_id).eq("id", t[0]["id"]).execute()
    return {"table_id": t[0]["id"], "name": t[0]["name"], "url": f"{_base()}/table/{tok}"}


def _table(db, token: str) -> tuple:
    """(table, org_id, property) for a table QR token. Same answer for a wrong or retired code."""
    if not token or len(token) < 16 or len(token) > 80:
        raise hosp._missing("Table")
    t = rs._rows(db.table("dining_tables").select("*").eq("order_token", token).limit(1).execute())
    if not t or t[0].get("is_active") is False:
        raise hosp._missing("Table")
    org_id = str(t[0]["org_id"])
    from app.services import hotel_plan_service as hotel_plan   # PLAN-HOTEL-1
    if not hotel_plan.allowed(db, org_id, "hotel_guest_qr"):
        raise hosp._missing("Table")
    return t[0], org_id, hosp._property(db, org_id, t[0]["property_id"])


def table_menu(db, token: str) -> dict:
    tbl, org_id, prop = _table(db, token)
    items = [i for i in rest.list_menu(db, org_id, prop["id"]) if i.get("outlet") in TABLE_OUTLETS and i.get("is_active", True) and i.get("stock_status") != "out"]
    return {"property": prop.get("name"), "table": tbl.get("name"), "currency": "NGN",
            "items": [{"id": i["id"], "name": i["name"], "category": i.get("category"), "price_kobo": int(i.get("price_kobo") or 0), "photo": i.get("photo")} for i in items]}


def _room_by_number(db, org_id: str, prop: dict, number: Any) -> dict:
    n = str(number or "").strip()
    deny = hosp.HospError("NOT_VERIFIED", "We couldn't match that room and surname to a guest staying with us. Please check them, or choose another way to pay.", 403, "surname")
    if not n or len(n) > 20:
        raise deny
    u = rs._rows(db.table("units").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("number", n).limit(1).execute())
    if not u:
        raise deny
    return u[0]


def place_table(db, token: str, body: dict) -> dict:
    tbl, org_id, prop = _table(db, token)
    choice = body.get("pay")
    if choice not in ("table", "counter", "room"):
        raise hosp._bad("Choose how you would like to pay.", "pay")
    lines, total = _clean(db, org_id, prop, body.get("lines"), TABLE_OUTLETS)
    if total <= 0:
        raise hosp._bad("There is nothing to pay on this order.", "lines")
    res, approval = None, bool(choice == "room" and body.get("approval"))
    if choice == "room":
        room_unit = _room_by_number(db, org_id, prop, body.get("room"))
        if approval:
            res = _approver(db, org_id, room_unit)
        else:
            res = roompin.verify(db, org_id, room_unit, body.get("pin"))
    who = hosp._text(body.get("name"), "name", 40)
    if approval and len(who or "") < 2:
        raise hosp._bad("Please tell the guest your first name.", "name")
    open_ones = rs._rows(db.table("hotel_guest_orders").select("id").eq("org_id", org_id).eq("table_id", str(tbl["id"])).eq("status", "waiting").execute())
    if len(open_ones) >= 4:
        raise hosp.HospError("TOO_MANY", "This table already has orders waiting for the team. Please wait a moment, or call a waiter.", 429)
    tok = secrets.token_urlsafe(18)
    row = {"org_id": org_id, "property_id": str(prop["id"]), "reservation_id": str(res["id"]) if res else None, "unit_id": str(res["unit_id"]) if res else None,
           "room_number": str(body.get("room")).strip() if res else None, "guest_name": (res.get("guest_name") if res else None) or who, "table_id": str(tbl["id"]), "table_name": tbl.get("name"),
           "lines": lines, "note": hosp._text(body.get("note"), "note", 300), "pay_choice": choice, "total_kobo": total, "source": "table", "status": "waiting",
           "verified_by": "pin" if (choice == "room" and not approval) else None, "token_hash": _hash(tok), "created_at": _now(), "updated_at": _now()}
    atok = None
    if approval:
        atok = secrets.token_urlsafe(18)
        row.update({"status": "awaiting_approval", "approval_token_hash": _hash(atok), "approval_by_name": who, "verified_by": "resident",
                    "approval_expires_at": _iso(datetime.now(timezone.utc) + timedelta(minutes=APPROVAL_MINUTES))})
    made = rs._rows(db.table("hotel_guest_orders").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "We couldn't place the order. Please try again.", 503)
    if approval:
        if not _ask_resident(db, org_id, prop, res, made[0], atok, who):
            db.table("hotel_guest_orders").delete().eq("id", made[0]["id"]).execute()
            raise hosp.HospError("NO_CONTACT", "We could not reach the guest in that room. Ask them for their PIN, or choose another way to pay.", 422, "room")
        return {"token": tok, "status": "awaiting_approval", "total_kobo": total}
    _tell_table(db, org_id, made[0], who)
    return {"token": tok, "status": "waiting", "total_kobo": total}


# ------------------------------------------------------------------ ROOMPIN-1: the room guest approves an order from the lounge or bar
APPROVAL_MINUTES = 10
APPROVALS_PER_HOUR = 3


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def _approver(db, org_id: str, unit: dict) -> dict:
    """The booking an approval request goes to: the guest checked in to that room, with an email on the booking. Throttled per room."""
    deny = hosp.HospError("NOT_VERIFIED", "We could not reach a guest in that room. Ask them for their PIN, or choose another way to pay.", 403, "room")
    r = roompin._checked_in(db, org_id, unit["id"])
    if not r or not (r.get("guest_email") or "").strip():
        raise deny
    since = _iso(datetime.now(timezone.utc) - timedelta(hours=1))
    recent = rs._rows(db.table("hotel_guest_orders").select("id, approval_token_hash").eq("org_id", org_id).eq("unit_id", str(unit["id"])).gte("created_at", since).execute())
    if len([x for x in recent if x.get("approval_token_hash")]) >= APPROVALS_PER_HOUR:
        raise hosp.HospError("TOO_MANY", "That room has had several requests just now. Please ask the guest for their PIN, or choose another way to pay.", 429, "room")
    return r


def _ask_resident(db, org_id: str, prop: dict, res: dict, o: dict, atok: str, who: str) -> bool:
    first = (str(res.get("guest_name") or "").split() or ["there"])[0]
    link = f"{_base()}/room/approve/{atok}"
    place = o.get("table_name") or "the hotel"
    items = [f"{x['quantity']} x {x['name']}" for x in o.get("lines") or []]
    return bool(online._email(res.get("guest_email"), prop.get("name"), f"{who} wants to charge {folio._money(int(o['total_kobo']))} to your room", [
        f"Hello {first}, {who} is at {place} and wants to charge an order to your room.", "Order: " + ", ".join(items) + f". Total {folio._money(int(o['total_kobo']))}.",
        "Only approve it if you know this person. If you approve, it goes on your room bill and you pay for it at check-out.", f"Approve or decline here (valid for {APPROVAL_MINUTES} minutes):", link]))


def _expire_approval(db, o: dict) -> dict:
    if o.get("status") == "awaiting_approval":
        try:
            z = datetime.fromisoformat(str(o.get("approval_expires_at")).replace("Z", "+00:00"))
            if z.tzinfo is None:
                z = z.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            z = None
        if z and z <= datetime.now(timezone.utc):
            got = rs._rows(db.table("hotel_guest_orders").update({"status": "expired", "decline_reason": "The room guest did not answer in time.", "updated_at": _now()}).eq("id", o["id"]).eq("status", "awaiting_approval").execute())
            return got[0] if got else {**o, "status": "expired"}
    return o


def _by_approval(db, atoken: str) -> dict:
    rows = rs._rows(db.table("hotel_guest_orders").select("*").eq("approval_token_hash", _hash(str(atoken))).limit(1).execute()) if atoken and len(atoken) <= 80 else []
    if not rows:
        raise hosp._missing("Request")
    return _expire_approval(db, rows[0])


def approval_view(db, atoken: str) -> dict:
    """What the room guest sees before deciding. Nothing about the guest or the bill."""
    o = _by_approval(db, atoken)
    prop = hosp._property(db, o["org_id"], o["property_id"])
    return {"hotel": prop.get("name"), "by": o.get("approval_by_name"), "place": o.get("table_name"), "room": o.get("room_number"), "total_kobo": int(o.get("total_kobo") or 0),
            "lines": [{"name": x["name"], "quantity": x["quantity"]} for x in o.get("lines") or []], "status": o["status"], "expires_at": o.get("approval_expires_at"),
            "reason": o.get("decline_reason")}


def approval_decide(db, atoken: str, approve: bool) -> dict:
    o = _by_approval(db, atoken)
    if o["status"] != "awaiting_approval":
        return approval_view(db, atoken)
    if approve:
        got = rs._rows(db.table("hotel_guest_orders").update({"status": "waiting", "updated_at": _now()}).eq("id", o["id"]).eq("status", "awaiting_approval").execute())
        if got:
            _tell_table(db, o["org_id"], got[0], o.get("approval_by_name"))
    else:
        db.table("hotel_guest_orders").update({"status": "declined", "decline_reason": "The room guest said no. Nothing was charged.", "updated_at": _now()}).eq("id", o["id"]).eq("status", "awaiting_approval").execute()
    return approval_view(db, atoken)



def _tell_table(db, org_id: str, o: dict, who: Optional[str]) -> None:
    try:
        alerts.tell(db, org_id, ("front_desk", "pos_cashier"), f"{o.get('table_name')} wants to order",
                    f"{who or 'A guest'} at {o.get('table_name')} ordered ({folio._money(int(o['total_kobo']))}). Confirm it to send it to the kitchen or bar.",
                    "hotel_table_order", "hosp-rb", o.get("id"), with_manager=True, allow=_may_confirm(db, org_id, o))
    except Exception:
        logger.warning("table order notify failed", exc_info=True)


def _confirm_table(db, org_id: str, user_id: Optional[str], o: dict) -> dict:
    """A table order: the lines join the table's open bill (or start one) and go to the kitchen or bar. Paying by room charges only this order."""
    who = o.get("guest_name")
    if o["pay_choice"] == "room":                    # its own bill, so it never mixes with other people's food at the table
        order = orders.open_order(db, org_id, user_id, o["property_id"], {"outlet": "restaurant", "guest_name": who, "note": f"{o.get('table_name')}. {o.get('note') or ''}".strip()})
    else:
        open_ones = rs._rows(db.table("pos_orders").select("id").eq("org_id", org_id).eq("table_id", str(o["table_id"])).eq("status", "open").limit(1).execute())
        order = {"id": open_ones[0]["id"]} if open_ones else orders.open_order(db, org_id, user_id, o["property_id"], {"outlet": "restaurant", "table_id": o["table_id"], "guest_name": who, "note": o.get("note")})
    for ln in o.get("lines") or []:
        orders.add_line(db, org_id, user_id, order["id"], {"menu_item_id": ln["menu_item_id"], "quantity": ln["quantity"], "note": ln.get("note")})
    line_ids = _new_line_ids(db, org_id, order["id"])
    if o["pay_choice"] == "room":
        return orders.settle(db, org_id, user_id, order["id"], {"mode": "room", "reservation_id": o["reservation_id"]}), line_ids
    return orders.send(db, org_id, user_id, order["id"]), line_ids
