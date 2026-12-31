"""
app/services/hosp_slip_service.py
---------------------------------
SERVICE-BILL-1 - till-roll (80 mm or 58 mm) slips for the front desk, and taking the money for a service
that was put on the room bill.

  bill()         one guest request with what is still to collect for it
  pay()          takes that money (a normal payment on the guest's booking, so the statement and reports agree)
  bill_slip()    the service bill as HTML for the browser's print dialog
  ledger_slip()  the guest's statement as HTML on the same paper

"Still to collect" is never more than the guest owes on the whole booking, so a service already covered by an
advance is not charged twice. Money is kobo.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hosp_statement_service as statements
from app.services import hospitality_guest_services as gs
from app.services import hospitality_service as hosp
from app.services import invoice_pdf_service as pdfs
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)


def _has_bill(r: dict) -> bool:
    """A service the hotel charges for. Housekeeping, a driver paid directly, a declined request and an unpriced one have none."""
    return (r.get("kind") == "service" and r.get("pay_to") != "provider" and int(r.get("total_kobo") or 0) > 0
            and r.get("status") in ("waiting", "confirmed", "done"))


def _note(r: dict, how: str) -> str:
    return f"{gs.PAY_WORDS[how].capitalize()} received: {r['title']} (room {r.get('room_number')})"


def _paid_on_request(db, org_id: str, r: dict) -> int:
    """What has been paid for this request. A desk payment that was voided afterwards no longer counts."""
    paid = int(r.get("paid_kobo") or 0)
    if not paid:
        return 0
    tail = f"received: {r['title']} (room {r.get('room_number')})"
    mine = [x for x in rs._rows(db.table("receipts").select("amount, description, voided_at").eq("org_id", org_id)
                                .eq("reservation_id", str(r.get("reservation_id"))).execute())
            if str(x.get("description") or "").endswith(tail)]
    if not any(x.get("voided_at") for x in mine):
        return paid
    return min(paid, sum(int(round(float(x.get("amount") or 0) * 100)) for x in mine if not x.get("voided_at")))


def _person(db, org_id: str, user_id: Any) -> Optional[str]:
    if not user_id:
        return None
    try:
        rows = rs._rows(db.table("users").select("full_name").eq("org_id", org_id).eq("id", str(user_id)).limit(1).execute())
        return (rows[0].get("full_name") or None) if rows else None
    except Exception:
        logger.warning("service bill: staff name not read", exc_info=True)
        return None


def bill(db, org_id: str, request_id: Any) -> dict:
    r = gs._mine(db, org_id, request_id)
    view = gs._rows_out(db, org_id, [r])[0]
    total = int(r.get("total_kobo") or 0)
    out = {"request": view, "has_bill": _has_bill(r), "total_kobo": total, "paid_kobo": 0, "due_kobo": 0, "owed_on_stay_kobo": 0,
           "credit_kobo": 0, "stay_status": None, "staff": _person(db, org_id, r.get("handled_by"))}
    if not out["has_bill"] or r["status"] != "done":
        return out
    stay = rs._reservation(db, org_id, r["reservation_id"])
    f = folio._view(db, org_id, stay)
    paid = _paid_on_request(db, org_id, r)
    owed = max(0, int(f["balance_kobo"]))
    can = stay.get("status") in folio.BILLABLE
    out.update(paid_kobo=paid, owed_on_stay_kobo=owed, stay_status=stay.get("status"),
               credit_kobo=max(0, int(f.get("free_kobo") or 0)),
               due_kobo=min(max(0, total - paid), owed) if can else 0)
    return out


def pay(db, org_id: str, user_id: Optional[str], request_id: Any, method: Any, received_kobo: Any = None,
        payment_account_id: Any = None) -> dict:
    """Money for a finished service that is still on the room bill."""
    r = gs._mine(db, org_id, request_id)
    if r.get("status") != "done" or not _has_bill(r):
        raise hosp.HospError("INVALID_STATE", "There is nothing to collect on this request yet.", 409)
    how = str(method or "")
    if how not in ("cash", "pos", "bank_transfer"):
        raise hosp._bad("Choose cash, bank transfer or POS.", "pay_method")
    b = bill(db, org_id, request_id)
    if b["due_kobo"] <= 0:
        raise hosp.HospError("INVALID_STATE", "Nothing is owed for this service. It is already paid or covered by the guest's advance.", 409)
    amount = b["due_kobo"] if received_kobo in (None, "") else hosp._int(received_kobo, "received", 1, b["due_kobo"])
    done = folio.record_payment(db, org_id, user_id, r["reservation_id"], amount, how, note=_note(r, how),
                                payment_account_id=payment_account_id)
    try:
        db.table("hotel_guest_requests").update({"paid_how": how, "paid_kobo": b["paid_kobo"] + amount, "updated_at": gs._now()}) \
            .eq("org_id", org_id).eq("id", r["id"]).execute()
    except Exception:
        logger.error("service bill: request not marked paid req=%s", r["id"], exc_info=True)   # the money itself is saved
    return {"received_kobo": amount, "receipt_id": (done.get("receipt") or {}).get("id")}


# ---------------------------------------------------------------- slips

def _page(title: str, paper: int, body: str) -> str:
    w, pad, size, big, grand = (58, "3mm 2mm 8mm", 11, 13, 12) if paper == 58 else (80, "4mm 4mm 8mm", 12, 15, 14)
    return f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>{pdfs._e(title)}</title><style>
@page {{ size: {w}mm auto; margin: 0; }}
* {{ box-sizing: border-box; }}
body {{ margin: 0; width: {w}mm; padding: {pad}; font-family: Arial, 'DejaVu Sans', sans-serif; font-size: {size}px; color: #000; overflow-wrap: anywhere; }}
.c {{ text-align: center; }} .big {{ font-size: {big}px; font-weight: bold; }}
.row {{ display: flex; justify-content: space-between; gap: 8px; }}
.row span:last-child, .row b:last-child {{ text-align: right; white-space: nowrap; }}
.sep {{ border-top: 1px dashed #000; margin: 6px 0; }}
.it {{ margin: 3px 0; }} .d {{ padding-left: 6px; }} .grand {{ font-weight: bold; font-size: {grand}px; margin-top: 3px; }}
</style></head><body>{body}</body></html>"""


def _head(hotel: dict, heading: str) -> str:
    e = pdfs._e
    out = [f'<div class="c big">{e(hotel.get("name") or "")}</div>']
    place = ", ".join(str(x).strip() for x in (hotel.get("address"), hotel.get("city")) if x and str(x).strip())
    out += [f'<div class="c">{e(x)}</div>' for x in (place, hotel.get("phone")) if x]
    out.append(f'<div class="c"><b>{e(heading)}</b></div><div class="sep"></div>')
    return "".join(out)


def _row(left: str, right: str = "", cls: str = "row") -> str:
    return f'<div class="{cls}"><span>{pdfs._e(left)}</span><span>{pdfs._e(right)}</span></div>'


def _money(kobo: int) -> str:
    return f"{'-' if kobo < 0 else ''}{pdfs.money(abs(int(kobo)) / 100)}"


def _payments(db, org_id: str, r: dict) -> list:
    """The receipts for this request (voided payments left out)."""
    tail = f"received: {r['title']} (room {r.get('room_number')})"
    mine = rs._rows(db.table("receipts").select("recorded_by, description, voided_at, paid_at").eq("org_id", org_id)
                    .eq("reservation_id", str(r.get("reservation_id"))).execute())
    return [x for x in mine if not x.get("voided_at") and str(x.get("description") or "").endswith(tail)]


def _collectors(db, org_id: str, r: dict) -> list:
    """PROCESSED-BY-1: who took the money for this request."""
    names = [_person(db, org_id, x.get("recorded_by")) for x in _payments(db, org_id, r)]
    return list(dict.fromkeys(n for n in names if n))


def bill_slip(db, org_id: str, request_id: Any, paper: int = 80, now: Optional[datetime] = None,
              printed_by: Optional[str] = None) -> str:
    b = bill(db, org_id, request_id)
    if not b["has_bill"]:
        raise hosp.HospError("INVALID_STATE", "This request has no bill to print.", 409)
    r = gs._mine(db, org_id, request_id)
    prop = rs._property(db, org_id, r["property_id"])
    zone = statements._zone(prop)
    paid_times = sorted(statements._moment(x["paid_at"], zone) for x in (_payments(db, org_id, r) if r["status"] == "done" else [])
                        if x.get("paid_at"))
    # SLIP-TIME-1: a paid bill shows when the money was taken; an unpaid one says it is the time of printing
    at = paid_times[-1] if paid_times else (now or datetime.now(timezone.utc)).astimezone(zone)
    body = [_head(prop, "SERVICE BILL"), _row("Guest", r.get("guest_name") or ""), _row("Room", str(r.get("room_number") or "")),
            _row("Paid on" if paid_times else "Printed", f"{statements._day(at)} {at.year}, {at.strftime('%H:%M')}"),
            '<div class="sep"></div>']
    lines = r.get("lines") or []
    body.append(_row(r["title"], "" if lines else _money(b["total_kobo"])))
    body += [_row(f"{x.get('quantity')} x {x.get('name')}", "", "row d") for x in lines]
    body += ['<div class="sep"></div>', _row("TOTAL", _money(b["total_kobo"]), "row grand")]
    view = b["request"]
    if r["status"] != "done":
        body.append(_row("Not yet paid" if not view.get("pay") else view["pay_label"]))
    else:
        if b["paid_kobo"]:
            body.append(_row("Paid", _money(b["paid_kobo"])))
        if b["due_kobo"]:
            body.append(_row("Still to pay", _money(b["due_kobo"]), "row grand"))
        elif b["paid_kobo"] < b["total_kobo"]:
            body.append(_row("Covered by the guest's advance" if b["stay_status"] in folio.AHEAD else "Added to the room bill"))
    body.append('<div class="sep"></div>')
    who = _collectors(db, org_id, r) if r["status"] == "done" else []
    if who:                                                        # PROCESSED-BY-1
        body.append(f'<div class="c">Processed by {pdfs._e(", ".join(who))}</div>')
    elif printed_by:
        body.append(f'<div class="c">Printed by {pdfs._e(printed_by)}</div>')
    body.append('<div class="c">Thank you.</div>')
    return _page("Service bill", paper, "".join(body))


def caution_slip(db, org_id: str, reservation_id: Any, paper: int = 80) -> str:
    """CAUTION-1: the guest's proof of the deposit they are owed back."""
    from app.services import hospitality_caution_service as caution
    st = caution.state(db, org_id, reservation_id)
    d = st["deposit"]
    if not d:
        raise hosp.HospError("INVALID_STATE", "No caution deposit has been taken on this booking.", 409)
    r = rs._reservation(db, org_id, reservation_id)
    prop = rs._property(db, org_id, r["property_id"])
    unit = rs._rows(db.table("units").select("number").eq("org_id", org_id).eq("id", r["unit_id"]).limit(1).execute())
    at = statements._moment(d.get("received_at"), statements._zone(prop))
    method = {"bank_transfer": "Transfer", "pos": "POS", "cash": "Cash", "ussd": "USSD"}.get(d.get("method"), "Other")
    body = [_head(prop, "CAUTION DEPOSIT"), _row("Guest", r.get("guest_name") or ""), _row("Room", str(unit[0]["number"] if unit else "")),
            _row("Date", f"{statements._day(at)} {at.year}, {at.strftime('%H:%M')}"), _row("Paid by", method), '<div class="sep"></div>',
            _row("DEPOSIT", _money(d["received_kobo"]), "row grand"), '<div class="sep"></div>',
            '<div class="c">Refundable after the room is checked.</div>']
    name = _person(db, org_id, d.get("received_by"))               # PROCESSED-BY-1
    if name:
        body.append(f'<div class="c">Processed by {pdfs._e(name)}</div>')
    body.append('<div class="c">Thank you.</div>')
    return _page("Caution deposit", paper, "".join(body))


def ledger_slip(db, org_id: str, reservation_id: Any, paper: int = 80, printed_by: Optional[str] = None) -> str:
    """The same rows as the guest's statement (voided lines are left off), laid out for a narrow roll."""
    s = statements.build(db, org_id, reservation_id)
    body = [_head(s["hotel"], "GUEST LEDGER"), f'<div>{pdfs._e(s["guest_name"])} &middot; {pdfs._e(statements.room_name(s["room"]))}</div>',
            f'<div>{pdfs._e(s["stay"])}</div><div class="sep"></div>']

    def line(x, coming=False):
        out = [_row(f"{x['date']}  {x['title']}{' (to come)' if coming else ''}",
                    _money(x["charge_kobo"]) if x["charge_kobo"] else _money(-x["paid_kobo"]))]
        out += [f'<div class="d">{pdfs._e(t)}</div>' for t in x["details"]]
        return f'<div class="it">{"".join(out)}</div>'

    body += [line(x) for x in s["rows"]] + [line(x, True) for x in s["coming"]]
    everything = s["rows"] + s["coming"]
    body += ['<div class="sep"></div>', _row("Total charges", _money(sum(x["charge_kobo"] for x in everything if not x.get("caution")))),
             _row("Total paid", _money(sum(x["paid_kobo"] for x in everything)))]
    if s["status"] in ("cancelled", "no_show"):
        top = s["headline"]
        body.append(_row(top["label"].upper(), _money(top["kobo"]) if top["kobo"] else "", "row grand"))
    else:
        end = everything[-1]["left_kobo"] if everything else 0
        label = "STILL TO PAY" if end < 0 else "CREDIT TO GUEST" if end > 0 else "SETTLED"
        body.append(_row(label, _money(abs(end)) if end else "", "row grand"))
    cd = s.get("caution")                                  # CAUTION-2: apart from the balance
    if cd:
        body += ['<div class="sep"></div>', _row(cd["title"].upper(), _money(cd["kobo"]), "row grand")]
        body += [f'<div class="d">{pdfs._e(t)}</div>' for t in cd["lines"]]
    body.append(f'<div class="sep"></div><div class="c">Printed {pdfs._e(s["made_at"])}</div>')
    if printed_by:                                                 # PROCESSED-BY-1
        body.append(f'<div class="c">Printed by {pdfs._e(printed_by)}</div>')
    return _page("Guest ledger", paper, "".join(body))
