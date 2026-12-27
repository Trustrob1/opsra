"""
app/services/folio_service.py
-----------------------------
HOSP-2b - the guest's bill and payments for one booking.

  Bill     room nights (the price frozen on the booking: reservations.total_kobo) + extras (food, laundry, ...)
           - discounts. Extras, discounts and refunds are rows in folio_entries (kobo). Nothing is deleted: a wrong
           entry is voided with a reason (manager).
  Payments are ordinary Opsra receipts (receipts.reservation_id links them to the booking), so they show in Receipts,
           the Sales Record and Day close like any other money. Receipt amounts are naira; the hotel works in kobo.
  Balance  charges - (paid - refunded). Negative means the guest has overpaid and is owed money.
  Advance  (LEDGER-1) money paid ahead of spending. It is a payment that may be more than the balance. The bill then
           reads: used (nights slept + extras - discounts), set aside (nights still to come), left (net paid - used) and
           free (net paid - all charges). After check-out, cancellation or no-show, money the hotel still holds is
           "held" until it is refunded, or (cancelled / no-show only) kept with a manager's reason.
  Rules    No payments or new charges on a cancelled or no-show booking. A payment cannot be more than the balance
           unless it is an advance, which only a booking that has not ended can take.
           A discount cannot be more than the bill. A refund cannot be more than what the guest has paid net.
           Voiding a payment or entry and refunds are manager-only (the router checks), and each is written to the
           booking's history.

HOSP-2b does not send WhatsApp itself: confirmation_text() builds the message and a wa.me link for the front desk to open.
"""
from __future__ import annotations

import logging
import re
from datetime import date
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import invoice_payment_service as pay
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

PAY_METHODS = ("cash", "pos", "bank_transfer", "ussd", "other")
BILLABLE = ("confirmed", "held", "checked_in", "checked_out")
MAX_KOBO = 1_000_000_000_000_000   # no practical limit: only a guard against overflowing the database
ENTRY_COLS = "id, kind, description, amount_kobo, method, payment_account_label, created_by, created_at, voided_at, void_reason, is_comp"


def _kobo(v: Any, field: str) -> int:
    return hosp._int(v, field, 1, MAX_KOBO)


def _entries(db, org_id: str, reservation_id: str) -> list:
    rows = rs._rows(db.table("folio_entries").select(ENTRY_COLS).eq("org_id", org_id)
                    .eq("reservation_id", str(reservation_id)).order("created_at").execute())
    rows.sort(key=lambda e: str(e.get("created_at")))
    return rows


def _receipts(db, org_id: str, reservation_id: str) -> list:
    rows = rs._rows(db.table("receipts").select(pay.RECEIPT_LIST_COLS + ", public_token, payment_account_label").eq("org_id", org_id)
                    .eq("reservation_id", str(reservation_id)).order("paid_at").execute())
    rows.sort(key=lambda r: str(r.get("paid_at")))
    return rows


def _naira_to_kobo(v: Any) -> int:
    return int(round(float(v or 0) * 100))


def _money(kobo: int) -> str:
    return f"N{kobo / 100:,.2f}".replace(".00", "")


AHEAD = ("held", "confirmed", "checked_in")       # a stay that has not ended: it can take an advance
ENDED = ("checked_out", "cancelled", "no_show")   # money still held on these has to go back (or be kept)


def in_opsra(r: dict) -> list:
    """HOTEL-OPENING-1: the nights that count in reports. Nights before the hotel started using Opsra are on the guest's bill only."""
    start = str((r.get("opening") or {}).get("from") or "")[:10]
    return [n for n in (r.get("nightly_rates") or []) if str(n.get("date"))[:10] >= start]


def _figures(r: dict, entries: list, receipts: list, today: Optional[date] = None) -> dict:
    """All the bill's numbers, worked out from the entries and receipts (no database)."""
    live = [e for e in entries if not e.get("voided_at")]
    room = int(r.get("total_kobo") or 0)
    extras = sum(int(e["amount_kobo"]) for e in live if e["kind"] == "extra")
    discounts = sum(int(e["amount_kobo"]) for e in live if e["kind"] == "discount")
    refunds = sum(int(e["amount_kobo"]) for e in live if e["kind"] == "refund")
    paid = sum(_naira_to_kobo(x.get("amount")) for x in receipts if not x.get("voided_at"))
    # HOTEL-OPENING-1: money paid before the hotel used Opsra pays the bill, but has no receipt, so it is never "money received"
    before = int((r.get("opening") or {}).get("paid_kobo") or 0)
    paid += before
    charges = room + extras - discounts
    net_paid = paid - refunds
    balance = charges - net_paid
    due = int(r.get("deposit_due_kobo") or 0)
    status = r.get("status")
    if status in ("cancelled", "no_show"):          # the nights were not used: only what was actually bought counts
        used, set_aside = max(0, extras - discounts), 0
    else:
        set_aside = 0
        if status in AHEAD:
            day = (today or rs.today_for({})).isoformat()
            inside = status == "checked_in"     # TONIGHT-1: once the guest is in, tonight counts as used
            ahead = sum(int(n.get("rate_kobo") or 0) for n in (r.get("nightly_rates") or [])
                        if (str(n.get("date"))[:10] > day if inside else str(n.get("date"))[:10] >= day))
            set_aside = max(0, min(ahead, charges))
            if r.get("kind") == "hours" and status != "checked_in":     # SHORT-STAY-1: nothing is used before the guest is in
                set_aside = max(0, charges)
        used = charges - set_aside
    held = max(0, net_paid - used) if status in ENDED else 0
    return {
        "used_kobo": used, "set_aside_kobo": set_aside, "left_kobo": net_paid - used,
        "free_kobo": net_paid - used - set_aside, "held_kobo": held, "kept_kobo": 0,
        "reservation_id": r["id"], "status": r.get("status"),
        "room_kobo": room, "extras_kobo": extras, "discounts_kobo": discounts, "charges_kobo": charges,
        "paid_kobo": paid, "opening_paid_kobo": before, "refunded_kobo": refunds, "net_paid_kobo": net_paid, "balance_kobo": balance,
        "deposit_due_kobo": due, "deposit_paid": due <= 0 or net_paid >= due,
        "deposit_outstanding_kobo": max(0, due - net_paid),
        "entries": entries, "payments": receipts,
    }


def _kept(events: list) -> int:
    return sum(int((e.get("detail") or {}).get("amount_kobo") or 0) for e in events)


def _view(db, org_id: str, r: dict) -> dict:
    f = _figures(r, _entries(db, org_id, r["id"]), _receipts(db, org_id, r["id"]))
    if f["held_kobo"] > 0 and r.get("status") in ("cancelled", "no_show"):
        kept = _kept(rs._rows(db.table("reservation_events").select("detail").eq("org_id", org_id)
                              .eq("reservation_id", str(r["id"])).eq("kind", "money_kept").execute()))
        f["kept_kobo"] = min(kept, f["held_kobo"])
        f["held_kobo"] -= f["kept_kobo"]
    return f


BATCH = 50           # bookings read together
PAGE_CAP = 1000      # the most rows the database hands back in one read


def _rows_by_stay(db, org_id: str, table: str, cols: str, ids: list) -> dict:
    """{reservation id: its rows} for a batch of bookings. If the batch fills a whole page some rows may be missing,
    so each booking in it is then read on its own."""
    def read(wanted):
        return rs._rows(db.table(table).select(cols).eq("org_id", org_id).in_("reservation_id", wanted).execute())
    rows = read(ids)
    if len(rows) >= PAGE_CAP and len(ids) > 1:
        rows = [row for one in ids for row in read([one])]
    out: dict = {}
    for row in rows:
        out.setdefault(str(row.get("reservation_id")), []).append(row)
    return out


def views(db, org_id: str, reservations: list) -> dict:
    """TODAY-3: the bill figures of many bookings, keyed by reservation id, read in batches (not two reads per booking).
    A booking whose bill cannot be read is left out. Same numbers as get_folio."""
    out: dict = {}
    for i in range(0, len(reservations), BATCH):
        part = reservations[i:i + BATCH]
        ids = [str(r["id"]) for r in part]
        try:
            entries = _rows_by_stay(db, org_id, "folio_entries", ENTRY_COLS + ", reservation_id", ids)
            receipts = _rows_by_stay(db, org_id, "receipts", pay.RECEIPT_LIST_COLS + ", public_token, payment_account_label, reservation_id", ids)
        except Exception:
            logger.warning("bills for a batch of bookings could not be read", exc_info=True)
            continue
        for r in part:
            rid = str(r["id"])
            try:
                es = sorted(entries.get(rid, []), key=lambda e: str(e.get("created_at")))
                rc = sorted(receipts.get(rid, []), key=lambda x: str(x.get("paid_at")))
                out[rid] = _figures(r, es, rc)
            except Exception:
                logger.warning("a booking's bill could not be worked out", exc_info=True)
    return out


def get_folio(db, org_id: str, reservation_id: Any) -> dict:
    from app.services import long_stay_service as longs          # lazy: it imports this module
    held_open = rs._reservation(db, org_id, reservation_id)
    if held_open.get("open_ended"):                              # LONG-STAY-1: today's night is on the bill
        longs.roll(db, org_id, held_open)
    r = rs._reservation(db, org_id, reservation_id)
    return _view(db, org_id, r)


def _need_open(r: dict, what: str) -> None:
    if r.get("status") not in BILLABLE:
        raise hosp.HospError("INVALID_STATE", f"{what} is not possible on a booking that is {str(r.get('status')).replace('_', ' ')}.", 409)


# ---------------------------------------------------------------- bank accounts and POS terminals (per property)

ACCOUNT_KINDS = ("bank", "pos")
MAX_ACCOUNTS = 20
_ACCT_NO = re.compile(r"^\d{6,20}$")
ACCOUNT_COLS = "id, property_id, kind, label, bank_name, account_name, account_number, active, created_at"


def list_accounts(db, org_id: str, property_id: Any, active_only: bool = False) -> list:
    rs._property(db, org_id, property_id)
    rows = rs._rows(db.table("payment_accounts").select(ACCOUNT_COLS).eq("org_id", org_id).eq("property_id", str(property_id)).execute())
    if active_only:
        rows = [a for a in rows if a.get("active")]
    rows.sort(key=lambda a: (a.get("kind") != "bank", str(a.get("label")).lower()))
    return rows


def _clean_account(body: dict, current: Optional[dict] = None) -> dict:
    cur = current or {}
    kind = body.get("kind", cur.get("kind"))
    if kind not in ACCOUNT_KINDS:
        raise rs._bad("Choose bank account or POS terminal.", "kind")
    if current and kind != cur.get("kind"):
        raise rs._bad("An account cannot change between bank and POS. Add a new one instead.", "kind")
    out = {"kind": kind}
    label = hosp._text(body.get("label", cur.get("label")), "label", 60)
    bank = hosp._text(body.get("bank_name", cur.get("bank_name")), "bank_name", 100)
    name = hosp._text(body.get("account_name", cur.get("account_name")), "account_name", 200)
    number = re.sub(r"\s+", "", str(body.get("account_number", cur.get("account_number")) or ""))
    if kind == "bank":
        if not bank:
            raise rs._bad("Enter the bank name.", "bank_name")
        if not _ACCT_NO.match(number):
            raise rs._bad("The account number must be 6 to 20 digits.", "account_number")
        out.update(bank_name=bank, account_name=name, account_number=number)
        out["label"] = label or f"{bank} {number[-4:]}"
    else:
        if not label:
            raise rs._bad("Give the terminal a name the cashier will recognise.", "label")
        if len(number) > 40:
            raise rs._bad("Keep the terminal ID to 40 characters or fewer.", "account_number")
        out.update(label=label, bank_name=bank, account_name=None, account_number=number or None)
    return out


def create_account(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    rs._property(db, org_id, property_id)
    if len(list_accounts(db, org_id, property_id)) >= MAX_ACCOUNTS:
        raise rs._bad(f"A property can have up to {MAX_ACCOUNTS} accounts and terminals.")
    row = {**_clean_account(body), "org_id": org_id, "property_id": str(property_id), "active": True,
           "created_at": rs._now(), "updated_at": rs._now()}
    out = rs._rows(db.table("payment_accounts").insert(row).execute())
    if not out:
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save that. Please try again.", 503)
    return out[0]


def update_account(db, org_id: str, user_id: Optional[str], account_id: Any, body: dict) -> dict:
    rows = rs._rows(db.table("payment_accounts").select("*").eq("org_id", org_id).eq("id", str(account_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Account")
    cur = rows[0]
    patch = _clean_account(body, cur)
    if "active" in body:
        if not isinstance(body["active"], bool):
            raise rs._bad("Choose on or off.", "active")
        patch["active"] = body["active"]
    patch["updated_at"] = rs._now()
    db.table("payment_accounts").update(patch).eq("org_id", org_id).eq("id", cur["id"]).execute()
    return {**cur, **patch}


def _pick_account(db, org_id: str, property_id: str, method: str, account_id: Any) -> Optional[dict]:
    """Bank transfer needs one of the property's bank accounts and POS one of its terminals - but only when the
    property has set some up, so a hotel that has not set them up yet can still take money. Cash, USSD and other
    never take one."""
    want = {"bank_transfer": "bank", "pos": "pos"}.get(method)
    if not want:
        if account_id:
            raise rs._bad("An account or terminal only applies to bank transfers and POS.", "payment_account_id")
        return None
    options = [a for a in list_accounts(db, org_id, property_id, active_only=True) if a["kind"] == want]
    if account_id:
        hit = next((a for a in options if a["id"] == str(account_id)), None)
        if not hit:
            raise rs._bad("Choose one of this property's " + ("bank accounts." if want == "bank" else "POS terminals."), "payment_account_id")
        return hit
    if options:
        raise rs._bad("Choose which bank account the money went to." if want == "bank" else "Choose which POS terminal was used.",
                      "payment_account_id")
    return None


# ---------------------------------------------------------------- extras and discounts

def add_entry(db, org_id: str, user_id: Optional[str], reservation_id: Any, kind: Any, description: Any, amount_kobo: Any,
              enforce_limit: bool = False, is_manager: bool = True) -> dict:
    """enforce_limit is set by the staff route: front desk may give a discount up to the percentage the manager set (of the
    room price, all discounts on the booking together); a bigger one must be asked for (booking_flow_service)."""
    if kind not in ("extra", "discount"):
        raise rs._bad("Choose extra or discount.", "kind")
    r = rs._reservation(db, org_id, reservation_id)
    _need_open(r, "Adding to the bill")
    desc = hosp._text(description, "description", 200, required=False)
    if not desc:
        raise rs._bad("Say what this is for.", "description")
    amt = _kobo(amount_kobo, "amount")
    if kind == "discount":
        f = _view(db, org_id, r)
        if amt > f["charges_kobo"]:
            raise rs._bad("A discount cannot be more than the bill.", "amount")
        if enforce_limit and not is_manager:
            from app.services import booking_flow_service as bf
            pct = bf.discount_limit_pct(db, org_id, r["property_id"])
            room = int(r.get("total_kobo") or 0)
            room_cap = bf.allowed_discount_kobo(room, pct)
            given = f["discounts_kobo"] - sum(int(e["amount_kobo"]) for e in f["entries"] if e.get("is_comp") and not e.get("voided_at"))
            if given + amt > room_cap:                       # complimentary nights don't use up the front desk's discount limit
                left = max(0, room_cap - given)
                msg = (f"You can give up to {pct:g}% off the room without a manager ({_money(left)} left on this booking). Ask a manager to approve this one."
                       if pct > 0 else "Only a manager can give a discount here. Ask a manager to approve this one.")
                raise hosp.HospError("NEEDS_APPROVAL", msg, 422, "amount")
    row = {"org_id": org_id, "reservation_id": r["id"], "kind": kind, "description": desc, "amount_kobo": amt,
           "created_by": user_id, "created_at": rs._now()}
    res = db.table("folio_entries").insert(row).execute()
    out = rs._rows(res)
    if not out:
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save that. Please try again.", 503)
    rs._event(db, org_id, r["id"], "charge_added" if kind == "extra" else "discount_given", user_id,
              {"description": desc, "amount_kobo": amt})
    return {"entry": out[0], "folio": _view(db, org_id, r)}


def void_entry(db, org_id: str, user_id: Optional[str], entry_id: Any, reason: Any) -> dict:
    rows = rs._rows(db.table("folio_entries").select("*").eq("org_id", org_id).eq("id", str(entry_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Bill entry")
    e = rows[0]
    if e.get("voided_at"):
        raise hosp.HospError("INVALID_STATE", "This entry is already voided.", 409)
    if e["kind"] == "refund":
        raise hosp.HospError("INVALID_STATE", "A refund that has been paid out cannot be voided here.", 409)
    why = hosp._text(reason, "reason", 300)
    if not why or len(why) < 3:
        raise rs._bad("Say why this is being voided.", "reason")
    r = rs._reservation(db, org_id, e["reservation_id"])
    db.table("folio_entries").update({"voided_at": rs._now(), "voided_by": user_id, "void_reason": why}) \
        .eq("org_id", org_id).eq("id", e["id"]).execute()
    rs._event(db, org_id, r["id"], "entry_voided", user_id, {"kind": e["kind"], "description": e["description"], "amount_kobo": e["amount_kobo"], "reason": why})
    return _view(db, org_id, r)


# ---------------------------------------------------------------- payments

def record_payment(db, org_id: str, user_id: Optional[str], reservation_id: Any, amount_kobo: Any, method: Any,
                   reference: Any = None, note: Any = None, payment_account_id: Any = None, advance: bool = False) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    _need_open(r, "Taking a payment")
    if advance and r.get("status") not in AHEAD:
        raise hosp.HospError("INVALID_STATE", "This stay has ended, so it cannot take an advance.", 409)
    if method not in PAY_METHODS:
        raise rs._bad("Choose how the guest paid.", "method")
    amt = _kobo(amount_kobo, "amount")
    acct = _pick_account(db, org_id, r["property_id"], method, payment_account_id)
    f = _view(db, org_id, r)
    if r.get("open_ended") and r.get("status") in AHEAD and amt > max(0, f["balance_kobo"]):
        advance = True                                           # LONG-STAY-1: paying ahead is how a long stay is paid
    if not advance and amt > max(0, f["balance_kobo"]):
        left = max(0, f["balance_kobo"])
        raise rs._bad(f"That is more than the balance due ({_money(left)})." if left else "Nothing is owed on this booking.", "amount")
    unit = rs._rows(db.table("units").select("number").eq("org_id", org_id).eq("id", r["unit_id"]).limit(1).execute())
    room = unit[0]["number"] if unit else ""
    kind = "Advance" if advance else "Deposit" if r.get("status") in ("confirmed", "held") else "Payment"
    desc = hosp._text(note, "note", 200) or (f"{kind} for room {room}, {r['check_in']} to {r['check_out']}"
                                             + (f" via {acct['label']}" if acct else ""))
    receipt = pay._insert_receipt(db, org_id, {
        "invoice_id": None, "lead_id": None, "customer_id": None, "customer_name": r.get("guest_name"),
        "amount": amt / 100, "currency": "NGN", "method": method,
        "reference": (str(reference).strip()[:200] or None) if reference else None,
        "description": desc[:500], "paid_at": rs._now(), "recorded_by": user_id, "owner_id": user_id,
        "reservation_id": r["id"],
        "payment_account_id": acct["id"] if acct else None, "payment_account_label": acct["label"] if acct else None,
    })
    try:   # Sales Record (never raises on its own; guarded again here)
        from app.services import invoice_sales_service as sales
        sales.sync_receipt(db, org_id, {**receipt, "_contact": {"customer_phone": r.get("guest_phone"), "customer_email": r.get("guest_email")}})
    except Exception:
        logger.warning("hosp payment: sales record sync failed res=%s", r["id"], exc_info=True)
    rs._event(db, org_id, r["id"], "advance_taken" if advance else "payment_taken", user_id,
              {"amount_kobo": amt, "method": method, "receipt": receipt.get("number"), "account": acct["label"] if acct else None})
    return {"receipt": receipt, "folio": _view(db, org_id, r)}


def void_payment(db, org_id: str, user_id: Optional[str], receipt_id: Any, reason: Any) -> dict:
    rows = rs._rows(db.table("receipts").select("id, reservation_id").eq("org_id", org_id).eq("id", str(receipt_id)).limit(1).execute())
    if not rows or not rows[0].get("reservation_id"):
        raise hosp._missing("Payment")
    try:
        pay.void_receipt(db, org_id, user_id, str(receipt_id), reason or "")
    except Exception as exc:
        code = getattr(exc, "code", None)
        if code:   # InvoiceError: say it in the hotel's way
            raise hosp.HospError(code, getattr(exc, "message", str(exc)), getattr(exc, "status", 422), getattr(exc, "field", None))
        raise
    r = rs._reservation(db, org_id, rows[0]["reservation_id"])
    rs._event(db, org_id, r["id"], "payment_voided", user_id, {"reason": str(reason or "")[:300]})
    return _view(db, org_id, r)


# ---------------------------------------------------------------- refunds

def refund(db, org_id: str, user_id: Optional[str], reservation_id: Any, amount_kobo: Any, method: Any, reason: Any,
           payment_account_id: Any = None) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    if method not in PAY_METHODS:
        raise rs._bad("Choose how the money goes back.", "method")
    amt = _kobo(amount_kobo, "amount")
    acct = _pick_account(db, org_id, r["property_id"], method, payment_account_id)
    why = hosp._text(reason, "reason", 200)
    if not why or len(why) < 3:
        raise rs._bad("Say why this is being refunded.", "reason")
    f = _view(db, org_id, r)
    if amt > f["net_paid_kobo"]:
        raise rs._bad(f"The guest has paid {_money(max(0, f['net_paid_kobo']))} net, so you cannot refund more than that.", "amount")
    saved = rs._rows(db.table("folio_entries").insert({"org_id": org_id, "reservation_id": r["id"], "kind": "refund", "description": why,
                                      "amount_kobo": amt, "method": method, "created_by": user_id, "created_at": rs._now(),
                                      "payment_account_id": acct["id"] if acct else None,
                                      "payment_account_label": acct["label"] if acct else None}).execute())
    try:   # Sales Record: money given back is no longer a sale (never undoes the refund)
        from app.services import invoice_sales_service as sales
        if saved:
            sales.reverse_hotel_refund(db, org_id, r, saved[0], [x["id"] for x in f["payments"] if not x.get("voided_at")])
    except Exception:
        logger.warning("hosp refund: sales record reversal failed res=%s", r["id"], exc_info=True)
    rs._event(db, org_id, r["id"], "refund_paid", user_id, {"amount_kobo": amt, "method": method, "reason": why,
                                                            "account": acct["label"] if acct else None})
    return _view(db, org_id, r)


def keep_money(db, org_id: str, user_id: Optional[str], reservation_id: Any, reason: Any) -> dict:
    """A manager keeps what is held on a cancelled or no-show booking (the hotel's cancellation rule)."""
    r = rs._reservation(db, org_id, reservation_id)
    if r.get("status") not in ("cancelled", "no_show"):
        raise hosp.HospError("INVALID_STATE", "Money can only be kept on a cancelled or no-show booking.", 409)
    why = hosp._text(reason, "reason", 200)
    if not why or len(why) < 3:
        raise rs._bad("Say why the hotel is keeping this money.", "reason")
    held = _view(db, org_id, r)["held_kobo"]
    if held <= 0:
        raise hosp.HospError("INVALID_STATE", "No money is held on this booking.", 409)
    rs._event(db, org_id, r["id"], "money_kept", user_id, {"amount_kobo": held, "reason": why})
    return _view(db, org_id, r)


def _chunks(items: list, size: int = 100):
    for i in range(0, len(items), size):
        yield items[i:i + size]


def money_to_return(db, org_id: str, property_id: Any) -> list:
    """Ended bookings of one property where the hotel still holds the guest's money. Read in batches, not one by one."""
    paid_ids = sorted({str(x["reservation_id"]) for x in rs._rows(
        db.table("receipts").select("reservation_id").eq("org_id", org_id)
        .gt("reservation_id", "00000000-0000-0000-0000-000000000000").execute()) if x.get("reservation_id")})
    try:    # HOTEL-OPENING-1: a guest who paid before Opsra has no receipt but may still be owed money
        early = rs._rows(db.table("reservations").select("id, opening").eq("org_id", org_id).eq("property_id", str(property_id))
                         .gte("opening->>from", "2000-01-01").execute())
        paid_ids = sorted(set(paid_ids) | {str(x["id"]) for x in early if (x.get("opening") or {}).get("paid_kobo")})
    except Exception:
        logger.warning("opening balances could not be read", exc_info=True)
    res: list = []
    for part in _chunks(paid_ids):
        res += rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(property_id))
                        .in_("status", list(ENDED)).in_("id", part).execute())
    if not res:
        return []
    entries: dict = {}
    receipts: dict = {}
    kept: dict = {}
    for part in _chunks([str(r["id"]) for r in res]):
        for e in rs._rows(db.table("folio_entries").select("reservation_id, kind, amount_kobo, voided_at").eq("org_id", org_id).in_("reservation_id", part).execute()):
            entries.setdefault(str(e["reservation_id"]), []).append(e)
        for x in rs._rows(db.table("receipts").select("reservation_id, amount, voided_at").eq("org_id", org_id).in_("reservation_id", part).execute()):
            receipts.setdefault(str(x["reservation_id"]), []).append(x)
        for ev in rs._rows(db.table("reservation_events").select("reservation_id, detail").eq("org_id", org_id).eq("kind", "money_kept").in_("reservation_id", part).execute()):
            kept.setdefault(str(ev["reservation_id"]), []).append(ev)
    out = []
    for r in res:
        k = str(r["id"])
        held = _figures(r, entries.get(k, []), receipts.get(k, []))["held_kobo"]
        if r.get("status") != "checked_out":
            held -= _kept(kept.get(k, []))
        if held > 0:
            out.append({"reservation_id": r["id"], "guest_name": r.get("guest_name"), "unit_id": r.get("unit_id"), "status": r.get("status"),
                        "held_kobo": held, "ended": r.get("checked_out_at") or r.get("cancelled_at") or r.get("updated_at")})
    return sorted(out, key=lambda x: str(x["ended"]), reverse=True)


# ---------------------------------------------------------------- confirmation message

def _digits(phone: Any) -> Optional[str]:
    d = re.sub(r"\D", "", str(phone or ""))
    if not d:
        return None
    if d.startswith("00"):
        d = d[2:]
    if d.startswith("0") and len(d) == 11:       # Nigerian local number
        d = "234" + d[1:]
    return d if 8 <= len(d) <= 15 else None


def _nice(iso: str) -> str:
    try:
        return date.fromisoformat(str(iso)[:10]).strftime("%a %d %b %Y")
    except Exception:
        return str(iso)


def confirmation_text(db, org_id: str, reservation_id: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    prop = rs._property(db, org_id, r["property_id"])
    settings = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    types = {t["id"]: t["name"] for t in hosp.list_unit_types(db, org_id, r["property_id"])}
    f = _view(db, org_id, r)
    if r.get("kind") == "hours":                                  # SHORT-STAY-1
        from app.services import short_stay_rules as short_rules
        tz = short_rules.zone(prop)
        a, b = (short_rules.moment(r[k]).astimezone(tz) for k in ("start_at", "end_at"))
        when = [f"Date: {_nice(r['check_in'])}", f"Time: {a.strftime('%H:%M')} to {b.strftime('%H:%M')}"]
    else:
        when = [f"Check-in: {_nice(r['check_in'])} from {settings.get('check_in_time')}",
                f"Check-out: {_nice(r['check_out'])} by {settings.get('check_out_time')}", f"Nights: {r.get('nights')}"]
    lines = [f"Hello {r.get('guest_name')}, your booking at {prop.get('name')} is confirmed.", "",
             f"Room type: {types.get(r.get('unit_type_id'), 'Room')}",
             *([f"Room number: {rno}"] if (rno := rs.unit_number(db, org_id, r)) else []),
             *when, f"Total: {_money(f['charges_kobo'])}"]
    if f["paid_kobo"] - f["refunded_kobo"] > 0:
        lines.append(f"Paid so far: {_money(f['net_paid_kobo'])}")
    if f["balance_kobo"] > 0:
        lines.append(f"Balance: {_money(f['balance_kobo'])}")
    if f["deposit_outstanding_kobo"] > 0:
        lines.append(f"Deposit still due: {_money(f['deposit_outstanding_kobo'])}")
    lines += ["", "We look forward to hosting you."]
    text = "\n".join(lines)
    d = _digits(r.get("guest_phone"))
    return {"text": text, "phone": d, "wa_link": (f"https://wa.me/{d}" if d else None)}
