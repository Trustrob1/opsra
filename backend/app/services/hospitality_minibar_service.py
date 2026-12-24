"""
backend/app/services/hospitality_minibar_service.py
HOSP-7a - mini-bars. The hotel sets one list for every room: which drinks and snacks, how many (par) and what the guest pays.

Restock   brings a room's mini-bar up to par. The drinks leave the bar's stock then (through the normal stock engine,
          reason Other, note "Mini-bar restock, room N"), so the bar's numbers always match what has been put in rooms.
Check     the cleaner or front desk counts what is left. Anything missing is charged to the checked-in guest's bill. If nobody is
          checked in (the guest has already left and the bill is closed) the check is saved as NOT BILLED for a manager to see.
Stock never moves at a check: the drinks already left the bar when the room was restocked.
Items are drinks or snacks counted in pieces. Money is in kobo.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import hospitality_batch_service as hb
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
MAX_ITEMS = 30
ASKED = "minibar_check_asked"           # reservation_events.kind: the front desk wants the room counted before check-out
CHECKED_FOR = timedelta(hours=12)       # how long a finished count still shows on the booking


def _rows(res) -> list:
    return rs._rows(res)


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def _items_raw(db, org_id: str, property_id: Any) -> list:
    return _rows(db.table("minibar_items").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).eq("is_active", True).execute())


def _titles(db, org_id: str, ids: list) -> dict:
    if not ids:
        return {}
    return {str(p["id"]): p for p in _rows(db.table("products").select("id, title, custom_fields").eq("org_id", org_id).in_("id", ids).execute())}


def _bar(db, org_id: str, property_id: Any) -> Optional[str]:
    return hosp.get_settings(db, org_id, property_id).get("bar_stock_location_id")


def list_setup(db, org_id: str, property_id: Any) -> dict:
    """The mini-bar list, and the bar drinks that could be added to it."""
    prop = hosp._property(db, org_id, property_id)
    rows = _items_raw(db, org_id, prop["id"])
    titles = _titles(db, org_id, [str(r["product_id"]) for r in rows])
    bar = _bar(db, org_id, prop["id"])
    stock_now = hs.available_map(db, org_id, bar, [str(r["product_id"]) for r in rows]) if bar and rows else {}
    items = [{"product_id": str(r["product_id"]), "label": (titles.get(str(r["product_id"])) or {}).get("title"), "par": _int(r["par"]),
              "price_kobo": _int(r["price_kobo"]), "in_bar": stock_now.get(str(r["product_id"]))} for r in rows]
    items.sort(key=lambda x: str(x["label"] or "").lower())
    used = {i["product_id"] for i in items}
    options = [{"product_id": str(r["id"]), "label": r.get("title")} for r in hs._rows_all(db, org_id)
               if hs.meta(r)["kind"] in ("drink", "shop") and hs.meta(r)["unit"] == "pcs" and str(r["id"]) not in used]
    options.sort(key=lambda x: str(x["label"] or "").lower())
    # Drinks and snacks that cannot go in a mini-bar because they are counted by volume or weight (e.g. wine in ml), so the screen can say why.
    not_in_pieces = sorted({str(r.get("title") or "") for r in hs._rows_all(db, org_id) if hs.meta(r)["kind"] in ("drink", "shop") and hs.meta(r)["unit"] != "pcs" and str(r["id"]) not in used and r.get("title")}, key=str.lower)
    bar_name = None
    if bar:
        got = rs._rows(db.table("stock_locations").select("name").eq("org_id", org_id).eq("id", str(bar)).limit(1).execute())
        bar_name = got[0].get("name") if got else None
    return {"items": items, "options": options, "bar_set": bar is not None, "bar_name": bar_name, "not_in_pieces": not_in_pieces[:20]}


def save_item(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    pid = str(body.get("product_id") or "")
    rows = [r for r in hs._rows_all(db, org_id) if str(r["id"]) == pid]
    if not rows or hs.meta(rows[0])["kind"] not in ("drink", "shop") or hs.meta(rows[0])["unit"] != "pcs":
        raise hosp._bad("Choose a drink or snack from your bar stock that is counted in pieces.", "product_id")
    par = hosp._int(body.get("par"), "par", 1, 100)
    price = hosp._int(body.get("price_kobo"), "price", 1, 100_000_000)
    cur = _rows(db.table("minibar_items").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("product_id", pid).limit(1).execute())
    if cur:
        db.table("minibar_items").update({"par": par, "price_kobo": price, "is_active": True}).eq("org_id", org_id).eq("id", cur[0]["id"]).execute()
    else:
        if len(_items_raw(db, org_id, prop["id"])) >= MAX_ITEMS:
            raise hosp._bad(f"A mini-bar can hold up to {MAX_ITEMS} different items.", "product_id")
        db.table("minibar_items").insert({"org_id": org_id, "property_id": str(prop["id"]), "product_id": pid, "par": par, "price_kobo": price,
                                          "is_active": True}).execute()
    return list_setup(db, org_id, prop["id"])


def remove_item(db, org_id: str, property_id: Any, product_id: Any) -> dict:
    prop = hosp._property(db, org_id, property_id)
    db.table("minibar_items").update({"is_active": False}).eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("product_id", str(product_id)).execute()
    return list_setup(db, org_id, prop["id"])


def _levels(db, org_id: str, unit_ids: list) -> dict:
    out: dict = {}
    if not unit_ids:
        return out
    for r in _rows(db.table("minibar_levels").select("unit_id, product_id, qty").eq("org_id", org_id).in_("unit_id", unit_ids).execute()):
        out.setdefault(str(r["unit_id"]), {})[str(r["product_id"])] = _int(r["qty"])
    return out


def _set_level(db, org_id: str, unit_id: Any, product_id: Any, qty: int) -> None:
    cur = _rows(db.table("minibar_levels").select("qty").eq("org_id", org_id).eq("unit_id", str(unit_id)).eq("product_id", str(product_id)).limit(1).execute())
    if cur:
        db.table("minibar_levels").update({"qty": qty, "updated_at": rs._now()}).eq("org_id", org_id).eq("unit_id", str(unit_id)).eq("product_id", str(product_id)).execute()
    else:
        db.table("minibar_levels").insert({"org_id": org_id, "unit_id": str(unit_id), "product_id": str(product_id), "qty": qty, "updated_at": rs._now()}).execute()


def _guest_in(db, org_id: str, unit_id: Any) -> Optional[dict]:
    rows = _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("unit_id", str(unit_id)).eq("status", "checked_in").limit(1).execute())
    return rows[0] if rows else None


def rooms(db, org_id: str, property_id: Any) -> list:
    """Each room's mini-bar: what is in it against par, who is staying, and when it was last checked."""
    prop = hosp._property(db, org_id, property_id)
    items = list_setup(db, org_id, prop["id"])["items"]
    units = [u for u in _rows(db.table("units").select("id, number, floor, hk_status").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("is_active", True).execute())]
    units.sort(key=lambda u: (len(str(u["number"])), str(u["number"])))
    lv = _levels(db, org_id, [str(u["id"]) for u in units])
    stays = {str(r["unit_id"]): r for r in _rows(db.table("reservations").select("unit_id, guest_name").eq("org_id", org_id).eq("property_id", str(prop["id"])).eq("status", "checked_in").execute())}
    last = {}
    for c in sorted(_rows(db.table("minibar_checks").select("unit_id, checked_at, total_kobo, billed").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute()),
                    key=lambda c: str(c.get("checked_at") or "")):
        last[str(c["unit_id"])] = c
    out = []
    for u in units:
        have = lv.get(str(u["id"]), {})
        row_items = [{"product_id": i["product_id"], "label": i["label"], "par": i["par"], "qty": have.get(i["product_id"])} for i in items]
        stocked = any(r["qty"] is not None for r in row_items)
        short = [r for r in row_items if (r["qty"] or 0) < r["par"]]
        c = last.get(str(u["id"]))
        out.append({"unit_id": u["id"], "number": u["number"], "floor": u.get("floor"), "guest_name": (stays.get(str(u["id"])) or {}).get("guest_name"), "stocked": stocked,
                    "needs_restock": bool(short), "items": row_items, "last_checked": c.get("checked_at") if c else None,
                    "last_not_billed": bool(c and c.get("total_kobo") and not c.get("billed"))})
    return out


def restock(db, org_id: str, user_id: Optional[str], unit_id: Any) -> dict:
    """Bring the room's mini-bar up to par, taking the drinks out of the bar's stock."""
    unit = rs._rows(db.table("units").select("id, number, property_id").eq("org_id", org_id).eq("id", str(unit_id)).limit(1).execute())
    if not unit:
        raise hosp._missing("Room")
    unit = unit[0]
    items = list_setup(db, org_id, unit["property_id"])["items"]
    if not items:
        raise hosp._bad("Set up the mini-bar list first (what each room should hold).")
    have = _levels(db, org_id, [str(unit["id"])]).get(str(unit["id"]), {})
    need = [(i, i["par"] - have.get(i["product_id"], 0)) for i in items]
    need = [(i, n) for i, n in need if n > 0]
    if not need:
        return {"unit_id": unit["id"], "number": unit["number"], "added": [], "message": f"Room {unit['number']} is already full."}
    bar = _bar(db, org_id, unit["property_id"])
    if not bar:
        raise hosp._bad("Choose where drinks are sold from in the hotel settings first.")
    free = hs.available_map(db, org_id, bar, [i["product_id"] for i, _n in need])
    for i, n in need:
        if n > free.get(i["product_id"], 0):
            raise hosp.HospError("STOCK_SHORT", f"Not enough {i['label']} in stock: {free.get(i['product_id'], 0)} left, {n} needed.", 422, "stock")
    hs._stock_call(stock.adjust_many, db, org_id, user_id, {"location_id": bar, "reason": "other", "note": f"Mini-bar restock, room {unit['number']}",
                                                            "lines": [{"product_id": i["product_id"], "variant": "", "quantity": n, "mode": "remove"} for i, n in need]})
    hb.consumed(db, org_id, bar, [(i["product_id"], n) for i, n in need])
    for i, n in need:
        _set_level(db, org_id, unit["id"], i["product_id"], i["par"])
    return {"unit_id": unit["id"], "number": unit["number"], "added": [{"product_id": i["product_id"], "label": i["label"], "quantity": n} for i, n in need]}


def check(db, org_id: str, user_id: Optional[str], unit_id: Any, counts: Any) -> dict:
    """Count what is left. Missing items go on the checked-in guest's bill (or are saved as not billed)."""
    unit = rs._rows(db.table("units").select("id, number, property_id").eq("org_id", org_id).eq("id", str(unit_id)).limit(1).execute())
    if not unit:
        raise hosp._missing("Room")
    unit = unit[0]
    if not isinstance(counts, list) or not counts:
        raise hosp._bad("Count at least one item.", "counts")
    items = {i["product_id"]: i for i in list_setup(db, org_id, unit["property_id"])["items"]}
    have = _levels(db, org_id, [str(unit["id"])]).get(str(unit["id"]), {})
    seen, plan = set(), []
    for c in counts:
        pid = str(c.get("product_id") or "")
        if pid not in items or pid in seen:
            raise hosp._bad("One of those items is not in the mini-bar list.", "counts")
        seen.add(pid)
        if pid not in have:
            raise hosp._bad(f"{items[pid]['label']} was never put in room {unit['number']}. Restock the room first.", "counts")
        present = hosp._int(c.get("present"), "present", 0, 100)
        if present > have[pid]:
            raise hosp._bad(f"{items[pid]['label']}: there can't be more than the {have[pid]} that were put in.", "counts")
        plan.append((pid, have[pid] - present, present))
    gone = [(pid, n) for pid, n, _p in plan if n > 0]
    lines = [{"product_id": pid, "label": items[pid]["label"], "quantity": n, "price_kobo": items[pid]["price_kobo"], "amount_kobo": n * items[pid]["price_kobo"]} for pid, n in gone]
    total = sum(x["amount_kobo"] for x in lines)
    guest = _guest_in(db, org_id, unit["id"]) if total else None
    entry = None
    if guest:                                                         # bill first: if that fails nothing is saved
        what = ", ".join(f"{x['quantity']} × {x['label']}" for x in lines)
        entry = folio.add_entry(db, org_id, user_id, guest["id"], "extra", f"Mini-bar: {what} (room {unit['number']})", total)["entry"]
    for pid, _n, present in plan:
        _set_level(db, org_id, unit["id"], pid, present)
    rec = _rows(db.table("minibar_checks").insert({
        "org_id": org_id, "property_id": str(unit["property_id"]), "unit_id": str(unit["id"]), "reservation_id": guest["id"] if guest else None,
        "lines": lines, "total_kobo": total, "billed": bool(entry), "folio_entry_id": entry["id"] if entry else None,
        "checked_by": user_id, "checked_at": rs._now()}).execute())
    return {"unit_id": unit["id"], "number": unit["number"], "lines": lines, "total_kobo": total, "billed": bool(entry),
            "guest_name": guest.get("guest_name") if guest else None, "check_id": rec[0]["id"] if rec else None,
            "message": ("Nothing was used." if not total else f"Charged to {guest.get('guest_name') or 'the guest'}'s bill." if entry
                        else "Saved, but not billed: no guest is checked in to this room.")}


def not_billed(db, org_id: str, property_id: Any, limit: int = 30) -> list:
    """Checks where something was missing but nobody could be charged, newest first."""
    prop = hosp._property(db, org_id, property_id)
    rows = [c for c in _rows(db.table("minibar_checks").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
            if c.get("total_kobo") and not c.get("billed") and not c.get("followed_up_at")]
    rows.sort(key=lambda c: str(c.get("checked_at") or ""), reverse=True)
    numbers = {str(u["id"]): u["number"] for u in _rows(db.table("units").select("id, number").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())}
    return [{"id": c["id"], "room": numbers.get(str(c["unit_id"])), "checked_at": c.get("checked_at"), "total_kobo": _int(c["total_kobo"]),
             "lines": c.get("lines") or []} for c in rows[:max(1, min(limit, 100))]]


def mark_followed_up(db, org_id: str, user_id: Optional[str], check_id: Any) -> dict:
    """MB-UI-1: a manager has dealt with a not-billed loss, so it leaves the list. The check itself is kept."""
    rows = _rows(db.table("minibar_checks").select("*").eq("org_id", org_id).eq("id", str(check_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Mini-bar check")
    c = rows[0]
    if c.get("billed") or not c.get("total_kobo"):
        raise hosp.HospError("INVALID_STATE", "There is nothing to follow up on this check.", 409)
    if not c.get("followed_up_at"):
        db.table("minibar_checks").update({"followed_up_at": rs._now(), "followed_up_by": user_id}).eq("org_id", org_id).eq("id", c["id"]).execute()
    return {"id": c["id"], "followed_up": True}


# ── asking for a count before check-out ──────────────────────────────────────────────────────────
# The charge can only go on an open bill, so the count has to happen before the guest checks out. The front desk asks,
# housekeeping sees it and counts. Nothing blocks the check-out.
def _at(v: Any) -> Optional[datetime]:
    """A database timestamp as an aware datetime (fraction digits vary, which older Pythons refuse)."""
    try:
        main, _plus, zone = str(v).replace("Z", "+00:00").partition("+")
        head, _dot, frac = main.partition(".")
        return datetime.fromisoformat(f"{head}.{(frac + '000000')[:6]}+{zone or '00:00'}")
    except (TypeError, ValueError):
        return None


def check_states(db, org_id: str, property_id: Any, reservations: Optional[list] = None, only_asked: bool = False) -> dict:
    """Keyed by booking id, for checked-in guests whose room has a stocked mini-bar:
    {state: can_ask | asked | checked, unit_id, guest_name, items, asked_at, checked_at, total_kobo, billed, lines}."""
    # this runs on the 10-second badge check, so it stops at the first sign there is nothing to do
    raw = _items_raw(db, org_id, property_id)
    if not raw:
        return {}
    if reservations is None:
        reservations = _rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).eq("status", "checked_in").execute())
    stays = [r for r in reservations if r.get("status") == "checked_in" and r.get("unit_id")]
    if not stays:
        return {}
    asked: dict = {}
    for e in _rows(db.table("reservation_events").select("*").eq("org_id", org_id).eq("kind", ASKED)
                   .in_("reservation_id", [str(r["id"]) for r in stays]).execute()):
        if (e.get("detail") or {}).get("unit_id") and _at(e.get("created_at")):
            key = (str(e["reservation_id"]), str(e["detail"]["unit_id"]))
            if key not in asked or _at(e["created_at"]) > _at(asked[key]):
                asked[key] = e["created_at"]
    if only_asked:
        stays = [r for r in stays if (str(r["id"]), str(r["unit_id"])) in asked]
    levels = _levels(db, org_id, [str(r["unit_id"]) for r in stays]) if stays else {}
    stays = [r for r in stays if levels.get(str(r["unit_id"]))]
    if not stays:
        return {}
    titles = _titles(db, org_id, [str(i["product_id"]) for i in raw])
    items = sorted([{"product_id": str(i["product_id"]), "label": (titles.get(str(i["product_id"])) or {}).get("title")} for i in raw],
                   key=lambda x: str(x["label"] or "").lower())
    counted: dict = {}
    for c in _rows(db.table("minibar_checks").select("*").eq("org_id", org_id).in_("unit_id", [str(r["unit_id"]) for r in stays]).execute()):
        t = _at(c.get("checked_at"))
        if t and (str(c["unit_id"]) not in counted or t > _at(counted[str(c["unit_id"])]["checked_at"])):
            counted[str(c["unit_id"])] = c
    out, now = {}, datetime.now(timezone.utc)
    for r in stays:
        uid = str(r["unit_id"])
        ask, c = asked.get((str(r["id"]), uid)), counted.get(uid)
        at = _at(c["checked_at"]) if c else None
        arrived = _at(r.get("checked_in_at"))
        if at and arrived and at < arrived:      # counted before this guest came in: not theirs
            c, at = None, None
        if ask and (not at or at < _at(ask)):
            state = "asked"
        elif at and (now - at <= CHECKED_FOR or (ask and at >= _at(ask) and now - _at(ask) <= CHECKED_FOR)):
            state = "checked"
        else:
            state = "can_ask"
        shown = c if state == "checked" else None
        out[str(r["id"])] = {
            "state": state, "unit_id": uid, "guest_name": r.get("guest_name"), "asked_at": ask if state == "asked" else None,
            "items": [{"product_id": i["product_id"], "label": i["label"], "qty": levels[uid][i["product_id"]]} for i in items if i["product_id"] in levels[uid]],
            "checked_at": shown.get("checked_at") if shown else None, "total_kobo": _int(shown.get("total_kobo")) if shown else 0,
            "billed": bool(shown and shown.get("billed")), "lines": (shown.get("lines") or []) if shown else []}
    return out


def check_state(db, org_id: str, reservation_id: Any) -> dict:
    r = rs._reservation(db, org_id, reservation_id)
    return check_states(db, org_id, r["property_id"], [r]).get(str(r["id"])) or {"state": None}


def ask_check(db, org_id: str, user_id: Optional[str], reservation_id: Any) -> dict:
    """The front desk asks housekeeping to count the room's mini-bar. Asking again while one is waiting changes nothing."""
    r = rs._reservation(db, org_id, reservation_id)
    if r["status"] != "checked_in":
        raise hosp.HospError("INVALID_STATE", "Ask for a mini-bar check while the guest is still checked in.", 409)
    state = check_state(db, org_id, r["id"])
    if state["state"] is None:
        raise hosp.HospError("INVALID_STATE", "This room has no stocked mini-bar to check.", 409)
    if state["state"] == "asked":
        return state
    rs._event(db, org_id, r["id"], ASKED, user_id, {"unit_id": str(r["unit_id"])})
    return check_state(db, org_id, r["id"])


def asked_checks(db, org_id: str, property_id: Any) -> list:
    """Rooms waiting to be counted, longest waiting first."""
    prop = hosp._property(db, org_id, property_id)
    waiting = {rid: s for rid, s in check_states(db, org_id, prop["id"], only_asked=True).items() if s["state"] == "asked"}
    if not waiting:
        return []
    numbers = {str(u["id"]): u["number"] for u in _rows(db.table("units").select("id, number").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())}
    out = [{"reservation_id": rid, "unit_id": s["unit_id"], "number": numbers.get(s["unit_id"]), "guest_name": s["guest_name"],
            "asked_at": s["asked_at"], "items": s["items"]} for rid, s in waiting.items()]
    out.sort(key=lambda x: str(x["asked_at"]))
    return out
