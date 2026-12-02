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
  Rules    No payments or new charges on a cancelled or no-show booking. A payment cannot be more than the balance.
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
MAX_KOBO = 1_000_000_000          # N10,000,000 in one entry is a typing mistake
ENTRY_COLS = "id, kind, description, amount_kobo, method, created_by, created_at, voided_at, void_reason"


def _kobo(v: Any, field: str) -> int:
    return hosp._int(v, field, 1, MAX_KOBO)


def _entries(db, org_id: str, reservation_id: str) -> list:
    rows = rs._rows(db.table("folio_entries").select(ENTRY_COLS).eq("org_id", org_id)
                    .eq("reservation_id", str(reservation_id)).order("created_at").execute())
    rows.sort(key=lambda e: str(e.get("created_at")))
    return rows


def _receipts(db, org_id: str, reservation_id: str) -> list:
    rows = rs._rows(db.table("receipts").select(pay.RECEIPT_LIST_COLS + ", public_token").eq("org_id", org_id)
                    .eq("reservation_id", str(reservation_id)).order("paid_at").execute())
    rows.sort(key=lambda r: str(r.get("paid_at")))
    return rows


def _naira_to_kobo(v: Any) -> int:
    return int(round(float(v or 0) * 100))


def _money(kobo: int) -> str:
    return f"N{kobo / 100:,.2f}".replace(".00", "")


def _view(db, org_id: str, r: dict) -> dict:
    entries = _entries(db, org_id, r["id"])
    receipts = _receipts(db, org_id, r["id"])
    live = [e for e in entries if not e.get("voided_at")]
    room = int(r.get("total_kobo") or 0)
    extras = sum(int(e["amount_kobo"]) for e in live if e["kind"] == "extra")
    discounts = sum(int(e["amount_kobo"]) for e in live if e["kind"] == "discount")
    refunds = sum(int(e["amount_kobo"]) for e in live if e["kind"] == "refund")
    paid = sum(_naira_to_kobo(x.get("amount")) for x in receipts if not x.get("voided_at"))
    charges = room + extras - discounts
    net_paid = paid - refunds
    balance = charges - net_paid
    due = int(r.get("deposit_due_kobo") or 0)
    return {
        "reservation_id": r["id"], "status": r.get("status"),
        "room_kobo": room, "extras_kobo": extras, "discounts_kobo": discounts, "charges_kobo": charges,
        "paid_kobo": paid, "refunded_kobo": refunds, "net_paid_kobo": net_paid, "balance_kobo": balance,
        "deposit_due_kobo": due, "deposit_paid": due <= 0 or net_paid >= due,
        "deposit_outstanding_kobo": max(0, due - net_paid),
        "entries": entries, "payments": receipts,
    }


def get_folio(db, org_id: str, reservation_id: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    return _view(db, org_id, r)


def _need_open(r: dict, what: str) -> None:
    if r.get("status") not in BILLABLE:
        raise hosp.HospError("INVALID_STATE", f"{what} is not possible on a booking that is {str(r.get('status')).replace('_', ' ')}.", 409)


# ---------------------------------------------------------------- extras and discounts

def add_entry(db, org_id: str, user_id: Optional[str], reservation_id: Any, kind: Any, description: Any, amount_kobo: Any) -> dict:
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
                   reference: Any = None, note: Any = None) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    _need_open(r, "Taking a payment")
    if method not in PAY_METHODS:
        raise rs._bad("Choose how the guest paid.", "method")
    amt = _kobo(amount_kobo, "amount")
    f = _view(db, org_id, r)
    if amt > max(0, f["balance_kobo"]):
        left = max(0, f["balance_kobo"])
        raise rs._bad(f"That is more than the balance due ({_money(left)})." if left else "Nothing is owed on this booking.", "amount")
    unit = rs._rows(db.table("units").select("number").eq("org_id", org_id).eq("id", r["unit_id"]).limit(1).execute())
    room = unit[0]["number"] if unit else ""
    kind = "Deposit" if r.get("status") in ("confirmed", "held") else "Payment"
    desc = hosp._text(note, "note", 200) or f"{kind} for room {room}, {r['check_in']} to {r['check_out']}"
    receipt = pay._insert_receipt(db, org_id, {
        "invoice_id": None, "lead_id": None, "customer_id": None, "customer_name": r.get("guest_name"),
        "amount": amt / 100, "currency": "NGN", "method": method,
        "reference": (str(reference).strip()[:200] or None) if reference else None,
        "description": desc[:500], "paid_at": rs._now(), "recorded_by": user_id, "owner_id": user_id,
        "reservation_id": r["id"],
    })
    try:   # Sales Record (never raises on its own; guarded again here)
        from app.services import invoice_sales_service as sales
        sales.sync_receipt(db, org_id, {**receipt, "_contact": {"customer_phone": r.get("guest_phone"), "customer_email": r.get("guest_email")}})
    except Exception:
        logger.warning("hosp payment: sales record sync failed res=%s", r["id"], exc_info=True)
    rs._event(db, org_id, r["id"], "payment_taken", user_id, {"amount_kobo": amt, "method": method, "receipt": receipt.get("number")})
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

def refund(db, org_id: str, user_id: Optional[str], reservation_id: Any, amount_kobo: Any, method: Any, reason: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    if method not in PAY_METHODS:
        raise rs._bad("Choose how the money goes back.", "method")
    amt = _kobo(amount_kobo, "amount")
    why = hosp._text(reason, "reason", 200)
    if not why or len(why) < 3:
        raise rs._bad("Say why this is being refunded.", "reason")
    f = _view(db, org_id, r)
    if amt > f["net_paid_kobo"]:
        raise rs._bad(f"The guest has paid {_money(max(0, f['net_paid_kobo']))} net, so you cannot refund more than that.", "amount")
    db.table("folio_entries").insert({"org_id": org_id, "reservation_id": r["id"], "kind": "refund", "description": why,
                                      "amount_kobo": amt, "method": method, "created_by": user_id, "created_at": rs._now()}).execute()
    rs._event(db, org_id, r["id"], "refund_paid", user_id, {"amount_kobo": amt, "method": method, "reason": why})
    return _view(db, org_id, r)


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
    lines = [f"Hello {r.get('guest_name')}, your booking at {prop.get('name')} is confirmed.", "",
             f"Room type: {types.get(r.get('unit_type_id'), 'Room')}",
             f"Check-in: {_nice(r['check_in'])} from {settings.get('check_in_time')}",
             f"Check-out: {_nice(r['check_out'])} by {settings.get('check_out_time')}",
             f"Nights: {r.get('nights')}", f"Total: {_money(f['charges_kobo'])}"]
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
