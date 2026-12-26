"""
REFUND-1: money the hotel owes guests.

What is owed always comes from the bill itself (folio "held" money on a finished booking), so this list can never
disagree with the bill. A refund request only adds how to pay it back: the guest's account, or cash at the desk,
and who asked. The front desk may ask; only a manager records that the money was sent.
"""
from __future__ import annotations

import logging
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hosp_statement_service as statements
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
TABLE = "hotel_refund_requests"
HISTORY = 100


def _names(db, org_id: str, ids) -> dict:
    wanted = sorted({str(i) for i in ids if i})
    if not wanted:
        return {}
    return {str(u["id"]): u.get("full_name") for u in
            rs._rows(db.table("users").select("id, full_name").eq("org_id", org_id).in_("id", wanted).execute())}


def clean(body: Any) -> dict:
    """The way back, checked before anything is changed."""
    body = body or {}
    method = body.get("method")
    if method not in ("transfer", "cash"):
        raise rs._bad("Choose bank transfer or cash.", "method")
    if method == "cash":
        return {"method": "cash", "bank_name": None, "account_number": None, "account_name": None}
    bank = hosp._text(body.get("bank_name"), "bank_name", 80, required=False)
    name = hosp._text(body.get("account_name"), "account_name", 120, required=False)
    number = re.sub(r"[\s-]", "", str(body.get("account_number") or ""))
    if not bank or len(bank) < 2:
        raise rs._bad("Enter the guest\u2019s bank.", "bank_name")
    if not re.fullmatch(r"\d{6,20}", number):
        raise rs._bad("Enter the account number, digits only.", "account_number")
    if not name or len(name) < 2:
        raise rs._bad("Enter the name on the account.", "account_name")
    return {"method": "transfer", "bank_name": bank, "account_number": number, "account_name": name}


def ready(db, org_id: str) -> None:
    """Called before a check-out that will save a request, so the guest is never checked out and the request lost."""
    try:
        db.table(TABLE).select("id").eq("org_id", org_id).limit(1).execute()
    except Exception as exc:
        logger.error("refund requests table cannot be read: %s", exc)
        raise hosp.HospError("REFUNDS_NOT_SET_UP", "Refund requests are not set up yet. Please tell the owner.", 503)


def _tell(db, org_id: str, r: dict, amount_kobo: int, method: str) -> None:
    """Tell the manager there is money to send. Never raises: the request is already saved."""
    try:
        from app.services import demo_service as ds
        mgr = ds._get_manager_id(db, org_id)
        if not mgr:
            return
        title = f"Send {folio._money(amount_kobo)} to {r.get('guest_name') or 'a guest'}"
        how = "in cash" if method == "cash" else "to their bank account"
        body = f"The hotel owes this guest {folio._money(amount_kobo)}, {how}. Open Refunds to send it."
        db.table("notifications").insert({
            "id": str(uuid.uuid4()), "org_id": org_id, "user_id": mgr, "type": "hotel_refund_request", "title": title,
            "body": body, "resource_type": "refund_request", "resource_id": str(r["id"]), "is_read": False, "created_at": rs._now(),
        }).execute()
        try:
            from app.routers.push_notifications import send_push_notification
            send_push_notification(db=db, user_id=mgr, title=title, body=body)
        except Exception:
            logger.warning("refund request push failed", exc_info=True)
    except Exception:
        logger.warning("could not notify a manager about a refund res=%s", r.get("id"), exc_info=True)


def _open_rows(db, org_id: str, property_id: str) -> dict:
    rows = rs._rows(db.table(TABLE).select("*").eq("org_id", org_id).eq("property_id", property_id).eq("status", "open").execute())
    return {str(x["reservation_id"]): x for x in rows}


def save(db, org_id: str, user_id: Optional[str], r: dict, amount_kobo: int, details: dict, tell: bool = True) -> dict:
    """One open request per booking: asking again replaces the account details."""
    row = {"org_id": org_id, "property_id": str(r["property_id"]), "reservation_id": str(r["id"]), "amount_kobo": int(amount_kobo),
           "status": "open", "requested_by": user_id, "requested_at": rs._now(), **details}
    old = rs._rows(db.table(TABLE).select("id").eq("org_id", org_id).eq("reservation_id", str(r["id"])).eq("status", "open").execute())
    if old:
        db.table(TABLE).update(row).eq("org_id", org_id).eq("id", old[0]["id"]).execute()
    else:
        db.table(TABLE).insert(row).execute()
    rs._event(db, org_id, r["id"], "refund_asked", user_id, {"amount_kobo": int(amount_kobo), "method": details["method"]})
    if tell:
        _tell(db, org_id, r, int(amount_kobo), details["method"])
    return row


def add_details(db, org_id: str, user_id: Optional[str], reservation_id: Any, body: Any) -> dict:
    """For a guest who has already left or cancelled: take (or correct) their account details."""
    details = clean(body)
    r = rs._reservation(db, org_id, reservation_id)
    held = folio._view(db, org_id, r)["held_kobo"]
    if held <= 0 or r.get("status") not in folio.ENDED:
        raise hosp.HospError("INVALID_STATE", "Nothing is owed to this guest.", 409)
    ready(db, org_id)
    save(db, org_id, user_id, r, held, details)
    return {"reservation_id": r["id"], "amount_kobo": held}


def detail(db, org_id: str, reservation_id: Any, manager: bool) -> dict:
    """The amount, the guest's ledger and (for a manager) where to send it."""
    r = rs._reservation(db, org_id, reservation_id)
    s = statements.build(db, org_id, reservation_id)
    f = folio._view(db, org_id, r)
    amount = f["held_kobo"]
    long = {}
    if r.get("status") not in folio.ENDED:          # before check-out: what would be left once the guest goes
        preview = rs.check_out(db, org_id, None, reservation_id, preview=True)
        amount = preview["held_kobo"]
        if r.get("long_stay"):                                   # LONG-STAY-1: the hotel's rule for leaving early
            from app.services import long_stay_service as longs
            long = {"leave_rule": longs.rules(db, org_id, r["property_id"])["leave_rule"], "long_kept_kobo": preview.get("long_kept_kobo", 0)}
    req = None
    if manager:
        rows = rs._rows(db.table(TABLE).select("*").eq("org_id", org_id).eq("reservation_id", str(r["id"])).eq("status", "open").execute())
        if rows:
            req = {**rows[0], "requested_by_name": _names(db, org_id, [rows[0].get("requested_by")]).get(str(rows[0].get("requested_by")))}
    return {"reservation_id": r["id"], "property_id": r["property_id"], "guest_name": r.get("guest_name"), "guest_phone": r.get("guest_phone"),
            "room": s["room"], "status": r.get("status"), "amount_kobo": amount, "ledger": s["rows"], "request": req, **long}


def overview(db, org_id: str, property_id: Any) -> dict:
    prop = rs._property(db, org_id, property_id)
    pid = str(prop["id"])
    units = {str(u["id"]): u.get("number") for u in rs._all_units(db, org_id, prop["id"])}
    owed = folio.money_to_return(db, org_id, pid)
    try:
        asked = _open_rows(db, org_id, pid)
    except Exception:
        logger.warning("refund requests could not be read", exc_info=True)
        asked = {}
    names = _names(db, org_id, [x.get("requested_by") for x in asked.values()])
    to_refund = []
    for x in owed:
        q = asked.get(str(x["reservation_id"]))
        to_refund.append({"reservation_id": x["reservation_id"], "guest_name": x["guest_name"], "room": units.get(str(x.get("unit_id"))),
                          "status": x["status"], "ended": x["ended"], "amount_kobo": x["held_kobo"],
                          "method": q.get("method") if q else None,
                          "asked_by": names.get(str(q.get("requested_by"))) if q else None, "asked_at": q.get("requested_at") if q else None})

    inside = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", pid).eq("status", "checked_in").execute())
    bills = folio.views(db, org_id, inside)
    staying = []
    for r in inside:
        f = bills.get(str(r["id"]))
        credit = -f["balance_kobo"] if f else 0
        if credit > 0:
            staying.append({"reservation_id": r["id"], "guest_name": r.get("guest_name"), "room": units.get(str(r.get("unit_id"))),
                            "check_out": r.get("check_out"), "amount_kobo": credit})

    back = rs._rows(db.table("folio_entries").select("reservation_id, amount_kobo, method, payment_account_label, created_by, created_at, voided_at")
                    .eq("org_id", org_id).eq("kind", "refund").order("created_at", desc=True).limit(500).execute())
    back = [e for e in back if not e.get("voided_at")]
    ids = sorted({str(e["reservation_id"]) for e in back})
    stays = {}
    for part in folio._chunks(ids):
        for r in rs._rows(db.table("reservations").select("id, guest_name, unit_id, property_id").eq("org_id", org_id).in_("id", part).execute()):
            stays[str(r["id"])] = r
    mine = [e for e in back if str((stays.get(str(e["reservation_id"])) or {}).get("property_id")) == pid]
    by = _names(db, org_id, [e.get("created_by") for e in mine])
    month = rs.today_for(prop).isoformat()[:7]
    refunded = [{"reservation_id": e["reservation_id"], "guest_name": stays[str(e["reservation_id"])].get("guest_name"),
                 "room": units.get(str(stays[str(e["reservation_id"])].get("unit_id"))), "amount_kobo": int(e["amount_kobo"]),
                 "method": e.get("method"), "account": e.get("payment_account_label"), "by": by.get(str(e.get("created_by"))), "at": e.get("created_at")}
                for e in mine[:HISTORY]]
    return {
        "to_refund": to_refund, "staying": sorted(staying, key=lambda x: str(x["check_out"])), "refunded": refunded,
        "totals": {"to_refund_kobo": sum(x["amount_kobo"] for x in to_refund), "staying_kobo": sum(x["amount_kobo"] for x in staying),
                   "month_kobo": sum(int(e["amount_kobo"]) for e in mine if str(e.get("created_at"))[:7] == month),
                   "month_count": sum(1 for e in mine if str(e.get("created_at"))[:7] == month)},
    }


def waiting_count(db, org_id: str, property_ids: list) -> dict:
    """For the red number on the menu."""
    from app.services import hospitality_caution_service as caution       # CAUTION-1: deposits to send back count too
    out = [{"property_id": str(p), "waiting": len(folio.money_to_return(db, org_id, p)) + len(caution.returns(db, org_id, p)["to_return"])}
           for p in property_ids]
    return {"total": sum(x["waiting"] for x in out), "properties": out}


def done(db, org_id: str, manager_id: Optional[str], reservation_id: Any, body: Any) -> dict:
    """The manager has sent the money: record it on the bill and close the request."""
    body = body or {}
    r = rs._reservation(db, org_id, reservation_id)
    held = folio._view(db, org_id, r)["held_kobo"]
    if held <= 0 or r.get("status") not in folio.ENDED:
        raise hosp.HospError("INVALID_STATE", "Nothing is owed to this guest any more. It may already be recorded.", 409)
    if body.get("amount_kobo") != held:
        raise hosp.HospError("AMOUNT_CHANGED", f"The amount owed is now {folio._money(held)}. Check it and try again.", 409)
    method = body.get("method")
    if method not in ("cash", "bank_transfer"):
        raise rs._bad("Choose how the money was sent.", "method")
    folio.refund(db, org_id, manager_id, r["id"], held, method, "Money returned to the guest", body.get("payment_account_id"))
    try:
        db.table(TABLE).update({"status": "done", "done_by": manager_id, "done_at": datetime.now(timezone.utc).isoformat()}) \
            .eq("org_id", org_id).eq("reservation_id", str(r["id"])).eq("status", "open").execute()
    except Exception:
        logger.warning("refund recorded but the request was not closed res=%s", r["id"], exc_info=True)
    return {"reservation_id": r["id"], "amount_kobo": held}
