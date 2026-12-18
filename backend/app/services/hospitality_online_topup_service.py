"""ONLINE-TOPUP-1: a guest adds spending money to their stay from their booking page (card or bank transfer).

The money goes onto the stay as an advance (folio_service.record_payment advance=True), the same as one taken at the desk, so it is spent on
services and the unused part is returned or taken off the bill at check-out. A top-up never confirms, holds or releases a room.
There is no fixed limit: the hotel sets the smallest amount, and may set a largest one (empty = no limit)."""
import logging
import uuid
from datetime import timedelta
from typing import Any, Optional

from app.services import hospitality_online_service as o
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from app.services import folio_service as folio

logger = logging.getLogger(__name__)

PENDING_MAX = 3            # waiting top-ups per stay, so nobody floods the desk
CARD_MINUTES = 24 * 60
TRANSFER_DAYS = 30         # "there is no deadline": a transfer is looked for for a month before it lapses


def _context(db, token: str) -> tuple:
    r, org_id = o._by_token(db, token)
    st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, r["property_id"])}
    return r, org_id, st


def add_money(db, token: str, body: dict) -> dict:
    r, org_id, st = _context(db, token)
    return add_money_for(db, r, org_id, st, f"{o.public_base()}/stay/manage/{token}?topup=1", body)


def add_money_for(db, r: dict, org_id: str, st: dict, return_url: str, body: dict, for_service: bool = False) -> dict:
    """Start a top-up for this stay. The booking page and the room page (ROOM-GATE-1) both come here.
    for_service (ROOM-REQ-1): the guest is paying up front for a room-page service. The hotel's top-up switch and its smallest and largest top-up do not apply."""
    if not for_service and not st.get("online_topup"):
        raise o._err(422, "TOPUP_OFF", "This property does not take spending money online. Please ask at reception.")
    if r.get("status") not in ("confirmed", "checked_in"):
        raise o._err(409, "NOT_OPEN", "Your booking is not paid yet, or the stay has ended, so money cannot be added.")
    prop = rs._property(db, org_id, r["property_id"])
    blk = o._topup_block(db, org_id, r, st, folio._view(db, org_id, r))
    try:
        amount = int(round(float(body.get("amount_kobo"))))
    except (TypeError, ValueError):
        raise hosp._bad("Enter how much you want to add.", "amount_kobo")
    if amount < (100 if for_service else blk["min_kobo"]):
        raise hosp._bad(f"The smallest amount is {folio._money(100 if for_service else blk['min_kobo'])}.", "amount_kobo")
    if not for_service and blk["max_kobo"] and amount > blk["max_kobo"]:
        raise hosp._bad(f"The most you can add at once is {folio._money(blk['max_kobo'])}.", "amount_kobo")
    method = body.get("method") or "paystack"
    if method not in ("paystack", "bank_transfer"):
        raise hosp._bad("Choose how you want to pay.", "method")
    waiting = [p for p in o._topup_rows(db, org_id, r["id"]) if p.get("status") == "pending"]
    if len(waiting) >= PENDING_MAX:
        raise o._err(429, "TOO_MANY_TOPUPS", "You already have top-ups waiting. Please finish those first.")
    now = o._now()
    ref, pay_url, acct, expires = None, None, None, None
    if method == "bank_transfer":
        acct = o._bank_account(db, org_id, prop["id"], st) if st.get("online_bank_transfer") else None
        if not acct:
            raise o._err(422, "PAYMENT_UNAVAILABLE", "Bank transfer is not available right now. Please contact the property.")
        ref, expires = o._bank_code(db), now + timedelta(days=TRANSFER_DAYS)
    else:
        if not o._secret(db, org_id):
            raise o._err(422, "PAYMENT_UNAVAILABLE", "Online payment is not available right now. Please contact the property.")
        ref, expires = f"hotel_{uuid.uuid4().hex[:20]}", now + timedelta(minutes=CARD_MINUTES)
        pay_url = o._init_paystack(db, org_id, r, "topup", amount, ref, return_url)
    row = {"org_id": org_id, "property_id": str(r["property_id"]), "reservation_id": r["id"], "kind": "topup", "amount_kobo": amount, "status": "pending",
           "hold_expires_at": o._iso(expires), "created_at": rs._now(), "updated_at": rs._now(), "reference": ref, "pay_url": pay_url, "method": method}
    if acct:
        row["payment_account_id"] = str(acct["id"])
    db.table("hotel_online_payments").insert(row).execute()
    rs._event(db, org_id, r["id"], "online_topup_started", None, {"amount_kobo": amount, "method": method})
    out = {"reference": ref, "amount_kobo": amount, "method": method, "pay_url": pay_url}
    if acct:
        out["bank"] = o._bank_block(acct, ref, amount)
    return out


def claim_topup(db, token: str, reference: str, data: Optional[bytes] = None, mime: Optional[str] = None) -> dict:
    r, org_id, _ = _context(db, token)
    claim_for(db, r, org_id, reference, data, mime)
    return o.view(db, token)


def claim_for(db, r: dict, org_id: str, reference: str, data: Optional[bytes] = None, mime: Optional[str] = None) -> None:
    """The guest says they sent the transfer. The desk is told; nothing is released if it is never confirmed."""
    p = next((x for x in o._topup_rows(db, org_id, r["id"]) if x.get("reference") == str(reference or "")), None)
    if not p or p.get("method") != "bank_transfer":
        raise o._err(409, "NOT_BANK_TRANSFER", "That top-up is not waiting for a bank transfer.")
    if p["status"] != "pending":
        raise o._err(409, "NOT_PENDING", "That top-up is no longer waiting for payment.")
    proof = o._save_proof(db, org_id, r["id"], data, mime) if data else None
    first = not p.get("guest_paid_at")
    patch: dict = {"updated_at": rs._now()}
    if first:
        patch["guest_paid_at"] = o._iso(o._now())
    if proof:
        patch["proof_path"] = proof
    db.table("hotel_online_payments").update(patch).eq("id", p["id"]).execute()
    if proof:
        o._drop_proof(db, p.get("proof_path"))
    if first:
        rs._event(db, org_id, r["id"], "online_topup_claimed", None, {"amount_kobo": o._int(p["amount_kobo"]), "has_proof": bool(proof)})
        o._tell_manager(db, org_id, f"{r.get('guest_name')} says they sent {folio._money(o._int(p['amount_kobo']))} as spending money by transfer (code {p['reference']}). Check your bank, then confirm it.",
                        r["id"], "hotel_bank_transfer", "Top-up transfer to confirm")


def cancel_topup(db, token: str, reference: str) -> dict:
    r, org_id, _ = _context(db, token)
    cancel_for(db, r, org_id, reference)
    return o.view(db, token)


def cancel_for(db, r: dict, org_id: str, reference: str) -> None:
    """The guest changes their mind about a top-up that is still waiting."""
    p = next((x for x in o._topup_rows(db, org_id, r["id"]) if x.get("reference") == str(reference or "")), None)
    if not p or p["status"] != "pending" or p.get("guest_paid_at"):
        raise o._err(409, "NOT_PENDING", "That top-up cannot be cancelled. If you already sent the money, please tell reception.")
    db.table("hotel_online_payments").update({"status": "cancelled", "updated_at": rs._now()}).eq("id", p["id"]).eq("status", "pending").execute()
