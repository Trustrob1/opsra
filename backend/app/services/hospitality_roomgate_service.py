"""ROOM-GATE-1: the room QR code is a gateway, not an open menu.

 - GET  /public/room/{token}          only says which hotel this is, and what anyone may do (book another stay, call, hotel info)
 - POST /public/room/{token}/enter    the guest gives their surname AND phone number; they must belong to a booking that is checked in to this room.
                                      They get a signed session (24 hours, and only while still checked in), their name, their bill and
                                      spending balance, the menu and the services.
 - after check-out the same code only opens the limited page above.
 - the room link is emailed at check-in (send_at_checkin).
Nothing here shows another guest's details."""
import logging
import secrets
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_online_service as o
from app.services import hospitality_guest_services as guestsvc
from app.services import hospitality_online_topup_service as tu
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)


def _outside(db, org_id: str, prop: dict) -> dict:
    """What a visitor with no checked-in booking may see."""
    slug = prop.get("public_slug") if prop.get("online_booking_enabled") else None
    return {"name": prop.get("name"), "phone": prop.get("phone"), "address": prop.get("address"),
            "book_url": f"{o.public_base()}/stay/{slug}" if slug else None}


def front(db, token: str) -> dict:
    unit, org_id, prop = ro._room(db, token)
    m = ro.menu(db, token)                                    # ROOMPIN-1: the food menu is open to anyone who scans; the PIN is asked when paying
    return {"gate": True, "property": _outside(db, org_id, prop), "items": m["items"], "can_pay_online": m["can_pay_online"]}


def _stay_view(db, org_id: str, unit: dict, r: dict) -> dict:
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    f = folio._view(db, org_id, r)
    topup = o._topup_block(db, org_id, r, st, f)
    return {"guest_name": r.get("guest_name"), "room": unit.get("number"), "check_in": r["check_in"], "check_out": r["check_out"],
            "bill": {"charges_kobo": f["charges_kobo"], "paid_kobo": f["net_paid_kobo"], "balance_kobo": max(0, f["balance_kobo"]), "credit_kobo": topup["credit_kobo"]},
            "topup": topup, "session": ro.make_session(r, unit)}


def enter(db, token: str, body: dict) -> dict:
    """The room PIN (or a still-valid session) -> the room page for the guest staying here."""
    unit, org_id, prop = ro._room(db, token)
    r = ro._stay(db, org_id, unit, session=body.get("session"), strict=True, pin=body.get("pin"))
    return {**guestsvc.menu(db, token), "stay": _stay_view(db, org_id, unit, r)}


def _guest(db, token: str, session: Any) -> tuple:
    unit, org_id, prop = ro._room(db, token)
    r = ro._stay(db, org_id, unit, session=session, strict=True)
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    return unit, org_id, r, st


def add_money(db, token: str, body: dict) -> dict:
    unit, org_id, r, st = _guest(db, token, body.get("session"))
    out = tu.add_money_for(db, r, org_id, st, f"{o.public_base()}/room/{token}?topup=1", body)
    return {**out, "stay": _stay_view(db, org_id, unit, r)}


def claim_topup(db, token: str, session: Any, reference: str, data: Optional[bytes], mime: Optional[str]) -> dict:
    unit, org_id, r, st = _guest(db, token, session)
    tu.claim_for(db, r, org_id, reference, data, mime)
    return {"stay": _stay_view(db, org_id, unit, r)}


def cancel_topup(db, token: str, session: Any, reference: str) -> dict:
    unit, org_id, r, st = _guest(db, token, session)
    tu.cancel_for(db, r, org_id, reference)
    return {"stay": _stay_view(db, org_id, unit, r)}


def settle_returning(db, token: str, session: Any) -> dict:
    """The guest comes back from Paystack: check any waiting card top-up, then show the page again."""
    unit, org_id, r, st = _guest(db, token, session)
    for t in o._topup_rows(db, org_id, r["id"]):
        if t.get("status") == "pending" and t.get("method") != "bank_transfer" and o._paystack_paid(db, org_id, t):
            o.settle(db, org_id, t)
    return {"stay": _stay_view(db, org_id, unit, r)}


def send_at_checkin_why(db, org_id: str, r: dict) -> str:
    """Email the guest their room link when they check in. Never stops a check-in.
    Returns why: sent / off (the hotel turned it off) / no_email / plan / failed. PAYPAGE-1: reception is told when it is not sent."""
    try:
        st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
        if st.get("online_send_room_link") is False:
            return "off"
        if not (r.get("guest_email") or "").strip():
            return "no_email"
        from app.services import hotel_plan_service as hotel_plan
        if not hotel_plan.allowed(db, org_id, "hotel_guest_qr"):
            return "plan"
        unit = rs._rows(db.table("units").select("*").eq("org_id", org_id).eq("id", r["unit_id"]).limit(1).execute())[0]
        tok = unit.get("order_token")
        if not tok:
            tok = secrets.token_urlsafe(18)
            db.table("units").update({"order_token": tok}).eq("org_id", org_id).eq("id", unit["id"]).execute()
        prop = rs._property(db, org_id, r["property_id"])
        first = (str(r.get("guest_name") or "").split() or ["there"])[0]
        link = f"{o.public_base()}/room/{tok}"
        sent = o._email(r.get("guest_email"), prop.get("name"), f"Welcome to {prop.get('name')}: your room link", [
            f"Hello {first}, welcome. You are in room {unit.get('number')}.",
            "Use this link for food and drinks, laundry and other services, to call reception, and to add spending money to your stay:",
            link,
            "To put an order on your room bill it asks for your room PIN (we emailed it when you booked), and the page stops working for you when you check out."])
        if sent:
            rs._event(db, org_id, r["id"], "room_link_sent", None, {"channel": "email"})
        return "sent" if sent else "failed"
    except Exception:
        logger.warning("room link at check-in failed", exc_info=True)
        return "failed"


def send_at_checkin(db, org_id: str, r: dict) -> bool:
    return send_at_checkin_why(db, org_id, r) == "sent"
