"""
backend/app/services/hospitality_online_group_service.py
ONLINE-GROUP-1 - several rooms in one online booking.

Each room is still its own reservation (own guest name, own bill), tied together by a booking_groups row, so the desk's Reservations
screens, cancellations and bills keep working. Two ways to pay:
  booker pays  - ONE payment (one Paystack reference, or one bank-transfer code) covers every room; payment.split says what share belongs to each room.
  guests pay   - every room has its own payment and its own link, so each guest pays (card or transfer) for their own room.
The booker's page and each room's page are opened with links made from the server key (online.derived_token), so they can be shown again later;
only their sha256 is stored. Nothing here reaches a room number, staff, ID or internal id.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_online_service as o
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
LIVE = ("held", "confirmed")


def _payment_choice(db, org_id: str, prop: dict, st: dict, body: dict) -> tuple:
    """How the booker pays: (method, deposit or full, the bank account for a transfer). Same rules as a single room."""
    method = body.get("method") or "paystack"
    if method not in ("paystack", "bank_transfer"):
        raise hosp._bad("Choose how you want to pay.", "method")
    opts = o._pay_options(st)
    pay_kind = body.get("pay") or ("full" if method == "bank_transfer" and opts == "full" else "deposit")
    if pay_kind not in ("deposit", "full"):
        raise hosp._bad("Choose to pay the deposit or the full amount.", "pay")
    acct = None
    if method == "bank_transfer":
        acct = o._bank_account(db, org_id, prop["id"], st) if st.get("online_bank_transfer") else None
        if not acct:
            raise o._err(422, "PAYMENT_UNAVAILABLE", "Bank transfer is not available right now. Please contact the property.")
        if opts != "both" and pay_kind != opts:
            raise hosp._bad("This property takes the deposit only by bank transfer." if opts == "deposit" else "This property takes the full amount only by bank transfer.", "pay")
    elif not o._secret(db, org_id):
        raise o._err(422, "PAYMENT_UNAVAILABLE", "Online payment is not available right now. Please contact the property.")
    return method, pay_kind, acct


def _share(r: dict, kind: str) -> int:
    total = o._int(r.get("total_kobo"))
    return total if kind == "full" else min(total, o._int(r.get("deposit_due_kobo")) or (total + 1) // 2)


def _room_url(r_id: Any) -> str:
    return f"{o.public_base()}/stay/manage/{o.derived_token('r', r_id)}"


def _group_url(gid: Any) -> str:
    return f"{o.public_base()}/stay/group/{o.derived_token('g', gid)}"


def _take_back(db, org_id: str, ids: list, gid: str) -> None:
    for step in (
        lambda: db.table("hotel_online_payments").delete().eq("org_id", org_id).eq("group_id", gid).execute(),
        lambda: ids and db.table("hotel_online_payments").delete().eq("org_id", org_id).in_("reservation_id", ids).execute(),
        lambda: ids and db.table("reservation_events").delete().eq("org_id", org_id).in_("reservation_id", ids).execute(),
        lambda: ids and db.table("reservations").delete().eq("org_id", org_id).in_("id", ids).execute(),
        lambda: db.table("booking_groups").delete().eq("org_id", org_id).eq("id", gid).execute(),
    ):
        try:
            step()
        except Exception:
            logger.warning("could not take back online group %s", gid, exc_info=True)


def _clean_rooms(rooms_in: Any, booker: dict, cfg: dict, prop: dict) -> list:
    if not isinstance(rooms_in, list) or len(rooms_in) < 2:
        raise hosp._bad("Choose at least two rooms, or book a single room.", "rooms")
    if len(rooms_in) > cfg["max_rooms"]:
        call = f" Please call {prop.get('phone')}." if prop.get("phone") else " Please contact the property."
        raise o._err(422, "TOO_MANY_ROOMS", f"You can book up to {cfg['max_rooms']} rooms online.{call}", "rooms")
    out = []
    for rin in rooms_in:
        if not isinstance(rin, dict):
            raise hosp._bad("Check the rooms you chose.", "rooms")
        email = hosp._text(rin.get("guest_email"), "guest_email", 200)
        if email and ("@" not in email or " " in email):
            raise hosp._bad("Enter a valid email address for each guest, or leave it empty.", "guest_email")
        out.append({"unit_type_id": str(rin.get("room_type") or ""),
                    "adults": hosp._int(rin.get("adults", 1), "adults", 1, 50), "children": hosp._int(rin.get("children", 0), "children", 0, 50),
                    "guest_name": hosp._text(rin.get("guest_name"), "guest_name", 120) or booker["guest_name"],
                    "guest_phone": hosp._text(rin.get("guest_phone"), "guest_phone", 40) or booker["guest_phone"],
                    "guest_email": email or booker["guest_email"], "own_email": bool(email), "own_name": bool(hosp._text(rin.get("guest_name"), "guest_name", 120))})
    return out


def hold_group(db, slug: str, body: dict) -> dict:
    prop, org_id, st = o._public_property(db, slug)
    cfg = o._group_settings_view(st)
    if not cfg["multi_room"]:
        raise o._err(422, "NOT_AVAILABLE", "This property takes one room at a time online. Please contact the property to book more.")
    guests_pay = body.get("who_pays") == "guests"
    if guests_pay and not cfg["each_guest_pays"]:
        raise hosp._bad("This property takes one payment for the whole booking.", "who_pays")
    ci, co, n, today = o._dates(body.get("check_in"), body.get("check_out"), prop)
    method, pay_kind, bank_acct = _payment_choice(db, org_id, prop, st, body)
    booker = rs._clean_guest({"guest_name": body.get("name"), "guest_phone": body.get("phone"), "guest_email": body.get("email")})
    if not booker["guest_phone"]:
        raise hosp._bad("Enter a phone number we can reach you on.", "phone")
    if not booker["guest_email"]:
        raise hosp._bad("Enter your email address so we can send your confirmation.", "email")
    if method == "bank_transfer" and o._open_bank_holds(db, org_id, prop["id"], booker) >= o.BANK_OPEN_PER_GUEST:
        raise o._err(429, "TOO_MANY_HOLDS", "You already have rooms waiting for your transfer. Please pay for those first, or wait until they are released.")
    wanted = _clean_rooms(body.get("rooms"), booker, cfg, prop)
    av = rs.availability(db, org_id, prop["id"], ci, co, today=today)
    need: dict = {}
    for w in wanted:
        need[w["unit_type_id"]] = need.get(w["unit_type_id"], 0) + 1
    for ut_id, count in need.items():
        entry = next((t for t in av["types"] if str(t["unit_type_id"]) == ut_id), None)
        if not entry:
            raise hosp._bad("Choose a room type for every room.", "rooms")
        for w in [x for x in wanted if x["unit_type_id"] == ut_id]:
            if w["adults"] + w["children"] > o._int(entry.get("max_guests") or 50):
                raise hosp._bad(f"{entry.get('name', 'This room')} sleeps up to {entry.get('max_guests')}.", "rooms")
        if o._int(entry.get("available")) < count or not o._same_day_ok(st, ci, today, o._int(entry.get("available"))):
            raise o._err(409, "SOLD_OUT", f"Sorry, we don't have {count} of {entry.get('name', 'that room type')} left for these dates. Try fewer, or another room type.")
    now = o._now()
    if guests_pay:
        expires = now + timedelta(hours=cfg["group_hold_hours"])
    elif method == "bank_transfer":
        expires = now + timedelta(minutes=max(o.BANK_HOLD_MIN, min(o._int(st.get("online_bank_hold_minutes")) or o.BANK_HOLD_DEFAULT, o.BANK_HOLD_MAX)))
    else:
        expires = now + timedelta(minutes=max(10, min(o._int(st.get("online_hold_minutes")) or 30, 1440)))
    gid = str(uuid.uuid4())
    gtoken = o.derived_token("g", gid)
    gurl = f"{o.public_base()}/stay/group/{gtoken}"
    created: list = []
    out_rooms: list = []
    try:
        db.table("booking_groups").insert({
            "id": gid, "org_id": org_id, "property_id": str(prop["id"]), "name": booker["guest_name"], "lead_name": booker["guest_name"],
            "lead_phone": booker["guest_phone"], "lead_email": booker["guest_email"], "created_at": rs._now(), "online_token_hash": o._hash(gtoken),
            "online_source": o._source(body.get("src")), "payment_mode": "guests" if guests_pay else "booker",
            **({"hold_until": o._iso(expires)} if guests_pay else {})}).execute()
        for w in wanted:
            r = rs.create_reservation(db, org_id, None, {"property_id": prop["id"], "unit_type_id": w["unit_type_id"], "check_in": ci.isoformat(), "check_out": co.isoformat(),
                                                        "adults": w["adults"], "children": w["children"], "source": "online", "notes": hosp._text(body.get("note"), "note", 500),
                                                        "guest_name": w["guest_name"], "guest_phone": w["guest_phone"], "guest_email": w["guest_email"]}, today=today, online=True)
            created.append(r)
            db.table("reservations").update({"status": "held", "hold_expires_at": o._iso(expires), "group_id": gid, "online_token_hash": o._hash(o.derived_token("r", r["id"])),
                                             "online_source": o._source(body.get("src")), "updated_at": rs._now()}).eq("org_id", org_id).eq("id", r["id"]).execute()
        shares = [_share(r, pay_kind) for r in created]
        types = {str(t["id"]): t["name"] for t in hosp.list_unit_types(db, org_id, prop["id"])}

        def row_for(r: dict, amount: int, ref: str, pay_url: Optional[str], extra: Optional[dict] = None) -> dict:
            row = {"org_id": org_id, "property_id": str(prop["id"]), "reservation_id": r["id"], "kind": pay_kind, "amount_kobo": amount, "status": "pending",
                   "hold_expires_at": o._iso(expires), "created_at": rs._now(), "updated_at": rs._now(), "reference": ref, "pay_url": pay_url, "method": method, **(extra or {})}
            if method == "bank_transfer":
                row["payment_account_id"] = str(bank_acct["id"])
            return row

        out: dict = {"token": gtoken, "group": True, "hold_expires_at": o._iso(expires), "total_kobo": sum(o._int(r.get("total_kobo")) for r in created),
                     "pay": pay_kind, "method": method, "who_pays": "guests" if guests_pay else "booker", "pay_url": None}
        if guests_pay:
            for i, (r, share) in enumerate(zip(created, shares), start=1):
                rurl = _room_url(r["id"])
                if method == "bank_transfer":
                    ref, pay_url = o._bank_code(db), None
                else:
                    ref = f"hotel_{uuid.uuid4().hex[:20]}"
                    pay_url = o._init_paystack(db, org_id, r, pay_kind, share, ref, f"{rurl}?paid=1")
                db.table("hotel_online_payments").insert(row_for(r, share, ref, pay_url)).execute()
                rs._event(db, org_id, r["id"], "online_hold", None, {"pay": pay_kind, "amount_kobo": share, "method": method, "group": True})
                out_rooms.append({"n": i, "guest_name": r.get("guest_name"), "room_type": types.get(str(r.get("unit_type_id")), "Room"), "amount_kobo": share, "link": rurl})
            out["amount_kobo"] = sum(shares)
        else:
            amount = sum(shares)
            split = {str(r["id"]): s for r, s in zip(created, shares)}
            if method == "bank_transfer":
                ref, pay_url = o._bank_code(db), None
            else:
                ref = f"hotel_{uuid.uuid4().hex[:20]}"
                pay_url = o._init_paystack(db, org_id, created[0], pay_kind, amount, ref, f"{gurl}?paid=1")
            db.table("hotel_online_payments").insert(row_for(created[0], amount, ref, pay_url, {"group_id": gid, "split": split})).execute()
            for r, share in zip(created, shares):
                rs._event(db, org_id, r["id"], "online_hold", None, {"pay": pay_kind, "amount_kobo": share, "method": method, "group": True})
            out.update({"amount_kobo": amount, "pay_url": pay_url})
            for i, r in enumerate(created, start=1):
                out_rooms.append({"n": i, "guest_name": r.get("guest_name"), "room_type": types.get(str(r.get("unit_type_id")), "Room"), "amount_kobo": split[str(r["id"])], "link": _room_url(r["id"])})
            if method == "bank_transfer":
                out["bank"] = o._bank_block(bank_acct, ref, amount)
    except Exception:
        _take_back(db, org_id, [str(r["id"]) for r in created], gid)
        raise
    out["rooms"] = out_rooms
    try:
        _hold_emails(db, org_id, prop, created, out_rooms, out, gurl, expires, guests_pay, method)
    except Exception:
        logger.warning("online group: hold emails failed", exc_info=True)
    return out


def _hold_emails(db, org_id: str, prop: dict, rooms: list, out_rooms: list, out: dict, gurl: str, expires: datetime, guests_pay: bool, method: str) -> None:
    lead = rooms[0]
    first = o._first(lead.get("guest_name"))
    stay = f"{o._nice(lead['check_in'])} to {o._nice(lead['check_out'])}"
    until = o._local_text(prop, expires)
    if guests_pay:
        lines = [f"Hello {first}, {len(rooms)} rooms are held for you at {prop.get('name')}, {stay}.",
                 f"Each guest pays for their own room before {until}, or that room is released.", "Send each guest their link:"]
        lines += [f"{r['n']}. {r['guest_name']} ({r['room_type']}), {folio._money(r['amount_kobo'])}: {r['link']}" for r in out_rooms]
        lines += ["", f"See who has paid: {gurl}"]
        o._email(lead.get("guest_email"), prop.get("name"), f"Your rooms at {prop.get('name')} are held", lines)
        for r, ro in zip(rooms, out_rooms):          # a guest with their own email gets their own link
            if r.get("guest_email") and str(r["guest_email"]).lower() != str(lead.get("guest_email") or "").lower():
                o._email(r["guest_email"], prop.get("name"), f"Your room at {prop.get('name')} is held for you", [
                    f"Hello {o._first(r.get('guest_name'))}, {lead.get('guest_name')} has booked a room for you at {prop.get('name')}, {stay}.",
                    f"Please pay {folio._money(ro['amount_kobo'])} before {until}, or the room is released.", f"Your link: {ro['link']}"])
    elif method == "bank_transfer":
        b = out["bank"]
        o._email(lead.get("guest_email"), prop.get("name"), f"Your rooms at {prop.get('name')} are held: pay by bank transfer", [
            f"Hello {first}, {len(rooms)} rooms are held for you at {prop.get('name')}, {stay}.",
            f"Please transfer {folio._money(b['amount_kobo'])} to {b.get('bank_name')}, account name {b.get('account_name')}, account number {b.get('account_number')}.",
            f"Put this code in the transfer description: {b['reference']}.", f"Please pay by {until} or the rooms are released.",
            f"After you pay, open this page and tap I have paid: {gurl}"])


# ---------------------------------------------------------------- the booker's page
def _group_by_token(db, token: str) -> tuple:
    rows = rs._rows(db.table("booking_groups").select("*").eq("online_token_hash", o._hash(token)).limit(1).execute()) if token and 16 <= len(str(token)) <= 80 else []
    if not rows:
        raise o._err(404, "NOT_FOUND", "We couldn't find this booking.")
    return rows[0], str(rows[0]["org_id"])


def _rooms(db, org_id: str, gid: Any) -> list:
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("group_id", str(gid)).execute())
    rows.sort(key=lambda x: (str(x.get("created_at") or ""), str(x["id"])))
    return rows


def view(db, token: str, settle_first: bool = False) -> dict:
    g, org_id = _group_by_token(db, token)
    if settle_first:
        for r in _rooms(db, org_id, g["id"]):
            if r.get("status") == "held":
                try:
                    o.verify(db, o.derived_token("r", r["id"]))
                except hosp.HospError:
                    pass
                if g.get("payment_mode") != "guests":
                    break
    rooms = _rooms(db, org_id, g["id"])
    if not rooms:
        raise o._err(404, "NOT_FOUND", "We couldn't find this booking.")
    prop = rs._property(db, org_id, g["property_id"])
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, g["property_id"])}
    cfg = o._group_settings_view(st)
    types = {str(t["id"]): t["name"] for t in hosp.list_unit_types(db, org_id, g["property_id"])}
    numbers = {str(u["id"]): u.get("number") for u in rs._all_units(db, org_id, g["property_id"])}      # ONLINE-ROOMNO-1
    group_pay = None
    for p in rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("group_id", str(g["id"])).execute()):
        if not group_pay or str(p.get("created_at") or "") > str(group_pay.get("created_at") or ""):
            group_pay = p
    started = rs._date(rooms[0]["check_in"], "x") < rs.today_for(prop)
    out_rooms, total, paid = [], 0, 0
    soonest = None
    for i, r in enumerate(rooms, start=1):
        f = folio._view(db, org_id, r)
        live = r.get("status") in LIVE
        own = None if group_pay else o._payment(db, org_id, r["id"])
        pv = o._payment_view(db, org_id, own) if own else None
        if live:
            total += o._int(f["charges_kobo"])
            paid += max(0, o._int(f["net_paid_kobo"]))
        if pv and pv.get("hold_expires_at"):
            soonest = min(soonest, pv["hold_expires_at"]) if soonest else pv["hold_expires_at"]
        out_rooms.append({"n": i, "guest_name": r.get("guest_name"), "room_type": types.get(str(r.get("unit_type_id")), "Room"), "room_number": (str(numbers.get(str(r.get("unit_id")))) if live and numbers.get(str(r.get("unit_id"))) not in (None, "") else None), "status": r.get("status"),
                          "adults": r.get("adults"), "children": r.get("children"), "total_kobo": o._int(f["charges_kobo"]), "paid_kobo": max(0, o._int(f["net_paid_kobo"])),
                          "link": _room_url(r["id"]), "payment": pv, "has_own_email": bool(r.get("guest_email")),
                          "can_remove": live and not started and cfg["guest_remove_room"] and not (group_pay and group_pay.get("status") == "pending")})
    gp = o._payment_view(db, org_id, group_pay) if group_pay else None
    if gp and gp.get("hold_expires_at"):
        soonest = gp["hold_expires_at"]
    lead = rooms[0]
    live_rooms = [r for r in out_rooms if r["status"] in LIVE]
    return {"group": True, "who_pays": g.get("payment_mode") or "booker", "booker": g.get("lead_name"), "reference": str(g["id"])[:8].upper(),
            "property": {"name": prop.get("name"), "address": prop.get("address"), "phone": prop.get("phone"), "slug": prop.get("public_slug")},
            "check_in": lead["check_in"], "check_out": lead["check_out"], "nights": lead.get("nights"), "check_in_time": st["check_in_time"], "check_out_time": st["check_out_time"],
            "rooms": out_rooms, "live_rooms": len(live_rooms), "total_kobo": total, "paid_kobo": paid, "balance_kobo": max(0, total - paid),
            "payment": gp, "hold_expires_at": soonest, "can_cancel": bool(live_rooms) and not started,
            "will_refund": bool(live_rooms) and o._before_cutoff(prop, st, lead), "policy": o._policy_text(st)}


def verify(db, token: str) -> dict:
    return view(db, token, settle_first=True)


def claim_paid(db, token: str, data: Optional[bytes] = None, mime: Optional[str] = None) -> dict:
    """The booker says they have sent the one transfer for every room (a receipt photo is optional)."""
    g, org_id = _group_by_token(db, token)
    held = [r for r in _rooms(db, org_id, g["id"]) if r.get("status") == "held"]
    if not held or g.get("payment_mode") == "guests":
        raise o._err(409, "NOT_PENDING", "This booking is no longer waiting for payment.")
    o.claim_paid(db, o.derived_token("r", held[0]["id"]), data, mime)
    return view(db, token)


def cancel_group(db, token: str) -> dict:
    """The booker cancels every room that is still on: each is refunded under the cancellation policy."""
    g, org_id = _group_by_token(db, token)
    rooms = [r for r in _rooms(db, org_id, g["id"]) if r.get("status") in LIVE]
    if not rooms:
        raise o._err(409, "NOT_CANCELLABLE", "This booking can't be cancelled.")
    prop = rs._property(db, org_id, g["property_id"])
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, g["property_id"])}
    o._can_cancel_now(prop, rooms[0])
    pending = [p for p in rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("group_id", str(g["id"])).execute()) if p.get("status") == "pending"]
    if pending:
        o._cancel_pending_group(db, org_id, pending[0], "Cancelled online by the guest")
        for r in rooms:                                  # guests-mode rooms each have their own pending payment
            if rs._reservation(db, org_id, r["id"]).get("status") in LIVE:
                o._cancel_room(db, org_id, prop, st, r, notify=False)
        refund, outcome = 0, "none"
    else:
        refund, outcome = 0, "none"
        for r in rooms:
            res = o._cancel_room(db, org_id, prop, st, r, notify=False)
            refund += res["refund_kobo"]
            if res["refund"] == "refund_due":
                outcome = "refund_due"
            elif res["refund"] == "refunded" and outcome != "refund_due":
                outcome = "refunded"
    lead = rooms[0]
    try:
        money = (f"Your refund of {folio._money(refund)} " + ("is on its way." if outcome == "refunded" else "will be sent to you by the hotel.")) if refund else "No refund is due under the cancellation policy."
        o._whatsapp(db, org_id, lead.get("guest_phone") or g.get("lead_phone"), f"Hello {o._first(g.get('lead_name'))}, your booking at {prop.get('name')} for {o._nice(lead['check_in'])} is cancelled. {money}",
                    o.CANCEL_TEMPLATE, [o._first(g.get("lead_name")), prop.get("name") or "the hotel", o._nice(lead["check_in"]), money])
    except Exception:
        logger.warning("online group: cancel message failed", exc_info=True)
    return {"cancelled": True, "rooms": len(rooms), "refund": outcome, "refund_kobo": refund}


def remove_room(db, token: str, n: Any) -> dict:
    """The booker drops one room (its own refund under the policy). The hotel's setting can switch this off."""
    g, org_id = _group_by_token(db, token)
    rooms = _rooms(db, org_id, g["id"])
    try:
        r = rooms[int(n) - 1]
    except (ValueError, IndexError, TypeError):
        raise o._err(404, "NOT_FOUND", "We couldn't find that room.")
    if r.get("status") not in LIVE:
        raise o._err(409, "NOT_CANCELLABLE", "That room is already cancelled.")
    return o.cancel(db, o.derived_token("r", r["id"]))
