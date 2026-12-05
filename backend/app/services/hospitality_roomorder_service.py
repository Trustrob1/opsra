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
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import restaurant_service as rest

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
    return u[0], org_id, hosp._property(db, org_id, u[0]["property_id"])


def _stay(db, org_id: str, unit: dict, surname: Any) -> dict:
    """The checked-in booking for this room, if the surname matches the booking. Never says which part was wrong."""
    s = _norm(surname)
    deny = hosp.HospError("NOT_VERIFIED", "We couldn't match that name to a guest staying in this room. Please check the surname on your booking.", 403, "surname")
    if len(s) < 2:
        raise deny
    for r in rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("unit_id", str(unit["id"])).eq("status", "checked_in").execute()):
        words = [_norm(w) for w in str(r.get("guest_name") or "").split()]
        if s in [w for w in words if len(w) >= 2]:
            return r
    raise deny


# ------------------------------------------------------------------ the menu (public)
def menu(db, token: str) -> dict:
    unit, org_id, prop = _room(db, token)
    items = [i for i in rest.list_menu(db, org_id, prop["id"]) if i.get("outlet") == "room_service" and i.get("is_active", True) and i.get("stock_status") != "out"]
    return {"property": prop.get("name"), "currency": "NGN",
            "items": [{"id": i["id"], "name": i["name"], "category": i.get("category"), "price_kobo": int(i.get("price_kobo") or 0), "photo": i.get("photo")} for i in items],
            "can_pay_online": bool(online._secret(db, org_id))}


# ------------------------------------------------------------------ placing an order (public)
def _clean(db, org_id: str, prop: dict, raw: Any) -> tuple:
    if not isinstance(raw, list) or not raw:
        raise hosp._bad("Choose something to order.", "lines")
    if len(raw) > MAX_LINES:
        raise hosp._bad("That is too many different dishes in one order.", "lines")
    lines, seen = [], set()
    for ln in raw:
        mid = str((ln or {}).get("menu_item_id") or "")
        qty = hosp._int((ln or {}).get("quantity", 1), "quantity", 1, MAX_QTY)
        row = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("id", mid).limit(1).execute())
        if not row or row[0].get("is_active") is False or row[0].get("outlet") != "room_service":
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
    res = _stay(db, org_id, unit, body.get("surname"))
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
           "status": "awaiting_payment" if choice == "paystack" else "waiting", "token_hash": _hash(tok), "created_at": _now(), "updated_at": _now()}
    made = rs._rows(db.table("hotel_guest_orders").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "We couldn't place the order. Please try again.", 503)
    out = {"token": tok, "status": row["status"], "total_kobo": total}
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


def _tell(db, org_id: str, o: dict) -> None:
    try:
        from app.services import demo_service as ds
        mgr = ds._get_manager_id(db, org_id)
        if mgr:
            ds._insert_notification(db, org_id, mgr, "hotel_room_order", f"Room {o.get('room_number')} wants to order",
                                    f"{o.get('guest_name') or 'A guest'} in room {o.get('room_number')} ordered room service ({folio._money(int(o['total_kobo']))}). Confirm it to send it to the kitchen.", o.get("id"))
    except Exception:
        logger.warning("room order notify failed", exc_info=True)


def _by_token(db, token: str) -> dict:
    rows = rs._rows(db.table("hotel_guest_orders").select("*").eq("token_hash", _hash(str(token))).limit(1).execute()) if token and len(token) <= 80 else []
    if not rows:
        raise hosp._missing("Order")
    return rows[0]


def _guest_view(o: dict) -> dict:
    return {"status": o["status"], "total_kobo": int(o.get("total_kobo") or 0), "pay": o["pay_choice"], "lines": [{"name": x["name"], "quantity": x["quantity"]} for x in o.get("lines") or []],
            "reason": o.get("decline_reason"), "refund": bool(o.get("refunded"))}


def status(db, otoken: str) -> dict:
    """What the guest sees. A pay-now order is checked with Paystack here, so it moves on as soon as the money is in."""
    o = _by_token(db, otoken)
    if o["status"] == "awaiting_payment" and o.get("pay_reference"):
        p = {"reference": o["pay_reference"], "amount_kobo": o["total_kobo"]}
        if online._paystack_paid(db, o["org_id"], p):
            got = rs._rows(db.table("hotel_guest_orders").update({"status": "waiting", "paid_kobo": o["total_kobo"], "updated_at": _now()}).eq("id", o["id"]).eq("status", "awaiting_payment").execute())
            if got:
                o = got[0]
                _tell(db, o["org_id"], o)
    return _guest_view(o)


# ------------------------------------------------------------------ staff
def waiting(db, org_id: str, property_id: Any) -> list:
    prop = hosp._property(db, org_id, property_id)
    rows = [r for r in rs._rows(db.table("hotel_guest_orders").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("status", "waiting").execute())]
    rows.sort(key=lambda r: str(r.get("created_at")))
    return [{"id": r["id"], "room": r.get("room_number"), "guest_name": r.get("guest_name"), "lines": r.get("lines") or [], "note": r.get("note"), "pay": r["pay_choice"],
             "paid": r["pay_choice"] == "paystack", "total_kobo": int(r.get("total_kobo") or 0), "created_at": r.get("created_at")} for r in rows]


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
        order = orders.open_order(db, org_id, user_id, o["property_id"], {"outlet": "room_service", "reservation_id": o["reservation_id"], "note": o.get("note")})
        for ln in o.get("lines") or []:
            orders.add_line(db, org_id, user_id, order["id"], {"menu_item_id": ln["menu_item_id"], "quantity": ln["quantity"], "note": ln.get("note")})
        if o["pay_choice"] == "room":
            done = orders.settle(db, org_id, user_id, order["id"], {"mode": "room"})
        else:
            done = orders.settle(db, org_id, user_id, order["id"], {"mode": "pay", "method": "other", "reference": o.get("pay_reference")})
    except Exception:
        db.table("hotel_guest_orders").update({"status": "waiting", "confirmed_by": None, "confirmed_at": None, "updated_at": _now()}).eq("id", o["id"]).execute()
        raise
    db.table("hotel_guest_orders").update({"pos_order_id": order["id"]}).eq("id", o["id"]).execute()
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
