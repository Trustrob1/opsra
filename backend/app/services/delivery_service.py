"""
app/services/delivery_service.py
--------------------------------
DELIVERY-1 (Phase 1) - delivery management on top of invoice stock (STOCK-2/4).

  Waiting      invoices with goods still to deliver that are not on an open delivery: paid invoices, and issued or part
               paid ones (pay on delivery: the driver collects the balance). Worked out on read, nothing is stored.
  Deliveries   one row per trip (table deliveries); an invoice can go in parts.
               scheduled -> out -> delivered;  scheduled/out -> failed -> (rescheduled) scheduled;  any open -> cancelled.
  Delivered    paid invoice: the goods leave stock at once (invoice_stock_service.deliver: same rules, warehouse goods
               need the owner's approval).  Unpaid: the delivery is recorded and the cash is still to collect; the goods
               leave stock when the invoice is paid (finish_pending, called by invoice_stock_service.sync).
               Goods in a warehouse on an unpaid invoice can only be marked delivered by the owner.
  Who          managers and the Inventory Manager (inventory_service.can_handle). Drivers are a staff member or an
               outside company / rider typed in (name and phone).
  DELIVERY-2   a staff driver sees "My deliveries" (mine) and can start, mark delivered (with a photo, private bucket
               delivery-proof) or couldn't deliver on their own trips. Owners get a morning email (summary_org).
"""
from __future__ import annotations

import logging
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

from app.services import inventory_service as stock
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)

StockError = stock.StockError
OPEN = ("scheduled", "out", "failed")
UNPAID = ("issued", "part_paid")
OVERDUE_DAYS = 3          # a paid order not out within this many days is flagged
MAX_LINES = 200


def _rows(res) -> list:
    data = getattr(res, "data", None) if res is not None else None
    return data if isinstance(data, list) else ([data] if isinstance(data, dict) else [])


def _int(v) -> int:
    try:
        return int(Decimal(str(v or 0)).to_integral_value())
    except Exception:
        return 0


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _today() -> date:
    from zoneinfo import ZoneInfo
    return datetime.now(ZoneInfo("Africa/Lagos")).date()


def _text(v, n: int) -> Optional[str]:
    s = " ".join(str(v or "").split())[:n]
    return s or None


def _phone(v) -> Optional[str]:
    s = re.sub(r"[^\d+ ]", "", str(v or "")).strip()[:30]
    return s or None


def _uid(org_ctx: dict) -> Optional[str]:
    return org_ctx.get("id")


def _guard(org_ctx: dict) -> None:
    if not stock.can_handle(org_ctx):
        raise StockError("FORBIDDEN", "Only managers and the Inventory Manager can manage deliveries.", 403)


def _is_driver(org_ctx: dict, r: dict) -> bool:
    return bool(r.get("driver_user_id")) and r.get("driver_user_id") == _uid(org_ctx)


def _guard_trip(org_ctx: dict, r: dict) -> bool:
    """DELIVERY-2: managers, the Inventory Manager, or the staff member driving this delivery. True = acting as driver."""
    if stock.can_handle(org_ctx):
        return False
    if _is_driver(org_ctx, r):
        return True
    raise StockError("FORBIDDEN", "Only managers, the Inventory Manager or the driver can update this delivery.", 403)


def _label(item: dict) -> str:
    d = item.get("description") or "item"
    v = item.get("variant")
    return f"{d} ({v})" if v and v not in d else d


# ───────────────────────────── what is still to go ─────────────────────────────

def _pod(db, org_id: str) -> bool:
    """The business lets customers pay on delivery (Inventory > Settings). Off: only paid orders are delivered."""
    try:
        return bool(stock.get_settings(db, org_id).get("pay_on_delivery"))
    except Exception:
        return False


def _docs(db, org_id: str, ids: Optional[list] = None) -> list:
    q = db.table("invoices").select("id, number, status, lead_id, customer_name, customer_phone, customer_address, region, "
                                    "location_id, total, amount_paid, issue_date, created_by, web_state, stock_tracked") \
        .eq("org_id", org_id)
    if ids is not None:
        if not ids:
            return []
        q = q.in_("id", list(ids)[:500])
    else:
        q = q.eq("stock_tracked", True).in_("status", (list(UNPAID) if _pod(db, org_id) else []) + ["paid"])
    return [d for d in _rows(q.limit(1000).execute()) if d.get("stock_tracked")]


def _items_for(db, org_id: str, invoice_ids: list) -> dict:
    if not invoice_ids:
        return {}
    out: dict = {}
    for i in _rows(db.table("invoice_items").select("id, invoice_id, product_id, description, variant, quantity, stock_held, "
                                                    "stock_sold, stock_delivered, stock_location_id")
                   .eq("org_id", org_id).in_("invoice_id", list(invoice_ids)[:500]).execute()):
        if i.get("product_id"):
            out.setdefault(i["invoice_id"], []).append(i)
    return out


def _booked(rows: list) -> dict:
    """{item_id: units on open deliveries, or delivered but not yet out of stock}."""
    out: dict = {}
    for r in rows:
        if r.get("status") in OPEN or (r.get("status") == "delivered" and not r.get("stock_done")):
            for l in r.get("lines") or []:
                out[str(l.get("item_id"))] = out.get(str(l.get("item_id")), 0) + _int(l.get("quantity"))
    return out


def _left(item: dict, status: str) -> int:
    """Units of a line still in stock for this invoice: sold-to-deliver when paid, held when unpaid."""
    return _int(item.get("stock_sold")) if status == "paid" else _int(item.get("stock_held"))


def _contacts(db, org_id: str, docs: list) -> dict:
    ids = list({d["lead_id"] for d in docs if d.get("lead_id") and not d.get("customer_phone")})
    if not ids:
        return {}
    try:
        return {l["id"]: (l.get("whatsapp") or l.get("phone")) for l in _rows(
            db.table("leads").select("id, whatsapp, phone").eq("org_id", org_id).in_("id", ids[:500]).execute())}
    except Exception as exc:
        logger.warning("delivery: lead phones failed org=%s: %s", org_id, exc)
        return {}


def _balance(d: dict) -> float:
    return inv._f(inv._money(d.get("total") or 0) - inv._money(d.get("amount_paid") or 0))


def _days(d: dict) -> int:
    try:
        return max((_today() - date.fromisoformat(str(d.get("issue_date"))[:10])).days, 0)
    except Exception:
        return 0


def waiting(db, org_id: str, location_id: Optional[str] = None, own: Optional[str] = None) -> list:
    """Invoices with goods to deliver that are not on a delivery yet, oldest first. own: only this rep's sales."""
    docs = [d for d in _docs(db, org_id) if not own or d.get("created_by") == own]
    if not docs:
        return []
    ids = [d["id"] for d in docs]
    items = _items_for(db, org_id, ids)
    booked = _booked(_rows(db.table("deliveries").select("status, stock_done, lines").eq("org_id", org_id)
                           .in_("invoice_id", ids[:500]).execute()))
    locs = {l["id"]: l for l in stock.list_locations(db, org_id)}
    phones = _contacts(db, org_id, docs)
    uids = list({d["created_by"] for d in docs if d.get("created_by")})
    reps = {u["id"]: u.get("full_name") for u in _rows(db.table("users").select("id, full_name").eq("org_id", org_id)
                                                        .in_("id", uids).execute())} if uids else {}
    out = []
    for d in sorted(docs, key=lambda x: str(x.get("issue_date") or "")):
        lines = []
        for i in items.get(d["id"], []):
            where = i.get("stock_location_id") or d.get("location_id")
            if location_id and where != str(location_id):
                continue
            n = _left(i, d["status"]) - booked.get(i["id"], 0)
            if n > 0:
                loc = locs.get(where) or {}
                lines.append({"item_id": i["id"], "description": _label(i), "units": n, "location_id": where,
                              "location": loc.get("name"), "warehouse": (loc.get("kind") or "showroom") == "warehouse"})
        if not lines:
            continue
        paid = d["status"] == "paid"
        days = _days(d)
        out.append({"invoice_id": d["id"], "number": d.get("number") or "Website order", "customer_name": d.get("customer_name"),
                    "phone": d.get("customer_phone") or phones.get(d.get("lead_id")), "address": d.get("customer_address"),
                    "region": d.get("region"), "location": (locs.get(d.get("location_id")) or {}).get("name"),
                    "rep_name": reps.get(d.get("created_by")), "issue_date": d.get("issue_date"), "days": days,
                    "paid": paid, "balance": 0 if paid else _balance(d), "overdue": paid and days >= OVERDUE_DAYS,
                    "units": sum(l["units"] for l in lines), "lines": lines})
    return out


# ───────────────────────────── the board ─────────────────────────────

def _enrich(db, org_id: str, rows: list) -> list:
    if not rows:
        return []
    docs = {d["id"]: d for d in _docs(db, org_id, list({r["invoice_id"] for r in rows}))}
    locs = {l["id"]: l.get("name") for l in stock.list_locations(db, org_id)}
    duids = list({r["driver_user_id"] for r in rows if r.get("driver_user_id")})
    staff = {u["id"]: u for u in _rows(db.table("users").select("id, full_name, whatsapp_number").eq("org_id", org_id)
                                       .in_("id", duids).execute())} if duids else {}
    today = _today().isoformat()
    out = []
    for r in rows:
        d = docs.get(r["invoice_id"]) or {}
        u = staff.get(r.get("driver_user_id")) or {}
        paid = d.get("status") == "paid"
        out.append({**{k: v for k, v in r.items() if k != "proof_path"}, "has_proof": bool(r.get("proof_path")),
                    "number": d.get("number") or "Website order", "customer_name": d.get("customer_name"),
                    "invoice_status": d.get("status"), "paid": paid, "balance": 0 if paid else _balance(d),
                    "location": locs.get(d.get("location_id")), "region": d.get("region"),
                    "driver": u.get("full_name") or r.get("driver_name"), "driver_contact": u.get("whatsapp_number") or r.get("driver_phone"),
                    "created_by": d.get("created_by"),
                    "late": r.get("status") in ("scheduled", "out") and bool(r.get("scheduled_date")) and str(r["scheduled_date"]) < today,
                    "awaiting_payment": r.get("status") == "delivered" and not r.get("stock_done")})
    return out


def board(db, org_id: str, location_id: Optional[str] = None, start: Optional[date] = None, end: Optional[date] = None,
          own: Optional[str] = None) -> dict:
    end = end or _today()
    start = start or (end - timedelta(days=6))
    q = db.table("deliveries").select("*").eq("org_id", org_id)
    open_rows = _rows(q.in_("status", list(OPEN)).order("scheduled_date").limit(1000).execute())
    done_rows = _rows(db.table("deliveries").select("*").eq("org_id", org_id).eq("status", "delivered")
                      .gte("delivered_at", f"{start.isoformat()}T00:00:00+01:00")
                      .lte("delivered_at", f"{end.isoformat()}T23:59:59+01:00").order("delivered_at", desc=True).limit(500).execute())
    unpaid_rows = _rows(db.table("deliveries").select("*").eq("org_id", org_id).eq("status", "delivered")
                        .eq("stock_done", False).limit(500).execute())
    rows = _enrich(db, org_id, open_rows + done_rows + [r for r in unpaid_rows if r["id"] not in {x["id"] for x in done_rows}])
    if location_id:
        names = {l["id"]: l.get("name") for l in stock.list_locations(db, org_id)}
        rows = [r for r in rows if r.get("location") == names.get(str(location_id))]
    if own:   # SCOPE-1: a rep sees only their own sales
        rows = [r for r in rows if r.get("created_by") == own]
    wait = waiting(db, org_id, location_id, own)
    sched = [r for r in rows if r["status"] == "scheduled"]
    return {
        "waiting": wait,
        "scheduled": sched,
        "out": [r for r in rows if r["status"] == "out"],
        "problems": [r for r in rows if r["status"] == "failed" or r["late"] or r["awaiting_payment"]],
        "delivered": [r for r in rows if r["status"] == "delivered" and r.get("delivered_at")
                      and start.isoformat() <= str(r["delivered_at"])[:10] <= end.isoformat()],
        "counts": {"waiting": len(wait), "overdue": sum(1 for w in wait if w["overdue"]),
                   "today": sum(1 for r in sched if str(r.get("scheduled_date")) == _today().isoformat())},
        "start": start.isoformat(), "end": end.isoformat(), "overdue_days": OVERDUE_DAYS,
    }


def drivers(db, org_id: str) -> list:
    # DRIVERS-FIX-1: users has whatsapp_number, not phone (asking for phone made the list come back empty)
    rows = _rows(db.table("users").select("id, full_name, whatsapp_number, is_active, is_system_user").eq("org_id", org_id).execute())
    return sorted([{"id": u["id"], "name": u.get("full_name") or "Staff member", "phone": u.get("whatsapp_number")}
                   for u in rows if u.get("is_active") is not False and not u.get("is_system_user")], key=lambda u: u["name"].lower())


# ───────────────────────────── changes ─────────────────────────────

def _one(db, org_id: str, delivery_id: str) -> dict:
    rows = _rows(db.table("deliveries").select("*").eq("org_id", org_id).eq("id", str(delivery_id)).limit(1).execute())
    if not rows:
        raise StockError("NOT_FOUND", "Delivery not found.", 404)
    return rows[0]


def _fields(db, org_id: str, body: dict, partial: bool) -> dict:
    f: dict = {}
    if "scheduled_date" in body or not partial:
        raw = body.get("scheduled_date")
        if not raw:
            raise StockError("VALIDATION_ERROR", "Choose the delivery date.", 422, "scheduled_date")
        try:
            day = date.fromisoformat(str(raw)[:10])
        except ValueError:
            raise StockError("VALIDATION_ERROR", "Choose a valid date.", 422, "scheduled_date")
        if day < _today() - timedelta(days=1):
            raise StockError("VALIDATION_ERROR", "The delivery date can't be in the past.", 422, "scheduled_date")
        f["scheduled_date"] = day.isoformat()
    for k, n in (("time_window", 60), ("address", 500), ("note", 500)):
        if k in body:
            f[k] = _text(body.get(k), n)
    if "contact_phone" in body:
        f["contact_phone"] = _phone(body.get("contact_phone"))
    if "delivery_fee" in body:
        v = body.get("delivery_fee")
        if v in (None, ""):
            f["delivery_fee"] = None
        else:
            try:
                fee = inv._money(v)
            except Exception:
                raise StockError("VALIDATION_ERROR", "Enter the fee as a number.", 422, "delivery_fee")
            if fee < 0:
                raise StockError("VALIDATION_ERROR", "The fee can't be negative.", 422, "delivery_fee")
            f["delivery_fee"] = str(fee)
    if any(k in body for k in ("driver_user_id", "driver_name", "driver_phone")):
        uid = body.get("driver_user_id")
        if uid:
            ok = _rows(db.table("users").select("id").eq("org_id", org_id).eq("id", str(uid)).limit(1).execute())
            if not ok:
                raise StockError("VALIDATION_ERROR", "Choose one of your staff.", 422, "driver_user_id")
            f.update({"driver_user_id": str(uid), "driver_name": None, "driver_phone": None})
        else:
            f.update({"driver_user_id": None, "driver_name": _text(body.get("driver_name"), 120),
                      "driver_phone": _phone(body.get("driver_phone"))})
    return f


def schedule(db, org_ctx: dict, body: dict) -> dict:
    """Book a delivery for an invoice: lines [{item_id, quantity}] or none = everything still waiting."""
    _guard(org_ctx)
    org_id = org_ctx["org_id"]
    invoice_id = str(body.get("invoice_id") or "")
    w = next((x for x in waiting(db, org_id) if x["invoice_id"] == invoice_id), None)
    if not w:
        raise StockError("INVALID_TRANSITION", "Nothing on this invoice is waiting to be delivered.", 400, "invoice_id")
    have = {l["item_id"]: l for l in w["lines"]}
    asked = body.get("lines")
    if asked:
        if len(asked) > MAX_LINES:
            raise StockError("VALIDATION_ERROR", "Too many lines.", 422, "lines")
        lines, seen = [], set()
        for n, ln in enumerate(asked):
            iid = str(ln.get("item_id") or "")
            if iid not in have or iid in seen:
                raise StockError("VALIDATION_ERROR", "That line isn't waiting on this invoice.", 422, f"lines.{n}.item_id")
            seen.add(iid)
            q = _int(ln.get("quantity"))
            if q <= 0:
                continue
            if q > have[iid]["units"]:
                raise StockError("VALIDATION_ERROR", f"Only {have[iid]['units']} of {have[iid]['description']} still to go.",
                                 422, f"lines.{n}.quantity")
            lines.append({"item_id": iid, "quantity": q, "description": have[iid]["description"]})
    else:
        lines = [{"item_id": l["item_id"], "quantity": l["units"], "description": l["description"]} for l in w["lines"]]
    if not lines:
        raise StockError("VALIDATION_ERROR", "Choose what goes on this delivery.", 422, "lines")
    row = {"org_id": org_id, "invoice_id": invoice_id, "status": "scheduled", "lines": lines,
           "units": sum(l["quantity"] for l in lines), "created_by": _uid(org_ctx),
           "address": w.get("address"), "contact_phone": _phone(w.get("phone")), **_fields(db, org_id, body, partial=False)}
    saved = _rows(db.table("deliveries").insert(row).execute())[0]
    inv._audit(db, org_id, _uid(org_ctx), "delivery.scheduled", invoice_id,
               {"delivery_id": saved["id"], "date": saved.get("scheduled_date"), "units": saved["units"]})
    return _enrich(db, org_id, [saved])[0]


def update(db, org_ctx: dict, delivery_id: str, body: dict) -> dict:
    """Change the date, time, driver, fee, address or note. A failed delivery given a new date is scheduled again."""
    _guard(org_ctx)
    org_id = org_ctx["org_id"]
    r = _one(db, org_id, delivery_id)
    if r["status"] not in OPEN:
        raise StockError("INVALID_TRANSITION", "Only open deliveries can be changed.", 400)
    patch = _fields(db, org_id, body, partial=True)
    if r["status"] == "failed" and "scheduled_date" in patch:
        patch["status"] = "scheduled"
    patch["updated_at"] = _now()
    db.table("deliveries").update(patch).eq("id", r["id"]).eq("org_id", org_id).execute()
    inv._audit(db, org_id, _uid(org_ctx), "delivery.updated", r["invoice_id"], {"delivery_id": r["id"], **{k: v for k, v in patch.items() if k != "updated_at"}})
    return _enrich(db, org_id, [_one(db, org_id, r["id"])])[0]


def _set(db, org_ctx: dict, r: dict, patch: dict, action: str, extra: Optional[dict] = None) -> dict:
    org_id = org_ctx["org_id"]
    patch["updated_at"] = _now()
    db.table("deliveries").update(patch).eq("id", r["id"]).eq("org_id", org_id).execute()
    inv._audit(db, org_id, _uid(org_ctx), action, r["invoice_id"], {"delivery_id": r["id"], **(extra or {})})
    return _enrich(db, org_id, [_one(db, org_id, r["id"])])[0]


def set_out(db, org_ctx: dict, delivery_id: str) -> dict:
    r = _one(db, org_ctx["org_id"], delivery_id)
    _guard_trip(org_ctx, r)
    if r["status"] != "scheduled":
        raise StockError("INVALID_TRANSITION", "Only a scheduled delivery can go out.", 400)
    return _set(db, org_ctx, r, {"status": "out", "out_at": _now()}, "delivery.out")


def mark_failed(db, org_ctx: dict, delivery_id: str, reason: Optional[str]) -> dict:
    r = _one(db, org_ctx["org_id"], delivery_id)
    _guard_trip(org_ctx, r)
    if r["status"] not in ("scheduled", "out"):
        raise StockError("INVALID_TRANSITION", "Only a scheduled or out delivery can be marked as not delivered.", 400)
    why = _text(reason, 300)
    if not why:
        raise StockError("VALIDATION_ERROR", "Say why it couldn't be delivered.", 422, "reason")
    return _set(db, org_ctx, r, {"status": "failed", "failed_reason": why, "attempts": _int(r.get("attempts")) + 1},
                "delivery.failed", {"reason": why})


def cancel(db, org_ctx: dict, delivery_id: str) -> dict:
    _guard(org_ctx)
    r = _one(db, org_ctx["org_id"], delivery_id)
    if r["status"] not in OPEN:
        raise StockError("INVALID_TRANSITION", "Only open deliveries can be cancelled.", 400)
    return _set(db, org_ctx, r, {"status": "cancelled"}, "delivery.cancelled")


def mark_delivered(db, org_ctx: dict, delivery_id: str, received_by: Optional[str] = None, note: Optional[str] = None) -> dict:
    """Paid: the goods leave stock now. Unpaid: recorded, cash still to collect; stock follows when the invoice is paid."""
    org_id = org_ctx["org_id"]
    r = _one(db, org_id, delivery_id)
    as_driver = _guard_trip(org_ctx, r)
    if r["status"] not in OPEN:
        raise StockError("INVALID_TRANSITION", "This delivery is already closed.", 400)
    doc = inv._one(db, "invoices", org_id, r["invoice_id"])
    if not doc:
        raise inv._err_nf("Invoice")
    lines = [{"item_id": l["item_id"], "quantity": _int(l.get("quantity"))} for l in r.get("lines") or [] if _int(l.get("quantity")) > 0]
    patch = {"status": "delivered", "delivered_at": _now(), "delivered_by": _uid(org_ctx),
             "delivered_role": ((org_ctx.get("roles") or {}).get("template")) or None,
             "received_by": _text(received_by, 120)}
    if note:
        patch["note"] = _text(note, 500)
    if doc.get("status") == "paid":
        from app.services import invoice_stock_service as inv_stock
        inv_stock.deliver(db, org_ctx, doc["id"], lines, note or "Delivery", as_driver=as_driver)      # same rules as before (warehouse approval)
        patch["stock_done"] = True
    elif doc.get("status") in UNPAID:
        if not _pod(db, org_id):
            raise StockError("INVALID_TRANSITION", "This invoice isn't fully paid yet. Record the payment first, "
                                                   "or turn on pay on delivery in Inventory settings.", 400)
        items = {i["id"]: i for i in _items_for(db, org_id, [doc["id"]]).get(doc["id"], [])}
        locs = {l["id"]: l for l in stock.list_locations(db, org_id)}
        for n, ln in enumerate(lines):
            it = items.get(ln["item_id"])
            if not it or ln["quantity"] > _int(it.get("stock_held")):
                raise StockError("VALIDATION_ERROR", "The invoice changed: schedule this delivery again.", 422, f"lines.{n}")
            where = locs.get(it.get("stock_location_id") or doc.get("location_id")) or {}
            if (where.get("kind") or "showroom") == "warehouse" and not stock.is_owner(org_ctx):
                raise StockError("NEEDS_APPROVAL", f"Goods in {where.get('name') or 'a warehouse'} can be marked delivered once "
                                                   "the invoice is paid, or by the owner.", 403)
        patch["stock_done"] = False
    else:
        raise StockError("INVALID_TRANSITION", "This invoice can't be delivered (it may have been voided).", 400)
    return _set(db, org_ctx, r, patch, "delivery.delivered",
                {"stock_done": patch["stock_done"], "received_by": patch.get("received_by")})


# ───────────────────────────── DELIVERY-2: driver view and proof ─────────────────────────────

PROOF_BUCKET = "delivery-proof"
PROOF_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heic"}
PROOF_MAX = 8 * 1024 * 1024


def mine(db, org_ctx: dict) -> dict:
    """The deliveries this staff member is driving: open ones (any date) and the ones they delivered today."""
    org_id, uid = org_ctx["org_id"], _uid(org_ctx)
    if not uid:
        return {"today": [], "later": [], "done": []}
    rows = _rows(db.table("deliveries").select("*").eq("org_id", org_id).eq("driver_user_id", uid)
                 .in_("status", ["scheduled", "out"]).order("scheduled_date").limit(200).execute())
    today = _today().isoformat()
    done = _rows(db.table("deliveries").select("*").eq("org_id", org_id).eq("driver_user_id", uid).eq("status", "delivered")
                 .gte("delivered_at", f"{today}T00:00:00+01:00").limit(100).execute())
    rows = _enrich(db, org_id, rows + done)
    for r in rows:
        r["has_proof"] = bool(r.get("proof_path"))
        r.pop("proof_path", None)
    is_now = lambda r: r["status"] == "out" or not r.get("scheduled_date") or str(r["scheduled_date"]) <= today
    return {"today": [r for r in rows if r["status"] in ("scheduled", "out") and is_now(r)],
            "later": [r for r in rows if r["status"] == "scheduled" and not is_now(r)],
            "done": [r for r in rows if r["status"] == "delivered"]}


def save_proof(db, org_ctx: dict, delivery_id: str, data: bytes, mime: Optional[str]) -> dict:
    org_id = org_ctx["org_id"]
    r = _one(db, org_id, delivery_id)
    _guard_trip(org_ctx, r)
    if r["status"] in ("cancelled",):
        raise StockError("INVALID_TRANSITION", "This delivery was cancelled.", 400)
    ext = PROOF_TYPES.get((mime or "").lower())
    if not ext:
        raise StockError("VALIDATION_ERROR", "Use a photo (JPG, PNG, WEBP or HEIC).", 422, "file")
    if not data or len(data) > PROOF_MAX:
        raise StockError("VALIDATION_ERROR", "The photo must be under 8 MB.", 422, "file")
    import secrets
    path = f"{org_id}/{r['id']}/{secrets.token_hex(6)}.{ext}"
    try:
        db.storage.from_(PROOF_BUCKET).upload(path=path, file=data, file_options={"content-type": mime, "upsert": "true"})
    except Exception as exc:
        logger.error("delivery_service.save_proof: upload failed org=%s: %s", org_id, exc)
        raise StockError("INTEGRATION_ERROR", "Could not save the photo. Please try again.", 503)
    old = r.get("proof_path")
    out = _set(db, org_ctx, r, {"proof_path": path, "proof_at": _now()}, "delivery.proof")
    if old and old != path:
        try:
            db.storage.from_(PROOF_BUCKET).remove([old])
        except Exception:
            pass
    out["has_proof"] = True
    out.pop("proof_path", None)
    return out


def proof_url(db, org_ctx: dict, delivery_id: str, own: Optional[str] = None) -> dict:
    """A link to the photo that works for 10 minutes. own: a rep may only see the photo on their own sale."""
    org_id = org_ctx["org_id"]
    r = _one(db, org_id, delivery_id)
    if not r.get("proof_path"):
        raise StockError("NOT_FOUND", "No photo for this delivery.", 404)
    if own and not _is_driver(org_ctx, r):
        doc = inv._one(db, "invoices", org_id, r["invoice_id"]) or {}
        if doc.get("created_by") != own:
            raise StockError("FORBIDDEN", "You can only see photos for your own sales.", 403)
    try:
        res = db.storage.from_(PROOF_BUCKET).create_signed_url(r["proof_path"], 600)
    except Exception as exc:
        logger.error("delivery_service.proof_url: failed org=%s: %s", org_id, exc)
        raise StockError("INTEGRATION_ERROR", "Could not open the photo. Please try again.", 503)
    url = (res or {}).get("signedURL") or (res or {}).get("signedUrl") or (res or {}).get("signed_url")
    if not url:
        raise StockError("INTEGRATION_ERROR", "Could not open the photo. Please try again.", 503)
    return {"url": url, "taken_at": r.get("proof_at"), "received_by": r.get("received_by")}


# ───────────────────────────── DELIVERY-2: daily owner summary ─────────────────────────────

def summary(db, org_id: str) -> dict:
    """What the owner should know this morning. Never includes per-rep scoping: it goes to owners only."""
    wait = waiting(db, org_id)
    b = board(db, org_id)
    today = _today().isoformat()
    return {
        "overdue": [w for w in wait if w["overdue"]],
        "waiting": len(wait),
        "today": [r for r in b["scheduled"] if str(r.get("scheduled_date")) == today],
        "late": [r for r in b["scheduled"] + b["out"] if r["late"]],
        "out": b["out"],
        "failed": [r for r in b["problems"] if r["status"] == "failed"],
        "collect": [r for r in b["problems"] if r["awaiting_payment"]],
        "yesterday": sum(1 for r in b["delivered"] if str(r.get("delivered_at"))[:10] == (_today() - timedelta(days=1)).isoformat()),
    }


def _summary_lines(s: dict) -> list:
    def who(r):
        return f"{r.get('number')} {r.get('customer_name') or ''}".strip()
    sec = []
    if s["overdue"]:
        sec.append((f"Paid but not scheduled for {OVERDUE_DAYS}+ days ({len(s['overdue'])})",
                    [f"{w['number']} {w.get('customer_name') or ''} - {w['units']} unit(s), {w['days']} days" for w in s["overdue"][:15]]))
    if s["late"]:
        sec.append((f"Late: past their delivery date ({len(s['late'])})",
                    [f"{who(r)} - due {r.get('scheduled_date')}, driver {r.get('driver') or 'not set'}" for r in s["late"][:15]]))
    if s["failed"]:
        sec.append((f"Couldn't be delivered ({len(s['failed'])})",
                    [f"{who(r)} - {r.get('failed_reason') or 'no reason given'}" for r in s["failed"][:15]]))
    if s["collect"]:
        sec.append((f"Delivered, payment still to collect ({len(s['collect'])})",
                    [f"{who(r)} - {r.get('balance')} owed" for r in s["collect"][:15]]))
    if s["today"]:
        sec.append((f"Going out today ({len(s['today'])})",
                    [f"{who(r)} - {r.get('time_window') or 'any time'}, driver {r.get('driver') or 'not set'}" for r in s["today"][:15]]))
    return sec


def summary_org(db, org_id: str) -> dict:
    """Never raises. {sent, items}. Sends nothing when there's nothing to act on."""
    out = {"sent": 0, "items": 0}
    try:
        settings = stock.get_settings(db, org_id)
        if not settings.get("enabled") or settings.get("delivery_summary") is False:
            return out
        s = summary(db, org_id)
        sec = _summary_lines(s)
        out["items"] = sum(len(x[1]) for x in sec)
        if not sec:
            return out
        from app.services import stock_alert_service as alerts
        import html, os
        api_key = os.environ.get("RESEND_API_KEY", "")
        from app.services import report_email_service as mail
        to = mail.recipients(db, org_id)   # the report emails (Invoice settings), else owner logins
        if not api_key or not to:
            return out
        business = alerts._org_name(db, org_id)
        head = f"{s['waiting']} order(s) waiting to be scheduled. {s['yesterday']} delivered yesterday."
        text = head + "\n\n" + "\n\n".join(t + ":\n" + "\n".join("- " + l for l in ls) for t, ls in sec) + "\n\nSee Deliveries in Opsra."
        body = f"<p>{html.escape(head)}</p>" + "".join(
            f"<p><b>{html.escape(t)}</b></p><ul>" + "".join(f"<li>{html.escape(l)}</li>" for l in ls) + "</ul>" for t, ls in sec
        ) + "<p>See Deliveries in Opsra.</p>"
        problems = len(s["overdue"]) + len(s["late"]) + len(s["failed"])
        subject = (f"{business}: {problems} deliver{'y needs' if problems == 1 else 'ies need'} attention" if problems
                   else f"{business}: today's deliveries")
        import resend
        resend.api_key = api_key
        resend.Emails.send({"from": f"Opsra <{os.environ.get('RESEND_FROM_EMAIL', 'reports@opsra.io')}>", "to": to,
                            "subject": subject, "text": text, "html": body})
        out["sent"] = len(to)
    except Exception as exc:
        logger.error("delivery_service.summary_org: failed org=%s: %s", org_id, exc)
    return out


def summary_all(db) -> dict:
    orgs = _rows(db.table("stock_settings").select("org_id").eq("enabled", True).execute())
    total = {"orgs": 0, "sent": 0}
    for o in orgs:
        r = summary_org(db, o["org_id"])
        total["orgs"] += 1
        total["sent"] += r["sent"]
    return total


# ───────────────────────────── when the invoice changes ─────────────────────────────

def finish_pending(db, org_id: str, invoice_id: str) -> int:
    """Called by invoice_stock_service.sync. Paid: deliveries already made (cash collected) take the goods out of stock.
    Void: open deliveries are cancelled. Never raises. Returns how many deliveries changed."""
    changed = 0
    try:
        doc = inv._one(db, "invoices", org_id, invoice_id)
        if not doc:
            return 0
        rows = _rows(db.table("deliveries").select("*").eq("org_id", org_id).eq("invoice_id", str(invoice_id)).execute())
        if doc.get("status") == "void":
            for r in rows:
                if r["status"] in OPEN:
                    db.table("deliveries").update({"status": "cancelled", "note": _text(f"{r.get('note') or ''} Invoice voided.", 500),
                                                   "updated_at": _now()}).eq("id", r["id"]).execute()
                    changed += 1
            return changed
        if doc.get("status") != "paid":
            return 0
        from app.services import stock_request_service as move_requests
        items = {i["id"]: i for i in _items_for(db, org_id, [doc["id"]]).get(doc["id"], [])}
        for r in rows:
            if r["status"] != "delivered" or r.get("stock_done"):
                continue
            plan = []
            for l in r.get("lines") or []:
                it = items.get(str(l.get("item_id")))
                q = min(_int(l.get("quantity")), _int((it or {}).get("stock_sold")))
                if it and q > 0:
                    plan.append((it, q))
            ctx = {"org_id": org_id, "id": r.get("delivered_by"), "roles": {"template": r.get("delivered_role") or ""}}
            for it, q in plan:
                where = it.get("stock_location_id") or doc.get("location_id")
                stock.apply(db, org_id, r.get("delivered_by"), it["product_id"], it.get("variant") or "", where, "deliver",
                            on_hand=-q, sold=-q, invoice_id=doc["id"], invoice_item_id=it["id"],
                            reason=f"Delivered (paid on delivery, invoice {doc.get('number') or ''})".strip(), label=_label(it))
                it["stock_sold"] = _int(it.get("stock_sold")) - q
            try:
                move_requests.check_delivery(db, ctx, doc, plan, consume=True)
            except Exception as exc:
                logger.warning("delivery: approval record failed org=%s delivery=%s: %s", org_id, r["id"], exc)
            db.table("deliveries").update({"stock_done": True, "updated_at": _now()}).eq("id", r["id"]).execute()
            inv._audit(db, org_id, r.get("delivered_by"), "invoice.delivered", doc["id"],
                       {"delivery_id": r["id"], "lines": [{"item_id": i["id"], "quantity": q} for i, q in plan], "paid_on_delivery": True})
            changed += 1
    except Exception as exc:
        logger.error("delivery: finish_pending failed org=%s invoice=%s: %s", org_id, invoice_id, exc)
    return changed


# ───────────────────────────── DELIVERY-3: reports ─────────────────────────────

def _local_day(ts) -> Optional[date]:
    if not ts:
        return None
    try:
        from zoneinfo import ZoneInfo
        return datetime.fromisoformat(str(ts).replace("Z", "+00:00")).astimezone(ZoneInfo("Africa/Lagos")).date()
    except Exception:
        try:
            return date.fromisoformat(str(ts)[:10])
        except Exception:
            return None


def _iso_day(v) -> Optional[date]:
    try:
        return date.fromisoformat(str(v)[:10]) if v else None
    except Exception:
        return None


def report(db, org_id: str, start: date, end: date, location_id: Optional[str] = None, own: Optional[str] = None) -> dict:
    """DELIVERY-3: trips in start..end (delivered: the day delivered; otherwise the booked day). Totals, by driver,
    by location, delivery costs, and deliveries whose money is still to collect (whatever the dates)."""
    if end < start:
        raise StockError("VALIDATION_ERROR", "The end date is before the start date.", 422, "end")
    if (end - start).days > 366:
        raise StockError("VALIDATION_ERROR", "Choose up to one year at a time.", 422, "start")
    raw = _rows(db.table("deliveries").select("*").eq("org_id", org_id)
                .gte("scheduled_date", (start - timedelta(days=90)).isoformat()).lte("scheduled_date", end.isoformat())
                .limit(5000).execute())
    unpaid = _rows(db.table("deliveries").select("*").eq("org_id", org_id).eq("status", "delivered")
                   .eq("stock_done", False).limit(500).execute())
    seen = {r["id"] for r in raw}
    rows = _enrich(db, org_id, raw + [r for r in unpaid if r["id"] not in seen])
    docs = {d["id"]: d for d in _docs(db, org_id, list({r["invoice_id"] for r in rows}))} if rows else {}
    if location_id:
        names = {l["id"]: l.get("name") for l in stock.list_locations(db, org_id)}
        rows = [r for r in rows if r.get("location") == names.get(str(location_id))]
    if own:
        rows = [r for r in rows if r.get("created_by") == own]
    today = _today()
    trips, collect = [], []
    for r in rows:
        if r.get("status") == "cancelled":
            continue
        booked = _iso_day(r.get("scheduled_date"))
        done = _local_day(r.get("delivered_at")) if r.get("status") == "delivered" else None
        if r.get("awaiting_payment"):
            collect.append({"number": r.get("number"), "customer": r.get("customer_name"), "driver": r.get("driver") or "No driver",
                            "owed": float(r.get("balance") or 0), "delivered": done.isoformat() if done else None,
                            "days": (today - done).days if done else 0})
        day = done or booked
        if not day or not (start <= day <= end):
            continue
        d = docs.get(r["invoice_id"]) or {}
        issued = _iso_day(d.get("issue_date"))
        trips.append({
            "id": r["id"], "day": day.isoformat(), "booked": booked.isoformat() if booked else None,
            "number": r.get("number"), "customer": r.get("customer_name") or "", "location": r.get("location") or "",
            "driver": r.get("driver") or "No driver", "status": r.get("status"),
            "on_time": bool(done and booked and done <= booked), "late": bool(done and booked and done > booked),
            "late_open": bool(r.get("late")), "tries_failed": _int(r.get("attempts")),
            "fee": float(r.get("delivery_fee") or 0), "sale": float(d.get("total") or 0),
            "days_to_deliver": max((done - issued).days, 0) if done and issued else None,
            "owed": float(r.get("balance") or 0) if r.get("awaiting_payment") else 0.0,
            "received_by": r.get("received_by") or "", "invoice_id": r["invoice_id"],
        })
    trips.sort(key=lambda t: (t["day"], t["number"] or ""))
    delivered = [t for t in trips if t["status"] == "delivered"]
    waits = [t["days_to_deliver"] for t in delivered if t["days_to_deliver"] is not None]
    sales_value = sum({t["invoice_id"]: t["sale"] for t in delivered}.values())
    fees = sum(t["fee"] for t in trips)

    def group(key):
        out: dict = {}
        for t in trips:
            g = out.setdefault(t[key] or "Not set", {"name": t[key] or "Not set", "trips": 0, "delivered": 0, "on_time": 0, "late": 0,
                                                     "not_yet": 0, "tries_failed": 0, "fees": 0.0, "sales": {}, "owed": 0.0})
            g["trips"] += 1
            g["delivered"] += t["status"] == "delivered"
            g["on_time"] += t["on_time"]
            g["late"] += t["late"]
            g["not_yet"] += t["status"] in ("scheduled", "out", "failed")
            g["tries_failed"] += t["tries_failed"]
            g["fees"] += t["fee"]
            g["owed"] += t["owed"]
            if t["status"] == "delivered":
                g["sales"][t["invoice_id"]] = t["sale"]
        res = []
        for g in out.values():
            g["sales"] = sum(g["sales"].values())
            g["fee_share"] = round(g["fees"] * 100 / g["sales"], 1) if g["sales"] else None
            res.append(g)
        return sorted(res, key=lambda g: (-g["trips"], g["name"].lower()))

    collect.sort(key=lambda c: -c["days"])
    return {
        "start": start.isoformat(), "end": end.isoformat(),
        "totals": {
            "trips": len(trips), "delivered": len(delivered),
            "on_time": sum(t["on_time"] for t in trips), "late": sum(t["late"] for t in trips),
            "not_yet": sum(t["status"] in ("scheduled", "out", "failed") for t in trips),
            "late_open": sum(t["late_open"] for t in trips), "tries_failed": sum(t["tries_failed"] for t in trips),
            "avg_days": round(sum(waits) / len(waits), 1) if waits else None,
            "fees": fees, "sales": sales_value, "fee_share": round(fees * 100 / sales_value, 1) if sales_value else None,
            "to_collect": sum(c["owed"] for c in collect), "to_collect_count": len(collect),
        },
        "drivers": group("driver"), "locations": group("location"), "collect": collect, "trips": trips,
    }


def report_csv(data: dict) -> str:
    import csv
    import io
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Day", "Booked for", "Invoice", "Customer", "Location", "Driver", "Status", "On time", "Tries that failed",
                "Delivery cost", "Invoice total", "Days from sale to delivery", "Still to collect", "Received by"])
    names = {"scheduled": "Scheduled", "out": "Out for delivery", "failed": "Couldn't deliver", "delivered": "Delivered"}
    for t in data["trips"]:
        w.writerow([t["day"], t["booked"] or "", t["number"] or "", t["customer"], t["location"], t["driver"],
                    names.get(t["status"], t["status"]), "Yes" if t["on_time"] else ("No" if t["late"] else ""),
                    t["tries_failed"], t["fee"], t["sale"], "" if t["days_to_deliver"] is None else t["days_to_deliver"],
                    t["owed"] or "", t["received_by"]])
    return buf.getvalue()


def day_lines(db, org_id: str, day: date) -> Optional[dict]:
    """DELIVERY-3: the delivery part of the 7pm report. None when the business has no deliveries at all."""
    try:
        any_row = _rows(db.table("deliveries").select("id").eq("org_id", org_id).limit(1).execute())
        if not any_row:
            return None
        r = report(db, org_id, day, day)
        wait = waiting(db, org_id)
        t = r["totals"]
        failed_today = sum(1 for x in r["trips"] if x["status"] == "failed")
        return {"delivered": t["delivered"], "on_time": t["on_time"], "late": t["late"], "failed": failed_today,
                "booked_open": sum(1 for x in r["trips"] if x["status"] in ("scheduled", "out")),
                "waiting": len(wait), "overdue": sum(1 for w in wait if w.get("overdue")), "overdue_days": OVERDUE_DAYS,
                "collect": t["to_collect_count"], "collect_amount": t["to_collect"]}
    except Exception as exc:
        logger.error("delivery: day_lines failed org=%s: %s", org_id, exc)
        return None
