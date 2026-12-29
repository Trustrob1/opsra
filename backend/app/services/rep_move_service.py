"""
REP-MOVE-1 - a sales rep moves stock from their own sales place to another one, and a rep there accepts it.

"Sales place" = a front desk, bar or kitchen stock place of any branch. The main store and warehouses are never one:
reps cannot send from them or to them. Every number moves through stock_transfer_service, so the stock history shows
who sent what and who received it. Which moves are rep moves, and what was counted, is kept in audit_logs.
MANUAL-MOVE-1: a move a manager or storekeeper sends by hand to a sales place is counted and accepted there the same way.
Stock given out for a request is not one of these: the desk counts that on its own delivery slip.
"""
from __future__ import annotations

import logging
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hotel_alerts as alerts
from app.services import inventory_service as stock
from app.services import sales_points_service as points
from app.services import stock_transfer_service as transfers

logger = logging.getLogger(__name__)

SENT, COUNTED = "stock.rep_move_sent", "stock.rep_move_counted"
MAX_LINES = 30


def _perms(org_ctx: dict) -> dict:
    return ((org_ctx or {}).get("roles") or {}).get("permissions") or {}


def is_rep(org_ctx: dict) -> bool:
    return any(_perms(org_ctx).get(k) is True for k in ("front_desk", "pos_cashier"))


def _lab(qty: int, unit: str) -> str:
    return f"{qty:,}" if unit == "pcs" else f"{qty:,} {unit}"


# ───────────────────────────── places ─────────────────────────────

def _locations(db, org_id: str) -> dict:
    rows = hosp._rows(db.table("stock_locations").select("id, name, kind, is_active, property_id").eq("org_id", org_id).execute())
    return {str(r["id"]): r for r in rows}


def sales_places(db, org_id: str) -> dict:
    """location id -> {property_id, place: bar|kitchen} for every front desk, bar and kitchen of the business."""
    locs, out, stores = _locations(db, org_id), {}, set()
    for prop in hosp.list_properties(db, org_id):
        pid = str(prop["id"])
        try:
            stores.add(hs.main_store(db, org_id, pid))
        except hosp.HospError:
            pass
        for place, kind in (("bar", "drink"), ("kitchen", "ingredient")):
            loc = hs.place_for(db, org_id, pid, kind)
            if loc:
                out.setdefault(str(loc), {"property_id": pid, "place": place})
        for kind, loc, _name, _point in points.own_places(db, org_id, pid):
            if kind in ("drink", "ingredient"):
                out[str(loc)] = {"property_id": pid, "place": "bar" if kind == "drink" else "kitchen"}
    return {k: v for k, v in out.items()
            if k not in stores and k in locs and locs[k].get("is_active", True) is not False and locs[k].get("kind") != "warehouse"}


def _worked(db, org_ctx: dict, property_id: Any, places: dict, place: str) -> set:
    """The bar or kitchen places of this branch that this person's sales points use."""
    org_id = str(org_ctx["org_id"])
    mine = {k for k, v in places.items() if v["property_id"] == str(property_id) and v["place"] == place}
    acc = points.access(db, org_ctx, property_id)
    if acc.points is None:
        return mine
    source, column = ("drinks_source", "bar_location_id") if place == "bar" else ("food_source", "kitchen_location_id")
    kind = "drink" if place == "bar" else "ingredient"
    main = str(hs.place_for(db, org_id, property_id, kind) or "")
    out, uses_main = set(), acc.rooms
    for row in points.rows(db, org_id, property_id):
        if not row.get("is_active", True) or not acc.can(row["id"]):
            continue
        if row.get(source) == "own" and row.get(column):
            out.add(str(row[column]))
        else:
            uses_main = True
    if uses_main and main:
        out.add(main)
    return out & mine


def from_places(db, org_ctx: dict, property_id: Any, places: dict) -> set:
    """Where this person may send from: their own front desk or bar. Never the main store."""
    if not (hosp.can_manage(org_ctx) or is_rep(org_ctx)):
        return set()
    return _worked(db, org_ctx, property_id, places, "bar")


def receive_places(db, org_ctx: dict, property_id: Any, places: dict) -> set:
    out = from_places(db, org_ctx, property_id, places)
    if hosp.can_manage(org_ctx) or _perms(org_ctx).get("kitchen") is True:
        out |= _worked(db, org_ctx, property_id, places, "kitchen")
    return out


# ───────────────────────────── what can be sent ─────────────────────────────

def _items(db, org_id: str, location_id: str) -> list:
    levels = hosp._rows(db.table("stock_levels").select("item_id, on_hand, held, sold_pending").eq("org_id", org_id)
                        .eq("location_id", location_id).limit(5000).execute())
    free = {str(r["item_id"]): int(r.get("on_hand") or 0) - int(r.get("held") or 0) - int(r.get("sold_pending") or 0) for r in levels}
    free = {k: v for k, v in free.items() if v > 0}
    ids, items = list(free), []
    for n in range(0, len(ids), 150):
        items += hosp._rows(db.table("stock_items").select("id, product_id, variant").eq("org_id", org_id).in_("id", ids[n:n + 150]).execute())
    prods = _products(db, org_id, [i["product_id"] for i in items])
    out = []
    for i in items:
        p = prods.get(str(i["product_id"]))
        if not p:
            continue
        unit = hs.meta(p)["unit"]
        variant = i.get("variant") or ""
        out.append({"product_id": i["product_id"], "variant": variant, "unit": unit, "available": free[str(i["id"])],
                    "label": f"{p.get('title') or 'Item'}{' - ' + variant if variant else ''}"})
    return sorted(out, key=lambda x: x["label"].lower())


def _products(db, org_id: str, ids: list) -> dict:
    ids = list({str(i) for i in ids})
    out = {}
    for n in range(0, len(ids), 150):
        for r in hosp._rows(db.table("products").select("id, title, custom_fields").eq("org_id", org_id).in_("id", ids[n:n + 150]).execute()):
            out[str(r["id"])] = r
    return out


def options(db, org_ctx: dict, property_id: Any) -> dict:
    org_id = str(org_ctx["org_id"])
    hosp._property(db, org_id, property_id)
    places, names = sales_places(db, org_id), _locations(db, org_id)
    mine = from_places(db, org_ctx, property_id, places)
    named = lambda ids: sorted(({"id": i, "name": names[i].get("name")} for i in ids), key=lambda x: str(x["name"]).lower())
    return {"from": [{**x, "items": _items(db, org_id, x["id"])} for x in named(mine)], "to": named(set(places))}


# ───────────────────────────── waiting ─────────────────────────────

def _marks(db, org_id: str, ids: list) -> tuple:
    """(ids that are rep moves, id -> what was counted)."""
    sent, counted = set(), {}
    for n in range(0, len(ids), 100):
        for r in hosp._rows(db.table("audit_logs").select("resource_id, action, new_value").eq("org_id", org_id)
                            .in_("action", [SENT, COUNTED]).in_("resource_id", ids[n:n + 100]).execute()):
            if r["action"] == SENT:
                sent.add(str(r["resource_id"]))
            else:
                counted[str(r["resource_id"])] = r.get("new_value") or {}
    return sent, counted


def _asked(db, org_id: str, ids: list) -> set:
    """Which of these moves answer a stock request."""
    out = set()
    for n in range(0, len(ids), 100):
        out |= {str(r["transfer_id"]) for r in hosp._rows(db.table("store_request_lines").select("transfer_id").eq("org_id", org_id)
                                                            .in_("transfer_id", ids[n:n + 100]).execute())}
    return out


def waiting(db, org_ctx: dict, property_id: Any) -> dict:
    """incoming: to count and accept here. sent: left this person's place and not accepted yet."""
    org_id, me = str(org_ctx["org_id"]), str(org_ctx.get("id") or "")
    hosp._property(db, org_id, property_id)
    places = sales_places(db, org_id)
    inbound, outbound = receive_places(db, org_ctx, property_id, places), from_places(db, org_ctx, property_id, places)
    empty = {"incoming": [], "sent": []}
    if not inbound and not outbound:
        return empty
    moves = hosp._rows(db.table("stock_transfers").select("*").eq("org_id", org_id).eq("status", "in_transit")
                       .order("sent_at", desc=True).limit(300).execute())
    moves = [t for t in moves if str(t["to_location_id"]) in inbound or str(t["from_location_id"]) in outbound]
    ids = [str(t["id"]) for t in moves]
    rep, counted = _marks(db, org_id, ids)
    asked = _asked(db, org_id, ids)
    moves = [t for t in moves if str(t["id"]) not in asked]
    if not moves:
        return empty
    lines = []
    ids = [t["id"] for t in moves]
    for n in range(0, len(ids), 100):
        lines += hosp._rows(db.table("stock_transfer_lines").select("*").eq("org_id", org_id).in_("transfer_id", ids[n:n + 100]).execute())
    prods, names = _products(db, org_id, [ln["product_id"] for ln in lines]), _locations(db, org_id)
    people = {str(u["id"]): u.get("full_name") for u in hosp._rows(db.table("users").select("id, full_name").eq("org_id", org_id).execute())}
    out = {"incoming": [], "sent": []}
    for t in moves:
        rows = []
        for ln in lines:
            left = int(ln["quantity"]) - int(ln.get("received") or 0) - int(ln.get("cancelled") or 0)
            if str(ln["transfer_id"]) != str(t["id"]) or left <= 0:
                continue
            p = prods.get(str(ln["product_id"]))
            unit = hs.meta(p)["unit"] if p else "pcs"
            title = (p or {}).get("title") or "Item"
            rows.append({"line_id": ln["id"], "label": f"{title}{' - ' + ln['variant'] if ln.get('variant') else ''}", "unit": unit,
                         "quantity": left, "quantity_label": _lab(left, unit)})
        if not rows:
            continue
        done = str(t["id"]) in counted
        card = {"transfer_id": t["id"], "from_name": (names.get(str(t["from_location_id"])) or {}).get("name"),
                "to_name": (names.get(str(t["to_location_id"])) or {}).get("name"), "sent_at": t.get("sent_at"),
                "sent_by": people.get(str(t.get("sent_by"))), "mine": str(t.get("sent_by")) == me, "lines": rows,
                "short": done}
        if str(t["to_location_id"]) in inbound and str(t.get("sent_by")) != me and not done:
            out["incoming"].append(card)
        if str(t["from_location_id"]) in outbound and str(t["id"]) in rep:       # only a rep's own move can be taken back
            out["sent"].append(card)
    return out


# ───────────────────────────── send, accept, take back ─────────────────────────────

def _record(db, org_id: str, user_id: str, action: str, transfer_id: str, value: dict) -> None:
    db.table("audit_logs").insert({"org_id": org_id, "user_id": user_id, "action": action, "resource_type": "stock_transfer",
                                   "resource_id": transfer_id, "new_value": value}).execute()


def _staff_at(db, org_id: str, property_id: str, jobs: tuple) -> list:
    """The people with one of these jobs who can see this branch."""
    limited: dict = {}
    for r in hosp._rows(db.table("user_properties").select("user_id, property_id").eq("org_id", org_id).execute()):
        limited.setdefault(str(r["user_id"]), set()).add(str(r["property_id"]))
    return [u["id"] for u in alerts._people(db, org_id) if alerts._has(u, jobs) and str(property_id) in limited.get(str(u["id"]), {str(property_id)})]


def send(db, org_ctx: dict, property_id: Any, body: dict) -> dict:
    org_id, me = str(org_ctx["org_id"]), str(org_ctx.get("id") or "")
    hosp._property(db, org_id, property_id)
    places = sales_places(db, org_id)
    src, dst = str(body.get("from_location_id")), str(body.get("to_location_id"))
    if src not in from_places(db, org_ctx, property_id, places):
        raise hosp.HospError("FORBIDDEN", "You can only move stock from your own place.", 403)
    if dst not in places:
        raise hosp._bad("Choose a front desk, bar or kitchen to send to.", "to_location_id")
    if src == dst:
        raise hosp._bad("Choose a different place to send to.", "to_location_id")
    lines = body.get("lines") or []
    if not lines or len(lines) > MAX_LINES:
        raise hosp._bad("Add what you are sending.", "lines")
    have = {(str(i["product_id"]), i["variant"]): i for i in _items(db, org_id, src)}
    plan, seen = [], set()
    for ln in lines:
        key = (str(ln.get("product_id")), ln.get("variant") or "")
        item = have.get(key)
        if not item:
            raise hosp._bad("You have none of one of these items here.", "lines")
        if key in seen:
            raise hosp._bad(f"{item['label']} is listed twice.", "lines")
        seen.add(key)
        try:
            qty = float(ln.get("quantity"))
        except (TypeError, ValueError):
            qty = 0
        if qty <= 0 or qty != int(qty):
            raise hosp._bad(f"Enter how many of {item['label']} you are sending.", "lines")
        if qty > item["available"]:
            raise hosp._bad(f"You have only {_lab(item['available'], item['unit'])} of {item['label']}.", "lines")
        plan.append({"product_id": key[0], "variant": key[1], "quantity": int(qty), "label": item["label"], "unit": item["unit"]})
    moved = hs._stock_call(transfers.send, db, org_id, me, {"from_location_id": src, "to_location_id": dst, "note": "Moved by a sales rep",
                           "lines": [{k: p[k] for k in ("product_id", "variant", "quantity")} for p in plan]})
    try:
        _record(db, org_id, me, SENT, moved["id"], {"property_id": str(property_id)})
    except Exception:      # without this mark nobody could accept it, so put the stock back
        logger.warning("rep move mark failed org=%s", org_id, exc_info=True)
        hs._stock_call(transfers.cancel, db, org_id, me, moved["id"])
        raise hosp.HospError("STOCK_FAILED", "The move did not go through. Please try again.", 500)
    try:
        where = places[dst]
        jobs = ("kitchen",) if where["place"] == "kitchen" else ("front_desk", "pos_cashier")
        names = _locations(db, org_id)
        alerts.tell(db, org_id, (), f"Stock on the way from {names[src].get('name')}",
                    ("; ".join(f"{p['label']}: {_lab(p['quantity'], p['unit'])}" for p in plan) + ". Count it and accept it.")[:900],
                    "hotel_store_answer", "hosp-store", moved["id"], exclude=me,
                    only=_staff_at(db, org_id, where["property_id"], jobs))
    except Exception:
        logger.warning("rep move alert failed org=%s", org_id, exc_info=True)
    return {"transfer_id": moved["id"], "to_name": moved.get("to_name"), "units": moved.get("units")}


def _open_move(db, org_id: str, transfer_id: Any, reps_only: bool = False) -> tuple:
    """(the move, was it sent by a rep)."""
    t = hosp._rows(db.table("stock_transfers").select("*").eq("org_id", org_id).eq("id", str(transfer_id)).limit(1).execute())
    rep, counted = _marks(db, org_id, [str(transfer_id)])
    if not t or (reps_only and str(transfer_id) not in rep) or _asked(db, org_id, [str(transfer_id)]):
        raise hosp._missing("Stock move")
    if t[0].get("status") != "in_transit":
        raise hosp.HospError("INVALID_TRANSITION", "This stock has already been accepted or taken back.", 409)
    if str(transfer_id) in counted:
        raise hosp.HospError("INVALID_TRANSITION", "This stock has already been counted. A manager sorts out what is missing.", 409)
    return t[0], str(transfer_id) in rep


def accept(db, org_ctx: dict, property_id: Any, transfer_id: Any, body: list) -> dict:
    """body: [{line_id, quantity, reason}] - what was counted, for every line."""
    org_id, me = str(org_ctx["org_id"]), str(org_ctx.get("id") or "")
    hosp._property(db, org_id, property_id)
    t, by_rep = _open_move(db, org_id, transfer_id)
    places = sales_places(db, org_id)
    if str(t["to_location_id"]) not in receive_places(db, org_ctx, property_id, places):
        raise hosp.HospError("FORBIDDEN", "Only the people at the receiving place can accept this.", 403)
    if str(t.get("sent_by")) == me:
        raise hosp.HospError("FORBIDDEN", "You sent this, so someone at the other place has to accept it.", 403)
    lines = hosp._rows(db.table("stock_transfer_lines").select("*").eq("org_id", org_id).eq("transfer_id", t["id"]).execute())
    open_lines = {str(ln["id"]): ln for ln in lines
                  if int(ln["quantity"]) - int(ln.get("received") or 0) - int(ln.get("cancelled") or 0) > 0}
    given = {str(r.get("line_id")): r for r in body or []}
    if set(given) != set(open_lines):
        raise hosp._bad("Count every item on this move.", "lines")
    prods = _products(db, org_id, [ln["product_id"] for ln in open_lines.values()])
    plan, notes, shorts, record = [], {}, [], []
    for lid, ln in open_lines.items():
        left = int(ln["quantity"]) - int(ln.get("received") or 0) - int(ln.get("cancelled") or 0)
        p = prods.get(str(ln["product_id"])) or {}
        unit, label = hs.meta(p)["unit"], f"{p.get('title') or 'Item'}{' - ' + ln['variant'] if ln.get('variant') else ''}"
        try:
            qty = float(given[lid].get("quantity"))
        except (TypeError, ValueError):
            raise hosp._bad(f"Enter how many of {label} you counted.", "lines")
        if qty < 0 or qty != int(qty) or qty > left:
            raise hosp._bad(f"{_lab(left, unit)} of {label} were sent.", "lines")
        qty = int(qty)
        why = None
        if qty < left:
            why = hosp._text(given[lid].get("reason"), "reason", 200, required=False)
            if not why:
                raise hosp._bad(f"Say why {label} is short.", "reason")
            notes[lid] = f"counted {_lab(qty, unit)} of {_lab(left, unit)}: {why}"
            shorts.append(f"{label}: sent {_lab(left, unit)}, counted {_lab(qty, unit)} ({why})")
        plan.append({"line_id": lid, "quantity": qty})
        record.append({"line_id": lid, "counted": qty, "reason": why})
    who = (hosp._rows(db.table("users").select("full_name").eq("org_id", org_id).eq("id", me).limit(1).execute()) or [{}])[0].get("full_name")
    if any(x["quantity"] for x in plan):
        hs._stock_call(transfers.receive, db, org_id, me, t["id"], plan, False, notes)
    _record(db, org_id, me, COUNTED, t["id"], {"by": who, "lines": record})
    if shorts:
        db.table("stock_transfers").update({"note": f"{'Moved by a sales rep' if by_rep else (t.get('note') or 'Sent by hand')}. Short: {'; '.join(shorts)} - counted by {who}"[:600]}) \
            .eq("org_id", org_id).eq("id", t["id"]).execute()
        try:
            alerts.tell(db, org_id, (), "Stock short on arrival", "; ".join(shorts)[:900], "hotel_store_short", "hosp-store", t["id"],
                        exclude=me, with_manager=True)
        except Exception:
            logger.warning("short move alert failed org=%s", org_id, exc_info=True)
    return {"transfer_id": t["id"], "units": sum(x["quantity"] for x in plan), "short": len(shorts)}


def take_back(db, org_ctx: dict, property_id: Any, transfer_id: Any) -> dict:
    org_id, me = str(org_ctx["org_id"]), str(org_ctx.get("id") or "")
    hosp._property(db, org_id, property_id)
    t, _ = _open_move(db, org_id, transfer_id, reps_only=True)
    if str(t["from_location_id"]) not in from_places(db, org_ctx, property_id, sales_places(db, org_id)):
        raise hosp.HospError("FORBIDDEN", "Only the people at the sending place can take this back.", 403)
    hs._stock_call(transfers.cancel, db, org_id, me, t["id"])
    return {"transfer_id": t["id"]}
