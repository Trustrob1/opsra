"""
app/services/report_email_service.py
------------------------------------
REPORT-1 - reports emailed to the owner.

  daily_all(db, now)    every business with daily_sales_report on, 7pm Lagos (REPORT-NIGHT-1): today's sales by region
                        and opening / closing stock per product by region in the email, stock by size as a CSV,
                        plus the sales report PDF + CSV
  weekly_all(db, now)   every business with weekly_reports on: last Monday-Sunday's sales report, plus the inventory
                        report when stock is on
  send_daily(db, org_id, day) / send_weekly(db, org_id, week_end)   one business (also used by "Send now")

Who gets them: invoice_settings.report_emails, else the business's owner logins.
Each business is claimed with a conditional update of last_daily_report_on / last_weekly_report_on first, so a retried
or doubled beat never sends the same report twice. Never raises (S14); failures are logged.
"""
from __future__ import annotations

import html
import logging
import os
import re
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from app.services import business_report_service as biz
from app.services import invoice_service as inv
from app.utils.org_gates import is_org_active

logger = logging.getLogger(__name__)

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_RECIPIENTS = 10


def _rows(res) -> list:
    return (res.data or []) if res else []


def clean_emails(values) -> list:
    out = []
    for v in values or []:
        v = str(v or "").strip().lower()
        if v and EMAIL_RE.match(v) and v not in out:
            out.append(v)
    return out[:MAX_RECIPIENTS]


def recipients(db, org_id: str, settings: Optional[dict] = None) -> list:
    st = settings or inv.get_settings(db, org_id)
    to = clean_emails(st.get("report_emails"))
    if to:
        return to
    from app.services import stock_alert_service
    return clean_emails(stock_alert_service._owner_emails(db, org_id))


def lagos_today(now: Optional[datetime] = None) -> date:
    return (now or datetime.now(timezone.utc)).astimezone(inv.LAGOS).date()


def _money(v) -> str:
    return biz.pdf.money(v)


def _send(to: list, business: str, subject: str, lines: list, files: list) -> int:
    api_key = os.environ.get("RESEND_API_KEY", "")
    if not api_key or not to:
        return 0
    sender = os.environ.get("RESEND_FROM_EMAIL", "reports@opsra.io")
    text = "\n".join(lines) + "\n\nThe full report is attached as a PDF, with a CSV you can open in a spreadsheet."
    body = ('<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">'
            + "".join(f"<p style=\"margin:4px 0\">{html.escape(l)}</p>" for l in lines)
            + '<p style="color:#666;font-size:13px">The full report is attached as a PDF, with a CSV you can open '
              'in a spreadsheet.</p></div>')
    clean = re.sub(r"[^\w .&'-]", "", business or "")[:60].strip() or "Opsra"
    try:
        import resend
        resend.api_key = api_key
        resend.Emails.send({"from": f"{clean} reports <{sender}>", "to": to, "subject": subject[:200], "text": text,
                            "html": body,
                            "attachments": [{"filename": n, "content": list(d)} for n, d in files if d]})
        return len(to)
    except Exception as exc:
        logger.error("report_email: send failed subject=%s: %s", subject, exc)
        return 0


def _sales_files(data: dict, settings: dict) -> list:
    pdf_bytes, name = biz.sales_pdf(data, settings)
    return [(name, pdf_bytes), (biz.filename("sales", data, "csv"), biz.sales_csv(data).encode("utf-8-sig"))]


def _sales_lines(data: dict) -> list:
    t = data["totals"]
    lines = [f"Sales: {t['count']} worth {_money(t['value'])}",
             f"Money received: {_money(t['received'])} ({t['payments']} payment{'s' if t['payments'] != 1 else ''})",
             f"Still owed on these sales: {_money(t['owed'])}"]
    if data["by_rep"]:
        top = data["by_rep"][0]
        lines.append(f"Top rep: {top['name']} ({top['count']} sale{'s' if top['count'] != 1 else ''}, {_money(top['value'])})")
    return lines


# ───────────────────────────── REPORT-NIGHT-1: the 7pm daily report ─────────────────────────────

DAILY_HOUR = 19          # the daily report goes out at 7pm Lagos time and covers that day


def _day_start(day: date) -> datetime:
    return datetime.combine(day, datetime.min.time(), tzinfo=inv.LAGOS)


def _short_region(name: Optional[str]) -> str:
    name = (name or "").strip()
    return re.sub(r"\s+sales$", "", name, flags=re.I) or name or "No region"


def region_sales(db, org_id: str, day: date) -> list:
    """Sales dated `day` by region, from the sales records (Opsra invoices and any imported sheet rows)."""
    rows = _rows(db.table("direct_sales").select("region, units, amount").eq("org_id", org_id)
                 .eq("sale_date", day.isoformat()).limit(5000).execute())
    acc: dict = {}
    for r in rows:
        k = _short_region(r.get("region"))
        a = acc.setdefault(k, {"region": k, "units": 0, "amount": 0.0})
        a["units"] += int(float(r.get("units") or 0))
        a["amount"] += float(r.get("amount") or 0)
    return sorted(acc.values(), key=lambda x: -x["amount"])


def late_sales(db, org_id: str, day: date) -> dict:
    """Sales dated the day before that were recorded after that night's report went out."""
    prev = day - timedelta(days=1)
    cut = (_day_start(prev) + timedelta(hours=DAILY_HOUR)).astimezone(timezone.utc).isoformat()
    rows = _rows(db.table("direct_sales").select("units, amount, created_at").eq("org_id", org_id)
                 .eq("sale_date", prev.isoformat()).gte("created_at", cut).limit(2000).execute())
    return {"day": prev, "units": sum(int(float(r.get("units") or 0)) for r in rows),
            "amount": sum(float(r.get("amount") or 0) for r in rows), "count": len(rows)}


def stock_day(db, org_id: str, day: date, until: datetime) -> dict:
    """Opening (start of `day`) and closing (at `until`) units on hand per product, by region.
    Worked back from today's counts through the stock history, so it is right even if run later."""
    start = _day_start(day)
    locs = {l["id"]: l for l in _rows(db.table("stock_locations").select("id, name, region").eq("org_id", org_id).execute())}
    items = {i["id"]: i for i in _rows(db.table("stock_items").select("id, product_id, variant").eq("org_id", org_id)
                                        .limit(10000).execute())}
    levels = _rows(db.table("stock_levels").select("item_id, location_id, on_hand").eq("org_id", org_id).limit(20000).execute())
    moves = _rows(db.table("stock_moves").select("item_id, location_id, d_on_hand, created_at").eq("org_id", org_id)
                  .gte("created_at", start.astimezone(timezone.utc).isoformat()).limit(50000).execute())
    pids = list({i["product_id"] for i in items.values()})
    titles = {p["id"]: p.get("title") or "Product" for p in _rows(db.table("products").select("id, title").eq("org_id", org_id)
                                                                   .in_("id", pids).execute())} if pids else {}
    cut = until.astimezone(timezone.utc).isoformat()
    after: dict = {}
    during: dict = {}
    for m in moves:
        k = (m["item_id"], m["location_id"])
        d = int(m.get("d_on_hand") or 0)
        if str(m.get("created_at") or "") > cut:
            after[k] = after.get(k, 0) + d
        else:
            during[k] = during.get(k, 0) + d
    region_of = lambda lid: _short_region((locs.get(lid) or {}).get("region") or (locs.get(lid) or {}).get("name"))
    table: dict = {}      # (title, region) -> [opening, closing]
    sizes: list = []
    for lv in levels:
        it = items.get(lv["item_id"])
        if not it:
            continue
        k = (lv["item_id"], lv["location_id"])
        close = int(lv.get("on_hand") or 0) - after.get(k, 0)
        opening = close - during.get(k, 0)
        title, reg = titles.get(it["product_id"], "Product"), region_of(lv["location_id"])
        t = table.setdefault((title, reg), [0, 0])
        t[0] += opening
        t[1] += close
        if opening or close:
            sizes.append({"product": title, "size": it.get("variant") or "", "location": (locs.get(lv["location_id"]) or {}).get("name"),
                          "region": reg, "opening": opening, "closing": close})
    regions = sorted({r for (_, r) in table})
    products = sorted({t for (t, _) in table if any(table.get((t, r), [0, 0]) != [0, 0] for r in regions)}, key=str.lower)
    return {"regions": regions, "products": products, "cells": table,
            "sizes": sorted(sizes, key=lambda x: (x["region"], x["product"].lower(), x["size"]))}


def _stock_csv(data: dict) -> bytes:
    import csv, io
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Region", "Location", "Product", "Size", "Opening", "Closing", "Change"])
    for r in data["sizes"]:
        w.writerow([r["region"], r["location"], r["product"], r["size"], r["opening"], r["closing"], r["closing"] - r["opening"]])
    return buf.getvalue().encode("utf-8-sig")


def _naira(v) -> str:
    return "\u20a6" + f"{float(v or 0):,.0f}"


def _night_html(business: str, day: date, sales: list, late: dict, stock: Optional[dict], trips: Optional[dict] = None) -> tuple:
    esc = html.escape
    td = 'style="padding:6px 10px;border-bottom:1px solid #eee"'
    tdr = 'style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right"'
    th = 'style="padding:6px 10px;text-align:left;background:#f4f6f8;font-weight:bold"'
    thr = 'style="padding:6px 10px;text-align:right;background:#f4f6f8;font-weight:bold"'
    tot = 'style="padding:6px 10px;text-align:right;font-weight:bold;border-top:2px solid #333"'
    totl = 'style="padding:6px 10px;font-weight:bold;border-top:2px solid #333"'
    tbl = '<table style="border-collapse:collapse;font-size:14px;margin:6px 0 18px;min-width:320px">'
    h, t = [], []
    h.append(f'<h2 style="font-size:18px;margin:0 0 4px">{esc(business)}</h2>'
             f'<p style="margin:0 0 16px;color:#555">Sales and stock for {esc(day.strftime("%A %d %B %Y"))}</p>')
    t += [f"{business}: sales and stock for {day.strftime('%A %d %B %Y')}", ""]
    # sales
    h.append('<h3 style="font-size:16px;margin:0">Sales by region</h3>')
    t.append("SALES BY REGION")
    if sales:
        units = sum(r["units"] for r in sales)
        amount = sum(r["amount"] for r in sales)
        rows = "".join(f'<tr><td {td}>{esc(r["region"])}</td><td {tdr}>{r["units"]:,}</td><td {tdr}>{_naira(r["amount"])}</td></tr>'
                       for r in sales)
        h.append(f'{tbl}<tr><th {th}>Region</th><th {thr}>Items sold</th><th {thr}>Amount</th></tr>{rows}'
                 f'<tr><td {totl}>Total</td><td {tot}>{units:,}</td><td {tot}>{_naira(amount)}</td></tr></table>')
        t += [f"{r['region']}: {r['units']} items, {_naira(r['amount'])}" for r in sales] + [f"Total: {units} items, {_naira(amount)}"]
    else:
        h.append('<p style="margin:6px 0 18px">No sales recorded today.</p>')
        t.append("No sales recorded today.")
    if late["count"]:
        note = (f"Recorded after last night's report: {late['units']} item{'s' if late['units'] != 1 else ''}, "
                f"{_naira(late['amount'])}, dated {late['day'].strftime('%a %d %b')}. They are not in today's total.")
        h.append(f'<p style="margin:-10px 0 18px;color:#8A4B00">{esc(note)}</p>')
        t.append(note)
    # stock
    if stock and stock["products"]:
        t += ["", "STOCK (units on hand: opening this morning, closing now)"]
        for reg in stock["regions"] + ["All regions"]:
            cells = [(p, stock["cells"].get((p, reg), [0, 0])) if reg != "All regions" else
                     (p, [sum(stock["cells"].get((p, r), [0, 0])[0] for r in stock["regions"]),
                          sum(stock["cells"].get((p, r), [0, 0])[1] for r in stock["regions"])]) for p in stock["products"]]
            cells = [(p, c) for p, c in cells if c != [0, 0]]
            if not cells or (reg == "All regions" and len(stock["regions"]) < 2):
                continue
            o, c = sum(x[1][0] for x in cells), sum(x[1][1] for x in cells)
            rows = "".join(f'<tr><td {td}>{esc(p)}</td><td {tdr}>{a:,}</td><td {tdr}>{b:,}</td></tr>' for p, (a, b) in cells)
            h.append(f'<h3 style="font-size:16px;margin:0">Stock: {esc(reg)}</h3>{tbl}'
                     f'<tr><th {th}>Product</th><th {thr}>Opening</th><th {thr}>Closing</th></tr>{rows}'
                     f'<tr><td {totl}>Total</td><td {tot}>{o:,}</td><td {tot}>{c:,}</td></tr></table>')
            t += ["", f"{reg}:"] + [f"  {p}: {a} -> {b}" for p, (a, b) in cells] + [f"  Total: {o} -> {c}"]
        h.append('<p style="color:#666;font-size:13px">Opening is the count at the start of the day, closing is the count '
                 'when this report was made. Sizes and locations are in the attached spreadsheet.</p>')
    # DELIVERY-3: deliveries
    if trips:
        dl = [f"Delivered today: {trips['delivered']}" + (f" ({trips['on_time']} on time, {trips['late']} late)" if trips['delivered'] else "")]
        if trips["failed"]:
            dl.append(f"Couldn't deliver today: {trips['failed']}")
        if trips["booked_open"]:
            dl.append(f"Booked for today and not delivered yet: {trips['booked_open']}")
        dl.append(f"Orders waiting to be booked: {trips['waiting']}"
                  + (f" ({trips['overdue']} paid and waiting {trips['overdue_days']}+ days)" if trips["overdue"] else ""))
        if trips["collect"]:
            dl.append(f"Delivered, money still to collect: {trips['collect']} ({_naira(trips['collect_amount'])})")
        h.append('<h3 style="font-size:16px;margin:0">Deliveries</h3><ul style="margin:6px 0 18px;padding-left:20px;font-size:14px">'
                 + "".join(f"<li>{esc(x)}</li>" for x in dl) + "</ul>")
        t += ["", "DELIVERIES"] + dl
    body = '<div style="font-family:Arial,sans-serif;color:#222">' + "".join(h) + "</div>"
    return body, "\n".join(t)


def _send_raw(to: list, business: str, subject: str, body: str, text: str, files: list) -> int:
    api_key = os.environ.get("RESEND_API_KEY", "")
    if not api_key or not to:
        return 0
    sender = os.environ.get("RESEND_FROM_EMAIL", "reports@opsra.io")
    clean = re.sub(r"[^\w .&'-]", "", business or "")[:60].strip() or "Opsra"
    try:
        import resend
        resend.api_key = api_key
        resend.Emails.send({"from": f"{clean} reports <{sender}>", "to": to, "subject": subject[:200], "text": text,
                            "html": body, "attachments": [{"filename": n, "content": list(d)} for n, d in files if d]})
        return len(to)
    except Exception as exc:
        logger.error("report_email: send failed subject=%s: %s", subject, exc)
        return 0


def send_daily(db, org_id: str, day: date, until: Optional[datetime] = None) -> int:
    """REPORT-NIGHT-1: today's sales by region and opening / closing stock per product by region (sent at 7pm)."""
    st = inv.get_settings(db, org_id)
    to = recipients(db, org_id, st)
    if not to:
        return 0
    until = min(until or datetime.now(timezone.utc), _day_start(day) + timedelta(days=1))
    business = st.get("business_name") or "Your business"
    sales = region_sales(db, org_id, day)
    late = late_sales(db, org_id, day)
    stock = None
    files = []
    try:
        from app.services import inventory_service as stock_svc
        if stock_svc.stock_on(db, org_id):
            stock = stock_day(db, org_id, day, until)
            files.append((f"stock-{day.isoformat()}.csv", _stock_csv(stock)))
    except Exception as exc:
        logger.error("report_email: stock part failed org=%s: %s", org_id, exc)
    try:
        files += _sales_files(biz.sales_data(db, org_id, day, day), st)
    except Exception as exc:
        logger.error("report_email: sales files failed org=%s: %s", org_id, exc)
    trips = None
    try:
        from app.services import delivery_service
        trips = delivery_service.day_lines(db, org_id, day)
    except Exception as exc:
        logger.error("report_email: delivery part failed org=%s: %s", org_id, exc)
    body, text = _night_html(business, day, sales, late, stock, trips)
    return _send_raw(to, business, f"{business}: sales and stock for {day.strftime('%a %d %b %Y')}", body, text, files)


def send_weekly(db, org_id: str, week_end: date) -> int:
    st = inv.get_settings(db, org_id)
    to = recipients(db, org_id, st)
    if not to:
        return 0
    start = week_end - timedelta(days=6)
    data = biz.sales_data(db, org_id, start, week_end)
    files = _sales_files(data, st)
    business = st.get("business_name") or "Your business"
    lines = [f"Weekly report for {start.strftime('%d %b')} to {week_end.strftime('%d %b %Y')}.", ""] + _sales_lines(data)
    try:
        from app.services import inventory_service as stock
        if stock.stock_on(db, org_id):
            inv_data = biz.inventory_data(db, org_id, start, week_end)
            inv_pdf, inv_name = biz.inventory_pdf(inv_data, st)
            files += [(inv_name, inv_pdf),
                      (biz.filename("inventory", inv_data, "csv"), biz.inventory_csv(inv_data).encode("utf-8-sig"))]
            s = inv_data["summary"]
            lines += ["", f"Stock: {s.get('units_on_hand', 0)} units on hand, worth {_money(s.get('stock_value', 0))} at cost",
                      f"Running low: {s.get('low', 0)} item{'s' if s.get('low', 0) != 1 else ''}",
                      f"Paid and waiting delivery: {len(inv_data['waiting'])} order{'s' if len(inv_data['waiting']) != 1 else ''}"]
    except Exception as exc:
        logger.error("report_email: inventory part failed org=%s: %s", org_id, exc)
    try:                                                       # HOSP-7c: a hotel's weekly figures, when the business has a property
        from app.services import hospitality_report_service as hotel
        hotel_lines, hotel_files = hotel.weekly_parts(db, org_id, start, week_end, st)
        lines += hotel_lines
        files += hotel_files
    except Exception as exc:
        logger.error("report_email: hotel part failed org=%s: %s", org_id, exc)
    return _send(to, business, f"{business}: weekly report", lines, files)


def _claim(db, org_id: str, column: str, day: date) -> bool:
    """Mark this report as sent for `day` only if it wasn't already; True when this run won."""
    first = db.table("invoice_settings").update({column: str(day)}).eq("org_id", org_id).is_(column, "null").execute()
    if _rows(first):
        return True
    res = db.table("invoice_settings").update({column: str(day)}).eq("org_id", org_id).lt(column, str(day)).execute()
    return bool(_rows(res))


def _run(db, flag: str, column: str, day: date, send) -> dict:
    out = {"orgs": 0, "sent": 0, "failed": 0}
    rows = _rows(db.table("invoice_settings").select("org_id").eq(flag, True).execute())
    ids = [r["org_id"] for r in rows]
    active = {o["id"] for o in _rows(db.table("organisations").select("id, subscription_status").in_("id", ids).execute())
              if is_org_active(o)} if ids else set()
    for org_id in ids:
        if org_id not in active:   # D1: lapsed or suspended businesses get nothing
            continue
        try:
            if not _claim(db, org_id, column, day):
                continue
            out["orgs"] += 1
            if send(db, org_id, day):
                out["sent"] += 1
            else:
                out["failed"] += 1
        except Exception as exc:
            out["failed"] += 1
            logger.error("report_email: %s failed org=%s: %s", flag, org_id, exc)
    return out


def daily_all(db, now: Optional[datetime] = None) -> dict:
    """REPORT-NIGHT-1: runs at 7pm Lagos and reports on today."""
    return _run(db, "daily_sales_report", "last_daily_report_on", lagos_today(now),
                lambda d, o, day: send_daily(d, o, day, now))


def weekly_all(db, now: Optional[datetime] = None) -> dict:
    today = lagos_today(now)
    last_sunday = today - timedelta(days=today.isoweekday() % 7 or 7)   # the Sunday before today (never today)
    return _run(db, "weekly_reports", "last_weekly_report_on", last_sunday, send_weekly)
