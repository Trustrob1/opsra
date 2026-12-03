"""
DISCOUNT-1 - preset offers and manager-approved extra discounts.

An OFFER is a standing discount on a product (or one size): a percentage or a naira amount. The till sells at the offer
price with no approval. Anything below that price (a typed discount, or a price edited lower) is an EXTRA discount: a rep's
sale carrying one is held until an owner, operations manager or admin approves it; managers give extra discounts freely.

  offers(db, org, product_ids)       {(product_id, variant): {kind, value}}
  offer_price(price, kind, value)    the price after the offer
  set_offer / offers_list            Inventory > Offers
  extra_for_doc(db, org, doc)        the naira a sale gives away beyond the offers
  request / approve / reject         the approval, on the invoice (invoices.discount_approval)
"""
from __future__ import annotations

import logging
from decimal import Decimal
from typing import Optional

from app.services import inventory_service as stock
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)
StockError = stock.StockError
KINDS = ("percent", "amount")


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _bad(message: str, field: Optional[str] = None) -> StockError:
    return StockError("VALIDATION_ERROR", message, 422, field)


def offer_price(price, kind, value) -> Decimal:
    p = inv._money(price or 0)
    v = Decimal(str(value or 0))
    if kind == "percent":
        out = p * (Decimal("100") - min(v, Decimal("100"))) / Decimal("100")
    elif kind == "amount":
        out = p - v
    else:
        return p
    return inv._money(max(out, Decimal("0")))


def offers(db, org_id: str, product_ids: Optional[list] = None) -> dict:
    """{(product_id, variant): {kind, value}}. Empty (never an error) if the table is not there yet."""
    try:
        q = db.table("product_offers").select("product_id, variant, kind, value").eq("org_id", org_id)
        if product_ids is not None:
            q = q.in_("product_id", [str(p) for p in product_ids])
        return {(r["product_id"], r.get("variant") or ""): {"kind": r["kind"], "value": float(r["value"])} for r in _rows(q.execute())}
    except Exception:
        logger.warning("product offers lookup failed", exc_info=True)
        return {}


def label(o: Optional[dict]) -> str:
    if not o:
        return ""
    v = o["value"]
    n = f"{v:g}"
    return f"{n}% off" if o["kind"] == "percent" else f"₦{v:,.0f} off"


def _list_price(prod: dict, variant: str):
    for s in inv.product_sizes(prod):
        if s["title"].lower() == (variant or "").lower() and s.get("price") is not None:
            return s["price"]
    return prod.get("price")


def set_offer(db, org_id: str, product_id: str, variant: str, kind: Optional[str], value) -> dict:
    """kind/value None clears the offer."""
    prod = _rows(db.table("products").select("id, price, variants").eq("org_id", org_id).eq("id", product_id).limit(1).execute())
    if not prod:
        raise StockError("NOT_FOUND", "Product not found.", 404, "product_id")
    variant = " ".join(str(variant or "").split())[:100]
    if variant and variant.lower() not in [s["title"].lower() for s in inv.product_sizes(prod[0])]:
        raise _bad("Choose one of the product's sizes.", "variant")
    if kind is None or value in (None, "", 0):
        db.table("product_offers").delete().eq("org_id", org_id).eq("product_id", product_id).eq("variant", variant).execute()
        return {"cleared": True}
    if kind not in KINDS:
        raise _bad("Choose % or ₦.", "kind")
    v = Decimal(str(value))
    if v <= 0:
        raise _bad("The discount must be more than 0.", "value")
    base = _list_price(prod[0], variant)
    if kind == "percent" and v >= 100:
        raise _bad("A percentage must be under 100.", "value")
    if kind == "amount" and base is not None and v >= inv._money(base):
        raise _bad("The discount must be less than the price.", "value")
    row = {"org_id": org_id, "product_id": product_id, "variant": variant, "kind": kind, "value": float(v), "updated_at": inv._now_iso()}
    have = _rows(db.table("product_offers").select("id").eq("org_id", org_id).eq("product_id", product_id).eq("variant", variant).limit(1).execute())
    if have:
        db.table("product_offers").update(row).eq("id", have[0]["id"]).execute()
    else:
        db.table("product_offers").insert(row).execute()
    return {"cleared": False, "kind": kind, "value": float(v), "price": float(offer_price(base, kind, v)) if base is not None else None}


def offers_list(db, org_id: str, q: Optional[str] = None) -> dict:
    prods = [p for p in _rows(db.table("products").select("id, title, price, variants, is_active").eq("org_id", org_id).order("title").limit(500).execute())
             if p.get("is_active") is not False]
    have = offers(db, org_id)
    needle = " ".join(str(q or "").split()).lower()
    out = []
    for p in prods:
        if needle and needle not in str(p.get("title") or "").lower():
            continue
        sizes = inv.product_sizes(p) or [{"title": "", "price": p.get("price")}]
        rows = []
        for s in sizes:
            o = have.get((p["id"], s["title"]))
            price = s.get("price") if s.get("price") is not None else p.get("price")
            rows.append({"title": s["title"], "price": price, "offer": o, "offer_label": label(o),
                         "offer_price": float(offer_price(price, o["kind"], o["value"])) if o and price is not None else None})
        out.append({"id": p["id"], "title": p.get("title"), "sizes": rows})
    return {"items": out}


def attach_to_products(db, org_id: str, shaped: list) -> None:
    """Add offer_price / offer_label to the till's products and sizes (in place)."""
    have = offers(db, org_id, [p["id"] for p in shaped]) if shaped else {}
    if not have:
        return
    for p in shaped:
        for s in p.get("sizes") or []:
            o = have.get((p["id"], s["title"]))
            price = s.get("price") if s.get("price") is not None else p.get("price")
            if o and price is not None:
                s["offer_price"], s["offer_label"] = float(offer_price(price, o["kind"], o["value"])), label(o)
        o = have.get((p["id"], ""))
        if o and p.get("price") is not None:
            p["offer_price"], p["offer_label"] = float(offer_price(p["price"], o["kind"], o["value"])), label(o)


def needs_approval(org_ctx: dict) -> bool:
    return not stock.is_manager(org_ctx)


def extra_for_doc(db, org_id: str, doc: dict) -> Decimal:
    """What this sale gives away beyond the offers: its typed discount, plus any catalogue line priced under its offer price."""
    extra = inv._money(doc.get("discount") or 0)
    items = [i for i in (doc.get("items") or []) if i.get("product_id")]
    if not items:
        return extra
    pids = list({i["product_id"] for i in items})
    prods = {p["id"]: p for p in _rows(db.table("products").select("id, price, variants").eq("org_id", org_id).in_("id", pids).execute())}
    have = offers(db, org_id, pids)
    for i in items:
        p = prods.get(i["product_id"])
        if not p:
            continue
        variant = i.get("variant") or ""
        base = _list_price(p, variant)
        if base is None:
            continue
        o = have.get((i["product_id"], variant))
        floor = offer_price(base, o["kind"], o["value"]) if o else inv._money(base)
        under = floor - inv._money(i.get("unit_price") or 0)
        if under > 0:
            extra += inv._money(Decimal(str(i.get("quantity") or 0)) * under)
    return extra


# ───────────────────────────── the approval ─────────────────────────────

def request(db, org_ctx: dict, doc: dict, extra: Decimal, reason: Optional[str]) -> None:
    from app.services import invoice_stock_service as inv_stock
    org_id, user_id = org_ctx["org_id"], org_ctx.get("id")
    clean = " ".join(str(reason or "").split())[:200] or None
    db.table("invoices").update({"discount_approval": "pending", "discount_extra": float(extra), "discount_reason": clean,
                                 "discount_requested_by": user_id, "discount_requested_at": inv._now_iso(),
                                 "discount_decided_by": None, "discount_decided_at": None, "discount_decision_note": None}) \
        .eq("id", doc["id"]).eq("org_id", org_id).execute()
    inv._audit(db, org_id, user_id, "invoice.discount_requested", doc["id"], {"extra": float(extra), "reason": clean})
    who = (_rows(db.table("users").select("full_name").eq("id", user_id).eq("org_id", org_id).limit(1).execute()) or [{}])[0].get("full_name") if user_id else None
    inv_stock._notify(db, org_id, inv_stock._manager_ids(db, org_id), "Discount approval needed",
                      f"{who or 'A rep'} asks for ₦{float(extra):,.0f} extra off a sale to {doc.get('customer_name') or 'a customer'}."
                      + (f" Reason: {clean}." if clean else "") + " Open Inventory > Approvals.", kind="discount_approval")


def _pending_or_raise(db, org_id: str, doc_id: str) -> dict:
    doc = inv._one(db, "invoices", org_id, doc_id)
    if not doc:
        raise inv._err_nf("Invoice")
    if doc.get("discount_approval") != "pending":
        raise inv.InvoiceError("INVALID_TRANSITION", "This discount is not waiting for approval. Refresh to see it.", 409)
    return doc


def _claim(db, org_id: str, doc: dict, to: str, user_id, note: Optional[str] = None) -> None:
    res = db.table("invoices").update({"discount_approval": to, "discount_decided_by": user_id, "discount_decided_at": inv._now_iso(),
                                       "discount_decision_note": note}) \
        .eq("id", doc["id"]).eq("org_id", org_id).eq("discount_approval", "pending").execute()
    if not _rows(res):
        raise inv.InvoiceError("INVALID_TRANSITION", "Someone else has already decided this. Refresh to see it.", 409)


def approve(db, org_ctx: dict, doc_id: str) -> dict:
    from app.services import invoice_stock_service as inv_stock
    org_id, user_id = org_ctx["org_id"], org_ctx.get("id")
    if not stock.is_manager(org_ctx):
        raise inv.InvoiceError("FORBIDDEN", "Only the owner, an operations manager or an admin can approve a discount.", 403)
    doc = _pending_or_raise(db, org_id, doc_id)
    _claim(db, org_id, doc, "approved", user_id)
    inv._audit(db, org_id, user_id, "invoice.discount_approved", doc["id"], {"extra": doc.get("discount_extra")})
    inv_stock._notify(db, org_id, [doc.get("discount_requested_by")], "Discount approved",
                      f"The extra discount for {doc.get('customer_name') or 'the customer'} was approved. Open the invoice from My sales to record the payment.",
                      kind="discount_approval")
    return inv.get_doc(db, org_id, doc["id"])


def reject(db, org_ctx: dict, doc_id: str, note: Optional[str] = None) -> dict:
    """Declined: the sale is cancelled and its goods released, so the rep can make it again without the extra."""
    from app.services import invoice_stock_service as inv_stock
    org_id, user_id = org_ctx["org_id"], org_ctx.get("id")
    if not stock.is_manager(org_ctx):
        raise inv.InvoiceError("FORBIDDEN", "Only the owner, an operations manager or an admin can decline a discount.", 403)
    doc = _pending_or_raise(db, org_id, doc_id)
    clean = " ".join(str(note or "").split())[:300] or None
    _claim(db, org_id, doc, "rejected", user_id, clean)
    if doc.get("status") == "draft":
        inv_stock.undo_issue(db, org_id, user_id, doc["id"])
        inv.delete_draft(db, org_id, user_id, doc["id"])
    else:
        inv.void(db, org_id, user_id, doc["id"], f"Extra discount declined{': ' + clean if clean else ''}")
    inv._audit(db, org_id, user_id, "invoice.discount_rejected", doc["id"], {"note": clean})
    inv_stock._notify(db, org_id, [doc.get("discount_requested_by")], "Discount not approved",
                      f"The extra discount for {doc.get('customer_name') or 'the customer'} was declined" + (f": {clean}" if clean else ".")
                      + " The sale was cancelled and the goods released. Make it again without the extra discount.", kind="discount_approval")
    return {"declined": True}


def pending(db, org_id: str, limit: int = 100) -> list:
    docs = _rows(db.table("invoices").select("id, number, customer_name, total, discount, discount_extra, discount_reason, discount_requested_by, "
                                             "discount_requested_at, location_id, status")
                 .eq("org_id", org_id).eq("discount_approval", "pending").order("discount_requested_at").limit(limit).execute())
    if not docs:
        return []
    uids = list({d["discount_requested_by"] for d in docs if d.get("discount_requested_by")})
    users = {u["id"]: u.get("full_name") for u in _rows(db.table("users").select("id, full_name").eq("org_id", org_id).in_("id", uids).execute())} if uids else {}
    locs = {l["id"]: l["name"] for l in stock.list_locations(db, org_id)}
    out = []
    for d in docs:
        total, extra = float(d.get("total") or 0), float(d.get("discount_extra") or 0)
        before = total + extra
        out.append({"id": d["id"], "number": d.get("number"), "customer_name": d.get("customer_name"), "total": total, "extra": extra,
                    "before_extra": before, "percent": round(extra / before * 100, 1) if before > 0 else 0, "reason": d.get("discount_reason"),
                    "rep_name": users.get(d.get("discount_requested_by")), "requested_at": d.get("discount_requested_at"),
                    "location": locs.get(d.get("location_id"))})
    return out


def pending_count(db, org_id: str) -> int:
    try:
        return len(_rows(db.table("invoices").select("id").eq("org_id", org_id).eq("discount_approval", "pending").limit(500).execute()))
    except Exception:
        return 0
