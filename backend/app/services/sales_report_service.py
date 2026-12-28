"""
SALES-REPORT-1 / 1c — sales-only report for the Sales Record tab.

Uses the dates and filters already picked on the Sales Record page
(region, rep, model, variant) and builds:
  * a summary (revenue, units, transactions, average sale, reconciled vs
    pending, and the same comparison the page shows),
  * overview tables by region, rep, product, product + size and day,
  * SALES-REPORT-1c: a detailed section for every region (its reps, its
    products and sizes, every sale, subtotal) and for every rep (products
    and sizes, every sale, subtotal),
  * the full list of sales in the period.

Size: the sheet's variant column when filled; otherwise taken from the
product name when the name carries it ("Cloud Mattress - Small Double:
4/6 ft.", "Cloud 4.5/6"); otherwise "Size not recorded". Rep names stay
exactly as written in the sheet.

The same report dict feeds both downloads: PDF (weasyprint) and Excel
(.xlsx, openpyxl). Pure functions apart from fetch_sales.
"""
from __future__ import annotations

import io
import re
from datetime import date, datetime, timedelta, timezone
from html import escape
from typing import Optional

NOT_RECORDED = "Not recorded"
NO_SIZE = "Size not recorded"
FILTER_KEYS = ("region", "rep_name", "model", "variant")
FILTER_LABELS = {"region": "Region", "rep_name": "Rep", "model": "Model", "variant": "Variant"}
SALE_FIELDS = (
    "sale_date, region, rep_name, customer_name, model, variant, units, amount, "
    "reconciliation_status, channel, invoice_id, receipt_id"
)
PAGE = 1000          # PostgREST returns at most 1000 rows per request
MAX_ROWS = 50000     # safety cap for one report


# ── Data ────────────────────────────────────────────────────────────────────

def fetch_sales(db, org_id: str, date_from: Optional[str], date_to: Optional[str],
                filters: dict) -> list:
    """Every sale matching the dates + filters, oldest first, paged."""
    rows: list = []
    start = 0
    while start < MAX_ROWS:
        q = db.table("direct_sales").select(SALE_FIELDS).eq("org_id", org_id)
        if date_from:
            q = q.gte("sale_date", date_from)
        if date_to:
            q = q.lte("sale_date", date_to)
        for key in FILTER_KEYS:
            if filters.get(key):
                q = q.eq(key, filters[key])
        batch = (
            q.order("sale_date", desc=False)
            .order("id", desc=False)
            .range(start, start + PAGE - 1)
            .execute()
        ).data or []
        rows.extend(batch)
        if len(batch) < PAGE:
            break
        start += PAGE
    return rows


def comparison_range(date_from: Optional[str], date_to: Optional[str], mode: str):
    """Mirrors computeComparisonRange in SalesRecordTab.jsx."""
    if not date_from or not date_to or mode not in ("previous_period", "year_on_year"):
        return None
    start = date.fromisoformat(date_from)
    end = date.fromisoformat(date_to)
    if mode == "year_on_year":
        def _back(d: date) -> date:
            try:
                return d.replace(year=d.year - 1)
            except ValueError:          # 29 Feb → 28 Feb
                return d.replace(year=d.year - 1, day=28)
        return _back(start).isoformat(), _back(end).isoformat()
    length = end - start
    c_end = start - timedelta(days=1)
    c_start = c_end - length
    return c_start.isoformat(), c_end.isoformat()


# ── PAID-INTO-1: invoice, receipt and bank account ──────────────────────────

METHOD_WORDS = {"cash": "Cash", "pos": "POS", "ussd": "USSD", "paystack": "Paystack", "other": "Other"}
RECEIPT_FIELDS = "id, number, invoice_id, customer_name, amount, method, payment_account_label, paid_at, voided_at"


def _chunks(ids: list):
    for i in range(0, len(ids), 200):
        yield ids[i:i + 200]


def _bank(r: dict) -> tuple:
    """(bank, account number) of one receipt."""
    if r.get("method") != "bank_transfer":
        return METHOD_WORDS.get(r.get("method"), NOT_RECORDED), ""
    bank, _, number = (r.get("payment_account_label") or "").partition(" · ")
    return (bank or NOT_RECORDED), number


def _join(values: list) -> str:
    """One value when they all match, else every one in receipt order (so the columns line up)."""
    return values[0] if len(set(values)) == 1 else ", ".join(v or "—" for v in values)


def attach_payments(db, org_id: str, rows: list) -> list:
    """Adds invoice_no, receipt_no, bank and account_no to each sale. Voided receipts are left out."""
    invoice_ids = sorted({r["invoice_id"] for r in rows if r.get("invoice_id")})
    receipt_ids = sorted({r["receipt_id"] for r in rows if r.get("receipt_id")})
    numbers: dict = {}
    of_invoice: dict = {}
    single: dict = {}
    for part in _chunks(invoice_ids):
        for d in db.table("invoices").select("id, number").eq("org_id", org_id).in_("id", part).execute().data or []:
            numbers[d["id"]] = d.get("number")
        found = db.table("receipts").select(RECEIPT_FIELDS).eq("org_id", org_id).in_("invoice_id", part) \
            .order("paid_at").limit(PAGE).execute().data or []
        for x in found:
            if not x.get("voided_at"):
                of_invoice.setdefault(x["invoice_id"], []).append(x)
    for part in _chunks(receipt_ids):
        for x in db.table("receipts").select(RECEIPT_FIELDS).eq("org_id", org_id).in_("id", part).execute().data or []:
            single[x["id"]] = x
    out = []
    for r in rows:
        mine = of_invoice.get(r.get("invoice_id")) or ([single[r["receipt_id"]]] if r.get("receipt_id") in single else [])
        banks = [_bank(x) for x in mine]
        days = [_lagos(x.get("paid_at")) for x in mine]   # DATE-PAID-1
        out.append({**r,
                    "invoice_no": numbers.get(r.get("invoice_id")) or "",
                    "receipt_no": ", ".join(x.get("number") or "" for x in mine),
                    "date_paid": days,
                    "bank": _join([b for b, _ in banks]) if banks else NOT_RECORDED,
                    "account_no": _join([n for _, n in banks]) if banks else ""})
    return out


def _days(days: Optional[list]) -> str:
    """The date(s) paid as text: one when they all match, else every one in receipt order."""
    return _join([_fmt_day(d) for d in days]) if days else NOT_RECORDED


def fetch_payments(db, org_id: str, date_from: Optional[str], date_to: Optional[str]) -> list:
    """Every payment received in the period, by the date paid (Lagos), to check against bank statements."""
    rows: list = []
    start = 0
    while start < MAX_ROWS:
        q = db.table("receipts").select(RECEIPT_FIELDS).eq("org_id", org_id)
        if date_from:
            q = q.gte("paid_at", (date.fromisoformat(date_from) - timedelta(days=1)).isoformat())
        if date_to:
            q = q.lt("paid_at", (date.fromisoformat(date_to) + timedelta(days=2)).isoformat())
        batch = q.order("paid_at").order("id").range(start, start + PAGE - 1).execute().data or []
        rows.extend(batch)
        if len(batch) < PAGE:
            break
        start += PAGE
    out = []
    for r in rows:
        day = _lagos(r.get("paid_at"))
        if r.get("voided_at") or (date_from and day < date_from) or (date_to and day > date_to):
            continue
        bank, number = _bank(r)
        out.append({**r, "day": day, "bank": bank, "account_no": number})
    ids = sorted({r["invoice_id"] for r in out if r.get("invoice_id")})
    numbers: dict = {}
    for part in _chunks(ids):
        for d in db.table("invoices").select("id, number").eq("org_id", org_id).in_("id", part).execute().data or []:
            numbers[d["id"]] = d.get("number")
    return [{**r, "invoice_no": numbers.get(r.get("invoice_id")) or ""} for r in out]


def _lagos(ts) -> str:
    try:
        t = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except ValueError:
        return str(ts or "")[:10]
    if t.tzinfo:
        t = t.astimezone(timezone(timedelta(hours=1)))
    return t.date().isoformat()


def by_account(payments: list) -> list:
    groups: dict = {}
    for r in payments:
        g = groups.setdefault((r["bank"], r["account_no"]), {"bank": r["bank"], "account_no": r["account_no"],
                                                             "payments": 0, "amount": 0.0})
        g["payments"] += 1
        g["amount"] += _num(r.get("amount"))
    return sorted(groups.values(), key=lambda g: (-g["amount"], g["bank"]))


# ── Product and size ────────────────────────────────────────────────────────

_TRAILING_DIM = re.compile(
    r"^(?P<base>.*?\S)\s+(?P<size>\d+(?:\.\d+)?\s*(?:/|by|x)\s*\d+(?:\.\d+)?(?:\s*ft\.?)?)\s*$",
    re.IGNORECASE,
)


def _looks_like_size(text: str) -> bool:
    t = text.lower()
    return bool(re.search(r"\d", t)) and ("ft" in t or "/" in t or ":" in t or " by " in t)


def product_and_size(model, variant) -> tuple:
    """(product, size) for display. The variant column wins; else a size
    carried in the product name is split off; else NO_SIZE."""
    m = (model or "").strip()
    v = (variant or "").strip()
    base, size = m, ""
    if " - " in m:
        head, tail = m.split(" - ", 1)
        if _looks_like_size(tail):
            base, size = head.strip(), tail.strip()
    else:
        hit = _TRAILING_DIM.match(m)
        if hit:
            base, size = hit.group("base").strip(), hit.group("size").strip()
    return (base or NOT_RECORDED), (v or size or NO_SIZE)


def _enrich(rows: list) -> list:
    out = []
    for r in rows:
        p, s = product_and_size(r.get("model"), r.get("variant"))
        out.append({**r, "product": p, "size": s})
    return out


# ── Maths ───────────────────────────────────────────────────────────────────

def _num(v) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def totals(rows: list) -> dict:
    revenue = sum(_num(r.get("amount")) for r in rows)
    units = sum(_num(r.get("units")) for r in rows)
    txns = len(rows)
    reconciled = sum(_num(r.get("amount")) for r in rows
                     if r.get("reconciliation_status") == "Reconciled")
    return {
        "revenue": revenue,
        "units": units,
        "transactions": txns,
        "average_sale": revenue / txns if txns else 0.0,
        "reconciled": reconciled,
        "pending": revenue - reconciled,
    }


def change(cur: float, prev: float) -> Optional[float]:
    """Percentage change, None when there is nothing to compare with."""
    if not prev:
        return None
    return (cur - prev) / prev * 100


def breakdown(rows: list, key_fn, total_revenue: float, prev_rows: Optional[list] = None) -> list:
    groups: dict = {}
    for r in rows:
        k = key_fn(r)
        g = groups.setdefault(k, {"revenue": 0.0, "units": 0.0, "transactions": 0})
        g["revenue"] += _num(r.get("amount"))
        g["units"] += _num(r.get("units"))
        g["transactions"] += 1
    prev: dict = {}
    if prev_rows is not None:
        for r in prev_rows:
            k = key_fn(r)
            prev[k] = prev.get(k, 0.0) + _num(r.get("amount"))
    out = []
    for k, g in groups.items():
        out.append({
            "label": k,
            "revenue": g["revenue"],
            "units": g["units"],
            "transactions": g["transactions"],
            "share": (g["revenue"] / total_revenue * 100) if total_revenue else 0.0,
            "change": change(g["revenue"], prev.get(k, 0.0)) if prev_rows is not None else None,
        })
    out.sort(key=lambda x: (-x["revenue"], str(x["label"])))
    return out


def product_size_breakdown(rows: list, total_revenue: float) -> list:
    """Like breakdown, keyed on (product, size), with the two split out."""
    items = breakdown(rows, lambda r: (r["product"], r["size"]), total_revenue)
    for it in items:
        it["product"], it["size"] = it["label"]
        it["label"] = f"{it['product']} · {it['size']}"
    return items


def _label(v) -> str:
    return (v or "").strip() or NOT_RECORDED


def details(rows: list, key_fn, total_revenue: float, with_reps: bool = False) -> list:
    """One section per group (region or rep), biggest revenue first."""
    groups: dict = {}
    for r in rows:
        groups.setdefault(key_fn(r), []).append(r)
    out = []
    for name, grp in groups.items():
        t = totals(grp)
        sec = {
            "name": name,
            "totals": t,
            "share": (t["revenue"] / total_revenue * 100) if total_revenue else 0.0,
            "products": product_size_breakdown(grp, t["revenue"]),
            "sales": grp,
        }
        if with_reps:
            sec["reps"] = breakdown(grp, lambda r: _label(r.get("rep_name")), t["revenue"])
        out.append(sec)
    out.sort(key=lambda x: (-x["totals"]["revenue"], str(x["name"])))
    return out


def build_report(rows: list, *, org_name: str, date_from: Optional[str], date_to: Optional[str],
                 filters: dict, compare_mode: str = "none", compare_rows: Optional[list] = None,
                 compare_from: Optional[str] = None, compare_to: Optional[str] = None,
                 payments: Optional[list] = None, now: Optional[datetime] = None) -> dict:
    now = now or datetime.now(timezone.utc)
    rows = _enrich(rows)
    cur = totals(rows)
    has_cmp = compare_rows is not None
    pr = _enrich(compare_rows) if has_cmp else None
    summary = dict(cur)
    if has_cmp:
        prev = totals(pr)
        summary["compare"] = {
            "mode": compare_mode,
            "from": compare_from,
            "to": compare_to,
            "revenue": prev["revenue"],
            "units": prev["units"],
            "transactions": prev["transactions"],
            "average_sale": prev["average_sale"],
            "revenue_change": change(cur["revenue"], prev["revenue"]),
            "units_change": change(cur["units"], prev["units"]),
            "transactions_change": change(cur["transactions"], prev["transactions"]),
            "average_sale_change": change(cur["average_sale"], prev["average_sale"]),
        }

    rev = cur["revenue"]
    by_day = breakdown(rows, lambda r: r.get("sale_date") or NOT_RECORDED, rev)
    by_day.sort(key=lambda x: str(x["label"]))
    region_of = lambda r: _label(r.get("region"))     # noqa: E731
    rep_of = lambda r: _label(r.get("rep_name"))      # noqa: E731

    return {
        "meta": {
            "org_name": org_name,
            "date_from": date_from,
            "date_to": date_to,
            "filters": {k: filters[k] for k in FILTER_KEYS if filters.get(k)},
            "generated_at": now.isoformat(),
        },
        "summary": summary,
        "by_region": breakdown(rows, region_of, rev, pr),
        "by_rep": breakdown(rows, rep_of, rev, pr),
        "by_product": breakdown(rows, lambda r: r["product"], rev, pr),
        "by_product_size": product_size_breakdown(rows, rev),
        "by_day": by_day,
        "region_details": details(rows, region_of, rev, with_reps=True),
        "rep_details": details(rows, rep_of, rev),
        "sales": rows,
        "payments": payments or [],
        "by_account": by_account(payments or []),
        "sizes_missing": sum(1 for r in rows if r["size"] == NO_SIZE),
    }


# ── Wording ────────────────────────────────────────────────────────────────

def _fmt_day(iso: Optional[str]) -> str:
    if not iso:
        return ""
    try:
        d = date.fromisoformat(str(iso)[:10])
    except ValueError:
        return str(iso)
    return f"{d.day} {d.strftime('%b %Y')}"


def period_text(meta: dict) -> str:
    f, t = meta.get("date_from"), meta.get("date_to")
    if f and t:
        return _fmt_day(f) if f == t else f"{_fmt_day(f)} – {_fmt_day(t)}"
    if f:
        return f"From {_fmt_day(f)}"
    if t:
        return f"Up to {_fmt_day(t)}"
    return "All dates"


def filters_text(meta: dict) -> str:
    parts = [f"{FILTER_LABELS[k]}: {v}" for k, v in (meta.get("filters") or {}).items()]
    return " · ".join(parts) if parts else "All regions, reps, models and variants"


def compare_text(cmp: dict) -> str:
    what = "same dates last year" if cmp["mode"] == "year_on_year" else "previous period"
    return f"Compared with the {what} ({_fmt_day(cmp['from'])} – {_fmt_day(cmp['to'])})"


def file_stem(meta: dict) -> str:
    f = meta.get("date_from") or "all"
    t = meta.get("date_to") or "dates"
    return f"Sales_Report_{f}_to_{t}"


def _naira(v: float) -> str:
    return f"₦{v:,.0f}"


def _units(v: float) -> str:
    return f"{v:,.0f}" if float(v).is_integer() else f"{v:,.2f}"


def _pct(v: Optional[float]) -> str:
    if v is None:
        return "—"
    return f"{'+' if v > 0 else ''}{v:.1f}%"


def section_line(sec: dict) -> str:
    t = sec["totals"]
    n = t["transactions"]
    return (f"{_naira(t['revenue'])} · {n:,} sale{'s' if n != 1 else ''} · "
            f"{_units(t['units'])} units · {sec['share']:.1f}% of revenue")


# ── Excel ──────────────────────────────────────────────────────────────────

NAIRA_FMT = '"₦"#,##0'
UNITS_FMT = '#,##0.##'
PCT_FMT = '0.0"%"'
DATE_FMT = "d mmm yyyy"
BLUE = "2467E3"
INK = "1B1F28"
GREY = "5B6270"
LINE = "E1E5EC"
_BAD_SHEET_CHARS = re.compile(r"[\[\]:*?/\\]")


def sheet_name(prefix: str, name: str, used: set) -> str:
    """Excel sheet names: max 31 chars, no []:*?/\\, unique (case-insensitive)."""
    base = _BAD_SHEET_CHARS.sub(" ", f"{prefix} - {name}").strip()[:31].rstrip()
    out, i = base, 2
    while out.lower() in used:
        tag = f" ({i})"
        out = base[:31 - len(tag)].rstrip() + tag
        i += 1
    used.add(out.lower())
    return out


def _excel_date(v):
    try:
        return date.fromisoformat(str(v)[:10])
    except (TypeError, ValueError):
        return v


def to_xlsx(report: dict) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.properties import PageSetupProperties

    meta, s = report["meta"], report["summary"]
    wb = Workbook()
    head_font = Font(bold=True, color="FFFFFF")
    head_fill = PatternFill("solid", fgColor=BLUE)
    bottom = Border(bottom=Side(style="thin", color=LINE))
    bold = Font(bold=True, color=INK)
    grey = Font(color=GREY)
    used: set = set()

    def new_sheet(title: str, first: bool = False):
        ws = wb.active if first else wb.create_sheet()
        ws.title = title
        used.add(title.lower())
        ws.page_setup.orientation = "landscape"
        ws.page_setup.paperSize = ws.PAPERSIZE_A4
        ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.print_options.horizontalCentered = True
        return ws

    def header_block(ws, title: str, line: Optional[str] = None) -> int:
        ws["A1"] = f"{meta['org_name']} — {title}"
        ws["A1"].font = Font(bold=True, size=14, color=INK)
        ws["A2"] = f"Period: {period_text(meta)}"
        ws["A3"] = f"Filters: {filters_text(meta)}"
        ws["A2"].font = ws["A3"].font = grey
        if line:
            ws["A4"] = line
            ws["A4"].font = bold
            return 6
        return 5

    def table(ws, row: int, headers: list, data: list, formats: list,
              total: Optional[list] = None, title: Optional[str] = None,
              autofilter: bool = False, repeat_header: bool = False) -> int:
        """Writes an optional title row, a header row, data rows and a total
        row. Returns the next free row (one blank row after the table)."""
        if title:
            ws.cell(row=row, column=1, value=title).font = Font(bold=True, size=12, color="1F54B8")
            row += 1
        for i, h in enumerate(headers, 1):
            c = ws.cell(row=row, column=i, value=h)
            c.font, c.fill = head_font, head_fill
            c.alignment = Alignment(horizontal="right" if formats[i - 1] else "left")
        head = row
        first = row + 1
        for r_i, values in enumerate(data, first):
            for c_i, v in enumerate(values, 1):
                c = ws.cell(row=r_i, column=c_i, value=v)
                if formats[c_i - 1]:
                    c.number_format = formats[c_i - 1]
                c.border = bottom
        last = first + len(data) - 1
        end = last
        if total:
            end = last + 1
            for c_i, v in enumerate(total, 1):
                if isinstance(v, str) and v.startswith("=SUM") and not data:
                    v = 0
                c = ws.cell(row=end, column=c_i, value=v)
                c.font = bold
                if formats[c_i - 1]:
                    c.number_format = formats[c_i - 1]
        if autofilter and data:
            ws.auto_filter.ref = f"A{head}:{get_column_letter(len(headers))}{last}"
        if repeat_header:
            ws.print_title_rows = f"{head}:{head}"
        return end + 2

    def widths(ws, ws_widths: list):
        for i, w in enumerate(ws_widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w

    def sum_row(label: str, cols: list, first: int, last: int, n: int) -> list:
        """['Total', '', '=SUM(G..)', ...] with SUMs in the given 1-based columns."""
        out = [""] * n
        out[0] = label
        for c in cols:
            L = get_column_letter(c)
            out[c - 1] = f"=SUM({L}{first}:{L}{last})"
        return out

    # Summary
    ws = new_sheet("Summary", first=True)
    r = header_block(ws, "Sales report")
    cmp = s.get("compare")
    cols = ["Measure", "This period"] + (["Compared period", "Change"] if cmp else [])
    for i, h in enumerate(cols, 1):
        c = ws.cell(row=r, column=i, value=h)
        c.font, c.fill = head_font, head_fill
    lines = [
        ("Total revenue", s["revenue"], NAIRA_FMT, "revenue"),
        ("Units sold", s["units"], UNITS_FMT, "units"),
        ("Transactions", s["transactions"], "#,##0", "transactions"),
        ("Average sale value", s["average_sale"], NAIRA_FMT, "average_sale"),
        ("Reconciled", s["reconciled"], NAIRA_FMT, None),
        ("Pending", s["pending"], NAIRA_FMT, None),
    ]
    for i, (name, val, fmt, key) in enumerate(lines, r + 1):
        ws.cell(row=i, column=1, value=name).font = bold
        c = ws.cell(row=i, column=2, value=val)
        c.number_format = fmt
        if cmp and key:
            c3 = ws.cell(row=i, column=3, value=cmp[key])
            c3.number_format = fmt
            ch = cmp[f"{key}_change"]
            c4 = ws.cell(row=i, column=4, value=round(ch, 1) if ch is not None else "—")
            c4.number_format = PCT_FMT
    end = r + len(lines)
    note = end + 2
    if cmp:
        ws.cell(row=note, column=1, value=compare_text(cmp)).font = Font(color=GREY, italic=True)
        note += 1
    if report["sizes_missing"]:
        ws.cell(row=note, column=1,
                value=f"{report['sizes_missing']:,} of {s['transactions']:,} sales have no size recorded.").font = grey
        note += 1
    ws.cell(row=note, column=1,
            value=f"Generated {meta['generated_at'][:16].replace('T', ' ')} UTC").font = grey
    widths(ws, [24, 18, 18, 12])

    def group_sheet(title: str, first_col: str, items: list, with_change: bool, split: bool = False):
        ws = new_sheet(title)
        r = header_block(ws, title)
        headers = ["Product", "Size"] if split else [first_col]
        lead = len(headers)
        headers += ["Revenue", "Units", "Sales", "Share of revenue"]
        fmts = [None] * lead + [NAIRA_FMT, UNITS_FMT, "#,##0", PCT_FMT]
        if with_change:
            headers.append("Change vs compared period")
            fmts.append(PCT_FMT)
        data = []
        for it in items:
            row = [it["product"], it["size"]] if split else [it["label"]]
            row += [it["revenue"], it["units"], it["transactions"], round(it["share"], 1)]
            if with_change:
                row.append(round(it["change"], 1) if it["change"] is not None else "—")
            data.append(row)
        first, last = r + 1, r + len(items)
        tot = sum_row("Total", [lead + 1, lead + 2, lead + 3], first, last, len(headers))
        tot[lead + 3] = 100 if items else 0
        table(ws, r, headers, data, fmts, tot, autofilter=split)
        widths(ws, ([30, 26] if split else [34]) + [18, 12, 10, 18, 26])

    with_cmp = cmp is not None
    group_sheet("By region", "Region", report["by_region"], with_cmp)
    group_sheet("By rep", "Rep", report["by_rep"], with_cmp)
    group_sheet("By product", "Product", report["by_product"], with_cmp)
    group_sheet("By product & size", "", report["by_product_size"], False, split=True)

    ws = new_sheet("By day")
    r = header_block(ws, "Sales by day")
    items = report["by_day"]
    data = [[_excel_date(it["label"]), it["revenue"], it["units"], it["transactions"]] for it in items]
    table(ws, r, ["Date", "Revenue", "Units", "Sales"], data,
          [DATE_FMT, NAIRA_FMT, UNITS_FMT, "#,##0"],
          sum_row("Total", [2, 3, 4], r + 1, r + len(items), 4))
    widths(ws, [16, 18, 12, 10])

    sale_heads_region = ["Date", "Rep", "Customer", "Product", "Size", "Units", "Amount", "Status"]
    sale_heads_rep = ["Date", "Region", "Customer", "Product", "Size", "Units", "Amount", "Status"]
    sale_fmts = [DATE_FMT, None, None, None, None, UNITS_FMT, NAIRA_FMT, None]

    def sale_row(x: dict, second: str) -> list:
        return [_excel_date(x.get("sale_date")), second, x.get("customer_name") or "",
                x["product"], x["size"], _num(x.get("units")), _num(x.get("amount")),
                x.get("reconciliation_status") or "Pending"]

    def product_table(ws, r: int, sec: dict) -> int:
        items = sec["products"]
        data = [[it["product"], it["size"], it["revenue"], it["units"], it["transactions"],
                 round(it["share"], 1)] for it in items]
        tot = sum_row("Total", [3, 4, 5], r + 2, r + 1 + len(items), 6)
        tot[5] = 100 if items else 0
        return table(ws, r, ["Product", "Size", "Revenue", "Units", "Sales", "Share"], data,
                     [None, None, NAIRA_FMT, UNITS_FMT, "#,##0", PCT_FMT], tot,
                     title="Products and sizes")

    def sales_table(ws, r: int, sec: dict, heads: list, second_key: str) -> int:
        data = [sale_row(x, _label(x.get(second_key)) if second_key == "region"
                         else (x.get(second_key) or "")) for x in sec["sales"]]
        first, last = r + 2, r + 1 + len(data)
        return table(ws, r, heads, data, sale_fmts, sum_row("Total", [6, 7], first, last, 8),
                     title=f"Sales ({len(data):,})", autofilter=True, repeat_header=True)

    for sec in report["region_details"]:
        ws = new_sheet(sheet_name("Region", sec["name"], used))
        r = header_block(ws, f"Region: {sec['name']}", section_line(sec))
        reps = sec["reps"]
        rdata = [[it["label"], it["revenue"], it["units"], it["transactions"], round(it["share"], 1)]
                 for it in reps]
        rtot = sum_row("Total", [2, 3, 4], r + 2, r + 1 + len(reps), 5)
        rtot[4] = 100 if reps else 0
        r = table(ws, r, ["Rep", "Revenue", "Units", "Sales", "Share"], rdata,
                  [None, NAIRA_FMT, UNITS_FMT, "#,##0", PCT_FMT], rtot, title="Reps")
        r = product_table(ws, r, sec)
        sales_table(ws, r, sec, sale_heads_region, "rep_name")
        widths(ws, [28, 20, 24, 26, 26, 9, 16, 13])

    for sec in report["rep_details"]:
        ws = new_sheet(sheet_name("Rep", sec["name"], used))
        r = header_block(ws, f"Rep: {sec['name']}", section_line(sec))
        r = product_table(ws, r, sec)
        sales_table(ws, r, sec, sale_heads_rep, "region")
        widths(ws, [28, 20, 24, 26, 26, 9, 16, 13])

    # All sales
    ws = new_sheet("All sales")
    r = header_block(ws, "All sales")
    data = [[_excel_date(x.get("sale_date")), _label(x.get("region")), x.get("rep_name") or "",
             x.get("customer_name") or "", x["product"], x["size"], _num(x.get("units")),
             _num(x.get("amount")), x.get("reconciliation_status") or "Pending",
             x.get("invoice_no") or "", x.get("receipt_no") or "",
             _excel_date(x["date_paid"][0]) if len(set(x.get("date_paid") or [])) == 1 else _days(x.get("date_paid")),
             x.get("bank") or NOT_RECORDED,
             x.get("account_no") or ""]
            for x in report["sales"]]
    table(ws, r,
          ["Sale date", "Region", "Rep", "Customer", "Product", "Size", "Units", "Amount", "Status",
           "Invoice no.", "Receipt no.", "Date paid", "Bank", "Account number"],
          data, [DATE_FMT, None, None, None, None, None, UNITS_FMT, NAIRA_FMT, None, None, None, DATE_FMT, None, None],
          sum_row("Total", [7, 8], r + 1, r + len(data), 14), autofilter=True, repeat_header=True)
    widths(ws, [14, 18, 18, 24, 26, 24, 9, 16, 13, 16, 20, 18, 20, 20])

    # PAID-INTO-1
    ws = new_sheet("By bank account")
    ws["A1"] = f"{meta['org_name']} — Money received by bank account"
    ws["A1"].font = Font(bold=True, size=14, color=INK)
    ws["A2"] = f"Payments dated {period_text(meta)}. Region, rep, model and variant filters do not apply here."
    ws["A2"].font = grey
    accounts = report["by_account"]
    r = table(ws, 4, ["Bank", "Account number", "Payments", "Amount received"],
              [[a["bank"], a["account_no"], a["payments"], a["amount"]] for a in accounts],
              [None, None, "#,##0", NAIRA_FMT], sum_row("Total", [3, 4], 5, 4 + len(accounts), 4))
    pays = report["payments"]
    data = [[_excel_date(x["day"]), x.get("number") or "", x.get("invoice_no") or "", x.get("customer_name") or "",
             x["bank"], x["account_no"], _num(x.get("amount"))] for x in pays]
    table(ws, r, ["Date paid", "Receipt no.", "Invoice no.", "Customer", "Bank", "Account number", "Amount"], data,
          [DATE_FMT, None, None, None, None, None, NAIRA_FMT],
          sum_row("Total", [7], r + 2, r + 1 + len(data), 7), title=f"Payments ({len(data):,})", autofilter=True)
    widths(ws, [22, 20, 18, 26, 20, 20, 16])

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ── PDF ────────────────────────────────────────────────────────────────────

def to_html(report: dict) -> str:
    meta, s = report["meta"], report["summary"]
    cmp = s.get("compare")
    e = lambda v: escape(str(v))  # noqa: E731

    def delta(v: Optional[float]) -> str:
        if v is None:
            return ""
        cls = "up" if v > 0 else "down" if v < 0 else "flat"
        short = "last year" if cmp and cmp["mode"] == "year_on_year" else "previous period"
        return f"<div class='delta {cls}'>{e(_pct(v))} vs {short}</div>"

    def kpi(label: str, value: str, ch: Optional[float] = None) -> str:
        return (f"<div class='kpi'><div class='kl'>{e(label)}</div>"
                f"<div class='kv'>{e(value)}</div>{delta(ch) if cmp else ''}</div>")

    kpis = "".join([
        kpi("Total revenue", _naira(s["revenue"]), cmp and cmp["revenue_change"]),
        kpi("Units sold", _units(s["units"]), cmp and cmp["units_change"]),
        kpi("Transactions", f"{s['transactions']:,}", cmp and cmp["transactions_change"]),
        kpi("Average sale value", _naira(s["average_sale"]), cmp and cmp["average_sale_change"]),
    ])

    def group_table(title: str, cols: list, items: list, with_change: bool, tag: str = "h2") -> str:
        """cols: label column headers; items carry 'product'/'size' when two."""
        if not items:
            return ""
        heads = "".join(f"<th class='l'>{e(c)}</th>" for c in cols)
        ch_head = "<th>Change</th>" if with_change else ""
        body = ""
        for it in items:
            lab = (f"<td class='l'>{e(it['product'])}</td><td class='l'>{e(it['size'])}</td>"
                   if len(cols) == 2 else f"<td class='l'>{e(it['label'])}</td>")
            ch = f"<td>{e(_pct(it['change']))}</td>" if with_change else ""
            body += (f"<tr>{lab}<td>{e(_naira(it['revenue']))}</td>"
                     f"<td>{e(_units(it['units']))}</td><td>{it['transactions']:,}</td>"
                     f"<td>{it['share']:.1f}%</td>{ch}</tr>")
        return (f"<{tag}>{e(title)}</{tag}><table><thead><tr>{heads}<th>Revenue</th>"
                f"<th>Units</th><th>Sales</th><th>Share</th>{ch_head}</tr></thead><tbody>{body}</tbody></table>")

    with_cmp = cmp is not None
    overview = "".join([
        group_table("By region", ["Region"], report["by_region"], with_cmp),
        group_table("By rep", ["Rep"], report["by_rep"], with_cmp),
        group_table("By product", ["Product"], report["by_product"], with_cmp),
        group_table("By product and size", ["Product", "Size"], report["by_product_size"], False),
    ])

    day_rows = "".join(
        f"<tr><td class='l'>{e(_fmt_day(it['label']))}</td><td>{e(_naira(it['revenue']))}</td>"
        f"<td>{e(_units(it['units']))}</td><td>{it['transactions']:,}</td></tr>"
        for it in report["by_day"]
    )
    by_day = (f"<h2>By day</h2><table><thead><tr><th class='l'>Date</th><th>Revenue</th><th>Units</th>"
              f"<th>Sales</th></tr></thead><tbody>{day_rows}</tbody></table>") if day_rows else ""

    def sales_table(rows: list, second_head: str, second_fn) -> str:
        body = "".join(
            f"<tr><td class='l'>{e(_fmt_day(x.get('sale_date')))}</td><td class='l'>{e(second_fn(x))}</td>"
            f"<td class='l'>{e(x.get('customer_name') or '')}</td><td class='l'>{e(x['product'])}</td>"
            f"<td class='l'>{e(x['size'])}</td><td>{e(_units(_num(x.get('units'))))}</td>"
            f"<td>{e(_naira(_num(x.get('amount'))))}</td>"
            f"<td class='l'>{e(x.get('reconciliation_status') or 'Pending')}</td></tr>"
            for x in rows
        )
        t = totals(rows)
        foot = (f"<tr class='tot'><td class='l' colspan='5'>Total</td><td>{e(_units(t['units']))}</td>"
                f"<td>{e(_naira(t['revenue']))}</td><td></td></tr>")
        return ("<table class='small'><thead><tr><th class='l'>Date</th>"
                f"<th class='l'>{e(second_head)}</th><th class='l'>Customer</th><th class='l'>Product</th>"
                "<th class='l'>Size</th><th>Units</th><th>Amount</th><th class='l'>Status</th></tr></thead>"
                f"<tbody>{body}{foot}</tbody></table>")

    def detail_block(kind: str, sec: dict, second_head: str, second_fn) -> str:
        reps = group_table("Reps", ["Rep"], sec.get("reps") or [], False, tag="h3") if "reps" in sec else ""
        return (f"<div class='detail'><h2>{e(kind)}: {e(sec['name'])}</h2>"
                f"<p class='secline'>{e(section_line(sec))}</p>{reps}"
                f"{group_table('Products and sizes', ['Product', 'Size'], sec['products'], False, tag='h3')}"
                f"<h3>Sales ({len(sec['sales']):,})</h3>{sales_table(sec['sales'], second_head, second_fn)}</div>")

    regions = "".join(detail_block("Region", sec, "Rep", lambda x: x.get("rep_name") or "")
                      for sec in report["region_details"])
    reps = "".join(detail_block("Rep", sec, "Region", lambda x: _label(x.get("region")))
                   for sec in report["rep_details"])
    region_part = f"<h1 class='part'>Sales by region — details</h1>{regions}" if regions else ""
    rep_part = f"<h1 class='part'>Sales by rep — details</h1>{reps}" if reps else ""

    all_rows = "".join(
        f"<tr><td class='l'>{e(_fmt_day(x.get('sale_date')))}</td><td class='l'>{e(_label(x.get('region')))}</td>"
        f"<td class='l'>{e(x.get('rep_name') or '')}</td><td class='l'>{e(x.get('customer_name') or '')}</td>"
        f"<td class='l'>{e(x['product'])}</td><td class='l'>{e(x['size'])}</td>"
        f"<td>{e(_units(_num(x.get('units'))))}</td><td>{e(_naira(_num(x.get('amount'))))}</td>"
        f"<td class='l'>{e(x.get('reconciliation_status') or 'Pending')}</td>"
        f"<td class='l'>{e(x.get('invoice_no') or '')}<br>{e(x.get('receipt_no') or '')}</td>"
        f"<td class='l'>{e(_days(x.get('date_paid')))}</td>"
        f"<td class='l'>{e(x.get('bank') or NOT_RECORDED)}<br>{e(x.get('account_no') or '')}</td></tr>"
        for x in report["sales"]
    )
    sales = (f"<h1 class='part'>All sales ({len(report['sales']):,})</h1><table class='small'><thead><tr>"
             "<th class='l'>Sale date</th><th class='l'>Region</th><th class='l'>Rep</th><th class='l'>Customer</th>"
             "<th class='l'>Product</th><th class='l'>Size</th><th>Units</th><th>Amount</th>"
             "<th class='l'>Status</th><th class='l'>Invoice / receipt</th><th class='l'>Date paid</th><th class='l'>Paid into</th>"
             f"</tr></thead><tbody>{all_rows}</tbody></table>") if all_rows else ""
    acc_rows = "".join(
        f"<tr><td class='l'>{e(a['bank'])}</td><td class='l'>{e(a['account_no'])}</td>"
        f"<td>{a['payments']:,}</td><td>{e(_naira(a['amount']))}</td></tr>" for a in report["by_account"])
    by_bank = ("<h2>Money received by bank account</h2><p class='split'>Payments dated in this period. "
               "Region, rep, model and variant filters do not apply.</p><table><thead><tr><th class='l'>Bank</th>"
               "<th class='l'>Account number</th><th>Payments</th><th>Amount</th></tr></thead>"
               f"<tbody>{acc_rows}</tbody></table>") if acc_rows else ""

    empty = "" if report["sales"] else "<p class='empty'>No sales match these dates and filters.</p>"
    cmp_line = f"<p class='sub'>{e(compare_text(cmp))}</p>" if cmp else ""
    split = (f"<p class='split'>Reconciled {e(_naira(s['reconciled']))} · "
             f"Pending {e(_naira(s['pending']))}</p>") if report["sales"] else ""
    sizes = (f"<p class='split'>{report['sizes_missing']:,} of {s['transactions']:,} sales have no size "
             "recorded (shown as “Size not recorded”).</p>") if report["sizes_missing"] else ""

    return f"""<!DOCTYPE html><html><head><meta charset='utf-8'><style>
@page {{ size: A4; margin: 16mm 14mm 16mm 14mm;
  @bottom-right {{ content: "Page " counter(page) " of " counter(pages); font-size: 8pt; color: #{GREY}; }} }}
body {{ font-family: 'Hanken Grotesk', 'DejaVu Sans', Arial, sans-serif; color: #{INK}; font-size: 9.5pt; }}
.band {{ background: #{BLUE}; color: white; padding: 14px 18px; border-radius: 8px; }}
.band h1 {{ margin: 0; font-size: 17pt; }}
.band p {{ margin: 3px 0 0; font-size: 9.5pt; opacity: .92; }}
.sub {{ color: #{GREY}; margin: 8px 0 0; font-size: 9pt; }}
.kpis {{ display: flex; gap: 8px; margin: 14px 0 4px; }}
.kpi {{ flex: 1; border: 1px solid #{LINE}; border-radius: 8px; padding: 10px 12px; }}
.kl {{ color: #{GREY}; font-size: 8.5pt; }}
.kv {{ font-size: 14pt; font-weight: 700; margin-top: 2px; }}
.delta {{ font-size: 8pt; margin-top: 2px; }}
.up {{ color: #15803D; }} .down {{ color: #B91C1C; }} .flat {{ color: #{GREY}; }}
.split {{ color: #{GREY}; font-size: 9pt; margin: 6px 0 0; }}
h1.part {{ page-break-before: always; font-size: 15pt; color: #{INK}; margin: 0 0 4px;
  border-bottom: 2px solid #{BLUE}; padding-bottom: 6px; }}
.detail {{ margin-top: 14px; }}
.detail + .detail {{ page-break-before: always; }}
.detail h2 {{ font-size: 13pt; color: #{BLUE}; margin: 6px 0 2px; }}
.secline {{ font-weight: 700; margin: 0 0 4px; }}
h2 {{ font-size: 11.5pt; margin: 18px 0 6px; color: #1F54B8; }}
h3 {{ font-size: 10pt; margin: 12px 0 4px; color: #{INK}; }}
table {{ width: 100%; border-collapse: collapse; }}
thead {{ display: table-header-group; }}
th {{ text-align: right; font-size: 8.5pt; color: #{GREY}; border-bottom: 1.5px solid #{INK}; padding: 4px 6px; }}
td {{ text-align: right; padding: 4px 6px; border-bottom: 1px solid #{LINE}; }}
.l {{ text-align: left; }}
tr {{ page-break-inside: avoid; }}
tr.tot td {{ font-weight: 700; border-top: 1.5px solid #{INK}; border-bottom: none; }}
table.small td, table.small th {{ font-size: 7.5pt; padding: 3px 4px; }}
.empty {{ color: #{GREY}; margin-top: 20px; }}
</style></head><body>
<div class='band'><h1>Sales report</h1>
<p>{e(meta['org_name'])} · {e(period_text(meta))}</p>
<p>{e(filters_text(meta))}</p></div>
{cmp_line}
<div class='kpis'>{kpis}</div>
{split}
{sizes}
{empty}
{overview}
{by_day}
{by_bank}
{region_part}
{rep_part}
{sales}
<p class='sub'>Generated {e(meta['generated_at'][:16].replace('T', ' '))} UTC</p>
</body></html>"""


def to_pdf(report: dict) -> bytes:
    from weasyprint import HTML as _HTML
    return _HTML(string=to_html(report)).write_pdf()
