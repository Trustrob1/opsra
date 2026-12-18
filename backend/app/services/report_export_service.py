"""
backend/app/services/report_export_service.py
REPORTS-4a - a report sheet as an Excel file or a PDF.
"""
from __future__ import annotations

import html
import io
import logging
from typing import Any

logger = logging.getLogger(__name__)


def text(cell: Any, naira: str = "₦") -> str:
    if isinstance(cell, dict):
        if "k" in cell:
            v = cell["k"] / 100
            return f"{'−' if v < 0 else ''}{naira}{abs(v):,.2f}".replace(".00", "")
        if "pct" in cell:
            return f"{'+' if cell['pct'] > 0 else ''}{cell['pct']}%"
    return "" if cell is None else str(cell)


def to_xlsx(sheet: dict) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook()
    main = wb.active
    main.title = "Report"
    more = wb.create_sheet("Details")
    bold = Font(bold=True)
    shade = PatternFill("solid", fgColor="EEF0F4")

    def put(ws, values, strong=False, filled=False):
        ws.append([""] * len(values))
        row = ws.max_row
        for i, v in enumerate(values, 1):
            c = ws.cell(row=row, column=i)
            if isinstance(v, dict) and "k" in v:
                c.value, c.number_format = v["k"] / 100, '"₦"#,##0.00;-"₦"#,##0.00'
            else:
                s = text(v)
                c.value = "'" + s if s[:1] in ("=", "+", "-", "@") and not isinstance(v, dict) else s    # never a formula from typed text
                c.alignment = Alignment(wrap_text=False)
            if strong:
                c.font = bold
            if filled:
                c.fill = shade

    put(main, [sheet.get("title")], True)
    put(main, [" · ".join(x for x in (sheet.get("business"), sheet.get("small")) if x)])
    if sheet.get("note"):
        put(main, [sheet["note"]])
    put(main, [])
    for card in sheet.get("cards") or []:
        put(main, [card["label"], card["value"], card.get("sub", "")])
    for s in sheet.get("sections") or []:
        put(main, [])
        put(main, [s["title"], s.get("total_mid", ""), s.get("total", "")], True, True)
        if s["rows"]:
            put(main, ["", *s.get("cols", ["", ""])], True)
        else:
            put(main, [s.get("empty", "")])
        for r in s["rows"]:
            label = r["label"] + (f" ({r['note']})" if r.get("note") else "")
            put(main, [label, r.get("mid", ""), r.get("value", "")])
            d = r.get("detail")
            if d and d.get("rows"):
                put(more, [f"{s['title']} · {r['label']}"], True, True)
                put(more, d["head"], True)
                for line in d["rows"]:
                    put(more, line)
                put(more, [])
    for ws, widths in ((main, (48, 24, 22)), (more, (28, 36, 20, 18, 18))):
        for i, w in enumerate(widths):
            ws.column_dimensions["ABCDE"[i]].width = w
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def to_html(sheet: dict) -> str:
    e = lambda v: html.escape(text(v))                                   # noqa: E731
    cards = "".join(f"<td><div class=l>{e(c['label'])}</div><div class=v>{e(c['value'])}</div><div class=l>{e(c.get('sub'))}</div></td>"
                    for c in sheet.get("cards") or [])
    body = []
    for s in sheet.get("sections") or []:
        body.append(f"<table class=s><thead><tr class=h><th>{e(s['title'])}</th><th class=r>{e(s.get('total_mid'))}</th><th class=r>{e(s.get('total'))}</th></tr>")
        if s["rows"]:
            a, b = (s.get("cols") or ["", ""])
            body.append(f"<tr class=c><th></th><th class=r>{e(a)}</th><th class=r>{e(b)}</th></tr></thead><tbody>")
            for r in s["rows"]:
                note = f" <span class=l>{e(r.get('note'))}</span>" if r.get("note") else ""
                body.append(f"<tr><td>{e(r['label'])}{note}</td><td class=r>{e(r.get('mid'))}</td><td class=r><b>{e(r.get('value'))}</b></td></tr>")
        else:
            body.append(f"</thead><tbody><tr><td colspan=3 class=l>{e(s.get('empty'))}</td></tr>")
        body.append("</tbody></table>")
    css = ("@page{size:A4;margin:16mm}body{font-family:'DejaVu Sans',Arial,sans-serif;font-size:10pt;color:#1a1f2b}"
           "h1{font-size:15pt;margin:0 0 2mm}.l{color:#5b6270;font-size:8.5pt}.v{font-size:13pt;font-weight:bold}"
           "table{width:100%;border-collapse:collapse}table.cards td{border:1px solid #dde1e8;padding:2.5mm;width:25%;vertical-align:top}"
           "table.s{margin-top:5mm}th,td{text-align:left;padding:1.6mm 2mm;border-bottom:1px solid #eef0f4}.r{text-align:right}"
           "tr.h th{background:#eef0f4;font-size:11pt}tr.c th{font-size:8pt;color:#5b6270}tr{page-break-inside:avoid}")
    sub = " · ".join(x for x in (sheet.get("business"), sheet.get("small")) if x)
    return (f"<!doctype html><meta charset=utf-8><style>{css}</style><div class=l>{html.escape(sub)}</div><h1>{html.escape(sheet.get('title') or '')}</h1>"
            f"<table class=cards><tr>{cards}</tr></table>{''.join(body)}"
            + (f"<p class=l>{html.escape(sheet['note'])}</p>" if sheet.get("note") else ""))


def to_pdf(sheet: dict) -> bytes | None:
    try:
        from weasyprint import HTML
        from app.services import invoice_pdf_service as pdf
        return HTML(string=to_html(sheet), url_fetcher=pdf.pdf_url_fetcher()).write_pdf()
    except Exception as exc:
        logger.error("report export: PDF failed: %s", exc)
        return None
