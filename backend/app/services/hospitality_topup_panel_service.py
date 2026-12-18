"""
backend/app/services/hospitality_topup_panel_service.py
TOPUP-PANEL-1 - the Top-ups tab for the desk, admins and owner, and the "Spending money" part of the hotel report.

Top-ups are the spending money a guest adds to a stay online (hotel_online_payments, kind 'topup'). The money goes onto the stay as an advance,
so it is NOT hotel revenue: it only becomes revenue when the guest spends it. Nothing here changes revenue figures; it shows money in,
money held for guests in the hotel, and money returned or still to return.
Days are Lagos days. Money is kobo.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
LAGOS = timezone(timedelta(hours=1))
TABS = ("waiting", "received", "not_received", "returned")
ROW_LIMIT = 200            # rows the screen shows for one tab
READ_LIMIT = 1000          # top-ups read for one property
DEFAULT_DAYS = 30
REPORT_ROWS = 25


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def _when(v: Any) -> Optional[datetime]:
    try:
        t = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def _day(v: Any) -> Optional[date]:
    t = _when(v)
    return t.astimezone(LAGOS).date() if t else None


def _today() -> date:
    return datetime.now(timezone.utc).astimezone(LAGOS).date()


def _is_card(p: dict) -> bool:
    return p.get("method") != "bank_transfer"


def _stage(p: dict) -> Optional[str]:
    """Which tab a top-up belongs to. None: nothing for the desk to see (a card checkout nobody finished, an unclaimed transfer that lapsed)."""
    s = p.get("status")
    if s == "pending":
        return None if _is_card(p) else "waiting"
    if s == "paid":
        return "received"
    if s in ("refund_due", "refunded"):
        return "returned"
    if s == "cancelled" and p.get("rejected_reason"):
        return "not_received"
    if s == "expired" and p.get("guest_paid_at"):
        return "not_received"
    return None


def _read(db, org_id: str, property_id: str) -> list:
    rows = rs._rows(db.table("hotel_online_payments").select("*").eq("org_id", org_id).eq("property_id", property_id).eq("kind", "topup").limit(READ_LIMIT).execute())
    rows.sort(key=lambda p: str(p.get("created_at") or ""), reverse=True)
    return rows


def _stays(db, org_id: str, prop: dict, rows: list) -> dict:
    ids = sorted({str(p["reservation_id"]) for p in rows if p.get("reservation_id")})
    if not ids:
        return {}
    res: list = []
    for i in range(0, len(ids), 100):
        res += rs._rows(db.table("reservations").select("*").eq("org_id", org_id).in_("id", ids[i:i + 100]).execute())
    dec = rs._decorate(res, rs._all_units(db, org_id, prop["id"]), hosp.list_unit_types(db, org_id, prop["id"]), False)
    return {str(x["id"]): x for x in dec}


def _accounts(db, org_id: str, rows: list) -> dict:
    ids = sorted({str(p["payment_account_id"]) for p in rows if p.get("payment_account_id")})
    if not ids:
        return {}
    got = rs._rows(db.table("payment_accounts").select(folio.ACCOUNT_COLS).eq("org_id", org_id).in_("id", ids).execute())
    return {str(a["id"]): a for a in got}


def _receipts(db, org_id: str, rows: list) -> dict:
    refs = sorted({str(p["reference"]) for p in rows if p.get("status") == "paid" and p.get("reference")})
    out: dict = {}
    for i in range(0, len(refs), 100):
        for x in rs._rows(db.table("receipts").select("number, reference").eq("org_id", org_id).in_("reference", refs[i:i + 100]).execute()):
            out.setdefault(str(x.get("reference")), x.get("number"))
    return out


def _people(db, org_id: str, rows: list) -> dict:
    ids = sorted({str(p["confirmed_by"]) for p in rows if p.get("confirmed_by")})
    if not ids:
        return {}
    try:
        got = rs._rows(db.table("users").select("id, full_name").eq("org_id", org_id).in_("id", ids).execute())
    except Exception:
        logger.warning("top-ups: names of confirmers could not be read", exc_info=True)
        return {}
    return {str(u["id"]): u.get("full_name") for u in got}


def _how(p: dict, acct: Optional[dict]) -> str:
    if _is_card(p):
        return "Card"
    return f"Bank transfer · {acct['label']}" if acct and acct.get("label") else "Bank transfer"


def _row(p: dict, stay: dict, acct: Optional[dict], receipt: Any, who: Optional[str], stage: str) -> dict:
    claimed = bool(p.get("guest_paid_at"))
    left = _int(p.get("amount_kobo")) - _int(p.get("refunded_kobo"))
    return {"id": p["id"], "reservation_id": p.get("reservation_id"), "stage": stage, "reference": p.get("reference"),
            "guest_name": stay.get("guest_name"), "guest_phone": stay.get("guest_phone"), "unit_number": stay.get("unit_number"), "stay_status": stay.get("status"),
            "amount_kobo": _int(p.get("amount_kobo")), "refunded_kobo": _int(p.get("refunded_kobo")), "to_return_kobo": left if p.get("status") == "refund_due" else 0,
            "method": "card" if _is_card(p) else "bank_transfer", "how": _how(p, acct), "account": (acct or {}).get("label"), "status": p.get("status"),
            "claimed": claimed, "has_proof": bool(p.get("proof_path")), "created_at": p.get("created_at"), "guest_paid_at": p.get("guest_paid_at"),
            "paid_at": p.get("paid_at"), "receipt": receipt, "confirmed_by": who, "reason": p.get("rejected_reason"),
            "hold_expires_at": p.get("hold_expires_at") if p.get("status") == "pending" else None,
            "when": p.get("paid_at") or p.get("guest_paid_at") or p.get("created_at")}


def _held_for_guests(db, org_id: str, prop: dict, rows: list, stays: dict) -> tuple:
    """Spending money the hotel is holding for guests who are in the house: what they added, what is left, and the people it belongs to.
    Left = the bill's credit (paid so far minus charges), never more than they added."""
    added: dict = {}
    for p in rows:
        if p.get("status") == "paid":
            k = str(p["reservation_id"])
            added[k] = added.get(k, 0) + max(0, _int(p.get("amount_kobo")) - _int(p.get("refunded_kobo")))
    here = [stays[k] for k in added if stays.get(k, {}).get("status") == "checked_in"]
    figs = folio.views(db, org_id, here) if here else {}
    people = []
    for r in here:
        f = figs.get(str(r["id"]))
        if not f:
            continue
        add = added[str(r["id"])]
        left = min(add, max(0, _int(f["net_paid_kobo"]) - _int(f["charges_kobo"])))
        people.append({"reservation_id": r["id"], "guest_name": r.get("guest_name"), "unit_number": r.get("unit_number"), "added_kobo": add, "spent_kobo": add - left, "held_kobo": left})
    people.sort(key=lambda x: (-x["held_kobo"], str(x["guest_name"] or "")))
    return people, sum(x["held_kobo"] for x in people)


def _ended_to_return(db, org_id: str, rows: list, stays: dict) -> int:
    """Unspent top-up money on stays that have ended and that the hotel still holds."""
    added: dict = {}
    for p in rows:
        if p.get("status") == "paid":
            k = str(p["reservation_id"])
            added[k] = added.get(k, 0) + max(0, _int(p.get("amount_kobo")) - _int(p.get("refunded_kobo")))
    ended = [stays[k] for k in added if stays.get(k, {}).get("status") in folio.ENDED]
    figs = folio.views(db, org_id, ended) if ended else {}
    return sum(min(added[str(r["id"])], max(0, _int((figs.get(str(r["id"])) or {}).get("held_kobo")))) for r in ended)


# ---------------------------------------------------------------- the tab
def panel(db, org_id: str, property_id: Any, tab: str = "waiting", days: int = DEFAULT_DAYS) -> dict:
    prop = hosp._property(db, org_id, property_id)
    pid = str(prop["id"])
    if tab not in TABS:
        raise hosp.HospError("VALIDATION_ERROR", "Choose Waiting, Received, Not received or Returned.", 422, "tab")
    days = max(1, min(_int(days) or DEFAULT_DAYS, 92))
    since = _today() - timedelta(days=days - 1)
    rows = _read(db, org_id, pid)
    stays = _stays(db, org_id, prop, rows)
    today, week_from = _today(), _today() - timedelta(days=6)
    counts = {t: 0 for t in TABS}
    got = {"card": 0, "bank_transfer": 0}
    week = 0
    keep = []
    for p in rows:
        st = _stage(p)
        if not st:
            continue
        when = _day(p.get("paid_at") or p.get("guest_paid_at") or p.get("created_at"))
        if st == "waiting" or (when and when >= since):
            counts[st] += 1
            keep.append((st, p))
        if p.get("status") == "paid":
            d = _day(p.get("paid_at"))
            if d == today:
                got["card" if _is_card(p) else "bank_transfer"] += _int(p.get("amount_kobo"))
            if d and d >= week_from:
                week += _int(p.get("amount_kobo"))
    waiting_kobo = sum(_int(p.get("amount_kobo")) for st, p in keep if st == "waiting")
    claimed = len([1 for st, p in keep if st == "waiting" and p.get("guest_paid_at")])
    _, held = _held_for_guests(db, org_id, prop, rows, stays)
    shown = [(st, p) for st, p in keep if st == tab]
    if tab == "waiting":      # the ones the guest says are paid first, then the oldest
        shown.sort(key=lambda sp: (0 if sp[1].get("guest_paid_at") else 1, str(sp[1].get("created_at") or "")))
    else:
        shown.sort(key=lambda sp: str(sp[1].get("paid_at") or sp[1].get("updated_at") or sp[1].get("created_at") or ""), reverse=True)
    shown = shown[:ROW_LIMIT]
    chosen = [p for _, p in shown]
    accts, recs, names = _accounts(db, org_id, chosen), _receipts(db, org_id, chosen), _people(db, org_id, chosen)
    out = [_row(p, stays.get(str(p["reservation_id"]), {}), accts.get(str(p.get("payment_account_id"))), recs.get(str(p.get("reference"))), names.get(str(p.get("confirmed_by"))), st) for st, p in shown]
    return {"tab": tab, "days": days, "rows": out, "counts": counts,
            "summary": {"waiting_kobo": waiting_kobo, "waiting_count": counts["waiting"], "claimed_count": claimed,
                        "today_kobo": got["card"] + got["bank_transfer"], "today_card_kobo": got["card"], "today_transfer_kobo": got["bank_transfer"],
                        "week_kobo": week, "held_kobo": held}}


# ---------------------------------------------------------------- the report part
def report_block(db, org_id: str, property_id: Any, start: date, end: date) -> dict:
    """Money in, money held and money returned for the hotel report. Top-ups are not revenue: the note says so."""
    prop = hosp._property(db, org_id, property_id)
    pid = str(prop["id"])
    rows = _read(db, org_id, pid)
    stays = _stays(db, org_id, prop, rows)
    days: dict = {}
    d = start
    while d <= end:
        days[d.isoformat()] = {"date": d.isoformat(), "card_kobo": 0, "transfer_kobo": 0, "count": 0}
        d += timedelta(days=1)
    accounts: dict = {}
    accts = _accounts(db, org_id, rows)
    n = in_card = in_transfer = 0
    returned = to_return = not_received = 0
    for p in rows:
        s = p.get("status")
        amt = _int(p.get("amount_kobo"))
        if s == "paid" or (s in ("refund_due", "refunded") and p.get("paid_at")):
            day = _day(p.get("paid_at"))
            if day and start <= day <= end:
                x = days[day.isoformat()]
                key = "card_kobo" if _is_card(p) else "transfer_kobo"
                x[key] += amt
                x["count"] += 1
                n += 1
                if _is_card(p):
                    in_card += amt
                    label = "Paystack (card)"
                else:
                    in_transfer += amt
                    a = accts.get(str(p.get("payment_account_id"))) or {}
                    label = a.get("label") or "Bank transfer"
                accounts.setdefault(label, {"label": label, "kobo": 0, "count": 0})
                accounts[label]["kobo"] += amt
                accounts[label]["count"] += 1
        if s == "refunded":
            day = _day(p.get("updated_at"))
            if day and start <= day <= end:
                returned += _int(p.get("refunded_kobo")) or amt
        if s == "refund_due":
            to_return += amt - _int(p.get("refunded_kobo"))
        if s in ("cancelled", "expired") and _stage(p) == "not_received":
            day = _day(p.get("updated_at"))
            if day and start <= day <= end:
                not_received += amt
    people, held = _held_for_guests(db, org_id, prop, rows, stays)
    to_return += _ended_to_return(db, org_id, rows, stays)
    return {"in_kobo": in_card + in_transfer, "in_card_kobo": in_card, "in_transfer_kobo": in_transfer, "count": n,
            "by_day": [days[k] for k in sorted(days)], "by_account": sorted(accounts.values(), key=lambda a: -a["kobo"]),
            "held_kobo": held, "held": people[:REPORT_ROWS], "held_more": max(0, len(people) - REPORT_ROWS),
            "held_added_kobo": sum(x["added_kobo"] for x in people), "held_spent_kobo": sum(x["spent_kobo"] for x in people), "held_people": len(people),
            "returned_kobo": returned, "to_return_kobo": to_return, "not_received_kobo": not_received,
            "note": "Spending money is not hotel revenue. It becomes revenue only when the guest spends it, so the revenue figures above do not include it."}
