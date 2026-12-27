"""
CAUTION-1: the caution (damage) deposit.

It is the guest's money, held. It never touches the bill until part of it is used (approved damage, or an unpaid bill
the guest agrees to), and only then does it become a receipt, so sales figures never include money that goes back.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from app.services import short_stay_rules as short_rules

logger = logging.getLogger(__name__)
TABLE, RULES = "hotel_cautions", "hotel_caution_rules"
MARK = "CAUTION"                       # receipt reference: money moved out of a deposit, not newly collected
METHODS = ("cash", "pos", "bank_transfer", "ussd", "other")
MAX_KOBO = 100_000_000_000
OFF = {"enabled": False, "mode": "flat", "night_kobo": 0, "hours_kobo": 0, "long_stays": True, "by_type": {}}


def _money(kobo: int) -> str:
    return f"N{kobo / 100:,.2f}".replace(".00", "")


# ---------------------------------------------------------------- the owner's rules
def rules(db, org_id: str, property_id: Any) -> dict:
    """Off until the owner turns it on. If the table is not there yet nothing changes for anyone."""
    try:
        rows = rs._rows(db.table(RULES).select("*").eq("org_id", org_id).eq("property_id", str(property_id)).limit(1).execute())
    except Exception:
        logger.warning("caution rules could not be read", exc_info=True)
        return dict(OFF)
    return {**OFF, **{k: rows[0][k] for k in OFF if rows[0].get(k) is not None}} if rows else dict(OFF)


def save_rules(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = rs._property(db, org_id, property_id)
    mode = body.get("mode") or "flat"
    if mode not in ("flat", "by_type"):
        raise rs._bad("Choose one amount for every room, or by room type.", "mode")
    num = lambda v, f: hosp._int(v or 0, f, 0, MAX_KOBO)
    by_type = {}
    for key, val in (body.get("by_type") or {}).items():
        ut = rs._unit_type(db, org_id, key)
        if str(ut["property_id"]) != str(prop["id"]):
            raise rs._bad("That room type belongs to another branch.", "by_type")
        by_type[str(key)] = {"night_kobo": num((val or {}).get("night_kobo"), "by_type"), "hours_kobo": num((val or {}).get("hours_kobo"), "by_type")}
    row = {"property_id": str(prop["id"]), "org_id": org_id, "enabled": bool(body.get("enabled")), "mode": mode,
           "night_kobo": num(body.get("night_kobo"), "night_kobo"), "hours_kobo": num(body.get("hours_kobo"), "hours_kobo"),
           "long_stays": bool(body.get("long_stays", True)), "by_type": by_type, "updated_at": rs._now()}
    if row["enabled"]:
        amounts = [row["night_kobo"], row["hours_kobo"]] if mode == "flat" else [v for x in by_type.values() for v in x.values()]
        if not any(amounts):
            raise rs._bad("Enter at least one deposit amount.", "night_kobo")
    try:
        if rs._rows(db.table(RULES).select("property_id").eq("org_id", org_id).eq("property_id", str(prop["id"])).limit(1).execute()):
            db.table(RULES).update(row).eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()
        else:
            db.table(RULES).insert(row).execute()
    except Exception as exc:
        logger.error("caution rules could not be saved: %s", exc)
        raise hosp.HospError("NOT_READY", "Caution deposits are not set up yet: the database change has to be run first.", 503)
    return {k: row[k] for k in OFF}


def due_for(found: dict, r: dict) -> int:
    """What this booking should pay. 0 when it need not pay."""
    if not found.get("enabled"):
        return 0
    long = bool(r.get("open_ended") or r.get("long_stay"))
    if long and (not found.get("long_stays") or (r.get("long_stay") or {}).get("already_staying")):
        return 0
    src = found if found.get("mode") != "by_type" else (found.get("by_type") or {}).get(str(r.get("unit_type_id"))) or {}
    return int(src.get("hours_kobo" if short_rules.is_hours(r) else "night_kobo") or 0)


# ---------------------------------------------------------------- one booking's deposit
def _rows_for(db, org_id: str, reservation_id: Any) -> list:
    try:
        rows = rs._rows(db.table(TABLE).select("*").eq("org_id", org_id).eq("reservation_id", str(reservation_id)).execute())
    except Exception:
        logger.warning("caution deposits could not be read", exc_info=True)
        return []
    return sorted(rows, key=lambda x: str(x.get("received_at")))


def held(db, org_id: str, reservation_id: Any) -> Optional[dict]:
    return next((x for x in _rows_for(db, org_id, reservation_id) if x.get("status") == "held"), None)


def left_of(row: dict) -> int:
    return max(0, int(row.get("received_kobo") or 0) - int(row.get("damage_used_kobo") or 0)
               - int(row.get("bill_kobo") or 0) - int(row.get("returned_kobo") or 0))


def _patch(db, org_id: str, row: dict, patch: dict) -> dict:
    db.table(TABLE).update(patch).eq("org_id", org_id).eq("id", row["id"]).execute()
    return {**row, **patch}


PAID_TOGETHER_SECONDS = 30 * 60


def paid_with(row: dict, receipts: list) -> Optional[dict]:
    """CAUTION-4: the payment the deposit was handed over with: same way and account, within half an hour. None if on its own."""
    def when(v: Any) -> Optional[datetime]:
        try:
            d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
            return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    if row.get("opening"):                       # HOTEL-OPENING-1: held before Opsra, so no payment goes with it
        return None
    took = when(row.get("received_at"))
    near = []
    for x in receipts or []:
        at = when(x.get("paid_at"))
        if (took and at and not x.get("voided_at") and x.get("reference") != MARK and x.get("method") == row.get("method")
                and x.get("payment_account_label") == row.get("payment_account_label")):
            gap = abs((took - at).total_seconds())
            if gap <= PAID_TOGETHER_SECONDS:
                near.append((gap, str(x.get("paid_at")), x))
    return min(near, key=lambda n: n[:2])[2] if near else None


def receipts_of(db, org_id: str, reservation_id: Any) -> list:
    return rs._rows(db.table("receipts").select("id, paid_at, method, payment_account_label, reference, voided_at")
                    .eq("org_id", org_id).eq("reservation_id", str(reservation_id)).execute())


def shown_on_ledger(row: dict) -> int:
    """What the guest handed over, less any part already moved to the bill (that part has a receipt of its own)."""
    return max(0, int(row.get("received_kobo") or 0) - int(row.get("damage_used_kobo") or 0) - int(row.get("bill_kobo") or 0))


def on_receipt(db, org_id: str, receipt: dict) -> int:
    """The deposit paid together with this receipt, 0 if none. A failed look-up never stops a receipt."""
    try:
        rid = receipt.get("reservation_id")
        if not rid or receipt.get("reference") == MARK:
            return 0
        others = receipts_of(db, org_id, rid)
        return sum(int(row.get("received_kobo") or 0) for row in _rows_for(db, org_id, rid)
                   if str((paid_with(row, others) or {}).get("id")) == str(receipt.get("id")))
    except Exception:
        logger.warning("caution deposit not read for receipt %s", receipt.get("id"), exc_info=True)
        return 0


def state(db, org_id: str, reservation_id: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    found = rules(db, org_id, r["property_id"])
    rows = _rows_for(db, org_id, r["id"])
    open_row = next((x for x in rows if x.get("status") != "settled"), None)
    row = open_row or (rows[-1] if rows else None)
    due = due_for(found, r)
    ahead = r.get("status") in ("held", "confirmed", "checked_in")
    return {"reservation_id": r["id"], "property_id": r["property_id"], "enabled": bool(found["enabled"]), "due_kobo": due,
            "needed": bool(due and not row and ahead),
            "deposit": {**row, "left_kobo": left_of(row), "ledger_kobo": shown_on_ledger(row),
                        "receipt_id": (paid_with(row, receipts_of(db, org_id, r["id"])) or {}).get("id")} if row else None}


def payment_in(db, org_id: str, property_id: Any, body: Any) -> dict:
    """How the guest is paying, checked before anything is saved."""
    from app.services import folio_service as folio
    body = body or {}
    method = body.get("method")
    if method not in METHODS:
        raise rs._bad("Choose how the guest paid the caution deposit.", "caution_method")
    acct = folio._pick_account(db, org_id, str(property_id), method, body.get("payment_account_id"))
    return {"method": method, "payment_account_id": acct["id"] if acct else None, "payment_account_label": acct["label"] if acct else None,
            "reference": hosp._text(body.get("reference"), "reference", 200)}


def receive(db, org_id: str, user_id: Optional[str], reservation_id: Any, body: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    if r.get("status") not in ("held", "confirmed", "checked_in"):
        raise hosp.HospError("INVALID_STATE", "This stay is over, so no deposit can be taken.", 409)
    due = due_for(rules(db, org_id, r["property_id"]), r)
    if not due:
        raise hosp.HospError("INVALID_STATE", "No caution deposit is asked for on this booking.", 409)
    if any(x.get("status") != "settled" for x in _rows_for(db, org_id, r["id"])):
        raise hosp.HospError("INVALID_STATE", "The caution deposit is already paid.", 409)
    way = payment_in(db, org_id, r["property_id"], body)
    row = {"id": str(uuid.uuid4()), "org_id": org_id, "property_id": str(r["property_id"]), "reservation_id": str(r["id"]),
           "status": "held", "check_status": "none", "received_kobo": due, "damage": [], "damage_kobo": 0, "damage_used_kobo": 0,
           "bill_kobo": 0, "returned_kobo": 0, "received_by": user_id, "received_at": rs._now(), **way}
    try:
        db.table(TABLE).insert(row).execute()
    except Exception as exc:
        logger.error("caution deposit not saved: %s", exc)
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save the deposit. Please try again.", 503)
    rs._event(db, org_id, r["id"], "caution_taken", user_id, {"amount_kobo": due, "method": way["method"]})
    return state(db, org_id, r["id"])


def gate_check_in(db, org_id: str, r: dict) -> None:
    due = due_for(rules(db, org_id, r["property_id"]), r)
    if due and not any(x.get("status") == "held" for x in _rows_for(db, org_id, r["id"])):
        raise hosp.HospError("CAUTION_DUE", f"Take the {_money(due)} caution deposit before checking this guest in.", 409)


# ---------------------------------------------------------------- the room check
def _need_held(db, org_id: str, reservation_id: Any) -> tuple:
    r = rs._reservation(db, org_id, reservation_id)
    row = held(db, org_id, r["id"])
    if r.get("status") != "checked_in" or not row:
        raise hosp.HospError("INVALID_STATE", "There is no caution deposit to check the room for.", 409)
    return r, row


def ask_check(db, org_id: str, user_id: Optional[str], reservation_id: Any) -> dict:
    r, row = _need_held(db, org_id, reservation_id)
    if row.get("check_status") == "none":
        _patch(db, org_id, row, {"check_status": "asked", "asked_by": user_id, "asked_at": rs._now()})
        rs._event(db, org_id, r["id"], "room_check_asked", user_id, {})
    return state(db, org_id, r["id"])


def _items(items: Any, allow_zero: bool = False) -> list:
    if not isinstance(items, list) or len(items) > 30:
        raise rs._bad("List what is damaged.", "items")
    out = []
    for x in items:
        name = hosp._text((x or {}).get("item"), "item", 120, required=True)
        out.append({"item": name, "amount_kobo": hosp._int((x or {}).get("amount_kobo") or 0, "amount_kobo", 0 if allow_zero else 1, MAX_KOBO)})
    return out


def _tell_managers(db, org_id: str, r: dict, title: str, body: str, kind: str) -> None:
    try:
        from app.services import demo_service as ds
        mgr = ds._get_manager_id(db, org_id)
        if not mgr:
            return
        db.table("notifications").insert({"id": str(uuid.uuid4()), "org_id": org_id, "user_id": mgr, "type": kind, "title": title,
                                          "body": body, "resource_type": "reservation", "resource_id": str(r["id"]),
                                          "is_read": False, "created_at": rs._now()}).execute()
        try:
            from app.routers.push_notifications import send_push_notification
            send_push_notification(db=db, user_id=mgr, title=title, body=body)
        except Exception:
            logger.warning("caution push failed", exc_info=True)
    except Exception:
        logger.warning("could not tell a manager about res=%s", r.get("id"), exc_info=True)


def answer(db, org_id: str, user_id: Optional[str], reservation_id: Any, items: Any) -> dict:
    """What the person who looked at the room found. No items means no damage."""
    r, row = _need_held(db, org_id, reservation_id)
    if row.get("check_status") == "approved":
        raise hosp.HospError("INVALID_STATE", "A manager has already decided on this room.", 409)
    found = _items(items or [])
    _patch(db, org_id, row, {"check_status": "damage" if found else "clean", "checked_by": user_id, "checked_at": rs._now(),
                             "damage": found, "damage_kobo": sum(x["amount_kobo"] for x in found)})
    rs._event(db, org_id, r["id"], "room_checked", user_id, {"damage": found})
    if found:
        total = sum(x["amount_kobo"] for x in found)
        _tell_managers(db, org_id, r, f"Approve damage charge: {r.get('guest_name') or 'a guest'}",
                       f"{_money(total)} of damage was reported. Approve it so the guest can check out.", "hotel_damage_approval")
    return state(db, org_id, r["id"])


def from_deposit(db, org_id: str, user_id: Optional[str], r: dict, row: dict, kobo: int, why: str) -> None:
    """Money moving from the deposit to the hotel: the moment it becomes a sale."""
    from app.services import invoice_payment_service as pay
    unit = rs._rows(db.table("units").select("number").eq("org_id", org_id).eq("id", r["unit_id"]).limit(1).execute())
    desc = f"From caution deposit: {why}, room {unit[0]['number'] if unit else ''}"
    receipt = pay._insert_receipt(db, org_id, {
        "invoice_id": None, "lead_id": None, "customer_id": None, "customer_name": r.get("guest_name"),
        "amount": kobo / 100, "currency": "NGN", "method": row["method"], "reference": MARK,
        "description": desc[:500], "paid_at": rs._now(), "recorded_by": user_id, "owner_id": user_id, "reservation_id": r["id"],
        "payment_account_id": row.get("payment_account_id"), "payment_account_label": row.get("payment_account_label"),
    })
    try:
        from app.services import invoice_sales_service as sales
        sales.sync_receipt(db, org_id, {**receipt, "_contact": {"customer_phone": r.get("guest_phone"), "customer_email": r.get("guest_email")}})
    except Exception:
        logger.warning("sales record not updated for a caution receipt", exc_info=True)


def approve(db, org_id: str, manager_id: Optional[str], reservation_id: Any, items: Any) -> dict:
    """The manager settles what the damage costs. It goes on the bill and is paid from the deposit as far as that reaches."""
    r, row = _need_held(db, org_id, reservation_id)
    if row.get("check_status") != "damage":
        raise hosp.HospError("INVALID_STATE", "There is no damage waiting for approval.", 409)
    agreed = _items(items or [], allow_zero=True)
    total = sum(x["amount_kobo"] for x in agreed)
    used = min(total, left_of(row))
    # marked first, so a second press can never charge twice
    _patch(db, org_id, row, {"check_status": "approved", "approved_by": manager_id, "approved_at": rs._now(),
                             "damage": agreed, "damage_kobo": total, "damage_used_kobo": used})
    if total:
        names = ", ".join(x["item"] for x in agreed if x["amount_kobo"])
        db.table("folio_entries").insert({"org_id": org_id, "reservation_id": r["id"], "kind": "extra", "amount_kobo": total,
                                          "description": f"Damage: {names}"[:200], "created_by": manager_id, "created_at": rs._now()}).execute()
    if used:
        from_deposit(db, org_id, manager_id, r, row, used, "damage")
    rs._event(db, org_id, r["id"], "damage_approved", manager_id, {"amount_kobo": total, "from_deposit_kobo": used})
    return state(db, org_id, r["id"])


def checks(db, org_id: str, property_id: Any) -> list:
    """Rooms waiting to be looked at, and reports waiting for a manager."""
    prop = rs._property(db, org_id, property_id)
    try:
        rows = rs._rows(db.table(TABLE).select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("status", "held")
                        .in_("check_status", ["asked", "damage"]).execute())
    except Exception:
        logger.warning("room checks could not be read", exc_info=True)
        return []
    if not rows:
        return []
    stays = {str(x["id"]): x for x in rs._rows(db.table("reservations").select("id, guest_name, unit_id, status")
                                               .eq("org_id", org_id).in_("id", [x["reservation_id"] for x in rows]).execute())}
    units = {str(u["id"]): u.get("number") for u in rs._all_units(db, org_id, prop["id"])}
    out = [{"reservation_id": x["reservation_id"], "guest_name": s.get("guest_name"), "room": units.get(str(s.get("unit_id"))),
            "check_status": x["check_status"], "damage": x.get("damage") or [], "asked_at": x.get("asked_at")}
           for x in rows if (s := stays.get(str(x["reservation_id"]))) and s.get("status") == "checked_in"]
    return sorted(out, key=lambda x: str(x["asked_at"]))


# ---------------------------------------------------------------- check-out
def plan_check_out(db, org_id: str, r: dict, owed_kobo: int, body: Any) -> Optional[dict]:
    """Called before anything is written. Says what the deposit will do, or why the guest can't leave yet."""
    row = held(db, org_id, r["id"])
    if not row:
        return None
    if row.get("check_status") not in ("clean", "approved"):
        msg = ("A manager must approve the damage charge first." if row.get("check_status") == "damage"
               else "The room must be checked before this guest checks out. Ask for a room check.")
        raise hosp.HospError("ROOM_CHECK_NEEDED", msg, 409)
    body = body or {}
    left = left_of(row)
    to_bill = min(left, max(0, owed_kobo)) if body.get("use_for_bill") else 0
    back = left - to_bill
    way, details = None, None
    if back > 0:
        way = body.get("return_method")
        if way not in ("cash", "refund"):
            raise hosp.HospError("CAUTION_CHOICE", f"Say how the {_money(back)} caution deposit goes back to the guest.", 409, "return_method")
        if way == "refund":
            from app.services import refund_request_service as refunds
            details = refunds.clean(body.get("refund"))
    return {"row": row, "to_bill": to_bill, "back": back, "way": way, "details": details}


def settle(db, org_id: str, user_id: Optional[str], r: dict, plan: dict) -> None:
    row, to_bill, back = plan["row"], plan["to_bill"], plan["back"]
    patch = {"status": "settled"}
    if to_bill:
        patch.update({"bill_kobo": int(row.get("bill_kobo") or 0) + to_bill, "bill_at": rs._now()})
    if back and plan["way"] == "cash":
        patch.update({"returned_kobo": back, "returned_method": "cash", "returned_by": user_id, "returned_at": rs._now()})
    elif back:
        d = plan["details"]
        patch.update({"status": "to_return", "bank_name": d["bank_name"], "account_number": d["account_number"], "account_name": d["account_name"]})
    _patch(db, org_id, row, patch)
    if to_bill:
        from_deposit(db, org_id, user_id, r, row, to_bill, "unpaid bill")
    rs._event(db, org_id, r["id"], "caution_settled", user_id, {"to_bill_kobo": to_bill, "back_kobo": back, "way": plan["way"]})
    if back and plan["way"] == "refund":
        _tell_managers(db, org_id, r, f"Return {_money(back)} to {r.get('guest_name') or 'a guest'}",
                       "A caution deposit is waiting to be sent back. Open Refunds.", "hotel_refund_request")


def on_undo_check_out(db, org_id: str, r: dict) -> Optional[str]:
    """A guest put back after a check-out made by mistake. Money not yet sent goes back to being held."""
    rows = _rows_for(db, org_id, r["id"])
    if not rows:
        return None
    last = rows[-1]
    if last.get("status") == "to_return" or (last.get("status") == "settled" and left_of(last) > 0):
        _patch(db, org_id, last, {"status": "held"})
        return None
    return "The caution deposit was already settled. Take it again from the booking if it is needed."


# ---------------------------------------------------------------- money to give back (Refunds screen)
def returns(db, org_id: str, property_id: Any) -> dict:
    prop = rs._property(db, org_id, property_id)
    try:
        rows = rs._rows(db.table(TABLE).select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                        .in_("status", ["held", "to_return"]).execute())
    except Exception:
        logger.warning("caution deposits could not be read", exc_info=True)
        return {"to_return": [], "held_kobo": 0, "held_count": 0}
    stays = {str(x["id"]): x for x in rs._rows(db.table("reservations").select("id, guest_name, guest_phone, unit_id, status")
                                               .eq("org_id", org_id).in_("id", [x["reservation_id"] for x in rows]).execute())} if rows else {}
    units = {str(u["id"]): u.get("number") for u in rs._all_units(db, org_id, prop["id"])} if rows else {}
    owed, keeping = [], []
    for x in rows:
        s = stays.get(str(x["reservation_id"])) or {}
        if x["status"] == "held" and s.get("status") not in ("cancelled", "no_show", "checked_out"):
            keeping.append(left_of(x))
            continue
        owed.append({"reservation_id": x["reservation_id"], "guest_name": s.get("guest_name"), "guest_phone": s.get("guest_phone"),
                     "room": units.get(str(s.get("unit_id"))), "status": s.get("status"), "amount_kobo": left_of(x),
                     "bank_name": x.get("bank_name"), "account_number": x.get("account_number"), "account_name": x.get("account_name")})
    return {"to_return": owed, "held_kobo": sum(keeping), "held_count": len(keeping)}


def mark_returned(db, org_id: str, manager_id: Optional[str], reservation_id: Any, body: Any) -> dict:
    body = body or {}
    r = rs._reservation(db, org_id, reservation_id)
    rows = [x for x in _rows_for(db, org_id, r["id"]) if x.get("status") != "settled"]
    if not rows or (rows[0]["status"] == "held" and r.get("status") not in ("cancelled", "no_show", "checked_out")):
        raise hosp.HospError("INVALID_STATE", "No caution deposit is waiting to go back. It may already be recorded.", 409)
    row = rows[0]
    amount = left_of(row)
    if body.get("amount_kobo") != amount:
        raise hosp.HospError("AMOUNT_CHANGED", f"The amount to return is now {_money(amount)}. Check it and try again.", 409)
    if body.get("method") not in ("cash", "bank_transfer"):
        raise rs._bad("Choose how the money was sent.", "method")
    _patch(db, org_id, row, {"status": "settled", "returned_kobo": int(row.get("returned_kobo") or 0) + amount,
                             "returned_method": body["method"], "returned_by": manager_id, "returned_at": rs._now()})
    rs._event(db, org_id, r["id"], "caution_returned", manager_id, {"amount_kobo": amount, "method": body["method"]})
    return {"reservation_id": r["id"], "amount_kobo": amount}


# ---------------------------------------------------------------- cash and end of day
def movements(db, org_id: str, start: str, end: str, property_id: Any = None) -> list:
    """Every deposit movement in a period: {kind: received|used|returned, method, kobo, by}."""
    found: dict = {}
    try:
        for col in ("received_at", "approved_at", "bill_at", "returned_at"):
            q = db.table(TABLE).select("*").eq("org_id", org_id).gte(col, start).lt(col, end)
            if property_id:
                q = q.eq("property_id", str(property_id))
            for x in rs._rows(q.execute()):
                if col == "received_at" and x.get("opening"):   # HOTEL-OPENING-1: not taken into today's drawer
                    continue
                found[(col, str(x["id"]))] = x
    except Exception:
        logger.warning("caution movements could not be read", exc_info=True)
        return []
    out = []
    for (col, _id), x in found.items():
        kind, method, kobo, by = {
            "received_at": ("received", x.get("method"), x.get("received_kobo"), x.get("received_by")),
            "approved_at": ("used", x.get("method"), x.get("damage_used_kobo"), x.get("approved_by")),
            "bill_at": ("used", x.get("method"), x.get("bill_kobo"), None),
            "returned_at": ("returned", x.get("returned_method"), x.get("returned_kobo"), x.get("returned_by")),
        }[col]
        if int(kobo or 0) > 0:
            out.append({"kind": kind, "method": method or "other", "kobo": int(kobo), "by": by})
    return out
