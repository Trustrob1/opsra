"""
app/services/sales_dedupe_service.py
------------------------------------
SALES-DEDUPE-1 — one name per rep, and no sale counted twice.

Rep names
  The sales sheet uses first names and nicknames ("Cecilia", "maryanne",
  "Mary Anne", "Tolu"); invoices use the staff account's full name
  ("Cecilia Ajie", "Olukoya Toluwalope"). resolve_rep() maps a sheet name
  to one Opsra user:
    1. exact full name (case and spaces ignored), else
    2. the only user with a name part that starts with the sheet name
       ("tolu" -> "Toluwalope", "ebere" -> "Eberechi"), or whose whole name
       starts with it ("Mary Anne" -> "Maryanne Nwachukwu").
  Two or more candidates, or a name under 3 letters, = no match; the
  sheet text is kept. System users (the AI agent) never match.

Sheet vs invoice
  Since invoices feed Sales Record (INV-SALES-1) a sale can arrive twice:
  once from the sales sheet and once from the paid invoice. The invoice
  row is the richer one (size, customer, link), so it wins:
    * a sheet sync skips a sheet row when an invoice sale already exists
      with the same day, region, rep and amount (count-based: two invoice
      sales of N1,125,000 skip at most two sheet rows);
    * when an invoice sale is written after the sheet row was imported,
      remove_sheet_copies() deletes the matching sheet rows.
"""
from __future__ import annotations

import logging
import re
from collections import Counter
from typing import Iterable, Optional

logger = logging.getLogger(__name__)

SHEET_SOURCES = ("txn_sheets", "txn_excel")
INVOICE_SOURCE = "invoice"
SYSTEM_EMAIL_SUFFIX = "@system.opsra.internal"


def _norm(text: Optional[str]) -> str:
    return re.sub(r"[^a-z]", "", (text or "").lower())


def org_users(db, org_id: str) -> list:
    try:
        rows = (db.table("users").select("id, full_name, email, team").eq("org_id", org_id)
                .execute()).data or []
    except Exception as exc:
        logger.warning("sales_dedupe: users lookup failed org=%s: %s", org_id, exc)
        return []
    return [u for u in rows
            if (u.get("full_name") or "").strip()
            and not (u.get("email") or "").lower().endswith(SYSTEM_EMAIL_SUFFIX)]


def resolve_rep(raw: Optional[str], users: list) -> Optional[dict]:
    want = _norm(raw)
    if len(want) < 3:
        return None
    exact = [u for u in users if _norm(u.get("full_name")) == want]
    if len(exact) == 1:
        return exact[0]
    if exact:
        return None
    hits = []
    for u in users:
        full = _norm(u.get("full_name"))
        parts = [_norm(p) for p in (u.get("full_name") or "").split()]
        if full.startswith(want) or any(p.startswith(want) for p in parts if p):
            hits.append(u)
    return hits[0] if len(hits) == 1 else None


def display_name(user: dict) -> str:
    return (user.get("full_name") or "").strip()


def sale_key(row: dict) -> tuple:
    try:
        amount = round(float(row.get("amount") or 0), 2)
    except (TypeError, ValueError):
        amount = 0.0
    return (
        str(row.get("sale_date") or "")[:10],
        (row.get("region") or "").strip().lower(),
        (row.get("rep_name") or "").strip().lower(),
        amount,
    )


def _existing(db, org_id: str, sources: Iterable[str], dates: Iterable[str]) -> list:
    dates = sorted({d for d in dates if d})
    if not dates:
        return []
    out: list = []
    for src in sources:
        try:
            out += (db.table("direct_sales").select("id, sale_date, region, rep_name, amount")
                    .eq("org_id", org_id).eq("import_source", src).in_("sale_date", dates)
                    .execute()).data or []
        except Exception as exc:
            logger.warning("sales_dedupe: lookup failed org=%s source=%s: %s", org_id, src, exc)
    return out


def drop_invoice_copies(db, org_id: str, sheet_rows: list) -> tuple:
    """(rows to keep, rows skipped because an invoice already has that sale)."""
    if not sheet_rows:
        return [], []
    have = Counter(sale_key(r) for r in
                   _existing(db, org_id, [INVOICE_SOURCE], (str(r.get("sale_date"))[:10] for r in sheet_rows)))
    keep, skipped = [], []
    for r in sheet_rows:
        k = sale_key(r)
        if have[k] > 0:
            have[k] -= 1
            skipped.append(r)
        else:
            keep.append(r)
    return keep, skipped


def remove_sheet_copies(db, org_id: str, invoice_rows: list) -> int:
    """Delete sheet rows that are the same sale as these invoice rows. Never raises."""
    try:
        want = Counter(sale_key(r) for r in invoice_rows)
        if not want:
            return 0
        found = _existing(db, org_id, SHEET_SOURCES, (k[0] for k in want))
        ids = []
        for r in found:
            k = sale_key(r)
            if want[k] > 0:
                want[k] -= 1
                ids.append(r["id"])
        for sale_id in ids:
            db.table("direct_sales").delete().eq("org_id", org_id).eq("id", sale_id).execute()
        if ids:
            logger.info("sales_dedupe: removed %d sheet copies of invoice sales org=%s", len(ids), org_id)
        return len(ids)
    except Exception as exc:
        logger.warning("sales_dedupe: remove_sheet_copies failed org=%s: %s", org_id, exc)
        return 0
