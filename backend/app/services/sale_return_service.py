"""
RETURNS-1 - returns and refunds against paid invoices.

Flow       A rep (or manager) asks for a return on a paid / part-paid invoice: which lines, how many, whether the goods
           go back to stock or are damaged, why, and how the customer is paid back. An owner / ops manager / admin
           approves it; when a manager asks, it is approved at once.
On approve The return gets a credit note number (CN-0001); "back to stock" goods are put back at the chosen location
           (stock move kind 'return'); Sales Record gets a NEGATIVE row per line (import_source 'invoice_refund') so
           the rep's and the day's totals net out. The invoice itself is not changed.
Limits     Only goods already delivered can come back (invoices that do not track stock: any sold quantity); a line can
           never come back more often than it was sold; the refund can never be more than the customer paid.
Never      raises from the Sales Record step (the return stands, the failure is logged).
"""
from __future__ import annotations

import logging
from decimal import Decimal
from typing import Optional

from app.services import invoice_service as inv
from app.services import inventory_service as stock

logger = logging.getLogger(__name__)

REASONS = ("wrong_size", "changed_mind", "faulty", "other")
METHODS = ("bank_transfer", "cash", "pos", "credit")
CONDITIONS = ("restock", "damaged")
PREFIX = "CN-"
REFUND_SOURCE = "invoice_refund"


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _int(v) -> int:
    try:
        return int(Decimal(str(v if v is not None else 0)))
    except Exception:
        return 0


def _bad(message: str, field: Optional[str] = None, code: str = "VALIDATION_ERROR", status: int = 422) -> inv.InvoiceError:
    return inv.InvoiceError(code, message, status, field)


def can_approve(org_ctx: dict) -> bool:
    return stock.is_manager(org_ctx)


# ───────────────────────────── what can come back ─────────────────────────────

def _already(db, org_id: str, invoice_id: str) -> tuple[dict, Decimal]:
    """(units per invoice line already asked for or approved, money already asked for or approved) - not rejected."""
    rets = [r for r in _rows(db.table("sale_returns").select("id, amount, status").eq("org_id", org_id)
                             .eq("invoice_id", invoice_id).in_("status", ["pending", "approved"]).execute())]
    if not rets:
        return {}, Decimal("0")
    items = _rows(db.table("sale_return_items").select("invoice_item_id, quantity, return_id").eq("org_id", org_id)
                  .in_("return_id", [r["id"] for r in rets]).execute())
    units: dict = {}
    for i in items:
        units[i["invoice_item_id"]] = units.get(i["invoice_item_id"], 0) + _int(i.get("quantity"))
    return units, sum((inv._money(r.get("amount")) for r in rets), Decimal("0"))


def _unit_prices(doc: dict, items: list) -> dict:
    """What the customer really paid per unit of each line: the line price scaled by any invoice-level discount / tax.
    The delivery fee is not part of any item's price."""
    base = sum((inv._money(i.get("line_total") or 0) for i in items), Decimal("0"))
    ratio = ((inv._money(doc.get("total") or 0) - inv._money(doc.get("delivery_fee") or 0)) / base) if base > 0 else Decimal("1")
    out = {}
    for i in items:
        qty = inv._d(i.get("quantity") or 0)
        out[i["id"]] = inv._money((inv._money(i.get("line_total") or 0) * ratio / qty) if qty > 0 else 0)
    return out


def returnable(db, org_id: str, invoice_id: str) -> dict:
    doc = inv._one(db, "invoices", org_id, invoice_id)
    if not doc or doc.get("doc_type") != "invoice":
        raise inv._err_nf()
    items = _rows(db.table("invoice_items").select("*").eq("invoice_id", doc["id"]).eq("org_id", org_id)
                  .order("position").execute())
    units, money = _already(db, org_id, doc["id"])
    prices = _unit_prices(doc, items)
    tracked = bool(doc.get("stock_tracked"))
    lines = []
    for i in items:
        sold = _int(i.get("quantity"))
        base = _int(i.get("stock_delivered")) if tracked else sold
        lines.append({"invoice_item_id": i["id"], "product_id": i.get("product_id"), "description": i.get("description"),
                      "variant": i.get("variant"), "sold": sold, "delivered": _int(i.get("stock_delivered")),
                      "already_returned": units.get(i["id"], 0), "returnable": max(0, min(sold, base) - units.get(i["id"], 0)),
                      "unit_price": inv._f(prices[i["id"]]), "stock_location_id": i.get("stock_location_id")})
    paid = inv._money(doc.get("amount_paid") or 0)
    return {"invoice": {"id": doc["id"], "number": doc.get("number"), "customer_name": doc.get("customer_name"),
                        "status": doc.get("status"), "total": inv._f(inv._money(doc.get("total") or 0)),
                        "amount_paid": inv._f(paid), "region": doc.get("region"), "location_id": doc.get("location_id"),
                        "issue_date": doc.get("issue_date"), "stock_tracked": tracked},
            "lines": lines, "refundable": inv._f(max(Decimal("0"), paid - money)),
            "can_return": doc.get("status") in ("paid", "part_paid") and paid > 0}


# ───────────────────────────── request ─────────────────────────────

def request_return(db, org_ctx: dict, invoice_id: str, data: dict) -> dict:
    org_id, user_id = org_ctx["org_id"], org_ctx.get("id")
    info = returnable(db, org_id, invoice_id)
    if not info["can_return"]:
        raise _bad("Only an invoice the customer has paid (fully or in part) can have a return.", "invoice_id",
                   "INVALID_TRANSITION", 400)
    reason, method = data.get("reason"), data.get("refund_method")
    if reason not in REASONS:
        raise _bad("Choose why the goods are coming back.", "reason")
    if method not in METHODS:
        raise _bad("Choose how the customer is paid back.", "refund_method")
    by_id = {ln["invoice_item_id"]: ln for ln in info["lines"]}
    picked, seen = [], set()
    for raw in data.get("items") or []:
        line = by_id.get(str(raw.get("invoice_item_id")))
        if not line:
            raise _bad("One of the lines is not on this invoice.", "items")
        if line["invoice_item_id"] in seen:
            raise _bad("Each line can be listed once.", "items")
        seen.add(line["invoice_item_id"])
        qty = _int(raw.get("quantity"))
        if qty < 1:
            continue
        if qty > line["returnable"]:
            raise _bad(f"{line['description']}: only {line['returnable']} can come back."
                       if line["returnable"] else f"{line['description']} has nothing left to return.", "items")
        cond = raw.get("condition") or "restock"
        if cond not in CONDITIONS:
            raise _bad("Choose whether the goods go back to stock or are damaged.", "items")
        picked.append((line, qty, cond))
    if not picked:
        raise _bad("Choose at least one item to return.", "items")
    amounts = [inv._money(Decimal(str(ln["unit_price"])) * qty) for ln, qty, _c in picked]
    total = sum(amounts, Decimal("0"))
    if total <= 0:
        raise _bad("The refund must be more than ₦0.", "items")
    if total > inv._money(info["refundable"]):
        raise _bad(f"The customer paid ₦{info['invoice']['amount_paid']:,.2f}; the refund can't be more than what is "
                   f"left of that (₦{info['refundable']:,.2f}).", "items")
    location_id = None
    if info["invoice"]["stock_tracked"] and any(c == "restock" for _l, _q, c in picked):
        from app.services import invoice_stock_service as inv_stock
        location_id = inv_stock.clean_location(db, org_id, data.get("location_id")) or info["invoice"]["location_id"]
        if not location_id:
            raise _bad("Choose where the goods go back to.", "location_id")
    row = {"org_id": org_id, "invoice_id": invoice_id, "customer_name": info["invoice"]["customer_name"],
           "reason": reason, "note": (str(data.get("note") or "").strip()[:500] or None), "refund_method": method,
           "amount": inv._f(total), "location_id": location_id, "status": "pending", "requested_by": user_id,
           "requested_at": inv._now_iso()}
    res = db.table("sale_returns").insert(row).execute()
    made = _rows(res)
    if not made:
        raise inv.InvoiceError("INTEGRATION_ERROR", "The return could not be saved. Please try again.", 503)
    ret = made[0]
    db.table("sale_return_items").insert([
        {"return_id": ret["id"], "org_id": org_id, "invoice_item_id": ln["invoice_item_id"], "product_id": ln["product_id"],
         "description": ln["description"], "variant": ln["variant"], "quantity": qty, "unit_price": ln["unit_price"],
         "amount": inv._f(amt), "condition": cond} for (ln, qty, cond), amt in zip(picked, amounts)]).execute()
    if can_approve(org_ctx):   # a manager asking needs no second person
        return approve(db, org_ctx, ret["id"])
    _notify_managers(db, org_id, ret, info["invoice"])
    return get_return(db, org_ctx, ret["id"])


def _notify_managers(db, org_id: str, ret: dict, invoice: dict) -> None:
    from app.services import invoice_stock_service as inv_stock
    inv_stock._notify(db, org_id, inv_stock._manager_ids(db, org_id), "Refund waiting for your approval",
                      f"₦{float(ret['amount']):,.2f} for {invoice.get('customer_name') or 'a customer'} "
                      f"(invoice {invoice.get('number') or ''}).", kind="return_approval")


# ───────────────────────────── decide ─────────────────────────────

def _get(db, org_id: str, return_id: str) -> dict:
    rows = _rows(db.table("sale_returns").select("*").eq("org_id", org_id).eq("id", return_id).limit(1).execute())
    if not rows:
        raise inv._err_nf()
    return rows[0]


def _claim(db, org_id: str, return_id: str, status: str, user_id, note=None, extra: Optional[dict] = None) -> dict:
    """pending -> status in one step; two people pressing at once: only the first wins."""
    patch = {"status": status, "decided_by": user_id, "decided_at": inv._now_iso(),
             "decision_note": (note or None) and str(note)[:300], **(extra or {})}
    rows = _rows(db.table("sale_returns").update(patch).eq("org_id", org_id).eq("id", return_id)
                 .eq("status", "pending").execute())
    if not rows:
        raise _bad("This return was already decided.", None, "INVALID_TRANSITION", 409)
    return rows[0]


def approve(db, org_ctx: dict, return_id: str) -> dict:
    org_id, user_id = org_ctx["org_id"], org_ctx.get("id")
    if not can_approve(org_ctx):
        raise _bad("Only an owner or manager can approve a refund.", None, "FORBIDDEN", 403)
    ret = _get(db, org_id, return_id)
    if ret["status"] != "pending":
        raise _bad("This return was already decided.", None, "INVALID_TRANSITION", 409)
    doc = inv._one(db, "invoices", org_id, ret["invoice_id"])
    items = _rows(db.table("sale_return_items").select("*").eq("return_id", return_id).eq("org_id", org_id).execute())
    number = inv.next_number(db, org_id, "credit_note", PREFIX)
    _claim(db, org_id, return_id, "approved", user_id, extra={"number": number})
    try:
        if doc and doc.get("stock_tracked"):
            _restock(db, org_id, user_id, ret, items, number)
    except stock.StockError as exc:   # nothing was put back that we can't undo: take the claim back
        db.table("sale_returns").update({"status": "pending", "decided_by": None, "decided_at": None, "number": None}) \
            .eq("org_id", org_id).eq("id", return_id).execute()
        raise inv.InvoiceError(exc.code, exc.message, exc.status, getattr(exc, "field", None))
    _sales_record(db, org_id, doc, ret, items, number)
    inv._audit(db, org_id, user_id, "invoice.return_approved", ret["invoice_id"],
               {"return": return_id, "number": number, "amount": ret["amount"]})
    return get_return(db, org_ctx, return_id)


def _restock(db, org_id: str, user_id, ret: dict, items: list, number: str) -> None:
    done = []
    try:
        for it in items:
            if it.get("condition") != "restock" or not it.get("product_id"):
                continue
            stock.apply(db, org_id, user_id, it["product_id"], it.get("variant") or "", ret["location_id"], "return",
                        label=it.get("description") or "this item", on_hand=_int(it["quantity"]),
                        invoice_id=ret["invoice_id"], ref=number, reason="Customer return", refresh=True)
            done.append(it)
    except stock.StockError:
        for it in done:   # put back what already went in so the retry starts clean
            try:
                stock.apply(db, org_id, user_id, it["product_id"], it.get("variant") or "", ret["location_id"], "adjust",
                            on_hand=-_int(it["quantity"]), invoice_id=ret["invoice_id"], ref=number,
                            reason="Return undone", refresh=True)
            except stock.StockError as exc:
                logger.error("returns: could not undo a stock move org=%s return=%s: %s", org_id, ret["id"], exc)
        raise


def _sales_record(db, org_id: str, doc: Optional[dict], ret: dict, items: list, number: str) -> None:
    """A negative Sales Record row per returned line - only when the invoice's own sale rows are there. Never raises."""
    try:
        if not doc:
            return
        from app.services import invoice_sales_service as sales
        have = _rows(db.table("direct_sales").select("id, rep_name, recorded_by").eq("org_id", org_id)
                     .eq("invoice_id", doc["id"]).eq("import_source", sales.SOURCE).limit(1).execute())
        if not have:
            return
        models = sales.commission_models(db, org_id)
        day = str(sales._lagos_day(inv._now_iso()))
        rows = [{"org_id": org_id, "customer_id": doc.get("customer_id"), "customer_name": doc.get("customer_name"),
                 "phone": doc.get("customer_phone") or None, "amount": -inv._f(inv._money(it["amount"])),
                 "currency": doc.get("currency") or "NGN", "sale_date": day, "channel": sales.SOURCE,
                 "import_source": REFUND_SOURCE, "region": doc.get("region"), "rep_name": have[0].get("rep_name"),
                 "recorded_by": have[0].get("recorded_by"), "model": sales.match_model(it.get("description"), models),
                 "units": -float(_int(it["quantity"])), "variant": it.get("variant"), "reconciliation_status": "Pending",
                 "notes": f"Refund {number} for invoice {doc.get('number') or ''}".strip(),
                 "invoice_id": doc["id"], "source_ref": f"ret:{it['id']}"} for it in items]
        sales._insert(db, rows)
    except Exception as exc:  # S14
        logger.warning("returns: sales record step failed org=%s return=%s: %s", org_id, ret.get("id"), exc)


def reject(db, org_ctx: dict, return_id: str, note: Optional[str] = None) -> dict:
    if not can_approve(org_ctx):
        raise _bad("Only an owner or manager can decide a refund.", None, "FORBIDDEN", 403)
    _claim(db, org_ctx["org_id"], return_id, "rejected", org_ctx.get("id"), note)
    return get_return(db, org_ctx, return_id)


def cancel(db, org_ctx: dict, return_id: str) -> dict:
    ret = _get(db, org_ctx["org_id"], return_id)
    if not can_approve(org_ctx) and ret.get("requested_by") != org_ctx.get("id"):
        raise inv._err_nf()
    _claim(db, org_ctx["org_id"], return_id, "cancelled", org_ctx.get("id"))
    return get_return(db, org_ctx, return_id)


# ───────────────────────────── read ─────────────────────────────

def _decorate(db, org_id: str, rets: list) -> list:
    if not rets:
        return []
    invs = {r["id"]: r for r in _rows(db.table("invoices").select("id, number, created_by").eq("org_id", org_id)
                                       .in_("id", sorted({r["invoice_id"] for r in rets})).execute())}
    names = inv.staff_names(db, org_id, [r.get("requested_by") for r in rets] + [r.get("decided_by") for r in rets])
    items = _rows(db.table("sale_return_items").select("*").eq("org_id", org_id)
                  .in_("return_id", [r["id"] for r in rets]).execute())
    by_ret: dict = {}
    for i in items:
        by_ret.setdefault(i["return_id"], []).append(i)
    out = []
    for r in rets:
        d = dict(r)
        d["invoice_number"] = (invs.get(r["invoice_id"]) or {}).get("number")
        d["requested_by_name"] = names.get(r.get("requested_by"))
        d["decided_by_name"] = names.get(r.get("decided_by"))
        d["items"] = by_ret.get(r["id"], [])
        out.append(d)
    return out


def get_return(db, org_ctx: dict, return_id: str) -> dict:
    ret = _get(db, org_ctx["org_id"], return_id)
    if not can_approve(org_ctx) and ret.get("requested_by") != org_ctx.get("id"):
        raise inv._err_nf()
    return _decorate(db, org_ctx["org_id"], [ret])[0]


def list_returns(db, org_ctx: dict, status: Optional[str] = None, invoice_id: Optional[str] = None,
                 limit: int = 100) -> dict:
    org_id = org_ctx["org_id"]
    q = db.table("sale_returns").select("*").eq("org_id", org_id)
    if not can_approve(org_ctx):
        q = q.eq("requested_by", org_ctx.get("id"))
    if status in ("pending", "approved", "rejected", "cancelled"):
        q = q.eq("status", status)
    if invoice_id:
        q = q.eq("invoice_id", str(invoice_id))
    rets = _rows(q.order("requested_at", desc=True).limit(max(1, min(limit, 200))).execute())
    return {"items": _decorate(db, org_id, rets), "can_approve": can_approve(org_ctx)}


def count_pending(db, org_ctx: dict) -> int:
    if not can_approve(org_ctx):
        return 0
    return len(_rows(db.table("sale_returns").select("id").eq("org_id", org_ctx["org_id"]).eq("status", "pending").execute()))
