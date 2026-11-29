"""
SALES-REPORT-1 — sales-only report for the Sales Record tab.

Uses the dates and filters already picked on the Sales Record page
(region, rep, model, variant) and builds:
  * a summary (revenue, units, transactions, average sale, reconciled vs
    pending, and the same comparison the page shows), and
  * breakdowns by region, model, model + variant, rep and day,
  * the full list of sales in the period.

The same report dict feeds both downloads: PDF (weasyprint) and Excel
(.xlsx, openpyxl). Pure functions apart from fetch_sales, so they test
without a database.
"""
from __future__ import annotations

import io
from datetime import date, datetime, timedelta, timezone
from html import escape
from typing import Optional

NOT_RECORDED = "Not recorded"
FILTER_KEYS = ("region", "rep_name", "model", "variant")
FILTER_LABELS = {"region": "Region", "rep_name": "Rep", "model": "Model", "variant": "Variant"}
SALE_FIELDS = (
    "sale_date, region, rep_name, customer_name, model, variant, units, amount, "
    "reconciliation_status, channel"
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


def _label(v) -> str:
    return (v or "").strip() or NOT_RECORDED


def build_report(rows: list, *, org_name: str, date_from: Optional[str], date_to: Optional[str],
                 filters: dict, compare_mode: str = "none", compare_rows: Optional[list] = None,
                 compare_from: Optional[str] = None, compare_to: Optional[str] = None,
                 now: Optional[datetime] = None) -> dict:
    now = now or datetime.now(timezone.utc)
    cur = totals(rows)
    has_cmp = compare_rows is not None
    prev = totals(compare_rows) if has_cmp else None
    summary = dict(cur)
    if has_cmp:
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
    pr = compare_rows if has_cmp else None
    by_day = breakdown(rows, lambda r: r.get("sale_date") or NOT_RECORDED, rev)
    by_day.sort(key=lambda x: str(x["label"]))

    return {
        "meta": {
            "org_name": org_name,
            "date_from": date_from,
            "date_to": date_to,
            "filters": {k: filters[k] for k in FILTER_KEYS if filters.get(k)},
            "generated_at": now.isoformat(),
        },
        "summary": summary,
        "by_region": breakdown(rows, lambda r: _label(r.get("region")), rev, pr),
        "by_model": breakdown(rows, lambda r: _label(r.get("model")), rev, pr),
        "by_variant": breakdown(
            rows, lambda r: f"{_label(r.get('model'))} · {_label(r.get('variant'))}", rev),
        "by_rep": breakdown(rows, lambda r: _label(r.get("rep_name")), rev, pr),
        "by_day": by_day,
        "sales": rows,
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


# ── Excel ──────────────────────────────────────────────────────────────────

NAIRA_FMT = '"₦"#,##0'
UNITS_FMT = '#,##0.##'
PCT_FMT = '0.0"%"'
BLUE = "2467E3"
INK = "1B1F28"
GREY = "5B6270"
LINE = "E1E5EC"


def to_xlsx(report: dict) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    meta, s = report["meta"], report["summary"]
    wb = Workbook()
    head_font = Font(bold=True, color="FFFFFF")
    head_fill = PatternFill("solid", fgColor=BLUE)
    bottom = Border(bottom=Side(style="thin", color=LINE))
    bold = Font(bold=True, color=INK)

    def header_block(ws, title: str) -> int:
        ws["A1"] = f"{meta['org_name']} — {title}"
        ws["A1"].font = Font(bold=True, size=14, color=INK)
        ws["A2"] = f"Period: {period_text(meta)}"
        ws["A3"] = f"Filters: {filters_text(meta)}"
        for c in ("A2", "A3"):
            ws[c].font = Font(color=GREY)
        return 5

    def table(ws, row: int, headers: list, data: list, formats: list, widths: list,
              total: Optional[list] = None) -> int:
        for i, h in enumerate(headers, 1):
            c = ws.cell(row=row, column=i, value=h)
            c.font, c.fill = head_font, head_fill
            c.alignment = Alignment(horizontal="left" if i == 1 else "right")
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
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.freeze_panes = ws.cell(row=row + 1, column=1)
        return end

    # Summary
    ws = wb.active
    ws.title = "Summary"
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
    if cmp:
        ws.cell(row=end + 2, column=1, value=compare_text(cmp)).font = Font(color=GREY, italic=True)
    ws.cell(row=end + 3, column=1,
            value=f"Generated {meta['generated_at'][:16].replace('T', ' ')} UTC").font = Font(color=GREY)
    for col, w in zip("ABCD", (24, 18, 18, 12)):
        ws.column_dimensions[col].width = w

    def group_sheet(title: str, first_col: str, items: list, with_change: bool):
        ws = wb.create_sheet(title)
        r = header_block(ws, f"Sales by {first_col.lower()}")
        headers = [first_col, "Revenue", "Units", "Transactions", "Share of revenue"]
        fmts = [None, NAIRA_FMT, UNITS_FMT, "#,##0", PCT_FMT]
        widths = [34, 18, 12, 14, 18]
        if with_change:
            headers.append("Change vs compared period")
            fmts.append(PCT_FMT)
            widths.append(26)
        data = []
        for it in items:
            row = [it["label"], it["revenue"], it["units"], it["transactions"], round(it["share"], 1)]
            if with_change:
                row.append(round(it["change"], 1) if it["change"] is not None else "—")
            data.append(row)
        first, last = r + 1, r + len(items)
        tot = ["Total", f"=SUM(B{first}:B{last})", f"=SUM(C{first}:C{last})",
               f"=SUM(D{first}:D{last})", 100 if items else 0]
        if with_change:
            tot.append("")
        table(ws, r, headers, data, fmts, widths, tot)

    with_cmp = cmp is not None
    group_sheet("By region", "Region", report["by_region"], with_cmp)
    group_sheet("By model", "Model", report["by_model"], with_cmp)
    group_sheet("By model & variant", "Model · variant", report["by_variant"], False)
    group_sheet("By rep", "Rep", report["by_rep"], with_cmp)

    # By day
    ws = wb.create_sheet("By day")
    r = header_block(ws, "Sales by day")
    items = report["by_day"]
    data = []
    for it in items:
        try:
            d = date.fromisoformat(str(it["label"])[:10])
        except ValueError:
            d = it["label"]
        data.append([d, it["revenue"], it["units"], it["transactions"]])
    first, last = r + 1, r + len(items)
    table(ws, r, ["Date", "Revenue", "Units", "Transactions"], data,
          ["d mmm yyyy", NAIRA_FMT, UNITS_FMT, "#,##0"], [16, 18, 12, 14],
          ["Total", f"=SUM(B{first}:B{last})", f"=SUM(C{first}:C{last})", f"=SUM(D{first}:D{last})"])

    # All sales
    ws = wb.create_sheet("All sales")
    r = header_block(ws, "All sales")
    data = []
    for x in report["sales"]:
        try:
            d = date.fromisoformat(str(x.get("sale_date"))[:10])
        except ValueError:
            d = x.get("sale_date")
        data.append([
            d, _label(x.get("region")), x.get("rep_name") or "", x.get("customer_name") or "",
            x.get("model") or "", x.get("variant") or "", _num(x.get("units")), _num(x.get("amount")),
            x.get("reconciliation_status") or "Pending",
        ])
    first, last = r + 1, r + len(data)
    table(ws, r,
          ["Date", "Region", "Rep", "Customer", "Model", "Variant", "Units", "Amount", "Status"],
          data,
          ["d mmm yyyy", None, None, None, None, None, UNITS_FMT, NAIRA_FMT, None],
          [14, 18, 18, 26, 22, 18, 9, 16, 13],
          ["Total", "", "", "", "", "", f"=SUM(G{first}:G{last})", f"=SUM(H{first}:H{last})", ""])
    if data:
        ws.auto_filter.ref = f"A{r}:I{last}"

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

    def group_table(title: str, col: str, items: list, with_change: bool) -> str:
        if not items:
            return ""
        ch_head = "<th>Change</th>" if with_change else ""
        body = ""
        for it in items:
            ch = f"<td>{e(_pct(it['change']))}</td>" if with_change else ""
            body += (f"<tr><td class='l'>{e(it['label'])}</td><td>{e(_naira(it['revenue']))}</td>"
                     f"<td>{e(_units(it['units']))}</td><td>{it['transactions']:,}</td>"
                     f"<td>{it['share']:.1f}%</td>{ch}</tr>")
        return (f"<h2>{e(title)}</h2><table><thead><tr><th class='l'>{e(col)}</th><th>Revenue</th>"
                f"<th>Units</th><th>Sales</th><th>Share</th>{ch_head}</tr></thead><tbody>{body}</tbody></table>")

    with_cmp = cmp is not None
    sections = "".join([
        group_table("By region", "Region", report["by_region"], with_cmp),
        group_table("By model", "Model", report["by_model"], with_cmp),
        group_table("By model and variant", "Model · variant", report["by_variant"], False),
        group_table("By rep", "Rep", report["by_rep"], with_cmp),
    ])

    day_rows = "".join(
        f"<tr><td class='l'>{e(_fmt_day(it['label']))}</td><td>{e(_naira(it['revenue']))}</td>"
        f"<td>{e(_units(it['units']))}</td><td>{it['transactions']:,}</td></tr>"
        for it in report["by_day"]
    )
    by_day = (f"<h2>By day</h2><table><thead><tr><th class='l'>Date</th><th>Revenue</th><th>Units</th>"
              f"<th>Sales</th></tr></thead><tbody>{day_rows}</tbody></table>") if day_rows else ""

    sale_rows = "".join(
        f"<tr><td class='l'>{e(_fmt_day(x.get('sale_date')))}</td><td class='l'>{e(_label(x.get('region')))}</td>"
        f"<td class='l'>{e(x.get('rep_name') or '')}</td><td class='l'>{e(x.get('customer_name') or '')}</td>"
        f"<td class='l'>{e(x.get('model') or '')}</td><td class='l'>{e(x.get('variant') or '')}</td>"
        f"<td>{e(_units(_num(x.get('units'))))}</td><td>{e(_naira(_num(x.get('amount'))))}</td>"
        f"<td class='l'>{e(x.get('reconciliation_status') or 'Pending')}</td></tr>"
        for x in report["sales"]
    )
    sales = (f"<h2 class='newpage'>All sales ({len(report['sales']):,})</h2><table class='small'><thead><tr>"
             "<th class='l'>Date</th><th class='l'>Region</th><th class='l'>Rep</th><th class='l'>Customer</th>"
             "<th class='l'>Model</th><th class='l'>Variant</th><th>Units</th><th>Amount</th>"
             f"<th class='l'>Status</th></tr></thead><tbody>{sale_rows}</tbody></table>") if sale_rows else ""

    empty = "" if report["sales"] else "<p class='empty'>No sales match these dates and filters.</p>"
    cmp_line = f"<p class='sub'>{e(compare_text(cmp))}</p>" if cmp else ""
    split = (f"<p class='split'>Reconciled {e(_naira(s['reconciled']))} · "
             f"Pending {e(_naira(s['pending']))}</p>") if report["sales"] else ""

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
h2 {{ font-size: 11.5pt; margin: 18px 0 6px; color: #1F54B8; }}
table {{ width: 100%; border-collapse: collapse; }}
th {{ text-align: right; font-size: 8.5pt; color: #{GREY}; border-bottom: 1.5px solid #{INK}; padding: 4px 6px; }}
td {{ text-align: right; padding: 4px 6px; border-bottom: 1px solid #{LINE}; }}
.l {{ text-align: left; }}
tr {{ page-break-inside: avoid; }}
table.small td, table.small th {{ font-size: 7.5pt; padding: 3px 4px; }}
.newpage {{ page-break-before: always; }}
.empty {{ color: #{GREY}; margin-top: 20px; }}
.money {{ font-family: 'DejaVu Sans', Arial, sans-serif; }}
</style></head><body>
<div class='band'><h1>Sales report</h1>
<p>{e(meta['org_name'])} · {e(period_text(meta))}</p>
<p>{e(filters_text(meta))}</p></div>
{cmp_line}
<div class='kpis'>{kpis}</div>
{split}
{empty}
{sections}
{by_day}
{sales}
<p class='sub'>Generated {e(meta['generated_at'][:16].replace('T', ' '))} UTC</p>
</body></html>"""


def to_pdf(report: dict) -> bytes:
    from weasyprint import HTML as _HTML
    return _HTML(string=to_html(report)).write_pdf()
