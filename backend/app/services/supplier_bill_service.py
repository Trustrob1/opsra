"""
PO-2 - supplier bills: a record of what you owe a supplier and whether it has been paid.
open -> paid (a person says it was paid, with the date and how) or open -> void. Opsra never moves money.
A bill can be tied to a purchase order (its supplier follows the order) or stand alone. Owners, ops managers and
admins only (the router checks).
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Optional

from app.services import inventory_service as stock

StockError = stock.StockError


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _bad(message: str, field: Optional[str] = None) -> StockError:
    return StockError("VALIDATION_ERROR", message, 422, field)


def _amount(v) -> str:
    try:
        d = Decimal(str(v))
    except (InvalidOperation, ValueError):
        raise _bad("Enter the amount as a number.", "amount")
    if d <= 0 or d > Decimal("100000000000"):
        raise _bad("Enter an amount more than 0.", "amount")
    return str(d.quantize(Decimal("0.01")))


def _day(v, field: str, required: bool = False) -> Optional[str]:
    if v in (None, ""):
        if required:
            raise _bad("Enter the date.", field)
        return None
    try:
        return date.fromisoformat(str(v)[:10]).isoformat()
    except ValueError:
        raise _bad("Enter a valid date.", field)


def _view(b: dict, suppliers: dict, pos: dict, today: str) -> dict:
    due = b.get("due_date")
    return {"id": b["id"], "supplier_id": b["supplier_id"], "supplier_name": suppliers.get(b["supplier_id"]),
            "po_id": b.get("po_id"), "po_number": pos.get(b.get("po_id")), "bill_number": b.get("bill_number"),
            "amount": float(b["amount"]), "bill_date": b.get("bill_date"), "due_date": due, "status": b["status"],
            "paid_at": b.get("paid_at"), "paid_note": b.get("paid_note"), "note": b.get("note"),
            "overdue": b["status"] == "open" and bool(due) and str(due)[:10] < today}


def _names(db, org_id: str) -> tuple:
    sup = {s["id"]: s.get("name") for s in _rows(db.table("suppliers").select("id, name").eq("org_id", org_id).execute())}
    pos = {p["id"]: p.get("number") for p in _rows(db.table("purchase_orders").select("id, number").eq("org_id", org_id).execute())}
    return sup, pos


def list_bills(db, org_id: str, status: Optional[str] = None, po_id: Optional[str] = None, limit: int = 200) -> dict:
    q = db.table("supplier_bills").select("*").eq("org_id", org_id)
    if status:
        q = q.eq("status", status)
    if po_id:
        q = q.eq("po_id", str(po_id))
    rows = _rows(q.order("due_date").limit(max(1, min(int(limit), 500))).execute())
    sup, pos = _names(db, org_id)
    today = date.today().isoformat()
    items = [_view(b, sup, pos, today) for b in rows]
    # unpaid first, those due soonest first; paid and void after
    items.sort(key=lambda b: (b["status"] != "open", str(b["due_date"] or "9999"), str(b["bill_date"] or "")))
    openb = [b for b in items if b["status"] == "open"]
    return {"items": items, "open_count": len(openb), "open_total": round(sum(b["amount"] for b in openb), 2),
            "overdue_count": sum(1 for b in openb if b["overdue"])}


def create(db, org_id: str, user_id: Optional[str], body: dict) -> dict:
    supplier_id = body.get("supplier_id")
    po_id = body.get("po_id")
    if po_id:
        po = _rows(db.table("purchase_orders").select("id, supplier_id").eq("org_id", org_id).eq("id", str(po_id)).limit(1).execute())
        if not po:
            raise StockError("NOT_FOUND", "Purchase order not found.", 404, "po_id")
        if supplier_id and str(supplier_id) != str(po[0]["supplier_id"]):
            raise _bad("That order is from a different supplier.", "supplier_id")
        supplier_id = po[0]["supplier_id"]
    if not supplier_id:
        raise _bad("Choose the supplier.", "supplier_id")
    if not _rows(db.table("suppliers").select("id").eq("org_id", org_id).eq("id", str(supplier_id)).limit(1).execute()):
        raise StockError("NOT_FOUND", "Supplier not found.", 404, "supplier_id")
    bill_date = _day(body.get("bill_date"), "bill_date") or date.today().isoformat()
    due = _day(body.get("due_date"), "due_date")
    if due and due < bill_date:
        raise _bad("The due date is before the bill date.", "due_date")
    row = {"org_id": org_id, "supplier_id": str(supplier_id), "po_id": str(po_id) if po_id else None,
           "bill_number": (str(body.get("bill_number") or "").strip()[:60] or None), "amount": _amount(body.get("amount")),
           "bill_date": bill_date, "due_date": due, "note": (str(body.get("note") or "").strip()[:500] or None), "created_by": user_id}
    made = _rows(db.table("supplier_bills").insert(row).execute())
    sup, pos = _names(db, org_id)
    return _view(made[0], sup, pos, date.today().isoformat())


def _get(db, org_id: str, bill_id: str) -> dict:
    rows = _rows(db.table("supplier_bills").select("*").eq("org_id", org_id).eq("id", str(bill_id)).limit(1).execute())
    if not rows:
        raise StockError("NOT_FOUND", "Bill not found.", 404)
    return rows[0]


def _move(db, org_id: str, bill_id: str, patch: dict, verb: str) -> dict:
    cur = _get(db, org_id, bill_id)
    if cur["status"] != "open":
        raise StockError("CONFLICT", f"That bill is already {cur['status']}.", 409)
    # compare-and-set: two people pressing at once cannot both win
    won = _rows(db.table("supplier_bills").update(patch).eq("org_id", org_id).eq("id", str(bill_id)).eq("status", "open").execute())
    if not won:
        raise StockError("CONFLICT", f"That bill was just {verb} by someone else.", 409)
    sup, pos = _names(db, org_id)
    return _view(won[0], sup, pos, date.today().isoformat())


def pay(db, org_id: str, bill_id: str, body: dict) -> dict:
    return _move(db, org_id, bill_id, {"status": "paid", "paid_at": _day(body.get("paid_at"), "paid_at") or date.today().isoformat(),
                                       "paid_note": (str(body.get("note") or "").strip()[:300] or None)}, "marked paid")


def void(db, org_id: str, bill_id: str) -> dict:
    return _move(db, org_id, bill_id, {"status": "void"}, "voided")
