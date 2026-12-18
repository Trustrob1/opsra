"""
HOSP-9c - "Call a waiter" (restaurant table QR), "Call reception" (room QR) and the hotel info page guests read.

A call is one tap, not an order: it waits in a short list for staff, who mark it done. Calls never cost money.
  waiter / bill  - from a restaurant table; handled by the restaurant team
  reception      - from a room; the guest proves who they are with their surname (same as every other room request)
Hotel info (reception phone, wifi, checkout time and a few free notes) is set by the manager and shown on the room page.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import hotel_alerts as alerts
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

KINDS = {"waiter": "Call a waiter", "bill": "Ask for the bill", "reception": "Reception"}
MAX_ITEMS = 12
MAX_OPEN_ROOM = 2


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _tell(db, org_id: str, title: str, text: str, ref_id: Any = None, kind: str = "waiter") -> None:
    """MENU-1: reception calls go to the front desk, table calls to waiters and cashiers; the manager still hears too."""
    jobs, screen = (("front_desk",), "hosp-res") if kind == "reception" else (("order_taker", "pos_cashier"), "hosp-rb")
    alerts.tell(db, org_id, jobs, title, text, "hotel_guest_call", screen, ref_id, with_manager=True)


# ------------------------------------------------------------------ hotel info
def _phone(v: Any) -> Optional[str]:
    t = "".join(ch for ch in str(v or "") if ch.isdigit() or ch in "+ -()")[:20].strip()
    return t or None


def _items(raw: Any) -> list:
    if raw in (None, ""):
        return []
    if not isinstance(raw, list) or len(raw) > MAX_ITEMS:
        raise hosp._bad(f"Add at most {MAX_ITEMS} notes.", "items")
    out = []
    for it in raw:
        title = hosp._text((it or {}).get("title"), "title", 40)
        text = hosp._text((it or {}).get("text"), "text", 300)
        if title and text:
            out.append({"title": title, "text": text})
    return out


def get_info(db, org_id: str, property_id: Any) -> dict:
    prop = hosp._property(db, org_id, property_id)
    rows = rs._rows(db.table("hotel_info").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).limit(1).execute())
    r = rows[0] if rows else {}
    return {"reception_phone": r.get("reception_phone"), "wifi_name": r.get("wifi_name"), "wifi_password": r.get("wifi_password"),
            "checkout_time": r.get("checkout_time"), "items": r.get("items") or []}


def save_info(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    row = {"org_id": org_id, "property_id": str(prop["id"]), "reception_phone": _phone(body.get("reception_phone")),
           "wifi_name": hosp._text(body.get("wifi_name"), "wifi_name", 60), "wifi_password": hosp._text(body.get("wifi_password"), "wifi_password", 60),
           "checkout_time": hosp._text(body.get("checkout_time"), "checkout_time", 40), "items": _items(body.get("items")), "updated_at": _now()}
    have = rs._rows(db.table("hotel_info").select("id").eq("org_id", org_id).eq("property_id", str(prop["id"])).limit(1).execute())
    if have:
        db.table("hotel_info").update(row).eq("id", have[0]["id"]).execute()
    else:
        db.table("hotel_info").insert(row).execute()
    return get_info(db, org_id, property_id)


def public_info(db, org_id: str, property_id: Any) -> dict:
    i = get_info(db, org_id, property_id)
    return i if any(i.get(k) for k in ("reception_phone", "wifi_name", "checkout_time", "items")) else {}


# ------------------------------------------------------------------ calls from guests
def _open_calls(db, org_id: str, **eq) -> list:
    q = db.table("hotel_guest_calls").select("*").eq("org_id", org_id).eq("status", "open")
    for k, v in eq.items():
        q = q.eq(k, str(v))
    return rs._rows(q.execute())


def call_waiter(db, token: str, body: dict) -> dict:
    tbl, org_id, prop = ro._table(db, token)
    kind = body.get("kind") or "waiter"
    if kind not in ("waiter", "bill"):
        raise hosp._bad("Choose what you need.", "kind")
    if any(c["kind"] == kind for c in _open_calls(db, org_id, table_id=tbl["id"])):
        return {"called": True, "already": True}                 # someone at the table already asked; no second ping
    who = hosp._text(body.get("name"), "name", 40)
    made = rs._rows(db.table("hotel_guest_calls").insert({
        "org_id": org_id, "property_id": str(prop["id"]), "kind": kind, "table_id": str(tbl["id"]), "table_name": tbl.get("name"),
        "guest_name": who, "message": None, "status": "open", "created_at": _now()}).execute())
    _tell(db, org_id, f"{tbl.get('name')} needs you", f"{tbl.get('name')}: {KINDS[kind].lower()}.", made[0]["id"] if made else None, kind)
    return {"called": True, "already": False}


def call_reception(db, token: str, body: dict) -> dict:
    unit, org_id, prop = ro._room(db, token)
    res = ro._stay(db, org_id, unit, body.get("surname"), body.get("phone"), body.get("session"), strict=True)
    if len(_open_calls(db, org_id, unit_id=unit["id"])) >= MAX_OPEN_ROOM:
        return {"called": True, "already": True}
    msg = hosp._text(body.get("message"), "message", 200)
    made = rs._rows(db.table("hotel_guest_calls").insert({
        "org_id": org_id, "property_id": str(prop["id"]), "kind": "reception", "unit_id": str(unit["id"]), "room_number": unit.get("number"),
        "guest_name": res.get("guest_name"), "message": msg, "status": "open", "created_at": _now()}).execute())
    _tell(db, org_id, f"Room {unit.get('number')} wants reception", f"Room {unit.get('number')} ({res.get('guest_name') or 'guest'}) asked reception to get in touch." + (f" {msg}" if msg else ""), made[0]["id"] if made else None, "reception")
    return {"called": True, "already": False}


# ------------------------------------------------------------------ staff
def list_calls(db, org_id: str, property_id: Any, scope: str) -> list:
    prop = hosp._property(db, org_id, property_id)
    kinds = ["reception"] if scope == "reception" else ["waiter", "bill"]
    rows = [r for r in rs._rows(db.table("hotel_guest_calls").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("status", "open").execute()) if r["kind"] in kinds]
    rows.sort(key=lambda r: str(r.get("created_at")))
    return [{"id": r["id"], "kind": r["kind"], "label": KINDS[r["kind"]], "where": r.get("table_name") or (f"Room {r.get('room_number')}" if r.get("room_number") else ""),
             "guest_name": r.get("guest_name"), "message": r.get("message"), "created_at": r.get("created_at")} for r in rows]


def mine(db, org_id: str, cid: Any) -> dict:
    rows = rs._rows(db.table("hotel_guest_calls").select("*").eq("org_id", org_id).eq("id", str(cid)).limit(1).execute())
    if not rows:
        raise hosp._missing("Call")
    return rows[0]


def finish(db, org_id: str, user_id: Optional[str], cid: Any) -> dict:
    c = mine(db, org_id, cid)
    if c["status"] == "open":
        db.table("hotel_guest_calls").update({"status": "done", "handled_by": user_id, "handled_at": _now()}).eq("id", c["id"]).eq("status", "open").execute()
    return {"done": True}
