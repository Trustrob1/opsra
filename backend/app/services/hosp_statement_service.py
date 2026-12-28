"""
app/services/hosp_statement_service.py
--------------------------------------
LEDGER-2 - the guest's statement: every item on the booking in date order with the money left after each one.

  build()          the statement as data (used by the public page, the PDF and the email)
  render_pdf()     the same as a PDF (WeasyPrint, as invoices use)
  make_token()     a private link to one booking's statement that stops working after 30 days. Signed with the server
                   secret, so nothing is stored: the token holds the booking id, the expiry and a signature.
  send_email()     emails the PDF and the link. At most 3 an hour for each booking.

This is the GUEST's copy: voided entries and payments are left off, and staff reasons for refunds are not printed.
The row rules match frontend/src/modules/hospitality/statement.js (the staff screen).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import html
import logging
import os
import re
import struct
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import invoice_pdf_service as pdfs
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

LINK_DAYS = 30
SENDS_PER_HOUR = 3
TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{48}$")
EMAIL_RE = re.compile(r"^[^@\s<>\"',;]+@[^@\s<>\"',;]+\.[A-Za-z]{2,}$")
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
_UNSAFE_NAME = re.compile(r'[<>"\r\n,;]+')


# ---------------------------------------------------------------- private link

def _key() -> bytes:
    secret = os.environ.get("SECRET_KEY") or ""
    if not secret:
        from app.config import settings
        secret = settings.SECRET_KEY
    return hmac.new(secret.encode(), b"hosp-statement-v1", hashlib.sha256).digest()


def make_token(reservation_id: Any, days: int = LINK_DAYS, now: Optional[float] = None) -> str:
    body = uuid.UUID(str(reservation_id)).bytes + struct.pack(">I", int((now or time.time()) + days * 86400))
    mac = hmac.new(_key(), body, hashlib.sha256).digest()[:16]
    return base64.urlsafe_b64encode(body + mac).decode()


def read_token(token: Any, now: Optional[float] = None) -> Optional[str]:
    """The booking id, or None for a changed, made-up or expired link."""
    if not isinstance(token, str) or not TOKEN_RE.match(token):
        return None
    raw = base64.urlsafe_b64decode(token)
    body, mac = raw[:20], raw[20:]
    if not hmac.compare_digest(mac, hmac.new(_key(), body, hashlib.sha256).digest()[:16]):
        return None
    if struct.unpack(">I", body[16:])[0] < (now or time.time()):
        return None
    return str(uuid.UUID(bytes=body[:16]))


def link_for(reservation_id: Any) -> str:
    from app.services.invoice_delivery_service import _base_url
    return f"{_base_url()}/st/{make_token(reservation_id)}"


# ---------------------------------------------------------------- the statement

def _zone(prop: dict):
    try:
        return ZoneInfo(prop.get("timezone") or "Africa/Lagos")
    except Exception:
        return ZoneInfo("Africa/Lagos")


def _moment(value: Any, tz) -> datetime:
    try:
        d = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        d = datetime.now(timezone.utc)
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(tz)


def _day(d) -> str:
    return f"{d.day} {d.strftime('%b')}"


def _order_details(db, org_id: str, entry_ids: list) -> dict:
    """What was on each restaurant or bar order that was charged to the room: {folio entry id: [text, ...]}."""
    if not entry_ids:
        return {}
    orders = rs._rows(db.table("pos_orders").select("id, folio_entry_id, charges").eq("org_id", org_id)
                      .in_("folio_entry_id", entry_ids).execute())
    if not orders:
        return {}
    lines: dict = {}
    for ln in rs._rows(db.table("pos_order_lines").select("order_id, name, quantity, price_kobo, status, comp, discount_kobo").eq("org_id", org_id)
                       .in_("order_id", [str(o["id"]) for o in orders]).execute()):
        if ln.get("status") != "void":
            lines.setdefault(str(ln["order_id"]), []).append(ln)
    out = {}
    for o in orders:
        text = [f"{ln['quantity']} × {ln['name']}  {'complimentary' if ln.get('comp') else pdfs.money(int(ln['price_kobo']) * int(ln['quantity']) / 100)}"
                for ln in lines.get(str(o["id"]), [])]
        off = sum(int(ln.get("discount_kobo") or 0) for ln in lines.get(str(o["id"]), []))
        if off:
            text.append(f"Discount  -{pdfs.money(off / 100)}")
        text += [f"{c.get('name')} {c.get('percent')}%{' (included)' if c.get('inclusive') else ''}  {pdfs.money(int(c.get('amount_kobo') or 0) / 100)}"
                 for c in (o.get("charges") or [])]
        out[str(o["folio_entry_id"])] = text
    return out


def room_name(number) -> str:
    """Room numbers are sometimes saved as "Room 3" already."""
    text = str(number or "").strip()
    return text if text.lower().startswith("room") else f"Room {text}"


def caution_note(db, org_id: str, reservation_id: Any) -> Optional[dict]:
    """CAUTION-2: the deposit, shown apart from the balance. None when there is none."""
    from app.services import hospitality_caution_service as caution
    try:
        st = caution.state(db, org_id, reservation_id)
    except Exception:          # the statement must still print
        return None
    d = st.get("deposit")
    if not d:
        return {"title": "Caution deposit not paid", "kobo": st["due_kobo"], "lines": ["Not part of the balance."]} if st.get("needed") else None
    if d["status"] == "held":
        return {"title": "Caution deposit held", "kobo": d["left_kobo"], "lines": ["Refundable. Not part of the balance."]}
    paid = f"Paid {_money(d['received_kobo'])}."
    if d["status"] == "to_return":
        return {"title": "Caution deposit to return", "kobo": d["left_kobo"], "lines": [paid, "Waiting to be sent back."]}
    parts = [(d.get("returned_kobo"), "returned"), (d.get("damage_used_kobo"), "used for damage"), (d.get("bill_kobo"), "used for the bill")]
    return {"title": "Caution deposit (finished)", "kobo": d["received_kobo"], "lines": [f"{_money(k)} {w}." for k, w in parts if k]}


def _deposit(db, org_id: str, reservation_id: Any) -> Optional[dict]:
    """CAUTION-4: the deposit as money on the ledger: paid in, then set aside."""
    from app.services import hospitality_caution_service as caution
    try:
        d = caution.state(db, org_id, reservation_id).get("deposit")
    except Exception:          # the statement must still print
        return None
    return d if d and d.get("ledger_kobo") else None


def _rows(r: dict, f: dict, room: str, tz, today: str, details: dict, deposit: Optional[dict] = None,
          who: Optional[dict] = None, deposit_by: Optional[dict] = None) -> tuple[list, list]:
    status = r.get("status")
    ended = status in ("cancelled", "no_show")
    live = status in folio.AHEAD
    nights = [] if ended else [{"date": str(n.get("date"))[:10], "kobo": int(n.get("rate_kobo") or 0)} for n in (r.get("nightly_rates") or [])]
    whole = not ended and sum(n["kobo"] for n in nights) != f["room_kobo"]        # prices that do not add up night by night
    if whole:
        n = int(r.get("nights") or 0)
        label = f"Room, {n} night{'' if n == 1 else 's'}"
        if r.get("kind") == "hours":                          # SHORT-STAY-1
            label = f"{room_name(room)} · short stay ({(r.get('stay_plan') or {}).get('name') or 'by the hour'})"
        nights = [{"date": str(r["check_in"])[:10], "kobo": f["room_kobo"], "label": label}]
    for i, n in enumerate(nights):
        n["n"] = i + 1
    inside = status == "checked_in"                             # TONIGHT-1: once the guest is in, tonight counts as used
    slept = [n for n in nights if not live or n["date"] < today or (inside and n["date"] == today) or whole]
    if r.get("kind") == "hours" and status in ("held", "confirmed"):
        slept = []                                            # not started yet
    ahead = [n for n in nights if n not in slept]

    def night_date(d):
        return datetime.fromisoformat(d)

    rows = []
    for n in slept:
        at = night_date(n["date"]).replace(hour=23, minute=59, tzinfo=tz)
        rows.append({"at": at, "date": _day(at), "title": n.get("label") or f"{room_name(room)} · night {n['n']}",
                     "details": [], "charge_kobo": n["kobo"], "paid_kobo": 0})
    for e in f.get("entries") or []:
        if e.get("voided_at"):
            continue
        at = _moment(e.get("created_at"), tz)
        row = {"at": at, "date": f"{_day(at)} {at.strftime('%H:%M')}", "details": [], "charge_kobo": 0, "paid_kobo": 0}
        amt = int(e["amount_kobo"])
        if e["kind"] == "extra":
            row.update(title=e.get("description") or "Extra", charge_kobo=amt, details=details.get(str(e["id"]), []))
        elif e["kind"] == "discount":
            row.update(title=f"Discount: {e.get('description') or ''}".rstrip(": "), charge_kobo=-amt)
        else:
            row.update(title="Money returned", paid_kobo=-amt)
        rows.append(row)
    if f.get("opening_paid_kobo"):                              # HOTEL-OPENING-1
        at = _moment((r.get("opening") or {}).get("at"), tz)
        rows.append({"at": at, "date": _day(at), "title": "Paid before Opsra", "details": [], "charge_kobo": 0,
                     "paid_kobo": f["opening_paid_kobo"]})
    # JOIN-STAY-2: a stay made of two bookings can hold two deposits, each handed over with its own payment
    deposits = [dict(d) for d in (deposit.get("parts") or [deposit]) if d.get("ledger_kobo")] if deposit else []
    for p in f.get("payments") or []:
        if p.get("voided_at"):
            continue
        at = _moment(p.get("paid_at"), tz)
        kind = "Advance" if str(p.get("description") or "").lower().startswith("advance") else "Payment"
        paid = int(round(float(p.get("amount") or 0) * 100))
        note = [f"Receipt {p['number']}"] if p.get("number") else []
        mine = [d for d in deposits if str(d.get("receipt_id")) == str(p.get("id"))]
        if mine:
            kept = sum(d["ledger_kobo"] for d in mine)
            note.append(f"Bill {_money(paid)} + caution deposit {_money(kept)}")
            paid += kept
            for d in mine:
                d["at"] = at
        if (who or {}).get(str(p.get("id"))):                  # PROCESSED-BY-1: each payment names who took it
            note.append(who[str(p.get("id"))])
        rows.append({"at": at, "date": f"{_day(at)} {at.strftime('%H:%M')}", "title": f"{kind} · {str(p.get('method') or '').replace('_', ' ')}",
                     "details": note, "charge_kobo": 0, "paid_kobo": paid})
    for d in deposits:
        took = d.get("at")
        if not took:                                            # handed over on its own: its own payment line
            took = _moment(d.get("received_at"), tz)
            by = (deposit_by or {}).get(d.get("received_by"))
            rows.append({"at": took, "date": f"{_day(took)} {took.strftime('%H:%M')}",
                         "title": "Caution deposit held before Opsra" if d.get("opening") else f"Caution deposit paid · {str(d.get('method') or '').replace('_', ' ')}",   # HOTEL-OPENING-1
                         "details": [f"Processed by {by}"] if by and not d.get("opening") else [], "charge_kobo": 0, "paid_kobo": d["ledger_kobo"]})
        rows.append({"at": took.replace(hour=23, minute=59, second=59), "date": _day(took), "title": "Caution deposit (refundable)",
                     "details": [], "charge_kobo": d["ledger_kobo"], "paid_kobo": 0, "caution": True})
    rows.sort(key=lambda x: x["at"])
    left = 0
    for x in rows:
        left += x["paid_kobo"] - x["charge_kobo"]
        x["left_kobo"] = left
        del x["at"]
    coming = []
    for n in ahead:
        left -= n["kobo"]
        coming.append({"date": _day(night_date(n["date"])), "title": f"Night {n['n']}", "details": [], "charge_kobo": n["kobo"], "paid_kobo": 0, "left_kobo": left})
    return rows, coming


def _headline(f: dict, status: str) -> dict:
    """The one figure the guest cares about, in the guest's words."""
    if f["held_kobo"] > 0:
        return {"tone": "held", "label": "To be returned to you", "kobo": f["held_kobo"]}
    if status in ("cancelled", "no_show"):
        owed = f["used_kobo"] - f["net_paid_kobo"]
        if owed > 0:
            return {"tone": "owing", "label": "Still to pay", "kobo": owed}
        return {"tone": "paid", "label": "Kept by the hotel" if f["kept_kobo"] > 0 else "Settled", "kobo": f["kept_kobo"]}
    if f["balance_kobo"] > 0:
        return {"tone": "owing", "label": "Still to pay", "kobo": f["balance_kobo"]}
    if status in folio.AHEAD and f["left_kobo"] > 0:
        return {"tone": "left", "label": "Money left", "kobo": f["left_kobo"]}
    return {"tone": "paid", "label": "Settled", "kobo": 0}


def build(db, org_id: str, reservation_id: Any, now: Optional[datetime] = None) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    prop = rs._property(db, org_id, r["property_id"])
    tz = _zone(prop)
    now = (now or datetime.now(timezone.utc)).astimezone(tz)
    f = folio._view(db, org_id, r)
    unit = rs._rows(db.table("units").select("number").eq("org_id", org_id).eq("id", str(r.get("unit_id"))).limit(1).execute())
    room = unit[0]["number"] if unit else ""
    extra_ids = [str(e["id"]) for e in f["entries"] if e["kind"] == "extra" and not e.get("voided_at")]
    deposit = _deposit(db, org_id, r["id"])
    held = deposit["ledger_kobo"] if deposit else 0
    from app.services import invoice_payment_service as pay, invoice_service as inv     # PROCESSED-BY-1
    who = pay.processed_by(db, org_id, f.get("payments") or [])
    takers = [d.get("received_by") for d in ((deposit or {}).get("parts") or [])]
    rows, coming = _rows(r, f, room, tz, rs.today_for(prop).isoformat(), _order_details(db, org_id, extra_ids), deposit,
                         who, inv.staff_names(db, org_id, takers))
    ci, co = datetime.fromisoformat(str(r["check_in"])[:10]), datetime.fromisoformat(str(r["check_out"])[:10])
    return {
        "number": f"ST-{str(r['id']).replace('-', '')[:8].upper()}",
        "made_at": f"{_day(now)} {now.year}, {now.strftime('%H:%M')}",
        "hotel": {k: prop.get(k) for k in ("name", "address", "city", "phone", "email")} |
                 {"logo_url": prop.get("brand_logo_url") if pdfs._logo_allowed(prop.get("brand_logo_url")) else None,
                  "colour": prop.get("brand_color") if _HEX.match(str(prop.get("brand_color") or "")) else "#14213D"},
        "guest_name": r.get("guest_name"), "room": room, "status": r.get("status"),
        "stay": f"{_day(ci)} to {_day(co)} {co.year}", "nights": r.get("nights"),
        "headline": _headline(f, r.get("status")),
        "totals": {"charges_kobo": f["used_kobo"] if r.get("status") in ("cancelled", "no_show") else f["charges_kobo"],
                   "paid_kobo": f["paid_kobo"], "refunded_kobo": f["refunded_kobo"], "used_kobo": f["used_kobo"],
                   "set_aside_kobo": f["set_aside_kobo"], "free_kobo": f["free_kobo"], "deposit_kobo": held},
        "rows": rows, "coming": coming,
        "caution": caution_note(db, org_id, r["id"]),
    }


# ---------------------------------------------------------------- PDF

def _money(kobo: int) -> str:
    return f"{'-' if kobo < 0 else ''}{pdfs.money(abs(kobo) / 100)}"


def build_html(s: dict) -> str:
    e = pdfs._e
    h, colour = s["hotel"], s["hotel"]["colour"]
    c = s.get("caution")
    caution = "" if not c else (f'<p style="border-top:1px solid #999;padding-top:6px"><b>{e(c["title"])}: {_money(c["kobo"])}</b><br>'
                                f'{"<br>".join(e(t) for t in c["lines"])}</p>')
    logo = f'<img class="logo" src="{e(h["logo_url"])}">' if h.get("logo_url") else ""
    contact = " &middot; ".join(e(x) for x in (h.get("address"), h.get("city"), h.get("phone"), h.get("email")) if x)

    def line(x, coming=False):
        det = "".join(f'<div class="d">{e(t)}</div>' for t in x["details"])
        paid = _money(x["paid_kobo"]) if x["paid_kobo"] else ""
        charge = _money(x["charge_kobo"]) if x["charge_kobo"] else ""
        return (f'<tr class="{"coming" if coming else ""}"><td class="n">{e(x["date"])}</td><td>{e(x["title"])}{det}</td>'
                f'<td class="r">{charge}</td><td class="r">{paid}</td><td class="r">{_money(x["left_kobo"])}</td></tr>')

    body = "".join(line(x) for x in s["rows"])
    if s["coming"]:
        body += '<tr><th colspan="5" class="sub">Nights still to come</th></tr>' + "".join(line(x, True) for x in s["coming"])
    t, top = s["totals"], s["headline"]
    totals = [("Bill", t["charges_kobo"]), ("Paid in", t["paid_kobo"] + t.get("deposit_kobo", 0))]
    if t.get("deposit_kobo"):
        totals.append(("Caution deposit (refundable)", t["deposit_kobo"]))
    if t["refunded_kobo"]:
        totals.append(("Returned to you", t["refunded_kobo"]))
    if top["tone"] == "left" and t["set_aside_kobo"]:
        totals += [("Used so far", t["used_kobo"]), ("Set aside for nights to come", t["set_aside_kobo"]), ("Free to spend", t["free_kobo"])]
    tot = "".join(f"<tr><th>{e(k)}</th><td>{_money(v)}</td></tr>" for k, v in totals)
    tot += f'<tr class="grand"><th>{e(top["label"])}</th><td>{_money(top["kobo"]) if top["kobo"] else ""}</td></tr>'
    return f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Statement {e(s["number"])}</title><style>
@page {{ size: A4; margin: 16mm 14mm 18mm 14mm; @bottom-right {{ content: "Page " counter(page) " of " counter(pages);
  font-family: 'Helvetica', 'DejaVu Sans', sans-serif; font-size: 8pt; color: #888; }} }}
body {{ font-family: 'Helvetica', 'Arial', 'DejaVu Sans', sans-serif; color: #1a1a1a; font-size: 9.5pt; }}
.logo {{ max-height: 56px; max-width: 180px; margin-bottom: 6px; }}
h1 {{ font-size: 15pt; margin: 0; }} h2 {{ font-size: 18pt; color: {colour}; margin: 20px 0 6px; }}
.m {{ color: #666; font-size: 8.5pt; }}
table {{ border-collapse: collapse; }}
table.items {{ width: 100%; margin-top: 12px; }}
table.items th {{ background: {colour}; color: #fff; text-align: left; padding: 6px 7px; font-size: 8.5pt; }}
table.items td {{ padding: 6px 7px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }}
table.items tr {{ page-break-inside: avoid; }}
table.items th.sub {{ background: #f2f2f2; color: #444; }}
tr.coming td {{ color: #666; }}
.d {{ color: #666; font-size: 8.5pt; margin-top: 1px; }}
.n {{ white-space: nowrap; }} .r {{ text-align: right !important; white-space: nowrap; }}
table.totals {{ margin: 12px 0 0 auto; min-width: 50%; page-break-inside: avoid; }}
table.totals th {{ text-align: left; font-weight: normal; color: #555; padding: 3px 8px; }}
table.totals td {{ text-align: right; padding: 3px 8px; white-space: nowrap; }}
table.totals tr.grand th, table.totals tr.grand td {{ font-weight: bold; color: #1a1a1a; font-size: 12pt; border-top: 2px solid {colour}; }}
</style></head><body>
{logo}<h1>{e(h.get("name"))}</h1><div class="m">{contact}</div>
<h2>Statement</h2>
<div><b>{e(s["guest_name"])}</b> &middot; {e(room_name(s["room"]))} &middot; {e(s["stay"])}</div>
<div class="m">{e(s["number"])} &middot; made {e(s["made_at"])}</div>
<table class="items"><thead><tr><th>Date</th><th>Item</th><th class="r">Charge</th><th class="r">Paid in</th><th class="r">Left</th></tr></thead>
<tbody>{body}</tbody></table>
<table class="totals">{tot}</table>
{caution}
</body></html>"""


def render_pdf(s: dict) -> tuple[bytes, str]:
    try:
        from weasyprint import HTML
        data = HTML(string=build_html(s), url_fetcher=pdfs.pdf_url_fetcher()).write_pdf()
    except Exception as exc:  # S14
        logger.error("hosp statement: PDF failed %s: %s", s.get("number"), exc)
        raise hosp.HospError("PDF_FAILED", "The statement could not be made right now. Please try again.", 503)
    return data, f"Statement-{s['number']}.pdf"


# ---------------------------------------------------------------- sending

def _mask(email: str) -> str:
    name, _, domain = email.partition("@")
    return f"{name[:1]}••@{domain}"


def share(db, org_id: str, reservation_id: Any) -> dict:
    """What the booking panel needs to send the statement: the guest's contacts and a ready WhatsApp message."""
    r = rs._reservation(db, org_id, reservation_id)
    prop = rs._property(db, org_id, r["property_id"])
    url = link_for(r["id"])
    text = (f"Hello {r.get('guest_name')}, here is your statement from {prop.get('name')}:\n{url}\n"
            f"The link works for {LINK_DAYS} days.")
    d = folio._digits(r.get("guest_phone"))
    return {"link": url, "email": r.get("guest_email") or None, "text": text,
            "wa_link": f"https://wa.me/{d}" if d else None}


def _recently_sent(db, org_id: str, reservation_id: str) -> int:
    since = datetime.now(timezone.utc) - timedelta(hours=1)
    events = rs._rows(db.table("reservation_events").select("created_at").eq("org_id", org_id)
                      .eq("reservation_id", reservation_id).eq("kind", "statement_sent").execute())
    return sum(1 for x in events if _moment(x.get("created_at"), timezone.utc) >= since)


def _deliver(msg: dict) -> None:
    api_key = os.environ.get("RESEND_API_KEY", "")
    if not api_key:
        raise hosp.HospError("EMAIL_OFF", "Email is not set up on this server.", 503)
    try:
        import resend
        resend.api_key = api_key
        resend.Emails.send(msg)
    except Exception as exc:
        logger.error("hosp statement: email failed: %s", exc)
        raise hosp.HospError("EMAIL_FAILED", "The email did not go out. Please try again.", 503)


def send_email(db, org_id: str, user_id: Optional[str], reservation_id: Any, to: Any = None, auto: bool = False) -> dict:
    """Emails the PDF and the private link. `to` is only used when the booking has no email, and is then saved on it."""
    r = rs._reservation(db, org_id, reservation_id)
    on_file = str(r.get("guest_email") or "").strip()
    address = on_file or str(to or "").strip()
    if not address:
        raise rs._bad("There is no email on this booking. Type the guest's email.", "email")
    if len(address) > 200 or not EMAIL_RE.match(address):
        raise rs._bad("That email address does not look right.", "email")
    if _recently_sent(db, org_id, str(r["id"])) >= SENDS_PER_HOUR:
        raise hosp.HospError("RATE_LIMITED", "This statement has been sent 3 times in the last hour. Please wait before sending it again.", 429)
    s = build(db, org_id, r["id"])
    data, name = render_pdf(s)
    url = link_for(r["id"])
    hotel = s["hotel"]["name"] or "Your hotel"
    top = s["headline"]
    summary = f"{top['label']}: {_money(top['kobo'])}" if top["kobo"] else "Your bill is settled."
    text = (f"Hello {s['guest_name']},\n\nYour statement from {hotel} is attached ({s['stay']}).\n{summary}\n\n"
            f"You can also open it here for {LINK_DAYS} days:\n{url}\n")
    body = (f"<p>Hello {html.escape(str(s['guest_name'] or ''))},</p>"
            f"<p>Your statement from <b>{html.escape(str(hotel))}</b> is attached ({html.escape(s['stay'])}).<br>{html.escape(summary)}</p>"
            f'<p><a href="{html.escape(url, quote=True)}">Open your statement</a> (the link works for {LINK_DAYS} days).</p>')
    sender = os.environ.get("RESEND_FROM_EMAIL", "reports@opsra.io")
    from_name = re.sub(_UNSAFE_NAME, " ", str(hotel)).strip()[:80]
    msg = {"from": f"{from_name} <{sender}>", "to": [address],
           "subject": f"Your statement from {hotel}"[:200], "text": text, "html": body,
           "attachments": [{"filename": name, "content": list(data)}]}
    reply = str(s["hotel"].get("email") or "").strip()
    if EMAIL_RE.match(reply):
        msg["reply_to"] = reply
    _deliver(msg)
    if not on_file:
        db.table("reservations").update({"guest_email": address}).eq("org_id", org_id).eq("id", r["id"]).execute()
    rs._event(db, org_id, r["id"], "statement_sent", user_id, {"to": _mask(address), "auto": auto})
    return {"sent_to": address}


def send_after_check_out(db, org_id: str, user_id: Optional[str], reservation_id: Any) -> None:
    """The final statement, when the booking has an email. Never raises and never holds up the check-out."""
    try:
        r = rs._reservation(db, org_id, reservation_id)
        if str(r.get("guest_email") or "").strip():
            send_email(db, org_id, user_id, reservation_id, auto=True)
    except Exception as exc:  # S14
        logger.warning("hosp statement: not sent at check-out res=%s: %s", reservation_id, exc)


def check_out_copy(org_id: str, user_id: Optional[str], reservation_id: Any) -> None:
    """Run after the check-out reply has gone. The request's database client is closed by then, so this opens its own."""
    db = None
    try:
        from app.database import close_client_sessions, get_supabase
        db = get_supabase()
        send_after_check_out(db, org_id, user_id, reservation_id)
    except Exception as exc:  # S14
        logger.warning("hosp statement: check-out copy failed res=%s: %s", reservation_id, exc)
    finally:
        if db is not None:
            try:
                close_client_sessions(db)
            except Exception:
                pass


# ---------------------------------------------------------------- the guest's page

def _by_token(db, token: str) -> tuple[str, str]:
    rid = read_token(token)
    rows = rs._rows(db.table("reservations").select("id, org_id").eq("id", rid).limit(1).execute()) if rid else []
    if not rows:
        raise hosp.HospError("NOT_FOUND", "This link is not valid any more. Please ask the hotel to send it again.", 404)
    return str(rows[0]["org_id"]), str(rows[0]["id"])


def public_view(db, token: str) -> dict:
    return build(db, *_by_token(db, token))


def public_pdf(db, token: str) -> tuple[bytes, str]:
    return render_pdf(public_view(db, token))
