"""
backend/app/services/order_correction_service.py
ORDER-CORR-1 - cancelling what was already sent, and correcting a paid or room-billed order.

For every item taken off, staff say what happened to it: returned to stock, or wasted. Nothing is assumed.
The front desk asks; a manager approves (a manager's own correction applies at once). Nothing changes until then.

  open order          the lines are changed; with nothing left the order is cancelled.
  paid, day open      the lines and total are changed, the old receipt is voided and a new one issued with the same payment time.
  paid, day closed    the order and receipt are left exactly as they were. The difference is recorded today: a refund (read by
                      day close and reports) or an extra receipt. Stock moves today. Such an order is corrected once only.
  charged to a room   the old bill entry is voided and the right one added, while the guest is still checked in.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any, Optional

from app.services import booking_flow_service as bf
from app.services import day_close_service as dayclose
from app.services import folio_service as folio
from app.services import hospitality_batch_service as hb
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import invoice_payment_service as pay
from app.services import invoice_service as inv
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp

logger = logging.getLogger(__name__)

WORDS = {"cash": "Cash", "bank_transfer": "Transfer", "pos": "POS", "ussd": "USSD", "paystack": "Paystack", "other": "Other"}


def _state(message: str) -> hosp.HospError:
    return hosp.HospError("INVALID_STATE", message, 409)


def pending(db, org_id: str, order_id: Any) -> list:
    return rs._rows(db.table("order_corrections").select("*").eq("org_id", org_id).eq("order_id", str(order_id))
                    .eq("status", "pending").execute())


def _approved(db, org_id: str, order_id: Any) -> list:
    rows = rs._rows(db.table("order_corrections").select("*").eq("org_id", org_id).eq("order_id", str(order_id))
                    .eq("status", "approved").execute())
    return sorted(rows, key=lambda r: str(r.get("decided_at") or ""))


def _business_day(value: Any, hour: int):
    at = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return (at.astimezone(inv.LAGOS) - timedelta(hours=hour)).date()


def _day_closed(db, org_id: str, property_id: Any, receipt: dict) -> Optional[str]:
    """The receipt's day, if the till of that day has been closed (whole business, its branch or its region)."""
    day = _business_day(receipt.get("paid_at"), dayclose.day_ends_hour(db, org_id)).isoformat()
    rows = rs._rows(db.table("day_closings").select("region, status").eq("org_id", org_id).eq("day", day).eq("status", "closed").execute())
    mine = {"", dayclose.BRANCH + str(property_id), receipt.get("region") or ""}
    return day if any((r.get("region") or "") in mine for r in rows) else None


def _fingerprint(order: dict, lines: list) -> str:
    """What the manager saw. Unsent lines may still be added to an open order, so they don't count."""
    kept = sorted(f"{ln['id']}:{ln['quantity']}:{int(ln.get('status') == 'void')}" for ln in lines if ln.get("status") != "new")
    return f"{order.get('status')}|{order.get('receipt_id') or ''}|" + ",".join(kept)


def _reason(body: dict) -> str:
    why = hosp._text(body.get("reason"), "reason", 200, required=False)
    if not why or len(why) < 3:
        raise rs._bad("Say why this is being changed.", "reason")
    return why


# ───────────────────────────── the plan (changes nothing) ─────────────────────────────

def _new_lines(db, org_id: str, order: dict, wanted: list, live: list) -> list:
    """The order lines to be added, priced now."""
    out = []
    for a in wanted:
        rows = rs._rows(db.table("menu_items").select("*").eq("org_id", org_id).eq("property_id", str(order["property_id"]))
                        .eq("id", str(a.get("menu_item_id"))).limit(1).execute())
        if not rows or rows[0].get("is_active") is False:
            raise hosp._missing("Menu item")
        item = rows[0]
        qty = hosp._int(a.get("quantity", 1), "quantity", 1, 99)
        price, sold = rest.price_in(db, org_id, item, order.get("section_id"))
        same = next((ln for ln in live if str(ln.get("menu_item_id")) == str(item["id"])), None)
        if same:                                    # one more of something on the order keeps the price it was sold at
            price = int(same.get("price_kobo") or 0)
        elif not sold:
            raise _state(f"{item['name']} isn't sold in {order.get('section_name') or 'this section'}.")
        station = (same or {}).get("station_id") or sp.station_for(order, item["outlet"], sp.rows(db, org_id, order["property_id"]),
                                                                   hosp.get_settings(db, org_id, order["property_id"]))
        out.append({"id": None, "menu_item_id": item["id"], "name": item["name"], "outlet": item["outlet"], "price_kobo": price,
                    "quantity": qty, "station_id": station, "status": "served", "comp": False, "stock_taken": False})
    return out


def _return_free_coins(live: list, keep: dict, off: list) -> None:
    """COINS-2: taking bought coins off an order takes the free coin off too. keep and off are changed in place."""
    from app.services import coin_service as coins
    for f in [ln for ln in live if coins.is_offer(ln) and ln["status"] != "new"]:
        mid, kept = str(f.get("menu_item_id")), keep[str(f["id"])]
        if not kept:
            continue
        paid = sum(keep[str(x["id"])] for x in live if str(x.get("menu_item_id")) == mid and not x.get("comp"))
        over = kept - coins.free_due(paid, coins.offer_from_note(f.get("note")))
        if over <= 0:
            continue
        returned = next((o["returned"] for o in off if str(o["line"].get("menu_item_id")) == mid), True)
        keep[str(f["id"])] = kept - over
        mine = next((o for o in off if str(o["line"]["id"]) == str(f["id"])), None)
        if mine:
            mine["removed"] += over
            mine["left"] -= over
        else:
            off.append({"line": f, "removed": over, "left": kept - over, "returned": returned})


def plan(db, org_id: str, order: dict, body: dict) -> dict:
    status = order.get("status")
    if status not in ("open", "paid", "charged"):
        raise _state("This order has already been cancelled.")
    lines = orders._lines(db, org_id, order["id"])
    live = [ln for ln in lines if ln["status"] != "void"]
    by_id = {str(ln["id"]): ln for ln in live}
    off, extra = [], list(body.get("add") or [])
    keep = {str(ln["id"]): int(ln["quantity"]) for ln in live}
    for c in body.get("lines") or []:
        ln = by_id.get(str(c.get("line_id")))
        if not ln:
            raise _state("The order has changed. Close this and open it again.")
        qty = hosp._int(c.get("quantity"), "quantity", 0, 99)
        have = int(ln["quantity"])
        if qty > have:
            if status == "open" or not ln.get("menu_item_id") or ln.get("comp"):
                raise rs._bad("To order more, add it as a new item.", "quantity")
            extra.append({"menu_item_id": ln["menu_item_id"], "quantity": qty - have})
        elif qty < have:
            if ln["status"] == "new":
                if qty:
                    raise _state(f"{ln['name']} has not been sent. Change it on the order itself.")
                keep[str(ln["id"])] = 0                  # cancelling the whole order: an unsent item is simply removed
                off.append({"line": ln, "removed": have, "left": 0, "returned": True})
                continue
            if not isinstance(c.get("returned"), bool):
                raise rs._bad(f"Say what happened to {ln['name']}: returned to stock, or wasted.", "returned")
            keep[str(ln["id"])] = qty
            off.append({"line": ln, "removed": have - qty, "left": qty, "returned": c["returned"]})
    _return_free_coins(live, keep, off)
    if extra and status == "open":
        raise rs._bad("This order is still open. Add items on the order itself.", "add")
    added = _new_lines(db, org_id, order, extra, live)

    after = [{**ln, "quantity": keep[str(ln["id"])]} for ln in live if keep[str(ln["id"])] > 0] + [dict(a) for a in added]
    drop_fixed = bool(order.get("discount_amount_kobo")) and int(order["discount_amount_kobo"]) >= orders.gross(after)
    charge_lines = hosp.get_settings(db, org_id, order["property_id"]).get("charge_lines") or []

    def total(of: list, with_discount: dict) -> int:
        copy = [dict(ln) for ln in of]
        if not copy:
            return 0
        orders.apply_discount(copy, with_discount)
        return orders.totals(copy, charge_lines)["total_kobo"]

    discount = {} if drop_fixed else order
    changed = bool(off or added)
    before_total = total(live, order) if status == "open" else int(order.get("total_kobo") or 0)
    after_total = total(after, discount) if (changed or status == "open") else before_total

    receipt, method, old_method, account, closed, money = None, None, None, None, None, []
    if status == "paid":
        receipt = pay.get_receipt(db, org_id, order["receipt_id"]) if order.get("receipt_id") else None
        if receipt and receipt.get("voided_at"):
            receipt = None
        old_method = receipt.get("method") if receipt else None
        method = body.get("method") or old_method
        if method != old_method:
            if method not in folio.PAY_METHODS:
                raise rs._bad("Choose how the guest paid.", "method")
        if receipt:
            closed = _day_closed(db, org_id, order["property_id"], receipt)
    if not changed and method == old_method:
        raise rs._bad("Nothing has been changed.", "lines")
    if status == "paid":
        if receipt is None and after_total > 0:
            raise _state("This order's payment has already been voided, so it can't be corrected here.")
        if closed and any(r.get("closed_day") for r in _approved(db, org_id, order["id"])):
            raise _state("This order was already corrected after its day was closed. The owner can reopen the day.")
        old_total = int(round(float(receipt["amount"]) * 100)) if receipt else 0
        if method != old_method:
            if old_total:
                money.append({"type": "refund", "method": old_method, "kobo": old_total})
            if after_total:
                money.append({"type": "collect", "method": method, "kobo": after_total})
        elif after_total != old_total:
            money.append({"type": "refund" if after_total < old_total else "collect", "method": method, "kobo": abs(after_total - old_total)})
        if after_total and (method != old_method or closed and after_total > old_total):
            account = folio._pick_account(db, org_id, order["property_id"], method, body.get("payment_account_id"))
    if status == "charged" and after_total != before_total:
        res = rs._reservation(db, org_id, order["reservation_id"])
        if res.get("status") != "checked_in":
            raise _state("The guest is no longer checked in, so the room bill can't be changed here. Use the booking's bill.")

    stock_words = [{"name": o["line"]["name"], "quantity": o["removed"], "what": "returned" if o["returned"] else "wasted"} for o in off if o["line"]["status"] != "new"]
    stock_words += [{"name": a["name"], "quantity": a["quantity"], "what": "taken"} for a in added]
    cancel = not after
    summary = {
        "kind": "cancel" if cancel else "correct", "order_number": order["number"], "order_status": status,
        "where": order.get("table_name") or (f"Room {order['room_number']}" if order.get("room_number") else order.get("guest_name") or "Walk-in"),
        "dept": order.get("outlet"),
        "items": [{"name": o["line"]["name"], "from": int(o["line"]["quantity"]), "to": o["left"]} for o in off]
                 + [{"name": a["name"], "from": 0, "to": a["quantity"]} for a in added],
        "stock": stock_words, "total_before_kobo": before_total, "total_after_kobo": after_total,
        "method_before": old_method, "method_after": method, "money": money, "closed_day": closed,
    }
    return {"order": order, "lines": lines, "live": live, "off": off, "added": added, "after": after, "drop_fixed": drop_fixed,
            "receipt": receipt, "account": account, "closed": closed, "money": money, "cancel": cancel, "charge_lines": charge_lines,
            "summary": summary, "fingerprint": _fingerprint(order, lines)}


# ───────────────────────────── applying ─────────────────────────────

def _move_stock(db, org_id: str, user_id: Optional[str], p: dict, why: str) -> None:
    order, number = p["order"], p["order"]["number"]
    # things to take out first: it is the only step that can be refused (not enough stock)
    for a in p["added"]:
        orders._take(db, org_id, user_id, order["property_id"], [dict(a)], "other", f"Restaurant order #{number}, correction")
    late = [{**o["line"], "quantity": o["removed"], "id": None} for o in p["off"] if not o["returned"] and not o["line"].get("stock_taken")]
    if late:
        orders._take(db, org_id, user_id, order["property_id"], late, "damaged", f"Wastage, order #{number}: {why}"[:380])
    back = [{**o["line"], "quantity": o["removed"]} for o in p["off"] if o["returned"] and o["line"].get("stock_taken")]
    if not back:
        return
    for loc, group in orders.places_of(db, org_id, order["property_id"], back).items():
        hs._stock_call(stock.adjust_many, db, org_id, user_id, {
            "location_id": loc, "reason": "other", "note": f"Restaurant order #{number}, returned to stock: {why}"[:380],
            "lines": [{"product_id": pid, "variant": "", "quantity": qty, "mode": "add"} for pid, qty, _row in group]})


def _change_lines(db, org_id: str, p: dict, why: str, by: Optional[str], discount: dict) -> None:
    order = p["order"]
    for o in p["off"]:
        ln = o["line"]
        if ln["status"] == "new":
            db.table("pos_order_lines").delete().eq("org_id", org_id).eq("id", ln["id"]).execute()
            continue
        gone = {"status": "void", "wasted": not o["returned"], "void_reason": why, "voided_by": by, "voided_at": orders._now(), "discount_kobo": 0}
        if not o["returned"]:
            gone["stock_taken"] = True                  # written off: it has left stock (taken just now if it had not)
        if o["left"] == 0:
            orders._patch_lines(db, org_id, [ln["id"]], gone)
        else:
            orders._patch_lines(db, org_id, [ln["id"]], {"quantity": o["left"]})
            copy = {k: ln.get(k) for k in ("menu_item_id", "name", "outlet", "price_kobo", "note", "station_id", "stock_taken", "sent_at", "created_at")}
            db.table("pos_order_lines").insert({**copy, **gone, "org_id": org_id, "order_id": order["id"], "quantity": o["removed"],
                                                "comp": bool(ln.get("comp"))}).execute()
    for a in p["added"]:
        row = {k: v for k, v in a.items() if k not in ("id", "comp")}
        now = orders._now()
        db.table("pos_order_lines").insert({**row, "org_id": org_id, "order_id": order["id"], "stock_taken": True,
                                            "sent_at": now, "served_at": now, "created_at": now}).execute()
    if order.get("status") != "open":            # keep each line's share of the discount, as settling did
        lines = [ln for ln in orders._lines(db, org_id, order["id"]) if ln["status"] != "void"]
        orders.apply_discount(lines, discount)
        for ln in lines:
            orders._patch_lines(db, org_id, [ln["id"]], {"discount_kobo": ln["discount_kobo"]})


def _receipt_row(order: dict, old: dict, amount_kobo: int, method: str, account: Optional[dict]) -> dict:
    same = method == old.get("method") and not account
    return {"invoice_id": None, "lead_id": None, "customer_id": old.get("customer_id"), "customer_name": old.get("customer_name"),
            "amount": amount_kobo / 100, "currency": old.get("currency") or "NGN", "method": method,
            "reference": old.get("reference") if same else None, "description": f"Restaurant order #{order['number']}, corrected",
            "pos_order_id": order["id"],
            "payment_account_id": old.get("payment_account_id") if same else (account or {}).get("id"),
            "payment_account_label": old.get("payment_account_label") if same else (account or {}).get("label")}


def _sales_sync(db, org_id: str, receipt: dict) -> None:
    try:   # Sales Record: never stops a correction
        from app.services import invoice_sales_service as sales
        sales.sync_receipt(db, org_id, {**receipt, "_contact": {}})
    except Exception:
        logger.warning("correction: sales record sync failed receipt=%s", receipt.get("id"), exc_info=True)


def _apply(db, org_id: str, p: dict, why: str, asked_by: Optional[str], manager_id: Optional[str], correction_id: Any) -> dict:
    """Returns what the correction row must remember."""
    order, receipt, after_total = p["order"], p["receipt"], p["summary"]["total_after_kobo"]
    _move_stock(db, org_id, manager_id, p, why)
    out = {"closed_day": bool(p["closed"]), "refunds": [], "region": (receipt or {}).get("region") or ""}

    if p["closed"]:                                                  # that day stays exactly as it was
        for m in p["money"]:
            if m["type"] == "refund":
                out["refunds"].append({"method": m["method"], "kobo": m["kobo"]})
            else:
                row = {**_receipt_row(order, receipt, m["kobo"], m["method"], p["account"]), "paid_at": orders._now(),
                       "recorded_by": asked_by, "owner_id": asked_by}
                _sales_sync(db, org_id, pay._insert_receipt(db, org_id, row))
        back = sum(r["kobo"] for r in out["refunds"])
        if back:
            try:
                from app.services import invoice_sales_service as sales
                sales.reverse_hotel_refund(db, org_id, {"guest_name": receipt.get("customer_name")},
                                           {"id": correction_id, "amount_kobo": back, "description": f"Order #{order['number']} corrected"},
                                           [receipt["id"]])
            except Exception:
                logger.warning("correction: sales record reversal failed order=%s", order["id"], exc_info=True)
        return out

    discount = dict(orders.discounts().CLEARED) if p["drop_fixed"] else order
    _change_lines(db, org_id, p, why, asked_by, discount)
    lines = [ln for ln in orders._lines(db, org_id, order["id"]) if ln["status"] != "void"]
    patch: dict = dict(orders.discounts().CLEARED) if p["drop_fixed"] else {}
    if order.get("status") == "open":
        if not lines:
            for q in orders.discounts().pending(db, org_id, order["id"]):
                db.table("discount_requests").update({"status": "declined", "decided_by": manager_id, "decided_at": orders._now(),
                                                      "decision_note": "Order cancelled"}).eq("org_id", org_id).eq("id", q["id"]).execute()
            patch.update({"status": "void", "void_reason": why, "settled_by": manager_id, "settled_at": orders._now(), "total_kobo": 0, "charges": []})
        if patch:
            orders._patch_order(db, org_id, order["id"], patch)
        return out

    orders.apply_discount(lines, discount)
    t = orders.totals(lines, p["charge_lines"]) if lines else {"total_kobo": 0, "charges": []}
    if after_total != p["summary"]["total_before_kobo"] or p["added"] or p["off"]:
        patch.update({"total_kobo": after_total, "charges": t["charges"]})
    if not lines:
        patch.update({"status": "void", "void_reason": why})

    if order.get("status") == "charged":
        if after_total != p["summary"]["total_before_kobo"]:
            folio.void_entry(db, org_id, manager_id, order["folio_entry_id"], f"Order #{order['number']} corrected: {why}"[:300])
            entry = None
            if after_total:
                made = folio.add_entry(db, org_id, manager_id, order["reservation_id"], "extra",
                                       f"Restaurant order #{order['number']}, corrected", after_total)
                entry = made["entry"]["id"]
            patch["folio_entry_id"] = entry
    elif receipt and p["money"]:
        pay.void_receipt(db, org_id, manager_id, receipt["id"], f"Order #{order['number']} corrected: {why}"[:500])
        if after_total:
            row = {**_receipt_row(order, receipt, after_total, p["summary"]["method_after"], p["account"]),
                   "paid_at": receipt.get("paid_at"), "recorded_by": receipt.get("recorded_by"), "owner_id": receipt.get("owner_id")}
            if receipt.get("region"):
                row["region"] = receipt["region"]
            new = pay._insert_receipt(db, org_id, row)
            _sales_sync(db, org_id, new)
            patch["receipt_id"] = new["id"]
    if patch:
        orders._patch_order(db, org_id, order["id"], patch)
    return out


# ───────────────────────────── asking and deciding ─────────────────────────────

def request(db, org_id: str, user_id: Optional[str], order_id: Any, body: dict, manager: bool = False) -> dict:
    order = orders._order(db, org_id, order_id)
    if pending(db, org_id, order["id"]):
        raise hosp.HospError("ALREADY_ASKED", "A manager has not answered the earlier request for this order yet.", 409)
    if body.get("preview"):
        return {"status": "preview", "summary": plan(db, org_id, order, body)["summary"]}
    why = _reason(body)
    p = plan(db, org_id, order, body)
    changes = {k: body.get(k) for k in ("lines", "add", "method", "payment_account_id")}
    row = {"org_id": org_id, "property_id": str(order["property_id"]), "order_id": str(order["id"]), "reason": why,
           "changes": changes, "summary": p["summary"], "fingerprint": p["fingerprint"], "status": "pending",
           "requested_by": user_id, "requested_at": rs._now()}
    made = rs._rows(db.table("order_corrections").insert(row).execute())
    if not made:
        raise hosp.HospError("INTEGRATION_ERROR", "Could not save that. Please try again.", 503)
    if manager:
        decide(db, org_id, user_id, made[0]["id"], True, fresh=True)
        return {"status": "applied", "summary": p["summary"], "order": orders.get_order(db, org_id, order["id"])}
    who = bf._user_name(db, org_id, user_id) or "Front desk"
    what = "cancel" if p["cancel"] else "correct"
    bf._notify_managers(db, org_id, "An order change needs your approval",
                        f"{who} asks to {what} order #{order['number']}: {why}", str(made[0]["id"]))
    return {"status": "requested", "summary": p["summary"], "order": orders.get_order(db, org_id, order["id"])}


def _row(db, org_id: str, correction_id: Any) -> dict:
    rows = rs._rows(db.table("order_corrections").select("*").eq("org_id", org_id).eq("id", str(correction_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Request")
    return rows[0]


def decide(db, org_id: str, manager_id: Optional[str], correction_id: Any, approve: bool, note: Any = None, fresh: bool = False) -> dict:
    q = _row(db, org_id, correction_id)
    claim = rs._rows(db.table("order_corrections").update({
        "status": "approved" if approve else "declined", "decided_by": manager_id, "decided_at": rs._now(),
        "decision_note": hosp._text(note, "note", 200, required=False)}).eq("org_id", org_id).eq("id", q["id"]).eq("status", "pending").execute())
    if not claim:
        raise _state("This request has already been answered.")
    if not approve:
        return {"status": "declined"}
    try:
        order = orders._order(db, org_id, q["order_id"])
        p = plan(db, org_id, order, {**(q.get("changes") or {}), "reason": q["reason"]})
        if not fresh and (p["fingerprint"] != q.get("fingerprint") or p["summary"]["total_after_kobo"] != q["summary"].get("total_after_kobo")
                          or p["summary"]["money"] != q["summary"].get("money")):
            raise _state("The order or its day has changed since this was asked. Decline it and ask again.")
        kept = _apply(db, org_id, p, q["reason"], q.get("requested_by"), manager_id, q["id"])
    except Exception:
        # stock is the first step and the usual refusal, so nothing has changed yet: put the request back so it isn't lost
        if fresh:
            db.table("order_corrections").delete().eq("org_id", org_id).eq("id", q["id"]).execute()
        else:
            db.table("order_corrections").update({"status": "pending", "decided_by": None, "decided_at": None}) \
                .eq("org_id", org_id).eq("id", q["id"]).execute()
        raise
    db.table("order_corrections").update({"summary": p["summary"], **kept}).eq("org_id", org_id).eq("id", q["id"]).execute()
    inv._audit(db, org_id, manager_id, "pos_order.corrected", q["order_id"], {"reason": q["reason"], "summary": p["summary"]})
    return {"status": "approved", "summary": p["summary"]}


def waiting(db, org_id: str, property_id: Any) -> list:
    rows = rs._rows(db.table("order_corrections").select("*").eq("org_id", org_id).eq("property_id", str(property_id))
                    .eq("status", "pending").execute())
    names = inv.staff_names(db, org_id, [r.get("requested_by") for r in rows])
    return [{"id": r["id"], "order_id": r["order_id"], "reason": r["reason"], "summary": r["summary"], "requested_at": r.get("requested_at"),
             "requested_by_name": names.get(r.get("requested_by"))}
            for r in sorted(rows, key=lambda x: str(x.get("requested_at") or ""))]


def view(db, org_id: str, order_id: Any) -> dict:
    """For the order screen: the request still waiting, and what was changed before."""
    rows = rs._rows(db.table("order_corrections").select("*").eq("org_id", org_id).eq("order_id", str(order_id)).execute())
    rows.sort(key=lambda r: str(r.get("requested_at") or ""))
    names = inv.staff_names(db, org_id, [r.get(k) for r in rows for k in ("requested_by", "decided_by")])
    out = [{"id": r["id"], "status": r["status"], "reason": r["reason"], "summary": r["summary"], "decided_at": r.get("decided_at"),
            "decision_note": r.get("decision_note"), "requested_by_name": names.get(r.get("requested_by")),
            "decided_by_name": names.get(r.get("decided_by"))} for r in rows]
    return {"waiting": next((r for r in out if r["status"] == "pending"), None),
            "done": [r for r in out if r["status"] == "approved"],
            "declined": next((r for r in reversed(out) if r["status"] == "declined"), None) if out and out[-1]["status"] == "declined" else None}


def refunds_between(db, org_id: str, start: str, end: str) -> list:
    """Money handed back for orders from days already closed: one row per method, dated when it was approved."""
    rows = rs._rows(db.table("order_corrections").select("*").eq("org_id", org_id).eq("status", "approved").eq("closed_day", True)
                    .gte("decided_at", start).lt("decided_at", end).execute())
    return [{**x, "order_id": r["order_id"], "property_id": r.get("property_id"), "region": r.get("region") or "",
             "decided_at": r.get("decided_at"), "summary": r.get("summary") or {}}
            for r in rows for x in (r.get("refunds") or [])]
