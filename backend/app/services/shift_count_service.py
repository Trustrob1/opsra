"""
backend/app/services/shift_count_service.py
SHIFT-COUNT-1 - the count at the end of a shift.

The outgoing rep counts every item at their own front desk, bar or kitchen. The system figure for an item is shown
only after their own number is saved, and a number changed afterwards is kept next to the first one. They send the
count; the next rep at the same place accepts it. Managers, the owner and the storekeeper see every count.
A count is a record: it never changes stock.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from app.services import hospitality_service as hosp
from app.services import hotel_alerts as alerts
from app.services import inventory_service as stock
from app.services import rep_move_service as reps
from app.services import stock_sheet_service as sheets

logger = logging.getLogger(__name__)

WAT = timezone(timedelta(hours=1))
STALE_HOURS = 16          # an unsent count older than this is left behind and a fresh one starts
MAX_COUNT = 1_000_000


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _name(db, org_id: str, user_id: str) -> str:
    got = hosp._rows(db.table("users").select("full_name").eq("org_id", org_id).eq("id", user_id).limit(1).execute())
    return (got[0].get("full_name") if got else None) or "A staff member"


def _mine(db, org_ctx: dict, property_id: Any) -> set:
    """The places this person works: the only ones they may count or accept."""
    places = reps.sales_places(db, str(org_ctx["org_id"]))
    return reps.from_places(db, org_ctx, property_id, places) | reps.receive_places(db, org_ctx, property_id, places)


def _count(db, org_id: str, count_id: Any) -> dict:
    got = hosp._rows(db.table("shift_counts").select("*").eq("org_id", org_id).eq("id", str(count_id)).limit(1).execute())
    if not got or got[0].get("status") == "dropped":
        raise hosp._missing("Count")
    return got[0]


def _lines(db, org_id: str, ids: list) -> list:
    out = []
    for n in range(0, len(ids), 50):
        part = ids[n:n + 50]
        out += sheets._paged(lambda: db.table("shift_count_lines").select("*").eq("org_id", org_id).in_("count_id", part))
    return out


def _to_count(db, org_id: str, location_id: str) -> list:
    """[(item_id, label, unit)]: everything the place holds, and everything that moved there since yesterday."""
    levels = sheets._paged(lambda: db.table("stock_levels").select("id, item_id, on_hand").eq("org_id", org_id).eq("location_id", location_id))
    since = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    moved = sheets._paged(lambda: db.table("stock_moves").select("id, item_id").eq("org_id", org_id)
                          .eq("location_id", location_id).gte("created_at", since))
    ids = list({str(r["item_id"]) for r in levels if int(r.get("on_hand") or 0) > 0} | {str(r["item_id"]) for r in moved})
    items = []
    for n in range(0, len(ids), 100):
        items += hosp._rows(db.table("stock_items").select("id, product_id, variant").eq("org_id", org_id).in_("id", ids[n:n + 100]).execute())
    prods = reps._products(db, org_id, [i["product_id"] for i in items]) if items else {}
    out = []
    for i in items:
        p = prods.get(str(i["product_id"]))
        if p:
            label = f"{p.get('title') or 'Item'}{' - ' + i['variant'] if i.get('variant') else ''}".strip()
            out.append((str(i["id"]), label, reps.hs.meta(p)["unit"]))
    return sorted(out, key=lambda x: x[1].lower())


def _line_view(ln: dict) -> dict:
    counted = ln.get("counted")
    done = counted is not None
    return {"id": ln["id"], "label": ln.get("label"), "unit": ln.get("unit") or "pcs", "counted": counted,
            "system": ln.get("system_qty") if done else None,           # hidden until they have typed theirs
            "difference": counted - int(ln.get("system_qty") or 0) if done else None,
            "changed_from": ln.get("first_counted") if done and ln.get("first_counted") != counted else None,
            "note": ln.get("note")}


def _summary(count: dict, lines: list, names: dict, branches: dict) -> dict:
    done = [ln for ln in lines if ln.get("counted") is not None]
    diff = [int(ln["counted"]) - int(ln.get("system_qty") or 0) for ln in done]
    return {**{k: count.get(k) for k in ("id", "status", "location_id", "counted_by_name", "started_at", "sent_at",
                                          "accepted_by_name", "accepted_at", "accept_note")},
            "place_name": names.get(str(count.get("location_id"))), "branch": branches.get(str(count.get("property_id"))),
            "items": len(lines), "counted": len(done), "short": sum(1 for d in diff if d < 0), "over": sum(1 for d in diff if d > 0),
            "changed": sum(1 for ln in done if ln.get("first_counted") != ln.get("counted"))}


def detail(db, org_ctx: dict, property_id: Any, count_id: Any, see_all: bool) -> dict:
    org_id, me = str(org_ctx["org_id"]), str(org_ctx.get("id") or "")
    count = _count(db, org_id, count_id)
    here = not see_all and str(count.get("property_id")) == str(property_id) and str(count["location_id"]) in _mine(db, org_ctx, property_id)
    if not see_all and not here:
        raise hosp._missing("Count")
    mine = str(count.get("counted_by")) == me
    if count["status"] == "counting" and not mine and not see_all:
        raise hosp._missing("Count")
    lines = sorted(_lines(db, org_id, [count["id"]]), key=lambda x: str(x.get("label")).lower())
    names = {k: v.get("name") for k, v in reps._locations(db, org_id).items()}
    branches = {str(p["id"]): p.get("name") for p in hosp.list_properties(db, org_id)}
    can_accept = (count["status"] == "sent" and not mine
                  and str(count["location_id"]) in _mine(db, org_ctx, count.get("property_id")))
    return {**_summary(count, lines, names, branches), "mine": mine, "can_accept": can_accept,
            "lines": [_line_view(ln) for ln in lines]}


def overview(db, org_ctx: dict, property_id: Any, see_all: bool, days: Any = 7) -> dict:
    """places: where this person can start a count. counts: every count they may see, newest first."""
    org_id, me = str(org_ctx["org_id"]), str(org_ctx.get("id") or "")
    hosp._property(db, org_id, property_id)
    days = max(1, min(int(days or 7), 90))
    since = (datetime.now(WAT).replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days - 1)).astimezone(timezone.utc)
    names = {k: v.get("name") for k, v in reps._locations(db, org_id).items()}
    branches = {str(p["id"]): p.get("name") for p in hosp.list_properties(db, org_id)}
    mine = _mine(db, org_ctx, property_id)
    rows = sheets._paged(lambda: db.table("shift_counts").select("*").eq("org_id", org_id).gte("started_at", since.isoformat()))
    rows = [c for c in rows if c.get("status") != "dropped"]
    if not see_all:
        rows = [c for c in rows if str(c.get("property_id")) == str(property_id) and str(c.get("location_id")) in mine
                and (c.get("status") != "counting" or str(c.get("counted_by")) == me)]
    rows.sort(key=lambda c: str(c.get("started_at")), reverse=True)
    by: dict = {}
    for ln in _lines(db, org_id, [c["id"] for c in rows]):
        by.setdefault(str(ln["count_id"]), []).append(ln)
    counts = []
    for c in rows:
        own = str(c.get("counted_by")) == me
        counts.append({**_summary(c, by.get(str(c["id"]), []), names, branches), "mine": own,
                       "to_accept": c["status"] == "sent" and not own and str(c.get("location_id")) in mine})
    return {"can_see_all": see_all, "days": days, "counts": counts,
            "places": sorted(({"id": i, "name": names.get(i)} for i in mine), key=lambda x: str(x["name"]).lower())}


def start(db, org_ctx: dict, property_id: Any, location_id: Any, see_all: bool) -> dict:
    org_id, me, loc = str(org_ctx["org_id"]), str(org_ctx.get("id") or ""), str(location_id or "")
    hosp._property(db, org_id, property_id)
    if loc not in _mine(db, org_ctx, property_id):
        raise hosp.HospError("FORBIDDEN", "You can only count your own stock place.", 403)
    old = hosp._rows(db.table("shift_counts").select("*").eq("org_id", org_id).eq("location_id", loc)
                     .eq("counted_by", me).eq("status", "counting").execute())
    fresh = (datetime.now(timezone.utc) - timedelta(hours=STALE_HOURS)).isoformat()
    for c in old:
        if str(c.get("started_at")) >= fresh:
            return detail(db, org_ctx, property_id, c["id"], see_all)
        db.table("shift_counts").update({"status": "dropped"}).eq("org_id", org_id).eq("id", c["id"]).execute()
    items = _to_count(db, org_id, loc)
    if not items:
        raise hosp._bad("There is no stock here to count.", "location_id")
    count = hosp._rows(db.table("shift_counts").insert({
        "org_id": org_id, "property_id": str(property_id), "location_id": loc, "status": "counting",
        "counted_by": me, "counted_by_name": _name(db, org_id, me), "started_at": _now()}).execute())[0]
    db.table("shift_count_lines").insert([{"org_id": org_id, "count_id": count["id"], "item_id": i, "label": label, "unit": unit,
                                           "counted": None, "system_qty": None, "first_counted": None, "note": None}
                                          for i, label, unit in items]).execute()
    return detail(db, org_ctx, property_id, count["id"], see_all)


def _open(db, org_ctx: dict, count_id: Any) -> dict:
    """My own count that has not been sent."""
    count = _count(db, str(org_ctx["org_id"]), count_id)
    if str(count.get("counted_by")) != str(org_ctx.get("id") or ""):
        raise hosp.HospError("FORBIDDEN", "Only the person counting can change this.", 403)
    if count["status"] != "counting":
        raise hosp.HospError("INVALID_TRANSITION", "This count has already been sent.", 409)
    return count


def save_line(db, org_ctx: dict, count_id: Any, line_id: Any, counted: Any, note: Any = None) -> dict:
    """counted None keeps the number and changes only the note."""
    org_id = str(org_ctx["org_id"])
    count = _open(db, org_ctx, count_id)
    got = hosp._rows(db.table("shift_count_lines").select("*").eq("org_id", org_id).eq("count_id", count["id"])
                     .eq("id", str(line_id)).limit(1).execute())
    if not got:
        raise hosp._missing("Item")
    line, change = got[0], {}
    if counted is not None:
        if not isinstance(counted, int) or not 0 <= counted <= MAX_COUNT:
            raise hosp._bad("Enter how many you counted.", "counted")
        if counted != line.get("counted"):
            level = hosp._rows(db.table("stock_levels").select("on_hand").eq("org_id", org_id).eq("item_id", line["item_id"])
                               .eq("location_id", count["location_id"]).limit(1).execute())
            change = {"counted": counted, "system_qty": int(level[0].get("on_hand") or 0) if level else 0, "counted_at": _now()}
            if line.get("first_counted") is None:
                change["first_counted"] = counted
    if note is not None:
        change["note"] = " ".join(str(note).split())[:200] or None
    if change:
        db.table("shift_count_lines").update(change).eq("org_id", org_id).eq("id", line["id"]).execute()
    return _line_view({**line, **change})


def send(db, org_ctx: dict, count_id: Any) -> dict:
    org_id, me = str(org_ctx["org_id"]), str(org_ctx.get("id") or "")
    count = _open(db, org_ctx, count_id)
    lines = _lines(db, org_id, [count["id"]])
    left = sum(1 for ln in lines if ln.get("counted") is None)
    if left:
        raise hosp._bad(f"Count every item first. {left} still to count (enter 0 for none).", "lines")
    db.table("shift_counts").update({"status": "sent", "sent_at": _now()}).eq("org_id", org_id).eq("id", count["id"]) \
        .eq("status", "counting").execute()
    try:
        _tell(db, org_id, count, lines, me)
    except Exception:  # S14: the count is saved even if nobody can be told
        logger.warning("shift count alert failed org=%s", org_id, exc_info=True)
    return {"id": count["id"], "status": "sent"}


def _tell(db, org_id: str, count: dict, lines: list, me: str) -> None:
    place = (reps._locations(db, org_id).get(str(count["location_id"])) or {}).get("name")
    who, prop = count.get("counted_by_name"), str(count.get("property_id"))
    staff = reps._staff_at(db, org_id, prop, ("front_desk", "pos_cashier", "kitchen"))
    alerts.tell(db, org_id, (), f"{who} sent the count for {place}", "Check it and accept it.", "hotel_store_answer",
                "hosp-store", count["id"], exclude=me, only=staff)
    short = [f"{ln['label']}: {int(ln.get('system_qty') or 0) - int(ln['counted'])} short" + (f" ({ln['note']})" if ln.get("note") else "")
             for ln in lines if int(ln["counted"]) < int(ln.get("system_qty") or 0)]
    if short:
        alerts.tell(db, org_id, (), f"Shift count short at {place} - {who}", "; ".join(short)[:900], "hotel_store_short",
                    "hosp-store", count["id"], exclude=me, with_manager=True)


def accept(db, org_ctx: dict, count_id: Any, note: Any = None) -> dict:
    org_id, me = str(org_ctx["org_id"]), str(org_ctx.get("id") or "")
    count = _count(db, org_id, count_id)
    if count["status"] != "sent":
        raise hosp.HospError("INVALID_TRANSITION", "This count is not waiting to be accepted.", 409)
    if str(count.get("counted_by")) == me:
        raise hosp.HospError("FORBIDDEN", "You did this count, so the next person has to accept it.", 403)
    if str(count["location_id"]) not in _mine(db, org_ctx, count.get("property_id")):
        raise hosp.HospError("FORBIDDEN", "Only the people at this place can accept the count.", 403)
    db.table("shift_counts").update({"status": "accepted", "accepted_by": me, "accepted_by_name": _name(db, org_id, me),
                                     "accepted_at": _now(), "accept_note": " ".join(str(note or "").split())[:300] or None}) \
        .eq("org_id", org_id).eq("id", count["id"]).eq("status", "sent").execute()
    return {"id": count["id"], "status": "accepted"}
