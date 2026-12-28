"""
app/services/join_stay_service.py
---------------------------------
JOIN-STAY-1: a guest who is in the room has another night booked. That booking is moved to start where this stay ends
and becomes part of it: one stay, one bill, both payments, no check-out and check-in in between.

The second booking is closed as cancelled with the reason JOINED, so every report that leaves out cancelled bookings
leaves it out (its nights and money are now on the first one). A manager can undo it while nothing else has changed.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

JOINED = "Joined into another stay"
# what belongs to the second booking and goes with it to the first
MOVES = ("receipts", "folio_entries", "pos_orders", "hotel_online_payments")
# anything still waiting on the second booking has to be settled first
WAITING = (("hotel_cautions", "to_return", "a caution deposit on it is waiting to go back"),
           ("hotel_refund_requests", "open", "a refund is waiting on it"),
           ("comp_requests", "pending", "a complimentary request is waiting on it"),
           ("discount_requests", "pending", "a discount request is waiting on it"),
           ("hotel_online_payments", "pending", "an online payment on it is not confirmed yet"))


def _digits(v: Any) -> str:
    return "".join(c for c in str(v or "") if c.isdigit())[-10:]


def _same_guest(a: dict, b: dict) -> bool:
    pa, pb = _digits(a.get("guest_phone")), _digits(b.get("guest_phone"))
    if pa and pb:
        return pa == pb
    return str(a.get("guest_name") or "").strip().casefold() == str(b.get("guest_name") or "").strip().casefold() != ""


def _plain(r: dict) -> bool:
    """A normal night booking on its own: the only kind that can be joined."""
    return r.get("kind") != "hours" and not r.get("open_ended") and not r.get("long_stay") and not r.get("group_id") and not r.get("opening")


def _others(db, org_id: str, a: dict) -> list:
    """The guest's other bookings at this branch that start when this stay ends, or later. Soonest first."""
    if a.get("status") != "checked_in" or not _plain(a):
        return []
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(a["property_id"]))
                    .in_("status", ["held", "confirmed"]).execute())
    rows = [b for b in rows if str(b["id"]) != str(a["id"]) and _plain(b) and _same_guest(a, b)
            and str(b["check_in"])[:10] >= str(a["check_out"])[:10]]
    return sorted(rows, key=lambda b: str(b["check_in"]))


def _blocker(db, org_id: str, b: dict) -> Optional[str]:
    for table, status, why in WAITING:
        if rs._rows(db.table(table).select("id").eq("org_id", org_id).eq("reservation_id", str(b["id"])).eq("status", status).limit(1).execute()):
            return why
    entries = rs._rows(db.table("folio_entries").select("id, is_comp, voided_at").eq("org_id", org_id).eq("reservation_id", str(b["id"])).execute())
    if any(e.get("is_comp") and not e.get("voided_at") for e in entries):
        return "it has a complimentary night"
    return None


def _cautions(db, org_id: str, a: dict, b: dict) -> tuple:
    """(held on this stay, held on the other booking, why they can't be put together)."""
    from app.services import hospitality_caution_service as caution
    mine, theirs = caution.held(db, org_id, a["id"]), caution.held(db, org_id, b["id"])
    left = lambda row: sum(caution.left_of(x) for x in row["parts"]) if row else 0
    why = ("damage on this stay’s room is still being dealt with"
           if theirs and mine and mine.get("check_status") in ("damage", "approved") else None)
    return left(mine), left(theirs), why


def _new_nights(a: dict, b: dict, today: date) -> tuple:
    """(start, end): as many nights as the other booking has, straight after this stay."""
    start = rs._date(a["check_out"], "check_out")
    end = start + timedelta(days=len(b.get("nightly_rates") or []) or int(b.get("nights") or 1))
    if end <= today:
        raise rs._bad("This stay ended too long ago. Check the guest out, then use the other booking.")
    return start, end


def _choices(db, org_id: str, a: dict, b: dict, start: date, end: date) -> tuple:
    """(present room free, [(room, its rates for the added nights)]). The guest's own two bookings don't count as taken."""
    res, blocks = rs._load_busy(db, org_id, a["property_id"], start, end, exclude_id=a["id"])
    res = [r for r in res if str(r["id"]) != str(b["id"])]
    units = rs._units(db, org_id, str(a["property_id"]))
    free = rs._free(units, res, blocks, start, end)
    nights = rs._nights_of(start, end)
    priced: dict = {}
    out = []
    for u in free:
        type_id = str(u["unit_type_id"])
        if type_id not in priced:
            fresh = rs._fresh(db, org_id, type_id, nights)
            priced[type_id] = [{"date": n.isoformat(), "rate_kobo": fresh[n.isoformat()]} for n in nights]
        out.append((u, priced[type_id]))
    here = any(str(u["id"]) == str(a["unit_id"]) for u, _ in out)
    return here, out


def _paid_rates(b: dict, start: date, end: date) -> list:
    """The other booking's own prices, on the new dates."""
    old = sorted(b.get("nightly_rates") or [], key=lambda x: str(x["date"]))
    return [{"date": n.isoformat(), "rate_kobo": int(x["rate_kobo"])} for n, x in zip(rs._nights_of(start, end), old)]


def _total(rates: list) -> int:
    return sum(int(x["rate_kobo"]) for x in rates)


def offer(db, org_id: str, reservation_id: Any, today: Optional[date] = None) -> dict:
    """What the booking screen shows. {offer: None | {...}, undo: None | {...}}. Writes nothing."""
    from app.services import folio_service as folio
    a = rs._reservation(db, org_id, reservation_id)
    today = today or rs.today_for(rs._property(db, org_id, a["property_id"]))
    out: dict = {"offer": None, "undo": _undo_view(db, org_id, a)}
    others = _others(db, org_id, a)
    if not others:
        return out
    b = others[0]
    try:
        start, end = _new_nights(a, b, today)
    except hosp.HospError:
        return out
    here, rooms = _choices(db, org_id, a, b, start, end)
    old = _paid_rates(b, start, end)
    mine_caution, their_caution, why_caution = _cautions(db, org_id, a, b)
    mine = folio._view(db, org_id, a)
    theirs = folio._view(db, org_id, b)
    units = {str(u["id"]): u for u in rs._units(db, org_id, str(a["property_id"]))}
    types = {str(t["id"]): t.get("name") for t in hosp.list_unit_types(db, org_id, a["property_id"])}

    def room(u: dict, rates: list) -> dict:
        return {"unit_id": str(u["id"]), "number": u.get("number"), "type_name": types.get(str(u["unit_type_id"])),
                "ready": u.get("hk_status") in rs.READY_STATES, "new_kobo": _total(rates), "extra_kobo": _total(rates) - _total(old)}

    present = next((room(u, rates) for u, rates in rooms if str(u["id"]) == str(a["unit_id"])), None)
    out["offer"] = {
        "booking_id": str(b["id"]), "booked_from": str(b["check_in"])[:10], "booked_to": str(b["check_out"])[:10],
        "nights": len(old), "add_from": start.isoformat(), "add_to": end.isoformat(),
        "moves": str(b["check_in"])[:10] != start.isoformat(),
        "stay_from": str(a["check_in"])[:10], "stay_nights": int(a.get("nights") or 0),
        "old_kobo": _total(old), "paid_kobo": theirs["net_paid_kobo"], "stay_paid_kobo": mine["net_paid_kobo"],
        "charges_kobo": mine["charges_kobo"] + theirs["charges_kobo"],
        "balance_kobo": mine["balance_kobo"] + theirs["balance_kobo"],
        "room": units.get(str(a["unit_id"]), {}).get("number"),
        "out_time": str({**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, a["property_id"])}.get("check_out_time") or "12:00"),
        "room_free": here, "present": present,
        "rooms": [] if here else [room(u, rates) for u, rates in rooms if str(u["id"]) != str(a["unit_id"])][:12],
        "blocked": _blocker(db, org_id, b) or why_caution,
        "caution_kobo": mine_caution + their_caution,
    }
    return out


def ask(db, org_id: str, user_id: str, reservation_id: Any) -> dict:
    """Front desk, when the price differs: tell a manager. Changes nothing on either booking."""
    a = rs._reservation(db, org_id, reservation_id)
    if not _others(db, org_id, a):
        raise rs._bad("There is no other booking to add.")
    rs._event(db, org_id, a["id"], "night_move_asked", user_id, {})
    from app.services.booking_flow_service import _notify_managers
    _notify_managers(db, org_id, "A change of date needs you",
                     f"{a.get('guest_name')}: the desk asks you to add their other booked night to this stay. The price differs.", str(a["id"]))
    return {"asked": True}


def join(db, org_id: str, user_id: Optional[str], reservation_id: Any, booking_id: Any, unit_id: Any = None,
         price: Optional[str] = None, is_manager: bool = False, today: Optional[date] = None) -> dict:
    a = rs._reservation(db, org_id, reservation_id)
    prop = rs._property(db, org_id, a["property_id"])
    today = today or rs.today_for(prop)
    b = next((x for x in _others(db, org_id, a) if str(x["id"]) == str(booking_id)), None)
    if b is None:
        raise rs._conflict("That booking can't be added any more. Open the booking again.", "BAD_STATE")
    why = _blocker(db, org_id, b) or _cautions(db, org_id, a, b)[2]
    if why:
        raise rs._conflict(f"The other booking can't be added yet: {why}. Settle that first.", "BAD_STATE")
    start, end = _new_nights(a, b, today)
    target = str(unit_id or a["unit_id"])
    _, rooms = _choices(db, org_id, a, b, start, end)
    found = next(((u, rates) for u, rates in rooms if str(u["id"]) == target), None)
    if found is None:
        raise rs._conflict("That room is not free for the added night. Choose another room.", "DATES_BLOCKED")
    room, fresh = found
    moving = target != str(a["unit_id"])
    old = _paid_rates(b, start, end)
    added = old
    if _total(fresh) != _total(old):
        if not is_manager:
            raise hosp.HospError("NEEDS_APPROVAL", "The price is different for this night. A manager has to approve it.", 403)
        if price not in ("new", "old"):
            raise rs._bad("Choose the new price or the price already paid.", "price")
        added = fresh if price == "new" else old
    kept = list(a.get("nightly_rates") or [])
    money = rs._money_patch(db, org_id, a, kept + added)
    patch = {"check_out": end.isoformat(), "nights": (end - rs._date(a["check_in"], "x")).days, "updated_at": rs._now(), **money}
    if moving:
        patch.update({"unit_id": room["id"], "unit_type_id": room["unit_type_id"]})
    before_a = {k: a.get(k) for k in ("check_out", "nights", "nightly_rates", "total_kobo", "deposit_due_kobo", "unit_id", "unit_type_id")}
    before_b = {k: b.get(k) for k in ("status", "cancel_reason", "cancelled_at", "hold_expires_at",
                                      "nightly_rates", "total_kobo", "deposit_due_kobo")}

    # Close the other booking first. The status test means a second press finds nothing to close.
    closed = rs._rows(db.table("reservations").update({"status": "cancelled", "cancel_reason": JOINED, "cancelled_at": rs._now(),
                                                       "hold_expires_at": None, "updated_at": rs._now(),
                                                       # its nights are on the other stay now, so nothing is owed on this one
                                                       "nightly_rates": [], "total_kobo": 0, "deposit_due_kobo": 0})
                      .eq("org_id", org_id).eq("id", b["id"]).eq("status", b["status"]).execute())
    if not closed:
        raise rs._conflict("That booking was just changed. Open the booking again.", "BAD_STATE")
    moved: dict = {}
    try:
        db.table("reservations").update(patch).eq("org_id", org_id).eq("id", a["id"]).execute()
        for table in MOVES:
            _move(db, org_id, table, b["id"], a["id"], moved)
    except Exception as exc:
        logger.error("join stay failed, putting both bookings back org=%s res=%s", org_id, a["id"], exc_info=True)
        _put_back(db, org_id, a["id"], b["id"], before_a, before_b, moved)
        if rs._is_overlap_error(exc):
            raise rs._conflict("The room was just taken for that night.", "DATES_BLOCKED")
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save the change. Nothing was moved. Please try again.", 503)

    if moving:
        rs._leave_room(db, org_id, a)
        rs._moved_event(db, org_id, user_id, a, room, False, patch["total_kobo"])
    detail = {"other": str(b["id"]), "booked": [str(b["check_in"])[:10], str(b["check_out"])[:10]],
              "to": [start.isoformat(), end.isoformat()], "amount_kobo": _total(added),
              "before": before_a, "other_before": before_b, "moved": moved,
              "after": {"check_out": patch["check_out"], "total_kobo": patch["total_kobo"], "unit_id": str(patch.get("unit_id") or a["unit_id"])}}
    rs._event(db, org_id, a["id"], "night_added", user_id, detail)
    rs._event(db, org_id, b["id"], "joined_into", user_id, {"stay": str(a["id"]), "amount_kobo": _total(added)})
    return {**a, **patch}


def _move(db, org_id: str, table: str, from_id: Any, to_id: Any, moved: dict) -> None:
    rows = rs._rows(db.table(table).select("id").eq("org_id", org_id).eq("reservation_id", str(from_id)).execute())
    ids = [str(r["id"]) for r in rows]
    if not ids:
        return
    moved[table] = ids
    db.table(table).update({"reservation_id": str(to_id)}).eq("org_id", org_id).in_("id", ids).execute()


def _put_back(db, org_id: str, a_id: Any, b_id: Any, before_a: dict, before_b: dict, moved: dict) -> None:
    for table, ids in moved.items():
        db.table(table).update({"reservation_id": str(b_id)}).eq("org_id", org_id).in_("id", ids).execute()
    db.table("reservations").update({**before_a, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", str(a_id)).execute()
    db.table("reservations").update({**before_b, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", str(b_id)).execute()


def _last_join(db, org_id: str, a: dict) -> Optional[dict]:
    """The last night added to this stay, if it has not been undone and nothing about the stay changed since."""
    if a.get("status") != "checked_in":
        return None
    events = rs._rows(db.table("reservation_events").select("*").eq("org_id", org_id).eq("reservation_id", str(a["id"]))
                      .in_("kind", ["night_added", "night_add_undone"]).execute())
    if not events:
        return None
    last = sorted(events, key=lambda e: str(e.get("created_at")))[-1]
    if last["kind"] != "night_added":
        return None
    d = last.get("detail") or {}
    after = d.get("after") or {}
    same = (str(a.get("check_out"))[:10] == after.get("check_out") and int(a.get("total_kobo") or 0) == after.get("total_kobo")
            and str(a.get("unit_id")) == after.get("unit_id"))
    used = rs._rows(db.table("hotel_cautions").select("*").eq("org_id", org_id).eq("reservation_id", d["other"]).execute())
    same = same and not any(x.get("status") != "held" or x.get("damage_used_kobo") or x.get("bill_kobo") or x.get("returned_kobo") for x in used)
    return d if same else None


def _undo_view(db, org_id: str, a: dict) -> Optional[dict]:
    d = _last_join(db, org_id, a)
    return {"booked_from": d["booked"][0], "added_from": d["to"][0], "amount_kobo": d.get("amount_kobo")} if d else None


def undo(db, org_id: str, user_id: Optional[str], reservation_id: Any) -> dict:
    a = rs._reservation(db, org_id, reservation_id)
    d = _last_join(db, org_id, a)
    if d is None:
        raise rs._conflict("This can't be undone any more, because the stay has changed since.", "BAD_STATE")
    rows = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("id", d["other"]).limit(1).execute())
    if not rows or rows[0].get("cancel_reason") != JOINED:
        raise rs._conflict("This can't be undone any more.", "BAD_STATE")
    b, before_a, moved = rows[0], d["before"], d.get("moved") or {}
    res, blocks = rs._load_busy(db, org_id, a["property_id"], rs._date(b["check_in"], "x"), rs._date(b["check_out"], "x"), exclude_id=a["id"])
    if not rs._free([{"id": b["unit_id"]}], res, blocks, rs._date(b["check_in"], "x"), rs._date(b["check_out"], "x")):
        raise rs._conflict("The room for the other booking has been taken since, so this can't be undone.", "DATES_BLOCKED")
    try:
        db.table("reservations").update({**before_a, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", a["id"]).execute()
    except Exception as exc:
        if rs._is_overlap_error(exc):
            raise rs._conflict("The first room has been taken since, so this can't be undone.", "DATES_BLOCKED")
        raise
    db.table("reservations").update({**d["other_before"], "updated_at": rs._now()}).eq("org_id", org_id).eq("id", b["id"]).execute()
    # a room check asked for on the joint stay doesn't follow the booking that leaves it
    db.table("hotel_cautions").update({"check_status": "none"}).eq("org_id", org_id).eq("reservation_id", str(b["id"])).eq("status", "held").execute()
    for table, ids in moved.items():
        db.table(table).update({"reservation_id": str(b["id"])}).eq("org_id", org_id).in_("id", ids).execute()
    if str(before_a.get("unit_id")) != str(a["unit_id"]):
        rs._leave_room(db, org_id, a)
    rs._event(db, org_id, a["id"], "night_add_undone", user_id, {"other": str(b["id"])})
    return {**a, **before_a}
