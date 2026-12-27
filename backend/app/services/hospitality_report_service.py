"""
backend/app/services/hospitality_report_service.py
HOSP-7c - the hotel report an owner downloads (PDF) or gets by email, for any period of up to 92 days.

  occupancy       room nights sold / room nights for sale (rooms taken out of sale are not counted)
  ADR             room revenue / room nights sold          (average daily rate)
  RevPAR          room revenue / room nights for sale      (revenue per available room)
  revenue         rooms + restaurant + bar + room service + mini-bar, and sales by menu section
  top dishes      most sold menu items
  stock           what the stock is worth now (cost), and wastage in the period
  cleaning        housekeeping jobs done and how long a room takes

Room revenue counts only the nights of guests who actually checked in (checked in or out), using the rate frozen on each night.
Restaurant, bar and room-service figures are settled orders, before VAT and service charge. Days are Lagos days. Money is kobo, except
stock value and wastage which are naira as in the stock reports. Managers only: the route enforces it.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import orders_service as orders_svc
from app.services import business_report_service as biz
from app.services import hospitality_recon_service as recon
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_report_service as hsr
from app.services import hospitality_topup_panel_service as topanel
from app.services import reservation_service as rs
from app.services import short_stay_service as short_stays

logger = logging.getLogger(__name__)
MAX_DAYS = 92
OUTLET = {"restaurant": "Restaurant", "bar": "Bar", "room_service": "Room service", "games": "Games"}
SOURCE = {"walk_in": "Walk-in", "phone": "Phone", "whatsapp": "WhatsApp", "staff": "Booked by staff", "online": "Website and links"}


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def _safe(label: str, fn, default):
    try:
        return fn()
    except Exception:
        logger.warning("hotel report: %s failed", label, exc_info=True)
        return default


def check_period(start: Optional[date], end: Optional[date]) -> tuple:
    end = end or recon.today()
    start = start or (end - timedelta(days=6))
    if start > end:
        raise hosp.HospError("VALIDATION_ERROR", "The start date is after the end date.", 422, "start")
    if (end - start).days + 1 > MAX_DAYS:
        raise hosp.HospError("VALIDATION_ERROR", f"Please choose {MAX_DAYS} days or fewer.", 422, "end")
    return start, end


def _out_of_sale(db, org_id: str, units: list, res: list, start: date, end: date) -> int:
    """Room nights that could not be sold: the room was blocked or is out of service. A night that was sold is never taken away."""
    ids = {str(u["id"]) for u in units}
    blocks = _safe("blocks", lambda: rs._rows(db.table("unit_blocks").select("unit_id, start_date, end_date").eq("org_id", org_id).execute()), [])
    spans, last_end = [], {}
    for b in blocks:
        uid = str(b.get("unit_id"))
        if uid not in ids:
            continue
        s, e = date.fromisoformat(str(b["start_date"])[:10]), date.fromisoformat(str(b["end_date"])[:10])     # end is the day it is back
        spans.append((uid, s, e))
        last_end[uid] = max(e, last_end.get(uid, e))
    today = recon.today()
    for u in units:                       # still out of service after the date it was expected back (or with no dates at all)
        if u.get("hk_status") == "out_of_service":
            uid = str(u["id"])
            spans.append((uid, min(last_end.get(uid, today), today), today + timedelta(days=1)))
    out = set()
    for uid, s, e in spans:
        d, stop = max(start, s), min(end + timedelta(days=1), e)
        while d < stop:
            out.add((uid, d.isoformat()))
            d += timedelta(days=1)
    sold = {(str(r.get("unit_id")), str(n.get("date"))[:10]) for r in res for n in (r.get("nightly_rates") or [])}
    return len(out - sold)


def _rooms(db, org_id: str, pid: str, start: date, end: date) -> dict:
    days = (end - start).days + 1
    units = rs._rows(db.table("units").select("id, is_active, hk_status").eq("org_id", org_id).eq("property_id", pid).eq("is_active", True).execute())
    ids = {str(u["id"]) for u in units}
    res = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", pid).in_("status", ["checked_in", "checked_out"])
                   .lt("check_in", (end + timedelta(days=1)).isoformat()).gt("check_out", start.isoformat()).execute())
    blocked_nights = _out_of_sale(db, org_id, units, res, start, end)
    available = max(0, len(units) * days - blocked_nights)
    short = short_stays.earned(db, org_id, pid, start, end)        # SHORT-STAY-1: not room nights, counted on the day they started
    by_day = {(start + timedelta(days=i)).isoformat(): [0, 0] for i in range(days)}
    by_source: dict = {}
    for r in res:
        for n in folio.in_opsra(r):
            d = str(n.get("date"))[:10]
            if d in by_day:
                by_day[d][0] += 1
                by_day[d][1] += _int(n.get("rate_kobo"))
                s = by_source.setdefault(r.get("source") or "staff", [0, 0])
                s[0] += 1
                s[1] += _int(n.get("rate_kobo"))
    sold = sum(v[0] for v in by_day.values())
    revenue = sum(v[1] for v in by_day.values())         # nights only: the daily rate and RevPAR are about room nights
    for r, kobo in short:                                 # SHORT-STAY-REV-1: their money shows by day and by channel
        d = str(r.get("check_in"))[:10]
        if d in by_day:
            by_day[d][1] += kobo
            by_source.setdefault(r.get("source") or "staff", [0, 0])[1] += kobo
    return {"units": len(units), "available_nights": available, "sold_nights": sold, "revenue_kobo": revenue,
            "short_stays": len(short), "short_stay_revenue_kobo": sum(kobo for _r, kobo in short),
            "occupancy_pct": round(100 * sold / available, 1) if available else 0,
            "adr_kobo": round(revenue / sold) if sold else 0, "revpar_kobo": round(revenue / available) if available else 0,
            "by_day": [{"date": d, "sold": v[0], "revenue_kobo": v[1]} for d, v in by_day.items()],
            "by_source": sorted(({"source": k, "label": SOURCE.get(k, k), "nights": v[0], "revenue_kobo": v[1]} for k, v in by_source.items()), key=lambda x: -x["revenue_kobo"])}


def _sales(db, org_id: str, pid: str, start: date, end: date) -> dict:
    lo, hi = recon._window(start)[0], recon._window(end)[1]
    orders = [o for o in rs._rows(db.table("pos_orders").select("id, status, settled_at").eq("org_id", org_id).eq("property_id", pid).in_("status", ["paid", "charged"])
                                  .gt("settled_at", (lo - timedelta(seconds=1)).isoformat()).lt("settled_at", hi.isoformat()).execute())
              if (recon._lagos_day(o.get("settled_at")) or date.min) >= start and (recon._lagos_day(o.get("settled_at")) or date.max) <= end]
    lines = []
    if orders:
        lines = [ln for ln in rs._rows(db.table("pos_order_lines").select("order_id, menu_item_id, name, outlet, price_kobo, quantity, status, comp, discount_kobo").eq("org_id", org_id)
                                       .in_("order_id", [str(o["id"]) for o in orders]).execute()) if ln.get("status") != "void"]
    cats = {str(m["id"]): m.get("category") for m in rs._rows(db.table("menu_items").select("id, category").eq("org_id", org_id).eq("property_id", pid).execute())}
    by_outlet = {k: 0 for k in OUTLET}
    sections: dict = {}
    dishes: dict = {}
    for ln in lines:
        amt = orders_svc.line_net(ln)
        out = ln.get("outlet") if ln.get("outlet") in by_outlet else "restaurant"
        by_outlet[out] += amt
        sec = cats.get(str(ln.get("menu_item_id"))) or "No section"
        s = sections.setdefault((out, sec), [0, 0])
        s[0] += _int(ln.get("quantity"))
        s[1] += amt
        dsh = dishes.setdefault((ln.get("name") or "Item", out), [0, 0])
        dsh[0] += _int(ln.get("quantity"))
        dsh[1] += amt
    mini = sum(_int(c.get("total_kobo")) for c in _safe("minibar", lambda: rs._rows(db.table("minibar_checks").select("total_kobo, billed, checked_at").eq("org_id", org_id).eq("property_id", pid).eq("billed", True).execute()), [])
               if start <= (recon._lagos_day(c.get("checked_at")) or date.min) <= end)
    return {"by_outlet": by_outlet, "minibar_kobo": mini,
            "sections": sorted(({"outlet": OUTLET[o], "section": s, "quantity": v[0], "amount_kobo": v[1]} for (o, s), v in sections.items()), key=lambda x: -x["amount_kobo"]),
            "dishes": sorted(({"name": n, "outlet": OUTLET[o], "quantity": v[0], "amount_kobo": v[1]} for (n, o), v in dishes.items()), key=lambda x: (-x["quantity"], -x["amount_kobo"]))[:10]}


def _services(db, org_id: str, pid: str, start: date, end: date) -> int:
    """SERVICES-1: laundry and other services put on a bill in the period."""
    rows = rs._rows(db.table("hotel_guest_requests").select("total_kobo, folio_entry_id, updated_at").eq("org_id", org_id).eq("property_id", pid).eq("status", "done").execute())
    return sum(_int(r.get("total_kobo")) for r in rows if r.get("folio_entry_id") and start <= (recon._lagos_day(r.get("updated_at")) or date.min) <= end)


def _wastage(db, org_id: str, pid: str, start: date, end: date) -> dict:
    sc = hsr._scope(db, org_id, pid)
    moves = [m for m in hsr._moves(db, org_id, list(sc["items"]), None)
             if hsr.bucket(m) in ("wasted", "lost") and hsr._num(m.get("d_on_hand")) < 0 and start <= (recon._lagos_day(m.get("created_at")) or date.min) <= end]
    total, by_item = Decimal(0), {}
    for m in moves:
        it = sc["items"][str(m["item_id"])]
        pid2 = str(it["product_id"])
        qty = -hsr._num(m.get("d_on_hand"))
        cost = m.get("unit_cost") if m.get("unit_cost") is not None else it.get("cost_price")
        v = hsr._money(cost) * qty
        total += v
        r = by_item.setdefault(pid2, {"label": sc["products"][pid2].get("title"), "value": Decimal(0), "times": 0})
        r["value"] += v
        r["times"] += 1
    items = sorted(by_item.values(), key=lambda r: -r["value"])[:5]
    return {"events": len(moves), "total": hsr._round(total), "items": [{"label": r["label"], "times": r["times"], "value": hsr._round(r["value"])} for r in items]}


def _cleaning(db, org_id: str, pid: str, start: date, end: date) -> dict:
    mins = []
    for t in rs._rows(db.table("hk_tasks").select("status, started_at, finished_at").eq("org_id", org_id).eq("property_id", pid).in_("status", ["inspect", "done"]).execute()):
        fin, st = recon._lagos_day(t.get("finished_at")), hsr._when(t.get("started_at"))
        end_t = hsr._when(t.get("finished_at"))
        if not fin or not st or not end_t or not (start <= fin <= end):
            continue
        m = (end_t - st).total_seconds() / 60
        if 0 < m <= 600:
            mins.append(m)
    return {"done": len(mins), "avg_minutes": round(sum(mins) / len(mins)) if mins else 0, "fastest_minutes": round(min(mins)) if mins else 0, "slowest_minutes": round(max(mins)) if mins else 0}


def report(db, org_id: str, property_id: Any, start: Optional[date] = None, end: Optional[date] = None) -> dict:
    prop = hosp._property(db, org_id, property_id)
    pid = str(prop["id"])
    start, end = check_period(start, end)
    rooms = _rooms(db, org_id, pid, start, end)
    sales = _sales(db, org_id, pid, start, end)
    rows = [("rooms", "Rooms and shortlets", rooms["revenue_kobo"])] + [(k, v, sales["by_outlet"][k]) for k, v in OUTLET.items() if k != "games" or sales["by_outlet"][k]] + [("minibar", "Mini-bar", sales["minibar_kobo"])]
    if rooms["short_stay_revenue_kobo"]:                  # SHORT-STAY-REV-1
        rows.insert(1, ("short_stays", "Short stays", rooms["short_stay_revenue_kobo"]))
    services = _safe("services", lambda: _services(db, org_id, pid, start, end), 0)     # SERVICES-1
    if services:
        rows.append(("services", "Laundry and services", services))
    total = sum(r[2] for r in rows)
    stock = _safe("stock value", lambda: hsr.stock_value(db, org_id, pid, True), {"total": 0, "missing_cost": 0, "places": []})
    return {"property": {"id": pid, "name": prop.get("name")}, "start": start.isoformat(), "end": end.isoformat(), "days": (end - start).days + 1,
            "filters": {"property": prop.get("name")}, "rooms": rooms,
            "revenue": {"total_kobo": total, "departments": [{"key": k, "label": l, "amount_kobo": a, "pct": round(100 * a / total) if total else 0} for k, l, a in rows], "sections": sales["sections"]},
            "top_dishes": sales["dishes"],
            "stock": {"value": stock.get("total", 0), "missing_cost": stock.get("missing_cost", 0), "places": stock.get("places", [])},
            "wastage": _safe("wastage", lambda: _wastage(db, org_id, pid, start, end), {"events": 0, "total": 0, "items": []}),
            "cleaning": _safe("cleaning", lambda: _cleaning(db, org_id, pid, start, end), {"done": 0, "avg_minutes": 0, "fastest_minutes": 0, "slowest_minutes": 0}),
            "spending": _safe("spending money", lambda: topanel.report_block(db, org_id, pid, start, end), None)}


# ---------------------------------------------------------------- PDF and email
def _k(kobo: Any) -> str:
    return biz._m(Decimal(_int(kobo)) / 100)


def hotel_html(data: dict, settings: dict) -> str:
    r, rev = data["rooms"], data["revenue"]
    e, nd = biz._e, biz.pdf._nice_date
    body = biz._tiles([("Occupancy", f'{r["occupancy_pct"]}%'), ("Average daily rate", _k(r["adr_kobo"])), ("RevPAR", _k(r["revpar_kobo"])), ("Total revenue", _k(rev["total_kobo"]))])
    body += f'<p class="none">{r["sold_nights"]} of {r["available_nights"]} room nights sold ({r["units"]} rooms, {data["days"]} days). Room revenue counts guests who checked in. {r["short_stays"]} short stay{"" if r["short_stays"] == 1 else "s"} earned {_k(r["short_stay_revenue_kobo"])}; they are in revenue but not in room nights or the daily rate.</p>'
    body += "<h2>Revenue by department</h2>" + biz._table(["Department", "Amount", "Share"], [[e(d["label"]), _k(d["amount_kobo"]), f'{d["pct"]}%'] for d in rev["departments"]], (1, 2))
    body += "<h2>Sales by menu section</h2>" + biz._table(["Place", "Section", "Sold", "Amount"], [[e(s["outlet"]), e(s["section"]), s["quantity"], _k(s["amount_kobo"])] for s in rev["sections"]], (2, 3))
    body += "<h2>Top dishes and drinks</h2>" + biz._table(["Item", "Place", "Sold", "Amount"], [[e(d["name"]), e(d["outlet"]), d["quantity"], _k(d["amount_kobo"])] for d in data["top_dishes"]], (2, 3))
    body += "<h2>Where bookings came from</h2>" + biz._table(["Source", "Room nights", "Room revenue"], [[e(s["label"]), s["nights"], _k(s["revenue_kobo"])] for s in r["by_source"]], (1, 2))
    body += "<h2>Day by day</h2>" + biz._table(["Day", "Rooms sold", "Room revenue"], [[nd(d["date"]), d["sold"], _k(d["revenue_kobo"])] for d in r["by_day"]], (1, 2))
    sp = data.get("spending")
    if sp and (sp["in_kobo"] or sp["held_kobo"] or sp["to_return_kobo"] or sp["returned_kobo"]):
        body += "<h2>Spending money</h2>" + f'<p class="none">{e(sp["note"])}</p>'
        body += biz._tiles([("Money in", _k(sp["in_kobo"])), ("By card", _k(sp["in_card_kobo"])), ("By bank transfer", _k(sp["in_transfer_kobo"])), ("Held for guests in the hotel", _k(sp["held_kobo"]))])
        body += biz._table(["Day", "Card", "Bank transfer", "Top-ups"], [[nd(x["date"]), _k(x["card_kobo"]), _k(x["transfer_kobo"]), x["count"]] for x in sp["by_day"] if x["count"]], (1, 2, 3))
        body += biz._table(["Paid into", "Top-ups", "Amount"], [[e(x["label"]), x["count"], _k(x["kobo"])] for x in sp["by_account"]], (1, 2))
        body += biz._table(["Guest in the hotel", "Room", "Added", "Spent", "Still held"], [[e(x["guest_name"] or ""), e(str(x["unit_number"] or "")), _k(x["added_kobo"]), _k(x["spent_kobo"]), _k(x["held_kobo"])] for x in sp["held"]], (2, 3, 4))
        body += biz._tiles([("Returned in the period", _k(sp["returned_kobo"])), ("Still to return", _k(sp["to_return_kobo"])), ("Not received (transfers)", _k(sp["not_received_kobo"]))])
    st, w, c = data["stock"], data["wastage"], data["cleaning"]
    body += "<h2>Stock and wastage</h2>" + biz._tiles([("Stock worth (at cost)", biz._m(st["value"])), ("Wasted in period", biz._m(w["total"])), ("Wastage events", w["events"]), ("Items without a cost", st["missing_cost"])])
    body += biz._table(["Wasted item", "Times", "Value"], [[e(i["label"]), i["times"], biz._m(i["value"])] for i in w["items"]], (1, 2))
    body += "<h2>Cleaning</h2>" + biz._tiles([("Rooms cleaned", c["done"]), ("Average time", f'{c["avg_minutes"]} min'), ("Fastest", f'{c["fastest_minutes"]} min'), ("Slowest", f'{c["slowest_minutes"]} min')])
    return biz._page(settings, "Hotel report", data, body)


def hotel_pdf(data: dict, settings: dict) -> tuple:
    s, e = data["start"], data["end"]
    return biz._render(hotel_html(data, settings), f"hotel-report-{s}.pdf" if s == e else f"hotel-report-{s}-to-{e}.pdf")


def summary_lines(data: dict) -> list:
    r, rev = data["rooms"], data["revenue"]
    out = [f'{data["property"]["name"]}: occupancy {r["occupancy_pct"]}%, average daily rate {_k(r["adr_kobo"])}, RevPAR {_k(r["revpar_kobo"])}',
            f'Total revenue {_k(rev["total_kobo"])} (room nights {_k(rev["departments"][0]["amount_kobo"])}, short stays {_k(r.get("short_stay_revenue_kobo"))})',
            f'Stock worth {biz._m(data["stock"]["value"])} at cost; wasted in the period {biz._m(data["wastage"]["total"])}']
    sp = data.get("spending")
    if sp and sp["in_kobo"]:
        out.append(f'Spending money added by guests {_k(sp["in_kobo"])} (not counted as revenue); held for guests in the hotel {_k(sp["held_kobo"])}')
    return out


def weekly_parts(db, org_id: str, start: date, end: date, settings: dict) -> tuple:
    """For the weekly owner email: one summary block and one PDF per property. Nothing (and no error) for a business with no property."""
    lines, files = [], []
    for p in rs._rows(db.table("properties").select("id").eq("org_id", org_id).execute())[:5]:
        try:
            data = report(db, org_id, p["id"], start, end)
            pdf_bytes, name = hotel_pdf(data, settings)
            lines += [""] + summary_lines(data)
            files.append((name, pdf_bytes))
        except Exception:
            logger.warning("hotel report: weekly part failed property=%s", p.get("id"), exc_info=True)
    return lines, files


def email(db, org_id: str, property_id: Any, start: Optional[date], end: Optional[date]) -> list:
    """Send the hotel report now to the report emails. Returns the addresses; raises HospError when there is nobody to send to or it did not go out."""
    import html as _html
    from app.services import invoice_service as inv
    from app.services import report_email_service as mail
    st = inv.get_settings(db, org_id)
    to = mail.recipients(db, org_id, st)
    if not to:
        raise hosp.HospError("VALIDATION_ERROR", "Add an email address to send reports to first (Invoices settings, report emails).", 422)
    data = report(db, org_id, property_id, start, end)
    pdf_bytes, name = hotel_pdf(data, st)
    if not pdf_bytes:
        raise hosp.HospError("INTEGRATION_ERROR", "The PDF could not be made. Please try again.", 503)
    business = st.get("business_name") or data["property"]["name"] or "Your business"
    lines = [f'Hotel report for {biz.pdf._nice_date(data["start"])} to {biz.pdf._nice_date(data["end"])}.', ""] + summary_lines(data)
    body = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">' + "".join(f'<p style="margin:4px 0">{_html.escape(x)}</p>' for x in lines) + "</div>"
    if not mail._send_raw(to, business, f"{business}: hotel report", body, "\n".join(lines), [(name, pdf_bytes)]):
        raise hosp.HospError("INTEGRATION_ERROR", "The email did not go out. Please try again.", 503)
    return to
