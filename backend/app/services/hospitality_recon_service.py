"""
backend/app/services/hospitality_recon_service.py
HOSP-7b - reconciliation: for each day and each stock place (bar, kitchen, housekeeping store), what the orders explain against what
the stock really did.

For every hotel stock item, per day:   fell  = everything that left the place that day
                                       explained = orders, housekeeping use, mini-bar restock, recorded wastage or loss, moves to another place
                                       unexplained = fell - explained  (stock taken out by hand with no reason that explains it,
                                       and shortages found when counting)
"The bar sold 31 bottles of water but stock fell by 36" shows up as 5 unexplained. Items that were SOLD but have no recipe, so selling them
never takes anything out of stock, are listed separately.

Read-only. Money (value of the unexplained stock) is only included when with_cost is true.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Optional

from app.services import orders_service as orders_svc
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_report_service as hsr
from app.services import invoice_service as inv
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
PLACE = {"ingredient": "Kitchen", "drink": "Bar", "shop": "Shop items", "consumable": "Housekeeping store"}
EXPLAINED = ("used_orders", "used_housekeeping", "minibar", "wasted", "lost", "moved", "used_prep")
SOLD_STATUS = ("sent", "preparing", "ready", "served")


def today() -> date:
    return datetime.now(inv.LAGOS).date()


def _lagos_day(v: Any) -> Optional[date]:
    t = hsr._when(v)
    return t.astimezone(inv.LAGOS).date() if t else None


def _window(day: date) -> tuple:
    start = datetime.combine(day, datetime.min.time(), tzinfo=inv.LAGOS)
    return start, start + timedelta(days=1)


def no_recipe_sales(db, org_id: str, property_id: Any, day: date) -> list:
    """Menu items sold that day whose recipe is empty: they take nothing out of stock."""
    start, end = _window(day)
    rows = rs._rows(db.table("pos_order_lines").select("*").eq("org_id", org_id).in_("status", list(SOLD_STATUS))
                    .gt("sent_at", (start - timedelta(seconds=1)).isoformat()).lt("sent_at", end.isoformat()).execute())
    rows = [r for r in rows if _lagos_day(r.get("sent_at")) == day and r.get("menu_item_id")]
    if not rows:
        return []
    orders = {str(o["id"]) for o in rs._rows(db.table("pos_orders").select("id, status").eq("org_id", org_id).eq("property_id", str(property_id))
                                             .in_("id", sorted({str(r["order_id"]) for r in rows})).execute()) if o.get("status") != "void"}
    rows = [r for r in rows if str(r["order_id"]) in orders]
    ids = sorted({str(r["menu_item_id"]) for r in rows})
    linked = {str(x["menu_item_id"]) for x in rs._rows(db.table("recipe_lines").select("menu_item_id").eq("org_id", org_id).in_("menu_item_id", ids).execute())}
    by: dict = {}
    for r in rows:
        if str(r["menu_item_id"]) in linked or r.get("outlet") == "games":     # GAMES-1: a game has no recipe by design
            continue
        x = by.setdefault(str(r["menu_item_id"]), {"menu_item_id": str(r["menu_item_id"]), "name": r.get("name"), "outlet": r.get("outlet"), "quantity": 0, "revenue_kobo": 0})
        x["quantity"] += int(r.get("quantity") or 0)
        x["revenue_kobo"] += orders_svc.line_net(r)
    return sorted(by.values(), key=lambda x: (-x["quantity"], str(x["name"]).lower()))


def reconcile(db, org_id: str, property_id: Any, day: Optional[date] = None, with_cost: bool = True) -> dict:
    day = day or today()
    sc = hsr._scope(db, org_id, property_id)
    start, end = _window(day)
    moves = [m for m in hsr._moves(db, org_id, list(sc["items"]), start - timedelta(seconds=1)) if _lagos_day(m.get("created_at")) == day]
    spots = rs._rows(db.table("stock_locations").select("id, name, property_id").eq("org_id", org_id).execute())
    names = {str(r["id"]): r.get("name") for r in spots}
    # another branch's own places are that branch's business; a place with no branch (the main store) is everybody's
    elsewhere = {str(r["id"]) for r in spots if r.get("property_id") and str(r["property_id"]) != str(property_id)}
    moves = [m for m in moves if str(m.get("location_id")) not in elsewhere]
    per: dict = {}
    for m in moves:
        d = hsr._num(m.get("d_on_hand"))
        it = sc["items"].get(str(m["item_id"]))
        if not it or d == 0 or hsr.bucket(m) == "start":     # opening stock being set up is not stock going missing
            continue
        pid = str(it["product_id"])
        x = per.setdefault(pid, {"fell": 0, "explained": 0, "sold": 0, "cost": it.get("cost_price"), "from": set()})
        b = hsr.bucket(m)
        if d < 0:
            x["fell"] += -d
            if b in EXPLAINED:
                x["explained"] += -d
            elif names.get(str(m.get("location_id"))):
                x["from"].add(names[str(m.get("location_id"))])     # name the place it left, not "bar"
            if b == "used_orders":
                x["sold"] += -d
    places: dict = {}
    flags = 0
    for pid, x in per.items():
        unit, kind = hsr._unit(sc, pid), hsr._kind(sc, pid)
        gone = max(0, x["fell"] - x["explained"])
        row = {"product_id": pid, "label": sc["products"][pid].get("title"), "unit": unit, "sold": x["sold"], "sold_label": hsr._qty(x["sold"], unit),
               "left_from": " and ".join(sorted(x["from"])) or names.get(str(sc["places"].get(kind))) or PLACE[kind],
               "fell": x["fell"], "fell_label": hsr._qty(x["fell"], unit), "unexplained": gone, "unexplained_label": hsr._qty(gone, unit) if gone else None,
               "status": "check" if gone else "ok"}
        if with_cost and gone and x["cost"] is not None:
            row["value"] = hsr._round(hsr._money(x["cost"]) * gone)
        flags += 1 if gone else 0
        places.setdefault(kind, []).append(row)
    out_places = []
    for kind in ("drink", "shop", "ingredient", "consumable"):
        rows = sorted(places.get(kind, []), key=lambda r: (r["status"] != "check", -r["unexplained"], str(r["label"]).lower()))
        if rows:
            out_places.append({"kind": kind, "place": names.get(str(sc["places"].get(kind))) or PLACE[kind], "items": rows, "to_check": sum(1 for r in rows if r["status"] == "check")})
    missing = no_recipe_sales(db, org_id, property_id, day)
    return {"day": day.isoformat(), "places": out_places, "no_recipe": missing, "flags": flags + len(missing)}


def needs_decision(db, org_id: str, property_id: Any, days: int = 3, with_cost: bool = True) -> list:
    """Short list for the dashboard 'Needs a decision' card: the last few days' unexplained stock and unrecorded sales."""
    out = []
    for n in range(max(1, min(days, 14))):
        day = today() - timedelta(days=n)
        r = reconcile(db, org_id, property_id, day, with_cost)
        label = "Today" if n == 0 else "Yesterday" if n == 1 else day.strftime("%a %d %b")
        for p in r["places"]:
            for i in p["items"]:
                if i["status"] == "check":
                    gone = f"{i['unexplained_label']} of {i['label']} left {i['left_from']} with no reason recorded"     # moves between places are not counted here
                    out.append({"kind": "stock", "day": r["day"], "text": f"{label}: {gone}.", "action": "Check the difference", "value": i.get("value", 0), "product_id": i["product_id"], "size": i["unexplained"]})
        for m in r["no_recipe"]:
            out.append({"kind": "no_recipe", "day": r["day"], "text": f"{label}: {m['quantity']} × {m['name']} sold, but it has no recipe so stock was not reduced.", "action": "Add a recipe", "value": 0, "menu_item_id": m["menu_item_id"], "name": m["name"], "size": m["quantity"]})
    out.sort(key=lambda x: (-(x["value"] or 0), x["day"]))
    return out[:20]
