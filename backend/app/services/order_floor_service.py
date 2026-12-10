"""
backend/app/services/order_floor_service.py
POS stage 2: what an order taker looks at. floor() is the tables (and the checked-in guests, for room delivery) with the open
order on each; mine() is the open orders this person took, line by line, so they know what is ready to carry.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import order_pages_service as pages
from app.services import orders_service as orders
from app.services import reservation_service as rs
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp


def _open(db, org_id: str, property_id: str, acc: sp.Access) -> tuple:
    """(open orders this person may see, {order id: lines}, hotel settings)."""
    rows = pages.fetch_all(lambda: db.table("pos_orders").select("*").eq("org_id", org_id).eq("property_id", property_id).eq("status", "open").order("opened_at"))
    rows = [r for r in rows if sp.order_allowed(acc, r)]
    return rows, pages._lines_by_order(db, org_id, [str(r["id"]) for r in rows]), hosp.get_settings(db, org_id, property_id)


def _names(db, org_id: str, ids: set) -> dict:
    ids = sorted({str(i) for i in ids if i})
    if not ids:
        return {}
    rows = rs._rows(db.table("users").select("id, full_name, email").eq("org_id", org_id).in_("id", ids).execute())
    return {str(u["id"]): (u.get("full_name") or u.get("email") or "Staff") for u in rows}


def _brief(db, org_id: str, order: dict, lines: list, settings: dict, names: dict) -> dict:
    v = orders._view(db, org_id, order, lines, settings)
    return {"id": order["id"], "number": order["number"], "state": pages.state_of(lines), "total_kobo": v["total_kobo"],
            "opened_at": order.get("opened_at"), "taken_by": names.get(str(order.get("opened_by")))}


def floor(db, org_id: str, property_id: Any, acc: sp.Access = sp.ALL) -> dict:
    prop = hosp._property(db, org_id, property_id)
    pid = str(prop["id"])
    rows, by, settings = _open(db, org_id, pid, acc)
    names = _names(db, org_id, {r.get("opened_by") for r in rows})
    brief = {str(r["id"]): _brief(db, org_id, r, by.get(str(r["id"]), []), settings, names) for r in rows}
    on_table = {str(r["table_id"]): brief[str(r["id"])] for r in rows if r.get("table_id")}
    on_room = {str(r["reservation_id"]): brief[str(r["id"])] for r in rows if r.get("outlet") == "room_service" and r.get("reservation_id")}
    tables = [{"id": t["id"], "name": t["name"], "seats": t.get("seats"), "section_id": t.get("section_id"), "section_name": t.get("section_name"),
               "order": on_table.get(str(t["id"]))}
              for t in rest.list_tables(db, org_id, pid) if acc.points is None or sp.order_allowed(acc, {"section_id": t.get("section_id")})]
    guests = [g | {"order": on_room.get(str(g["reservation_id"]))} for g in orders.in_house(db, org_id, pid)] if acc.rooms else []
    return {"tables": tables, "rooms": guests}


def mine(db, org_id: str, user_id: Optional[str], property_id: Any, acc: sp.Access = sp.ALL) -> list:
    prop = hosp._property(db, org_id, property_id)
    pid = str(prop["id"])
    rows, by, settings = _open(db, org_id, pid, acc)
    rows = [r for r in rows if str(r.get("opened_by")) == str(user_id)]
    names = _names(db, org_id, {user_id})
    out = []
    for r in rows:
        lines = sorted(by.get(str(r["id"]), []), key=lambda x: str(x.get("created_at") or ""))
        where = orders.made_at(db, org_id, pid, lines)
        out.append(_brief(db, org_id, r, lines, settings, names) | {
            "table_name": r.get("table_name"), "room_number": r.get("room_number"), "guest_name": r.get("guest_name"),
            "section_name": r.get("section_name"), "outlet": r.get("outlet"),
            "lines": [{"id": x["id"], "name": x.get("name"), "quantity": int(x.get("quantity") or 0), "status": x.get("status"),
                       "note": x.get("note"), "made_at": where[x["id"]]} for x in lines if x.get("status") != "void"]})
    out.sort(key=lambda o: (o["state"] != "ready", str(o["opened_at"] or datetime.now(timezone.utc).isoformat())))
    return out
