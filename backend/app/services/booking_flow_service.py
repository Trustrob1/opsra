"""
app/services/booking_flow_service.py
------------------------------------
BOOKING-FLOW-1 (stages B, C, D) - the New booking flow on the front desk.

  create_booking     one or several rooms for one guest or company, with an optional discount and an optional payment,
                     in one go. The booking is saved first; a discount that needs a manager or a payment that fails
                     never takes the booking back.
  pay_reservations   one payment shared across several rooms (in proportion to what each room still owes).
  get_group          the rooms of one group booking with each room's bill and the group total.
  request_discount / list_requests / decide
                     a discount bigger than the limit the manager set. A manager approves or declines; an approved
                     discount goes on the bill (shared across the rooms of a group) with who asked and who approved.

BOOKING-FLOW-2 adds the guided flow's "who is paying" choice: when each guest pays their own room, the rooms are held
until a deadline, each guest gets their own amount (payment_requests), the front desk marks it sent, extends the hold, or
releases the rooms that were not paid.

Money is in kobo. Every id is checked against org_id in the services this file calls.
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from app.services import short_stay_rules as short_rules

logger = logging.getLogger(__name__)

MAX_ROOMS = 10
PAY_KINDS = ("deposit", "full", "other", "later", "guests")
SEND_VIA = ("whatsapp", "sms", "email")
MAX_HOLD_DAYS = 30
BILLABLE = ("confirmed", "held", "checked_in")
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")
TEMPLATE_WORDS = ("{first_name}", "{hotel}", "{room}", "{dates}", "{amount}", "{pay_to}", "{deadline}")


# ---------------------------------------------------------------- small helpers

def _money(kobo: int) -> str:
    return folio._money(kobo)


def split_amount(amount: int, weights: list) -> list:
    """Share `amount` (whole kobo) over `weights` so the parts add up exactly. The biggest weights take the odd kobo."""
    total = sum(weights)
    if amount <= 0 or total <= 0:
        return [0 for _ in weights]
    base = [amount * w // total for w in weights]
    left = amount - sum(base)
    order = sorted(range(len(weights)), key=lambda i: (-weights[i], i))
    i = 0
    while left > 0 and order:
        base[order[i % len(order)]] += 1
        left -= 1
        i += 1
    return base


def discount_limit_pct(db, org_id: str, property_id: Any) -> float:
    s = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, property_id)}
    try:
        return max(0.0, min(100.0, float(s.get("staff_discount_limit_pct") or 0)))
    except (TypeError, ValueError):
        return 0.0


def allowed_discount_kobo(room_total_kobo: int, pct: float) -> int:
    return int(room_total_kobo * pct // 100) if pct > 0 else 0


def _user_name(db, org_id: str, user_id: Optional[str]) -> Optional[str]:
    if not user_id:
        return None
    try:
        rows = rs._rows(db.table("users").select("full_name").eq("id", str(user_id)).eq("org_id", org_id).limit(1).execute())
        return (rows[0].get("full_name") or None) if rows else None
    except Exception:
        return None


def _notify_managers(db, org_id: str, title: str, body: str, request_id: str) -> None:
    """Tell the manager a discount is waiting. Never raises: the request is already saved."""
    try:
        from app.services import demo_service as ds
        mgr = ds._get_manager_id(db, org_id)
        if not mgr:
            return
        import uuid
        db.table("notifications").insert({
            "id": str(uuid.uuid4()), "org_id": org_id, "user_id": mgr, "type": "hotel_discount_request", "title": title,
            "body": body, "resource_type": "discount_request", "resource_id": request_id, "is_read": False, "created_at": rs._now(),
        }).execute()
        try:
            from app.routers.push_notifications import send_push_notification
            send_push_notification(db=db, user_id=mgr, title=title, body=body)
        except Exception:
            logger.warning("discount request push failed", exc_info=True)
    except Exception:
        logger.warning("could not notify a manager about discount request %s", request_id, exc_info=True)


def _group_rows(db, org_id: str, group_id: Any) -> list:
    return rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("group_id", str(group_id)).execute())


def _group(db, org_id: str, group_id: Any) -> dict:
    rows = rs._rows(db.table("booking_groups").select("*").eq("org_id", org_id).eq("id", str(group_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Group booking")
    return rows[0]


def _take_back(db, org_id: str, reservations: list, group: Optional[dict]) -> None:
    """A room in a multi-room booking could not be saved: remove the rooms already saved so nothing half-done is left."""
    for r in reservations:
        try:
            db.table("reservation_events").delete().eq("org_id", org_id).eq("reservation_id", r["id"]).execute()
            db.table("reservations").delete().eq("org_id", org_id).eq("id", r["id"]).execute()
        except Exception:
            logger.warning("could not take back booking %s", r.get("id"), exc_info=True)
    if group:
        try:
            db.table("booking_groups").delete().eq("org_id", org_id).eq("id", group["id"]).execute()
        except Exception:
            logger.warning("could not take back group %s", group.get("id"), exc_info=True)


# ---------------------------------------------------------------- discounts

def _apply_discount(db, org_id: str, user_id: Optional[str], reservations: list, amount: int, reason: str) -> list:
    """Put `amount` on the bills of these reservations, shared in proportion to each room's price."""
    weights = [int(r.get("total_kobo") or 0) for r in reservations]
    shares = split_amount(amount, weights)
    done = []
    for r, share in zip(reservations, shares):
        if share > 0:
            done.append(folio.add_entry(db, org_id, user_id, r["id"], "discount", reason, share)["entry"])
    return done


def _discount_amount(body: dict, room_total: int) -> int:
    """Whole kobo asked for: a percentage of the room price, or an exact amount."""
    pct, amt = body.get("percent"), body.get("amount_kobo")
    if pct in (None, "") and amt in (None, ""):
        raise rs._bad("Say how much discount: a percentage or an amount.", "discount")
    if pct not in (None, ""):
        try:
            p = float(pct)
        except (TypeError, ValueError):
            raise rs._bad("Enter the discount as a number, like 5.", "percent")
        if not 0 < p <= 100:
            raise rs._bad("A discount percentage must be more than 0 and no more than 100.", "percent")
        amount = int(round(room_total * p / 100))
    else:
        if isinstance(amt, bool) or not isinstance(amt, int) or amt <= 0:
            raise rs._bad("Enter the discount as a whole amount in naira.", "amount")
        amount = amt
    if amount <= 0:
        raise rs._bad("That discount comes to nothing. Enter a bigger one.", "discount")
    if amount > room_total:
        raise rs._bad("A discount cannot be more than the room price.", "discount")
    return amount


def _reason(body: dict) -> str:
    why = hosp._text(body.get("reason"), "reason", 200, required=False)
    if not why or len(why) < 3:
        raise rs._bad("Say what the discount is for.", "reason")
    return why


def _open_request(db, org_id: str, user_id: Optional[str], property_id: str, reservations: list, group_id: Optional[str],
                  amount: int, reason: str, room_total: int) -> dict:
    pct = round(amount * 100 / room_total, 2) if room_total else None
    row = {"org_id": org_id, "property_id": property_id,
           "reservation_id": None if group_id else reservations[0]["id"], "group_id": group_id,
           "percent": pct if pct and 0 < pct <= 100 else None, "amount_kobo": amount, "reason": reason,
           "status": "pending", "requested_by": user_id, "created_at": rs._now()}
    out = rs._rows(db.table("discount_requests").insert(row).execute())
    if not out:
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save that. Please try again.", 503)
    req = out[0]
    who = _user_name(db, org_id, user_id) or "Front desk"
    guest = reservations[0].get("guest_name") or "a guest"
    _notify_managers(db, org_id, "Discount needs your approval",
                     f"{who} asks for {_money(amount)} off {guest}'s booking: {reason}", str(req["id"]))
    return req


def request_discount(db, org_id: str, user_id: Optional[str], body: dict, reservation_id: Any = None, group_id: Any = None) -> dict:
    """Ask a manager for a discount that is more than the front desk may give. For one booking or a whole group."""
    reason = _reason(body)
    if group_id:
        g = _group(db, org_id, group_id)
        rows = [r for r in _group_rows(db, org_id, g["id"]) if r.get("status") in BILLABLE]
        prop_id, gid = g["property_id"], str(g["id"])
    else:
        r = rs._reservation(db, org_id, reservation_id)
        folio._need_open(r, "Asking for a discount")
        rows, prop_id, gid = [r], r["property_id"], None
    if not rows:
        raise hosp.HospError("INVALID_STATE", "There is no open booking to give a discount on.", 409)
    room_total = sum(int(r.get("total_kobo") or 0) for r in rows)
    amount = _discount_amount(body, room_total)
    open_now = rs._rows(db.table("discount_requests").select("id, status").eq("org_id", org_id).eq("status", "pending")
                        .eq("group_id" if gid else "reservation_id", gid or rows[0]["id"]).execute())
    if open_now:
        raise hosp.HospError("ALREADY_ASKED", "A manager has not answered the earlier request for this booking yet.", 409)
    return _open_request(db, org_id, user_id, prop_id, rows, gid, amount, reason, room_total)


def list_requests(db, org_id: str, property_id: Any, status: str = "pending") -> list:
    prop = rs._property(db, org_id, property_id)
    rows = rs._rows(db.table("discount_requests").select("*").eq("org_id", org_id).eq("property_id", prop["id"]).execute())
    if status != "all":
        rows = [r for r in rows if r.get("status") == status]
    rows.sort(key=lambda r: str(r.get("created_at")), reverse=(status != "pending"))
    return [_describe(db, org_id, r) for r in rows[:100]]


def requests_for(db, org_id: str, reservation_id: Any) -> list:
    """Requests that concern this booking: its own, and its group's."""
    r = rs._reservation(db, org_id, reservation_id)
    rows = rs._rows(db.table("discount_requests").select("*").eq("org_id", org_id).eq("reservation_id", r["id"]).execute())
    if r.get("group_id"):
        rows += rs._rows(db.table("discount_requests").select("*").eq("org_id", org_id).eq("group_id", str(r["group_id"])).execute())
    rows.sort(key=lambda x: str(x.get("created_at")), reverse=True)
    return [_describe(db, org_id, x) for x in rows[:20]]


def _describe(db, org_id: str, q: dict) -> dict:
    out = dict(q)
    if q.get("order_id"):                                          # ORDER-DISC-1
        from app.services import order_discount_service as od
        out.update(od.describe(db, org_id, q))
        out["requested_by_name"] = _user_name(db, org_id, q.get("requested_by"))
        out["decided_by_name"] = _user_name(db, org_id, q.get("decided_by"))
        out["limit_pct"] = discount_limit_pct(db, org_id, q["property_id"])
        return out
    if q.get("group_id"):
        try:
            g = _group(db, org_id, q["group_id"])
            rows = _group_rows(db, org_id, g["id"])
            out["group_name"], out["rooms"] = g.get("name"), len(rows)
        except hosp.HospError:
            rows = []
    else:
        rows = [rs._reservation(db, org_id, q["reservation_id"])] if q.get("reservation_id") else []
        out["rooms"] = len(rows)
    out["guest_name"] = rows[0].get("guest_name") if rows else None
    out["room_total_kobo"] = sum(int(r.get("total_kobo") or 0) for r in rows)
    out["check_in"] = min((str(r.get("check_in")) for r in rows), default=None)
    out["requested_by_name"] = _user_name(db, org_id, q.get("requested_by"))
    out["decided_by_name"] = _user_name(db, org_id, q.get("decided_by"))
    out["limit_pct"] = discount_limit_pct(db, org_id, q["property_id"]) if q.get("property_id") else 0
    return out


def decide(db, org_id: str, manager_id: Optional[str], request_id: Any, approve: bool, note: Any = None) -> dict:
    rows = rs._rows(db.table("discount_requests").select("*").eq("org_id", org_id).eq("id", str(request_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Discount request")
    q = rows[0]
    if q["status"] != "pending":
        raise hosp.HospError("INVALID_STATE", f"This request was already {q['status']}.", 409)
    why = hosp._text(note, "note", 200, required=False) or None
    if approve and q.get("order_id"):
        from app.services import order_discount_service as od
        od.approve(db, org_id, manager_id, q)
    elif approve:
        res = _group_rows(db, org_id, q["group_id"]) if q.get("group_id") else [rs._reservation(db, org_id, q["reservation_id"])]
        res = [r for r in res if r.get("status") in BILLABLE]
        if not res:
            raise hosp.HospError("INVALID_STATE", "That booking is no longer open, so a discount can't be added.", 409)
        who = _user_name(db, org_id, manager_id) or "a manager"
        label = f"{q['reason']} (approved by {who})"[:200]
        _apply_discount(db, org_id, manager_id, res, int(q["amount_kobo"]), label)
        for r in res:
            rs._event(db, org_id, r["id"], "discount_approved", manager_id,
                      {"request_id": q["id"], "amount_kobo": int(q["amount_kobo"]), "requested_by": q.get("requested_by"), "reason": q["reason"]})
    status = "approved" if approve else "declined"
    patch = {"status": status, "decided_by": manager_id, "decided_at": rs._now(), "decision_note": why}
    db.table("discount_requests").update(patch).eq("org_id", org_id).eq("id", q["id"]).execute()
    return _describe(db, org_id, {**q, **patch})


def pending_count(db, org_id: str, property_id: str) -> int:
    try:
        return len(rs._rows(db.table("discount_requests").select("id").eq("org_id", org_id).eq("property_id", property_id)
                            .eq("status", "pending").execute()))
    except Exception:
        return 0


# ---------------------------------------------------------------- payments

def pay_reservations(db, org_id: str, user_id: Optional[str], reservations: list, amount: int, method: Any,
                     reference: Any = None, payment_account_id: Any = None) -> dict:
    """One payment shared across several rooms in proportion to what each still owes. Returns receipts and any error;
    receipts already written stand (a payment is never silently rolled back)."""
    if amount <= 0:
        raise rs._bad("Enter an amount to take.", "amount")
    open_rows, owed = [], []
    for r in reservations:
        if r.get("status") not in BILLABLE:
            continue
        bal = max(0, folio._view(db, org_id, r)["balance_kobo"])
        if bal > 0:
            open_rows.append(r)
            owed.append(bal)
    total = sum(owed)
    if total <= 0:
        raise rs._bad("Nothing is owed on these rooms.", "amount")
    if amount > total:
        raise rs._bad(f"That is more than the balance due ({_money(total)}).", "amount")
    shares = split_amount(amount, owed)
    receipts, error = [], None
    for r, share in zip(open_rows, shares):
        if share <= 0:
            continue
        try:
            receipts.append(folio.record_payment(db, org_id, user_id, r["id"], share, method, reference, None, payment_account_id)["receipt"])
        except hosp.HospError as e:
            error = {"code": e.code, "message": e.message, "field": e.field}
            break
        except Exception:
            logger.warning("group payment failed for %s", r.get("id"), exc_info=True)
            error = {"code": "INTEGRATION_ERROR", "message": "Could not record part of that payment. Please try again.", "field": None}
            break
    paid = sum(round(float(x.get("amount") or 0) * 100) for x in receipts)
    return {"amount_kobo": paid, "receipts": receipts, "error": error, "rooms": len(receipts)}


def pay_group(db, org_id: str, user_id: Optional[str], group_id: Any, amount: int, method: Any, reference: Any = None,
              payment_account_id: Any = None) -> dict:
    g = _group(db, org_id, group_id)
    out = pay_reservations(db, org_id, user_id, _group_rows(db, org_id, g["id"]), amount, method, reference, payment_account_id)
    if out["error"] and not out["receipts"]:
        raise hosp.HospError(out["error"]["code"], out["error"]["message"], 422, out["error"].get("field"))
    return {**out, "group": get_group(db, org_id, g["id"])}


def get_group(db, org_id: str, group_id: Any, can_view_id: bool = False) -> dict:
    g = _group(db, org_id, group_id)
    rows = _group_rows(db, org_id, g["id"])
    rows.sort(key=lambda r: (str(r.get("check_in")), str(r.get("created_at"))))
    prop_id = g["property_id"]
    dec = rs._decorate(rows, rs._all_units(db, org_id, prop_id), hosp.list_unit_types(db, org_id, prop_id), can_view_id)
    totals = {"charges_kobo": 0, "paid_kobo": 0, "balance_kobo": 0, "deposit_outstanding_kobo": 0}
    for r in dec:
        try:
            f = folio._view(db, org_id, r)
        except Exception:
            logger.warning("group %s: bill of %s could not be read", g["id"], r.get("id"), exc_info=True)
            r["folio"] = None
            continue
        r["folio"] = {k: f[k] for k in ("room_kobo", "discounts_kobo", "charges_kobo", "net_paid_kobo", "balance_kobo", "deposit_outstanding_kobo")}
        if r.get("status") in BILLABLE:
            totals["charges_kobo"] += f["charges_kobo"]
            totals["paid_kobo"] += f["net_paid_kobo"]
            totals["balance_kobo"] += max(0, f["balance_kobo"])
            totals["deposit_outstanding_kobo"] += f["deposit_outstanding_kobo"]
    return {"group": g, "reservations": dec, "totals": totals, "hold": _hold_view(g)}


# ---------------------------------------------------------------- guests paying their own rooms

def check_contact(raw: Any, label: str) -> None:
    """A typed phone number or email that cannot work is refused here, so a typo does not send a guest's payment details to a stranger."""
    phone, email = _split_contact(raw)
    if email and not _EMAIL.match(email):
        raise rs._bad(f"{label}: that email address does not look right.", "guest_contact")
    if phone and not 10 <= len(re.sub(r"\D", "", phone)) <= 15:
        raise rs._bad(f"{label}: that phone number does not look right. Check the digits.", "guest_contact")


def _split_contact(raw: Any) -> tuple:
    """A phone or an email typed in one box. Returns (phone, email); either may be None."""
    s = str(raw or "").strip()
    if not s:
        return None, None
    return (None, s[:200]) if "@" in s else (s[:40], None)


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _parse_time(value: Any) -> Optional[datetime]:
    if not value:
        return None
    try:
        t = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _hold_until(body: dict) -> datetime:
    """When the held rooms must be paid by: an exact time, or this many hours from now (default 24)."""
    now = _now_utc()
    if body.get("hold_until"):
        until = _parse_time(body["hold_until"])
        if not until:
            raise rs._bad("Choose a valid time to hold the rooms until.", "hold_until")
    else:
        hours = body.get("hold_hours")
        hours = 24 if hours is None else hours
        if isinstance(hours, bool) or not isinstance(hours, int) or hours < 1:
            raise rs._bad("Hold the rooms for at least 1 hour.", "hold_hours")
        until = now + timedelta(hours=hours)
    if until < now + timedelta(minutes=30):
        raise rs._bad("Hold the rooms for at least 1 hour from now.", "hold_until")
    if until > now + timedelta(days=MAX_HOLD_DAYS):
        raise rs._bad(f"A hold can last up to {MAX_HOLD_DAYS} days.", "hold_until")
    return until


def _hold_view(g: dict) -> dict:
    until = _parse_time(g.get("hold_until"))
    mode = g.get("payment_mode") or "booker"
    if mode != "guests" or not until:
        return {"mode": mode, "until": None, "expired": False, "seconds_left": None}
    left = int((until - _now_utc()).total_seconds())
    return {"mode": mode, "until": until.isoformat(), "expired": left <= 0, "seconds_left": max(0, left)}


def _day(value: Any) -> str:
    try:
        return datetime.fromisoformat(str(value)[:10]).strftime("%a %-d %b")
    except Exception:
        try:
            return datetime.fromisoformat(str(value)[:10]).strftime("%a %d %b").replace(" 0", " ")
        except Exception:
            return str(value)


def _local(prop: dict, t: datetime) -> str:
    try:
        from zoneinfo import ZoneInfo
        loc = t.astimezone(ZoneInfo(prop.get("timezone") or "Africa/Lagos"))
    except Exception:
        loc = t.astimezone(timezone(timedelta(hours=1)))
    return f"{_day(loc.date().isoformat())}, {loc.strftime('%H:%M')}"


def _naira(kobo: int) -> str:
    return f"\u20a6{kobo / 100:,.0f}" if kobo % 100 == 0 else f"\u20a6{kobo / 100:,.2f}"


def _account_for(db, org_id: str, g: dict) -> Optional[dict]:
    """The bank account whose details go to guests: the one chosen for this group, else the property's first active bank account."""
    accts = [a for a in folio.list_accounts(db, org_id, g["property_id"], active_only=True) if a.get("kind") == "bank"]
    if g.get("payment_account_id"):
        for a in accts:
            if str(a["id"]) == str(g["payment_account_id"]):
                return a
    return accts[0] if accts else None


def _message(prop: dict, g: dict, r: dict, owed: int, acct: Optional[dict], type_name: str, unit_number: Any,
             reminder: bool = False, template: Optional[str] = None) -> str:
    first = (str(r.get("guest_name") or "").split() or ["there"])[0]
    room = f"{type_name} {unit_number}".strip() if unit_number else (type_name or "a room")
    until = _parse_time(g.get("hold_until"))
    pay_to = (f"Pay to {acct.get('bank_name')}, {acct.get('account_number')}"
              f"{', ' + acct['account_name'] if acct.get('account_name') else ''}.") if acct else "Pay at the front desk."
    dates = f"{_day(r.get('check_in'))} to {_day(r.get('check_out'))}"
    if template and template.strip():                       # the hotel's own wording; unknown words are left as typed
        by = f"Please pay by {_local(prop, until)}." if until else ""
        out = template
        for k, v in (("{first_name}", first), ("{hotel}", str(prop.get("name") or "")), ("{room}", room), ("{dates}", dates),
                     ("{amount}", _naira(owed)), ("{pay_to}", pay_to), ("{deadline}", by)):
            out = out.replace(k, v)
        return out.strip()
    by = f" Please pay by {_local(prop, until)} or the room will be released." if until else ""
    intro = f"Hello {first}, this is a reminder. A room is held for you" if reminder else f"Hello {first}, a room is held for you"
    return (f"{intro} at {prop.get('name')}: {room}, {dates}. "
            f"Amount to pay: {_naira(owed)}. {pay_to}{by} Reply to this message once you have paid.")


def payment_requests(db, org_id: str, group_id: Any) -> dict:
    """What each room's guest owes, who to send it to, and the message to send (the front desk sends it from the screen)."""
    g = _group(db, org_id, group_id)
    prop = rs._property(db, org_id, g["property_id"])
    rows = _group_rows(db, org_id, g["id"])
    rows.sort(key=lambda r: (str(r.get("check_in")), str(r.get("created_at"))))
    dec = rs._decorate(rows, rs._all_units(db, org_id, g["property_id"]), hosp.list_unit_types(db, org_id, g["property_id"]), False)
    acct = _account_for(db, org_id, g)
    template = hosp.get_settings(db, org_id, g["property_id"]).get("payment_message_template")
    out = []
    for r in dec:
        v = folio._view(db, org_id, r)
        owed = max(0, v["balance_kobo"])
        if r.get("status") in ("cancelled", "no_show"):
            state = "released"
        elif owed <= 0:
            state = "paid"
        elif v["net_paid_kobo"] > 0:
            state = "part"
        else:
            state = "unpaid"
        out.append({"reservation_id": r["id"], "unit_number": r.get("unit_number"), "type_name": r.get("type_name"),
                    "guest_name": r.get("guest_name"), "phone": r.get("guest_phone"), "email": r.get("guest_email"),
                    "room_kobo": v["charges_kobo"], "paid_kobo": v["net_paid_kobo"], "owed_kobo": owed, "state": state,
                    "status": r.get("status"), "sent_at": r.get("payment_details_sent_at"), "sent_via": r.get("payment_details_via"),
                    "message": _message(prop, g, r, owed, acct, r.get("type_name") or "", r.get("unit_number"),
                                        reminder=bool(r.get("payment_details_sent_at")), template=template) if state in ("unpaid", "part") else None,
                    "subject": f"Your room at {prop.get('name')}"})
    return {"group": g, "hold": _hold_view(g), "hotel_name": prop.get("name"), "send_via": g.get("send_via"),
            "account": ({k: acct.get(k) for k in ("label", "bank_name", "account_name", "account_number")} if acct else None),
            "rooms": out,
            "totals": {"owed_kobo": sum(x["owed_kobo"] for x in out), "paid_kobo": sum(x["paid_kobo"] for x in out),
                       "rooms_paid": sum(1 for x in out if x["state"] == "paid"), "rooms": sum(1 for x in out if x["state"] != "released")}}


def mark_sent(db, org_id: str, user_id: Optional[str], reservation_id: Any, via: Any) -> dict:
    if via not in SEND_VIA:
        raise rs._bad("Choose WhatsApp, SMS or email.", "via")
    r = rs._reservation(db, org_id, reservation_id)
    patch = {"payment_details_sent_at": rs._now(), "payment_details_via": via}
    db.table("reservations").update(patch).eq("org_id", org_id).eq("id", r["id"]).execute()
    rs._event(db, org_id, r["id"], "payment_details_sent", user_id, {"via": via})
    return {"reservation_id": r["id"], **patch}


def _hold_group(db, org_id: str, group_id: Any) -> dict:
    g = _group(db, org_id, group_id)
    if (g.get("payment_mode") or "booker") != "guests":
        raise hosp.HospError("INVALID_STATE", "This booking has no hold time to change.", 409)
    return g


def extend_hold(db, org_id: str, user_id: Optional[str], group_id: Any, body: dict) -> dict:
    """Give the guests more time. Counts from the later of now and the current deadline."""
    g = _hold_group(db, org_id, group_id)
    if body.get("hold_until"):
        until = _hold_until(body)
    else:
        hours = body.get("hours")
        hours = 24 if hours is None else hours
        if isinstance(hours, bool) or not isinstance(hours, int) or not 1 <= hours <= 24 * MAX_HOLD_DAYS:
            raise rs._bad("Extend the hold by 1 hour up to 30 days.", "hours")
        base = max(_now_utc(), _parse_time(g.get("hold_until")) or _now_utc())
        until = base + timedelta(hours=hours)
        if until > _now_utc() + timedelta(days=MAX_HOLD_DAYS):
            raise rs._bad(f"A hold can last up to {MAX_HOLD_DAYS} days from now.", "hours")
    db.table("booking_groups").update({"hold_until": until.isoformat()}).eq("org_id", org_id).eq("id", g["id"]).execute()
    return payment_requests(db, org_id, g["id"])


def _need_reason(reason: Any, message: str) -> str:
    why = str(reason or "").strip()
    if len(why) < 3:
        raise rs._bad(message, "reason")
    return why[:300]


def release_unpaid(db, org_id: str, user_id: Optional[str], group_id: Any, reason: Any = None) -> dict:
    """Cancel the rooms nobody has paid anything for. A room with any payment recorded, or a guest already in the house, stays."""
    g = _group(db, org_id, group_id)
    why = _need_reason(reason, "Say why you are releasing these rooms.")
    released, kept, errors = [], [], []
    for r in _group_rows(db, org_id, g["id"]):
        if r.get("status") not in ("confirmed", "held"):
            continue
        if folio._view(db, org_id, r)["net_paid_kobo"] > 0:
            kept.append(r["id"])
            continue
        try:
            rs.cancel(db, org_id, user_id, r["id"], why)
            released.append(r["id"])
        except hosp.HospError as e:
            errors.append({"reservation_id": r["id"], "message": e.message})
    return {"released": released, "kept": kept, "errors": errors, **payment_requests(db, org_id, g["id"])}


# ---------------------------------------------------------------- the booking itself

def _clean_rooms(body: dict) -> list:
    rooms = body.get("rooms")
    if not isinstance(rooms, list) or not rooms:
        raise rs._bad("Choose at least one room.", "rooms")
    if len(rooms) > MAX_ROOMS:
        raise rs._bad(f"Book up to {MAX_ROOMS} rooms at once.", "rooms")
    return rooms


def _pay_with_advance(db, org_id: str, user_id: Optional[str], created: list, owed: int, extra: int, pay_body: dict) -> dict:
    """Pay every room in full, then record what is left over as an advance on the booker's room (the first in the booker's name)."""
    if owed > 0:
        out = pay_reservations(db, org_id, user_id, created, owed, pay_body["method"], pay_body.get("reference"),
                               pay_body.get("payment_account_id"))
    else:
        out = {"amount_kobo": 0, "receipts": [], "error": None, "rooms": 0}
    if out["error"]:
        return out
    booker = str(pay_body.get("booker_name") or "")
    room = next((r for r in created if str(r.get("guest_name") or "") == booker), created[0])
    try:
        res = folio.record_payment(db, org_id, user_id, room["id"], extra, pay_body["method"], pay_body.get("reference"),
                                   None, pay_body.get("payment_account_id"), True)
    except hosp.HospError as e:
        out["error"] = {"code": e.code, "message": e.message, "field": e.field}
        return out
    except Exception:
        logger.warning("booking flow: advance failed for %s", room.get("id"), exc_info=True)
        out["error"] = {"code": "INTEGRATION_ERROR", "message": "The rooms are paid but the extra was not recorded. Take it as an advance from the booker’s room.", "field": None}
        return out
    out["receipts"] = [*out["receipts"], res["receipt"]]
    out.update(amount_kobo=out["amount_kobo"] + extra, advance_kobo=extra, advance_reservation_id=room["id"], rooms=len(created))
    return out


def _plan_payment(db, org_id: str, user_id: Optional[str], pay_body: Optional[dict], created: list) -> dict:
    """Take the payment asked for. Never raises: the booking is already saved, so a problem comes back as a message."""
    kind = (pay_body or {}).get("kind") or "later"
    if kind not in PAY_KINDS:
        return {"status": "failed", "error": {"code": "VALIDATION_ERROR", "message": "Choose deposit, full payment, another amount or pay later.", "field": "payment"}}
    if kind == "later":
        return {"status": "later"}
    if kind == "guests":
        return _plan_guest_payments(db, org_id, user_id, pay_body, created)
    try:
        views = [folio._view(db, org_id, r) for r in created]
        due = {"deposit": sum(v["deposit_outstanding_kobo"] for v in views),
               "full": sum(max(0, v["balance_kobo"]) for v in views)}
        if kind == "other":
            amount = pay_body.get("amount_kobo")
            if isinstance(amount, bool) or not isinstance(amount, int) or amount <= 0:
                raise rs._bad("Enter the amount the guest is paying.", "amount")
        else:
            amount = due[kind]
        if amount <= 0:
            return {"status": "none", "message": "No deposit is due on this booking." if kind == "deposit" else "Nothing is owed."}
        if not pay_body.get("method"):
            raise rs._bad("Choose how the guest paid.", "method")
        if len(created) == 1:
            # LEDGER-3a: an "other amount" above the bill is money paid ahead (one room only, so it has one place to go)
            advance = kind == "other" and amount > max(0, views[0]["balance_kobo"])
            res = folio.record_payment(db, org_id, user_id, created[0]["id"], amount, pay_body["method"], pay_body.get("reference"),
                                       None, pay_body.get("payment_account_id"), advance)
            return {"status": "paid", "amount_kobo": amount, "receipts": [res["receipt"]], "rooms": 1, "error": None}
        # LEDGER-4: an "other amount" above all the rooms together: the rooms are paid, the rest is an advance on the booker's room
        extra = amount - due["full"] if kind == "other" else 0
        if extra <= 0:
            out = pay_reservations(db, org_id, user_id, created, amount, pay_body["method"], pay_body.get("reference"),
                                   pay_body.get("payment_account_id"))
        else:
            out = _pay_with_advance(db, org_id, user_id, created, due["full"], extra, pay_body)
        return {"status": "paid" if out["receipts"] and not out["error"] else ("partial" if out["receipts"] else "failed"), **out}
    except hosp.HospError as e:
        return {"status": "failed", "error": {"code": e.code, "message": e.message, "field": e.field}}
    except Exception:
        logger.warning("booking flow: payment failed", exc_info=True)
        return {"status": "failed", "error": {"code": "INTEGRATION_ERROR", "message": "Could not record the payment. Open the booking and take it from the bill.", "field": None}}


def _plan_guest_payments(db, org_id: str, user_id: Optional[str], pay_body: dict, created: list) -> dict:
    """Each guest pays their own room. Nothing is charged here except, if asked, the room the booker pays for now."""
    out = {"status": "hold", "rooms": len(created), "error": None}
    idx = pay_body.get("pay_now_room")
    if idx is None:
        return out
    try:
        if isinstance(idx, bool) or not isinstance(idx, int) or not 0 <= idx < len(created):
            raise rs._bad("Choose which room the booker is paying for.", "pay_now_room")
        if not pay_body.get("method"):
            raise rs._bad("Choose how the booker is paying.", "method")
        owed = max(0, folio._view(db, org_id, created[idx])["balance_kobo"])
        if owed <= 0:
            return out
        res = folio.record_payment(db, org_id, user_id, created[idx]["id"], owed, pay_body["method"], pay_body.get("reference"),
                                   None, pay_body.get("payment_account_id"))
        out.update(amount_kobo=owed, receipts=[res["receipt"]], paid_room=created[idx]["id"])
    except hosp.HospError as e:
        out["error"] = {"code": e.code, "message": e.message, "field": e.field}
    except Exception:
        logger.warning("booking flow: booker's room payment failed", exc_info=True)
        out["error"] = {"code": "INTEGRATION_ERROR", "message": "Could not record the payment. Take it from the booking.", "field": None}
    return out


def create_booking(db, org_id: str, user_id: Optional[str], body: dict, is_manager: bool = False) -> dict:
    prop = rs._property(db, org_id, body.get("property_id"))
    rooms = _clean_rooms(body)
    multi = len(rooms) > 1
    lead = hosp._text(body.get("guest_name"), "guest_name", 120)
    if not lead:
        raise rs._bad("Enter the guest's name.", "guest_name")
    for n, room in enumerate(rooms, start=1):
        check_contact(room.get("guest_contact"), f"Room {n}" if multi else "The guest")
    pay_in = body.get("payment") or {}
    guests_pay = pay_in.get("kind") == "guests"
    arrive_by = _arrive_by(body, rs.today_for(prop)) if body.get("arrive_by") else None
    if arrive_by and guests_pay:
        raise rs._bad("Rooms held for guests to pay already have a hold time. Use that instead of an arrive-by time.", "arrive_by")
    hold_until = None
    if guests_pay:
        if not multi:
            raise rs._bad("Each guest paying their own room needs two or more rooms.", "payment")
        if pay_in.get("send_via") not in (None, *SEND_VIA):
            raise rs._bad("Choose WhatsApp, SMS or email.", "send_via")
        hold_until = _hold_until(pay_in)
    group = None
    created: list = []
    try:
        if multi:
            gname = hosp._text(body.get("company"), "company", 120, required=False) or lead
            rows = rs._rows(db.table("booking_groups").insert({
                "org_id": org_id, "property_id": prop["id"], "name": gname, "lead_name": lead,
                "lead_phone": (body.get("guest_phone") or None), "lead_email": (body.get("guest_email") or None),
                "created_by": user_id, "created_at": rs._now(),
                **({"payment_mode": "guests", "hold_until": hold_until.isoformat(), "send_via": pay_in.get("send_via"),
                    "payment_account_id": pay_in.get("guests_account_id") or pay_in.get("payment_account_id")} if guests_pay else {})}).execute())
            if not rows:
                raise hosp.HospError("INTEGRATION_ERROR", "Could not save that. Please try again.", 503)
            group = rows[0]
        for n, room in enumerate(rooms, start=1):
            own_phone, own_email = _split_contact(room.get("guest_contact"))
            one = {"property_id": prop["id"], "unit_type_id": room.get("unit_type_id"), "unit_id": room.get("unit_id"),
                   "check_in": body.get("check_in"), "check_out": body.get("check_out"),
                   "adults": room.get("adults", 1), "children": room.get("children", 0),
                   "guest_name": (room.get("guest_name") or lead), "guest_phone": own_phone or body.get("guest_phone"),
                   "guest_email": own_email or body.get("guest_email"), "source": body.get("source") or "staff", "notes": body.get("notes")}
            if body.get("caution"):                              # CAUTION-1: each room has its own deposit
                one["caution"] = body["caution"]
            if not multi and body.get("check_in_now"):
                one.update({"check_in_now": True, "id_type": body.get("id_type"), "id_number": body.get("id_number"),
                            "override_reason": body.get("override_reason")})
            try:
                made = rs.create_reservation(db, org_id, user_id, one, is_manager=is_manager)
            except hosp.HospError as e:
                if multi:
                    raise hosp.HospError(e.code, f"Room {n}: {e.message}", e.status, e.field)
                raise
            created.append(made)
            if group:
                db.table("reservations").update({"group_id": group["id"]}).eq("org_id", org_id).eq("id", made["id"]).execute()
                made["group_id"] = group["id"]
    except Exception:
        _take_back(db, org_id, created if multi else [], group)
        raise

    if arrive_by:                                            # the front desk promised to hold the room only until this time
        for r in created:
            db.table("reservations").update({"arrive_by": arrive_by.isoformat()}).eq("org_id", org_id).eq("id", r["id"]).execute()
            r["arrive_by"] = arrive_by.isoformat()

    # discount: in the limit (or a manager) goes straight on the bill; a bigger one waits for a manager
    discount = {"status": "none"}
    dbody = body.get("discount")
    if dbody:
        try:
            room_total = sum(int(r.get("total_kobo") or 0) for r in created)
            amount = _discount_amount(dbody, room_total)
            reason = _reason(dbody)
            limit = discount_limit_pct(db, org_id, prop["id"])
            if is_manager or amount <= allowed_discount_kobo(room_total, limit):
                _apply_discount(db, org_id, user_id, created, amount, reason)
                discount = {"status": "applied", "amount_kobo": amount}
            else:
                req = _open_request(db, org_id, user_id, prop["id"], created, group["id"] if group else None, amount, reason, room_total)
                discount = {"status": "requested", "amount_kobo": amount, "request_id": req["id"], "limit_pct": limit}
        except hosp.HospError as e:
            discount = {"status": "failed", "error": {"code": e.code, "message": e.message, "field": e.field}}
        except Exception:
            logger.warning("booking flow: discount failed", exc_info=True)
            discount = {"status": "failed", "error": {"code": "INTEGRATION_ERROR", "message": "Could not add the discount. Add it from the bill.", "field": None}}

    payment = _plan_payment(db, org_id, user_id, {**body["payment"], "booker_name": lead} if body.get("payment") else None, created)

    # several rooms and "check them in now": check in the rooms that can be, say which could not
    not_checked_in = []
    if multi and body.get("check_in_now"):
        for r in created:
            try:
                rs.check_in(db, org_id, user_id, r["id"], {"id_type": body.get("id_type"), "id_number": body.get("id_number"),
                                                            "override_reason": body.get("override_reason")}, is_manager=is_manager)
            except hosp.HospError as e:
                not_checked_in.append({"reservation_id": r["id"], "message": e.message})

    fresh = [rs._reservation(db, org_id, r["id"]) for r in created]
    views = [folio._view(db, org_id, r) for r in fresh]
    return {"group": group, "reservations": fresh, "discount": discount, "payment": payment, "not_checked_in": not_checked_in,
            "totals": {"charges_kobo": sum(v["charges_kobo"] for v in views), "paid_kobo": sum(v["net_paid_kobo"] for v in views),
                       "balance_kobo": sum(max(0, v["balance_kobo"]) for v in views)}}


# ---------------------------------------------------------------- all the groups, and what to do with a whole group

def _group_state(db, org_id: str, g: dict, rows: list) -> dict:
    """Where one group stands: its live rooms, what is paid, and whether a hold has ended with rooms still unpaid."""
    live = [r for r in rows if r.get("status") in BILLABLE]
    charges = paid = balance = 0
    unpaid_rooms = 0
    for r in live:
        try:
            v = folio._view(db, org_id, r)
        except Exception:
            logger.warning("group %s: bill of %s could not be read", g["id"], r.get("id"), exc_info=True)
            continue
        charges += v["charges_kobo"]
        paid += v["net_paid_kobo"]
        owing = max(0, v["balance_kobo"])
        balance += owing
        if owing > 0 and r.get("status") in ("confirmed", "held"):
            unpaid_rooms += 1
    hold = _hold_view(g)
    if not live:
        status = "closed"
    elif hold["mode"] == "guests" and unpaid_rooms and hold["expired"]:
        status = "ended"
    elif hold["mode"] == "guests" and unpaid_rooms:
        status = "holding"
    elif balance <= 0:
        status = "paid"
    else:
        status = "open"
    return {"status": status, "rooms": len(live), "charges_kobo": charges, "paid_kobo": paid, "balance_kobo": balance,
            "unpaid_rooms": unpaid_rooms, "hold": hold}


def _rows_by_group(db, org_id: str, ids: list) -> dict:
    out: dict = {}
    if not ids:
        return out
    for r in rs._rows(db.table("reservations").select("*").eq("org_id", org_id).in_("group_id", ids).execute()):
        out.setdefault(str(r["group_id"]), []).append(r)
    return out


GROUP_VIEWS = ("open", "holding", "ended", "all")


def list_groups(db, org_id: str, property_id: Any, view: str = "open", limit: int = 60) -> dict:
    """One row per group booking, newest first, with the counts the tabs show. view: open (any live room), holding, ended, all."""
    if view not in GROUP_VIEWS:
        raise rs._bad("Choose open, holding, ended or all.", "view")
    prop = rs._property(db, org_id, property_id)
    groups = rs._rows(db.table("booking_groups").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                      .order("created_at", desc=True).limit(150).execute())
    by = _rows_by_group(db, org_id, [str(g["id"]) for g in groups])
    items, counts = [], {"open": 0, "holding": 0, "ended": 0, "all": 0}
    for g in groups:
        rows = by.get(str(g["id"]), [])
        if not rows:
            continue
        st = _group_state(db, org_id, g, rows)
        live = [r for r in rows if r.get("status") in BILLABLE] or rows
        counts["all"] += 1
        if st["status"] != "closed":
            counts["open"] += 1
        if st["status"] in ("holding", "ended"):
            counts[st["status"]] += 1
        item = {"id": g["id"], "name": g.get("name"), "lead_name": g.get("lead_name"), "created_at": g.get("created_at"),
                "check_in": min(str(r["check_in"]) for r in live), "check_out": max(str(r["check_out"]) for r in live),
                "rooms_total": len(rows), **st}
        if view == "all" or (view == "open" and st["status"] != "closed") or st["status"] == view:
            items.append(item)
    # the ones that need someone first: ended holds, then holds closest to ending, then the rest
    order = {"ended": 0, "holding": 1, "open": 2, "paid": 3, "closed": 4}
    items.sort(key=lambda x: (order.get(x["status"], 5), str(x["hold"].get("until") or "9999") if x["status"] == "holding" else ""))
    return {"groups": items[:max(1, min(int(limit), 100))], "counts": counts}


def holds_ended_count(db, org_id: str, property_id: str) -> int:
    """Groups whose hold time has passed while rooms are still unpaid. Cheap: only groups held for guest payment are looked at."""
    try:
        gs = rs._rows(db.table("booking_groups").select("*").eq("org_id", org_id).eq("property_id", str(property_id))
                      .eq("payment_mode", "guests").lt("hold_until", _now_utc().isoformat()).limit(30).execute())
        by = _rows_by_group(db, org_id, [str(g["id"]) for g in gs])
        return sum(1 for g in gs if by.get(str(g["id"])) and _group_state(db, org_id, g, by[str(g["id"])])["status"] == "ended")
    except Exception:
        return 0


def _decorated(db, org_id: str, g: dict, rows: list) -> list:
    return rs._decorate(rows, rs._all_units(db, org_id, g["property_id"]), hosp.list_unit_types(db, org_id, g["property_id"]), False)


def cancel_group(db, org_id: str, user_id: Optional[str], group_id: Any, reason: Any) -> dict:
    """Cancel every room that has not been checked in. Rooms with money paid are listed so the desk deals with the refund."""
    g = _group(db, org_id, group_id)
    why = _need_reason(reason, "Say why you are cancelling this group booking.")
    cancelled, kept, paid_rooms, errors = [], [], [], []
    for r in _group_rows(db, org_id, g["id"]):
        if r.get("status") == "checked_in":
            kept.append(r["id"])
            continue
        if r.get("status") not in ("confirmed", "held"):
            continue
        try:
            if folio._view(db, org_id, r)["net_paid_kobo"] > 0:
                paid_rooms.append(r["id"])
            rs.cancel(db, org_id, user_id, r["id"], why)
            cancelled.append(r["id"])
        except hosp.HospError as e:
            errors.append({"reservation_id": r["id"], "message": e.message})
    return {"cancelled": cancelled, "kept": kept, "paid_rooms": paid_rooms, "errors": errors, **get_group(db, org_id, g["id"])}


def change_group_dates(db, org_id: str, user_id: Optional[str], group_id: Any, check_in: Any, check_out: Any) -> dict:
    """Move every room of the group to new dates. All rooms move or none do: if one room is not free, the ones already moved go back."""
    g = _group(db, org_id, group_id)
    rows = [r for r in _group_rows(db, org_id, g["id"]) if r.get("status") in ("confirmed", "held", "checked_in")]
    if not rows:
        raise hosp.HospError("INVALID_STATE", "This group has no live rooms to change.", 409)
    if any(r["status"] == "checked_in" for r in rows):
        raise hosp.HospError("INVALID_STATE", "A guest in this group has already arrived. Change that room's dates from its own booking.", 409)
    ci, co = rs._date(check_in, "check_in"), rs._date(check_out, "check_out")
    names = {r["id"]: (u.get("unit_number") or "") for r, u in zip(rows, _decorated(db, org_id, g, rows))}
    done = []
    try:
        for r in rows:
            rs.change_dates(db, org_id, user_id, r["id"], ci.isoformat(), co.isoformat())
            done.append(r)
    except hosp.HospError as e:
        for r in done:                                       # put the rooms already moved back
            try:
                rs.change_dates(db, org_id, user_id, r["id"], str(r["check_in"]), str(r["check_out"]))
            except Exception:
                logger.warning("group %s: could not put room %s back on its old dates", g["id"], r["id"], exc_info=True)
        raise hosp.HospError(e.code, f"Room {names.get(r['id'], '')}: {e.message}".replace("Room : ", ""), e.status, e.field)
    return get_group(db, org_id, g["id"])


def add_room(db, org_id: str, user_id: Optional[str], group_id: Any, body: dict, is_manager: bool = False) -> dict:
    """One more room for a group that already exists, on the group's dates, on the same bill group."""
    g = _group(db, org_id, group_id)
    rows = [r for r in _group_rows(db, org_id, g["id"]) if r.get("status") in ("confirmed", "held", "checked_in")]
    if not rows:
        raise hosp.HospError("INVALID_STATE", "This group booking is closed. Make a new booking instead.", 409)
    if len(rows) >= MAX_ROOMS:
        raise rs._bad(f"A group can have up to {MAX_ROOMS} rooms.", "unit_type_id")
    check_contact(body.get("guest_contact"), "The guest")
    phone, email = _split_contact(body.get("guest_contact"))
    first = sorted(rows, key=lambda r: (str(r["check_in"]), str(r.get("created_at"))))[0]
    lead = hosp._text(body.get("guest_name"), "guest_name", 120, required=False) or g.get("lead_name") or g.get("name")
    one = {"property_id": g["property_id"], "unit_type_id": body.get("unit_type_id"), "unit_id": body.get("unit_id"),
           "check_in": str(first["check_in"]), "check_out": str(first["check_out"]),
           "adults": body.get("adults", 1), "children": body.get("children", 0), "guest_name": lead,
           "guest_phone": phone or g.get("lead_phone"), "guest_email": email or g.get("lead_email"), "source": "staff"}
    made = rs.create_reservation(db, org_id, user_id, one, is_manager=is_manager)
    db.table("reservations").update({"group_id": g["id"]}).eq("org_id", org_id).eq("id", made["id"]).execute()
    rs._event(db, org_id, made["id"], "added_to_group", user_id, {"group_id": str(g["id"])})
    return {"added": made["id"], **get_group(db, org_id, g["id"])}


# ---------------------------------------------------------------- bookings that are overdue and still holding a room

def _arrive_by(body: dict, today) -> datetime:
    """The time the front desk holds a booked room until. Must be ahead of now and no later than the check-out day."""
    t = _parse_time(body.get("arrive_by"))
    if not t:
        raise rs._bad("Choose a valid arrive-by time.", "arrive_by")
    if t < _now_utc() + timedelta(minutes=10):
        raise rs._bad("The arrive-by time must be at least 10 minutes from now.", "arrive_by")
    if t > _now_utc() + timedelta(days=MAX_HOLD_DAYS):
        raise rs._bad(f"An arrive-by time can be up to {MAX_HOLD_DAYS} days ahead.", "arrive_by")
    return t


def _late_rows(db, org_id: str, prop: dict) -> list:
    """Booked or held reservations whose guest has not come: the arrival day has passed, or the arrive-by time has. Online holds that expire
    on their own are left out."""
    today = rs.today_for(prop)
    now = _now_utc()
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                    .in_("status", ["confirmed", "held"]).lt("check_in", (today + timedelta(days=1)).isoformat()).gt("check_out", (today - timedelta(days=1)).isoformat()).execute())
    out = []
    for r in rows:
        if r.get("status") == "held" and r.get("hold_expires_at"):
            continue
        if short_rules.is_hours(r):                                  # SHORT-STAY-1: late 30 minutes after the start time
            start = _parse_time(r.get("start_at"))
            if start and start + timedelta(minutes=30) < now:
                out.append((r, "arrive_by", 0, start))
            continue
        if str(r["check_out"])[:10] <= today.isoformat():
            continue
        ab = _parse_time(r.get("arrive_by"))
        if str(r["check_in"]) < today.isoformat():
            out.append((r, "late", (today - rs._date(r["check_in"], "x")).days, ab))
        elif ab and ab < now:
            out.append((r, "arrive_by", 0, ab))
    return out


def late_count(db, org_id: str, property_id: str) -> int:
    try:
        return len(_late_rows(db, org_id, rs._property(db, org_id, property_id)))
    except Exception:
        return 0


def late_arrivals(db, org_id: str, property_id: Any) -> dict:
    prop = rs._property(db, org_id, property_id)
    found = _late_rows(db, org_id, prop)
    rows = [f[0] for f in found]
    dec = {str(x["id"]): x for x in rs._decorate(rows, rs._all_units(db, org_id, prop["id"]), hosp.list_unit_types(db, org_id, prop["id"]), False)}
    out = []
    bills = folio.views(db, org_id, rows)
    for r, why, days, ab in found:
        v = bills.get(str(r["id"])) or folio._view(db, org_id, r)
        d = dec[str(r["id"])]
        out.append({"id": r["id"], "guest_name": d.get("guest_name"), "guest_phone": d.get("guest_phone"), "unit_number": d.get("unit_number"), "type_name": d.get("type_name"),
                    "check_in": r["check_in"], "check_out": r["check_out"], "status": r["status"], "group_id": r.get("group_id"), "source": r.get("source"),
                    "kind": r.get("kind") or "night", "start_at": r.get("start_at"), "end_at": r.get("end_at"),
                    "why": why, "days_late": days, "arrive_by": ab.isoformat() if ab else None, "paid_kobo": v["net_paid_kobo"], "balance_kobo": max(0, v["balance_kobo"])})
    out.sort(key=lambda x: (x["why"] != "arrive_by", str(x["check_in"])))
    return {"rows": out, "count": len(out)}


def release_late(db, org_id: str, user_id: Optional[str], property_id: Any, ids: list, reason: Any) -> dict:
    """Mark the chosen bookings no-show so their rooms are free again. A reason is always needed; a booking with money paid is marked too,
    and listed so the desk deals with the money."""
    prop = rs._property(db, org_id, property_id)
    why = _need_reason(reason, "Say why you are releasing these rooms.")
    released, errors, paid = [], [], []
    for rid in dict.fromkeys(str(i) for i in ids):
        try:
            r = rs._reservation(db, org_id, rid)
            if str(r["property_id"]) != str(prop["id"]):
                raise hosp._missing("Booking")
            if folio._view(db, org_id, r)["net_paid_kobo"] > 0:
                paid.append(rid)
            rs.no_show(db, org_id, user_id, rid, reason=why)
            released.append(rid)
        except hosp.HospError as e:
            errors.append({"reservation_id": rid, "message": e.message})
            if rid in paid:
                paid.remove(rid)
    return {"released": released, "errors": errors, "paid": paid, **late_arrivals(db, org_id, prop["id"])}


# ---------------------------------------------------------------- BOOKING-FLOW-2e: Reserved rooms (every room blocked for a guest who has not checked in)
RESERVED_CAP = 200


def reserved_rooms(db, org_id: str, property_id: Any) -> dict:
    """One list of every room that is reserved for a guest who is not in the room yet, nearest arrival first. Each row says where it stands:
    overdue (the guest has not come), waiting (held until someone pays), unpaid (booked, money still owed) or paid."""
    prop = rs._property(db, org_id, property_id)
    today = rs.today_for(prop)
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                    .in_("status", ["confirmed", "held"]).gt("check_out", (today - timedelta(days=1)).isoformat()).order("check_in").limit(RESERVED_CAP + 1).execute())
    rows = [r for r in rows if short_rules.is_hours(r) or str(r["check_out"])[:10] > today.isoformat()]   # SHORT-STAY-1: a short stay ends the day it starts
    truncated = len(rows) > RESERVED_CAP
    rows = rows[:RESERVED_CAP]
    late = {str(r["id"]): (why, days) for r, why, days, _ in _late_rows(db, org_id, prop)}
    gids = sorted({str(r["group_id"]) for r in rows if r.get("group_id")})
    groups = {}
    if gids:
        for g in rs._rows(db.table("booking_groups").select("id,name,hold_until,payment_mode").eq("org_id", org_id).in_("id", gids).execute()):
            groups[str(g["id"])] = g
    dec = {str(x["id"]): x for x in rs._decorate(rows, rs._all_units(db, org_id, prop["id"]), hosp.list_unit_types(db, org_id, prop["id"]), False)}
    held = [str(r["id"]) for r in rows if r["status"] == "held"]
    xfer = _bank_transfers(db, org_id, held)
    xfer.update(_bank_transfers(db, org_id, [str(r["id"]) for r in rows if r["status"] == "confirmed"], topup=True))     # ONLINE-TOPUP-1: money a booked guest is adding
    out, counts = [], {"overdue": 0, "waiting": 0, "unpaid": 0, "paid": 0}
    needs = owed = 0
    for r in rows:
        v = folio._view(db, org_id, r)
        bal = max(0, v["balance_kobo"])
        g = groups.get(str(r.get("group_id") or ""), {})
        hold = r.get("hold_expires_at") or (g.get("hold_until") if r["status"] == "held" else None)
        state = "overdue" if str(r["id"]) in late else "waiting" if r["status"] == "held" else "unpaid" if bal > 0 else "paid"
        counts[state] += 1
        d = dec[str(r["id"])]
        ab = _parse_time(r.get("arrive_by"))
        t = xfer.get(str(r["id"]))
        if t and t.get("guest_paid_at"):
            needs += 1
        if state != "paid":
            owed += bal
        out.append({"total_kobo": v["charges_kobo"], "payment_method": t.get("method") if t else None, "payment_id": t.get("id") if t else None,
                    "guest_paid_at": t.get("guest_paid_at") if t else None, "payment_kobo": int(t.get("amount_kobo") or 0) if t else 0, "has_proof": bool(t and t.get("proof_path")),
                    "needs_action": bool(t and t.get("guest_paid_at")), "topup": bool(t and t.get("kind") == "topup"),
                    "id": r["id"], "state": state, "guest_name": d.get("guest_name"), "guest_phone": d.get("guest_phone"), "unit_number": d.get("unit_number"),
                    "type_name": d.get("type_name"), "check_in": r["check_in"], "check_out": r["check_out"], "status": r["status"], "group_id": r.get("group_id"),
                    "kind": r.get("kind") or "night", "start_at": r.get("start_at"), "end_at": r.get("end_at"),
                    "group_name": g.get("name"), "source": r.get("source"), "arrive_by": ab.isoformat() if ab else None, "hold_until": str(hold) if hold else None,
                    "days_late": late[str(r["id"])][1] if str(r["id"]) in late else 0, "paid_kobo": v["net_paid_kobo"], "balance_kobo": bal})
    order = {"overdue": 0, "waiting": 1, "unpaid": 2, "paid": 3}
    out.sort(key=lambda x: (order[x["state"]] if x["state"] == "overdue" else 1, str(x["check_in"])))
    return {"rows": out, "counts": {**counts, "all": len(out), "needs_action": needs}, "owed_kobo": owed, "truncated": truncated, "house": _house_topups(db, org_id, prop["id"])}


def _house_topups(db, org_id: str, property_id: Any) -> list:
    """ONLINE-TOPUP-1: guests already in the hotel who have a spending-money transfer waiting, so In house rows can show a badge and Confirm / Not received."""
    try:
        pays = [p for p in rs._rows(db.table("hotel_online_payments").select("id, reservation_id, guest_paid_at, proof_path, amount_kobo, kind")
                                    .eq("org_id", org_id).eq("property_id", str(property_id)).eq("status", "pending").eq("method", "bank_transfer").limit(200).execute())
                if p.get("kind") == "topup"]
        if not pays:
            return []
        live = {str(r["id"]) for r in rs._rows(db.table("reservations").select("id, status").eq("org_id", org_id).in_("id", [str(p["reservation_id"]) for p in pays]).execute())
                if r.get("status") == "checked_in"}
    except Exception:
        return []
    return [{"id": p["reservation_id"], "state": "house", "topup": True, "payment_id": p["id"], "payment_kobo": int(p.get("amount_kobo") or 0), "guest_paid_at": p.get("guest_paid_at"),
             "has_proof": bool(p.get("proof_path")), "needs_action": bool(p.get("guest_paid_at"))} for p in pays if str(p["reservation_id"]) in live]


def _bank_transfers(db, org_id: str, reservation_ids: list, topup: bool = False) -> dict:
    """{reservation id: its pending bank-transfer payment} for online holds waiting on a transfer. Empty before the migration or with no transfers."""
    if not reservation_ids:
        return {}
    try:
        rows = rs._rows(db.table("hotel_online_payments").select("id, reservation_id, method, guest_paid_at, proof_path, amount_kobo, kind")
                        .eq("org_id", org_id).eq("status", "pending").eq("method", "bank_transfer").in_("reservation_id", reservation_ids).execute())
    except Exception:
        return {}
    return {str(p["reservation_id"]): p for p in rows if (p.get("kind") == "topup") == topup}


def release_reserved(db, org_id: str, user_id: Optional[str], property_id: Any, ids: list, reason: Any) -> dict:
    """Free the chosen rooms. A guest who was due and did not come is marked no-show; a booking not yet due is cancelled. A reason is always needed.
    Money already paid stays on the bill and the booking is listed so the desk deals with it."""
    prop = rs._property(db, org_id, property_id)
    why = _need_reason(reason, "Say why you are releasing these rooms.")
    today = rs.today_for(prop)
    released, errors, paid = [], [], []
    for rid in dict.fromkeys(str(i) for i in ids):
        try:
            r = rs._reservation(db, org_id, rid)
            if str(r["property_id"]) != str(prop["id"]):
                raise hosp._missing("Booking")
            if folio._view(db, org_id, r)["net_paid_kobo"] > 0:
                paid.append(rid)
            if rs._date(r["check_in"], "x") <= today:
                rs.no_show(db, org_id, user_id, rid, reason=why)
            else:
                rs.cancel(db, org_id, user_id, rid, why)
            released.append(rid)
        except hosp.HospError as e:
            errors.append({"reservation_id": rid, "message": e.message})
            if rid in paid:
                paid.remove(rid)
    return {"released": released, "errors": errors, "paid": paid, **reserved_rooms(db, org_id, prop["id"])}
