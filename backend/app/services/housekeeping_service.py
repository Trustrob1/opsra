"""
app/services/housekeeping_service.py
------------------------------------
HOSP-4a - housekeeping and room problem reports.

  Rooms     units.hk_status is the room's state: dirty -> cleaning -> inspect -> clean (or out_of_service). The booking
            side already reads it (check-in needs clean/inspect, "available soon" estimates), so this module only has to
            move it along honestly.
  Jobs      hk_tasks: one live cleaning job per room (the database refuses a second). A check-out makes one on its own.
            The cleaner starts it, ticks the checklist, finishes it. With the property setting
            hk_requires_inspection on (default) it then waits for a supervisor's OK; off, finishing makes it clean.
  Reports   hk_issues: damaged / missing / needs-repair. A supervisor or manager can take the room out of sale with it;
            resolving puts the room back (dirty, with a new cleaning job).

Who may do what is decided in the router (cleaners: start/tick/finish/report; front desk: mark a room dirty; supervisor
or manager: approve, send back, mark clean, take a room out of sale, resolve). Every id is checked against the org.
"""
from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Optional

from app.services import booking_service as booking
from app.services import hospitality_service as hosp
from app.services import hospitality_batch_service as hb
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import invoice_service as inv
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

LIVE = ("open", "cleaning", "inspect")
STATUS_ORDER = {"dirty": 0, "cleaning": 1, "inspect": 2, "out_of_service": 3, "clean": 4}
ISSUE_KINDS = ("damaged", "missing", "maintenance")
DEFAULT_CHECKLIST = (
    "Bed made with fresh linen", "Bathroom cleaned and restocked", "Floors cleaned", "Bins emptied",
    "Surfaces dusted", "Minibar and amenities checked", "Lights, AC and TV working",
)


def _checklist() -> list:
    return [{"label": x, "done": False} for x in DEFAULT_CHECKLIST]


def _unit(db, org_id: str, unit_id: Any) -> dict:
    rows = rs._rows(db.table("units").select("*").eq("org_id", org_id).eq("id", str(unit_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Room")
    return rows[0]


def _set_unit(db, org_id: str, unit_id: str, status: str) -> None:
    db.table("units").update({"hk_status": status, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", str(unit_id)).execute()


def _live_task(db, org_id: str, unit_id: Any) -> Optional[dict]:
    rows = [t for t in rs._rows(db.table("hk_tasks").select("*").eq("org_id", org_id).eq("unit_id", str(unit_id)).execute())
            if t.get("status") in LIVE]
    return rows[0] if rows else None


def _patch_task(db, org_id: str, task_id: str, patch: dict) -> None:
    db.table("hk_tasks").update(patch).eq("org_id", org_id).eq("id", task_id).execute()


def ensure_task(db, org_id: str, unit: dict, source: str = "checkout", reservation_id: Any = None) -> dict:
    """The room's live cleaning job, made if there is none. Safe to call twice (a second live job is refused by the database)."""
    live = _live_task(db, org_id, unit["id"])
    if live:
        return live
    row = {"org_id": org_id, "property_id": unit["property_id"], "unit_id": unit["id"], "reservation_id": reservation_id,
           "source": source, "status": "open", "checklist": _checklist(), "created_at": rs._now()}
    try:
        return rs._rows(db.table("hk_tasks").insert(row).execute())[0]
    except Exception:
        again = _live_task(db, org_id, unit["id"])      # a competing request made it first
        if again:
            return again
        raise


def on_check_out(db, org_id: str, unit_id: Any, reservation_id: Any) -> None:
    """Called when a guest leaves a room (check-out, or a move to another room). A failure here must never undo that."""
    try:
        unit = _unit(db, org_id, unit_id)
        task = ensure_task(db, org_id, unit, "checkout", reservation_id)
        if task.get("source") == "stayover":                       # STAYOVER-1: the guest left before it was cleaned: it is the check-out clean now
            _patch_task(db, org_id, task["id"], {"source": "checkout"})
        # the room may already have a job from while the guest was in it: the room and the job must agree, or nobody can act on it
        if task["status"] == "cleaning":
            _set_unit(db, org_id, unit["id"], "cleaning")
        elif task["status"] == "inspect":          # cleaned, not yet checked, then used again: it starts over
            _patch_task(db, org_id, task["id"], {"status": "open", "checklist": _checklist(), "started_by": None, "started_at": None,
                                                 "finished_by": None, "finished_at": None})
    except Exception:
        logger.warning("housekeeping: could not make the cleaning job unit=%s", unit_id, exc_info=True)


def _local_day_of(iso: Any, prop: dict) -> Optional[date]:
    """The hotel's own calendar day of a timestamp."""
    try:
        from zoneinfo import ZoneInfo
        zone = ZoneInfo(prop.get("timezone") or "Africa/Lagos")
    except Exception:
        zone = timezone.utc
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(zone).date()


def _needs_inspection(db, org_id: str, property_id: str) -> bool:
    s = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, property_id)}
    return bool(s.get("hk_requires_inspection", True))


# ---------------------------------------------------------------- the board
def board(db, org_id: str, property_id: Any) -> dict:
    prop = rs._property(db, org_id, property_id)
    today = rs.today_for(prop)
    units = [u for u in rs._all_units(db, org_id, prop["id"]) if u.get("is_active", True)]
    types = {t["id"]: t["name"] for t in hosp.list_unit_types(db, org_id, prop["id"])}
    tasks = {str(t["unit_id"]): t for t in rs._rows(db.table("hk_tasks").select("*").eq("org_id", org_id)
                                                     .eq("property_id", str(prop["id"])).in_("status", list(LIVE)).execute())}
    issues = [i for i in rs._rows(db.table("hk_issues").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
              if i.get("status") == "open"]
    every = rs._rows(db.table("reservations").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    res = [r for r in every if r.get("status") in ("confirmed", "held", "checked_in")]
    by_hour: dict = {}                                                                                              # SHORT-STAY-2b
    for r in every:
        if r.get("kind") == "hours" and r.get("status") in ("checked_in", "checked_out") and str(r.get("check_in")) == today.isoformat():
            by_hour[str(r["unit_id"])] = by_hour.get(str(r["unit_id"]), 0) + 1
    arrivals = {str(r["unit_id"]) for r in res if r["status"] != "checked_in" and str(r["check_in"]) == today.isoformat()}
    occupied = {str(r["unit_id"]) for r in res if r["status"] == "checked_in"}
    due_out = {str(r["unit_id"]) for r in res if r["status"] == "checked_in" and str(r["check_out"]) == today.isoformat()}
    stays = {str(r["unit_id"]): r for r in res if r["status"] == "checked_in" and r.get("unit_id")}              # STAYOVER-1
    declined = set()
    try:
        declined = {str(t["unit_id"]) for t in rs._rows(db.table("hk_tasks").select("unit_id, status, source, finished_at").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                                                         .eq("source", "stayover").eq("status", "cancelled").execute())
                    if str(t.get("finished_at") or "")[:10] and _local_day_of(t.get("finished_at"), prop) == today}
    except Exception:
        logger.warning("housekeeping: today's declined rooms could not be read", exc_info=True)
    names = inv.staff_names(db, org_id, [t.get(k) for t in tasks.values() for k in ("started_by", "assigned_to", "finished_by")])
    out, counts = [], {"dirty": 0, "cleaning": 0, "inspect": 0, "clean": 0, "out_of_service": 0}
    for u in units:
        uid, st = str(u["id"]), u.get("hk_status") or "clean"
        counts[st] = counts.get(st, 0) + 1
        t = tasks.get(uid)
        out.append({
            "id": u["id"], "number": u["number"], "floor": u.get("floor"), "type_name": types.get(u.get("unit_type_id"), ""),
            "hk_status": st, "arrival_today": uid in arrivals, "occupied": uid in occupied, "due_out_today": uid in due_out,
            "stay": ({"guest_name": stays[uid].get("guest_name"), "night": max(1, (today - date.fromisoformat(str(stays[uid]["check_in"])[:10])).days + 1)} if uid in stays else None),
            "declined_today": uid in declined, "short_stays_today": by_hour.get(uid, 0),
            "open_issues": sum(1 for i in issues if str(i["unit_id"]) == uid),
            "blocking_issue": any(str(i["unit_id"]) == uid and i.get("blocks_room") for i in issues),
            "task": ({"id": t["id"], "status": t["status"], "source": t["source"], "checklist": t.get("checklist") or [],
                      "started_at": t.get("started_at"), "cleaner": names.get(t.get("started_by")), "note": t.get("note"),
                      "assigned_to": t.get("assigned_to"), "assigned_name": names.get(t.get("assigned_to")),
                      "supplies": t.get("supplies") or [], "created_at": t.get("created_at"),
                      "finished_at": t.get("finished_at"), "finished_name": names.get(t.get("finished_by"))} if t else None),
        })
    out.sort(key=lambda x: (not x["arrival_today"], STATUS_ORDER.get(x["hk_status"], 9), hosp._unit_sort_key(x) if hasattr(hosp, "_unit_sort_key") else x["number"]))
    return {"property_id": prop["id"], "date": today.isoformat(), "counts": counts, "units": out,
            "floors": prop.get("floors") or [], "cleaners": _progress(db, org_id, prop, today, tasks.values()),
            "requires_inspection": _needs_inspection(db, org_id, prop["id"]), "supplies": supplies_setup(db, org_id, prop["id"])}


def _progress(db, org_id: str, prop: dict, today, live) -> list:
    """Per person: rooms finished today (hotel's own day) and rooms still waiting for them."""
    try:
        from zoneinfo import ZoneInfo
        zone = ZoneInfo(prop.get("timezone") or "Africa/Lagos")
    except Exception:
        zone = timezone.utc
    since = datetime.combine(today, time(), tzinfo=zone).astimezone(timezone.utc).isoformat()
    out: dict = {}

    def person(uid):
        return out.setdefault(str(uid), {"id": str(uid), "done": 0, "left": 0})

    for t in live:
        if t.get("assigned_to") and t.get("status") in ("open", "cleaning"):
            person(t["assigned_to"])["left"] += 1
    try:
        finished = rs._rows(db.table("hk_tasks").select("assigned_to, finished_by, finished_at, status").eq("org_id", org_id)
                            .eq("property_id", str(prop["id"])).in_("status", ["inspect", "done"]).gt("finished_at", since).execute())
    except Exception:
        logger.warning("housekeeping: today's finished rooms could not be read", exc_info=True)
        finished = []
    for t in finished:
        who = t.get("assigned_to") or t.get("finished_by")
        if who and t.get("finished_at"):
            person(who)["done"] += 1
    return list(out.values())


# ---------------------------------------------------------------- cleaning
def mark_dirty(db, org_id: str, user_id: Optional[str], unit_id: Any) -> dict:
    unit = _unit(db, org_id, unit_id)
    if unit.get("hk_status") == "out_of_service":
        raise hosp.HospError("INVALID_STATE", "This room is out of service. Resolve its problem report first.", 409)
    _set_unit(db, org_id, unit["id"], "dirty")
    return {"unit_id": unit["id"], "task": ensure_task(db, org_id, unit, "manual")}


def start(db, org_id: str, user_id: Optional[str], unit_id: Any, can_sign: bool = False) -> dict:
    unit = _unit(db, org_id, unit_id)
    if unit.get("hk_status") != "dirty":
        raise hosp.HospError("INVALID_STATE", f"Room {unit['number']} is not waiting to be cleaned.", 409)
    task = ensure_task(db, org_id, unit, "manual")
    if task["status"] != "open":
        raise hosp.HospError("INVALID_STATE", "Someone has already started this room.", 409)
    mine = task.get("assigned_to")
    if not mine:
        raise hosp.HospError("INVALID_STATE", f"Assign room {unit['number']} to a cleaner before cleaning starts.", 409)
    if user_id and str(mine) != str(user_id) and not can_sign:
        who = inv.staff_names(db, org_id, [mine]).get(mine) or "someone else"
        raise hosp.HospError("INVALID_STATE", f"Room {unit['number']} is assigned to {who}. Ask a supervisor to change it.", 409)
    patch = {"status": "cleaning", "started_by": user_id, "started_at": rs._now()}
    _patch_task(db, org_id, task["id"], patch)
    _set_unit(db, org_id, unit["id"], "cleaning")
    return {**task, **patch}


def _cleaning_task(db, org_id: str, unit_id: Any) -> tuple:
    unit = _unit(db, org_id, unit_id)
    task = _live_task(db, org_id, unit["id"])
    if not task or task["status"] != "cleaning":
        raise hosp.HospError("INVALID_STATE", f"Room {unit['number']} is not being cleaned. Start it first.", 409)
    return unit, task


def tick(db, org_id: str, user_id: Optional[str], unit_id: Any, index: Any, done: Any) -> dict:
    unit, task = _cleaning_task(db, org_id, unit_id)
    items = list(task.get("checklist") or [])
    i = hosp._int(index, "index", 0, max(0, len(items) - 1)) if items else 0
    if not items:
        raise rs._bad("This job has no checklist.")
    items[i] = {**items[i], "done": bool(done)}
    _patch_task(db, org_id, task["id"], {"checklist": items})
    return {**task, "checklist": items}


def finish(db, org_id: str, user_id: Optional[str], unit_id: Any, note: Any = None, supplies: Any = None) -> dict:
    unit, task = _cleaning_task(db, org_id, unit_id)
    if not all(x.get("done") for x in (task.get("checklist") or [])):
        raise rs._bad("Tick every item on the checklist before finishing.", "checklist")
    text = hosp._text(note, "note", 300)
    used = use_supplies(db, org_id, user_id, unit, supplies)     # stock first: if it is short, the room stays in progress
    inspect = _needs_inspection(db, org_id, unit["property_id"])
    patch = {"status": "inspect" if inspect else "done", "finished_by": user_id, "finished_at": rs._now(), "note": text,
             "supplies": _add_supplies(task.get("supplies"), used)}      # a sent-back room keeps what was used the first time
    _patch_task(db, org_id, task["id"], patch)
    _set_unit(db, org_id, unit["id"], "inspect" if inspect else "clean")
    return {**task, **patch}


# ---------------------------------------------------------------- assigning cleaners
def _can_open(role: dict) -> bool:
    """Whether this role can open the cleaning screens at all (the same rule as the router's can_clean)."""
    perms = role.get("permissions") or {}
    return hosp.can_manage({"roles": role}) or any(perms.get(k) is True for k in ("front_desk", "housekeeping", "hk_supervisor"))


def staff(db, org_id: str) -> list:
    """People a room can be given to: active staff of the business who can open Housekeeping."""
    try:
        rows = (db.table("users").select("id, full_name, email, is_active, roles(template, permissions)").eq("org_id", org_id).eq("is_active", True).execute().data or [])
    except Exception:
        logger.warning("housekeeping: staff list failed org=%s", org_id, exc_info=True)
        return []
    out = [{"id": r["id"], "name": r.get("full_name") or r.get("email") or "Staff",
            "cleaner": ((r.get("roles") or {}).get("permissions") or {}).get("housekeeping") is True}
           for r in rows if isinstance(r, dict) and r.get("id") and _can_open(r.get("roles") or {})]
    out.sort(key=lambda r: str(r["name"]).lower())
    return out


def _notify_cleaner(db, org_id: str, user_id: str, rooms: list, property_id: Any) -> None:
    """One message for everything just given to one person. Never raises: the rooms are already assigned."""
    try:
        numbers = sorted((str(n) for n in rooms), key=lambda n: (len(n), n))
        title = f"Room {numbers[0]} is yours to clean" if len(numbers) == 1 else f"{len(numbers)} rooms to clean"
        listed = ("Room " if len(numbers) == 1 else "Rooms ") + ", ".join(numbers[:12]) + (" and more" if len(numbers) > 12 else "")
        body = f"{listed}. Open Housekeeping on your phone."
        db.table("notifications").insert({
            "id": str(uuid.uuid4()), "org_id": org_id, "user_id": user_id, "type": "hk_rooms_assigned", "title": title,
            "body": body, "resource_type": "housekeeping", "resource_id": str(property_id), "is_read": False, "created_at": rs._now(),
        }).execute()
        try:
            from app.routers.push_notifications import send_push_notification
            send_push_notification(db=db, user_id=user_id, title=title, body=body, url="/?open=housekeeping")
        except Exception:
            logger.warning("housekeeping: push to cleaner failed", exc_info=True)
    except Exception:
        logger.warning("housekeeping: could not tell a cleaner about their rooms org=%s", org_id, exc_info=True)


def _assign(db, org_id: str, by_user: Optional[str], unit_id: Any, user_id: Any, who: Optional[dict] = None) -> tuple:
    """The assignment itself. Returns (answer, room, whether someone new now needs telling)."""
    unit = _unit(db, org_id, unit_id)
    task = _live_task(db, org_id, unit["id"])
    if not task and unit.get("hk_status") == "dirty":
        task = ensure_task(db, org_id, unit, "manual")
    if not task or task.get("status") not in ("open", "cleaning"):
        raise hosp.HospError("INVALID_STATE", f"Room {unit['number']} has no cleaning waiting to be done.", 409)
    before = task.get("assigned_to")
    if user_id:
        if who is None:
            who = {s["id"]: s["name"] for s in staff(db, org_id)}
        if str(user_id) not in who:
            raise hosp._bad("Choose one of your staff who can open Housekeeping.", "user_id")
        patch = {"assigned_to": str(user_id), "assigned_by": by_user, "assigned_at": rs._now()}
        name = who[str(user_id)]
    else:
        patch, name = {"assigned_to": None, "assigned_by": by_user, "assigned_at": rs._now()}, None
    _patch_task(db, org_id, task["id"], patch)
    new = bool(user_id) and str(user_id) != str(before) and str(user_id) != str(by_user)     # not for what you gave yourself
    return {"unit_id": unit["id"], "assigned_to": patch["assigned_to"], "assigned_name": name}, unit, new


def assign(db, org_id: str, by_user: Optional[str], unit_id: Any, user_id: Any) -> dict:
    """Give the room's open or in-progress cleaning job to a person, or take it off them (user_id empty)."""
    out, unit, new = _assign(db, org_id, by_user, unit_id, user_id)
    if new:
        _notify_cleaner(db, org_id, out["assigned_to"], [unit["number"]], unit["property_id"])
    return out


def assign_many(db, org_id: str, by_user: Optional[str], items: list) -> dict:
    """Several rooms at once. A room that can't be assigned (cleaned meanwhile, say) is reported; the rest still go."""
    who = {s["id"]: s["name"] for s in staff(db, org_id)}
    done, skipped, tell = 0, [], {}
    for it in items:
        try:
            out, unit, new = _assign(db, org_id, by_user, it["unit_id"], it.get("user_id"), who=who)
            done += 1
            if new:
                tell.setdefault((out["assigned_to"], str(unit["property_id"])), []).append(unit["number"])
        except hosp.HospError as e:
            skipped.append({"unit_id": str(it["unit_id"]), "message": e.message})
    for (user_id, property_id), rooms in tell.items():
        _notify_cleaner(db, org_id, user_id, rooms, property_id)
    return {"assigned": done, "skipped": skipped}


# ---------------------------------------------------------------- supplies used
def supplies_setup(db, org_id: str, property_id: Any) -> dict:
    """What the cleaner's finish screen needs: the stock place and the usual supplies for one room, with names."""
    s = hosp.get_settings(db, org_id, property_id)
    loc_id, lines = s.get("hk_stock_location_id"), s.get("hk_default_supplies") or []
    loc_name, labelled, items = None, [], []
    try:
        if loc_id:
            loc_name = stock._location(db, org_id, loc_id).get("name")
        items = list_supplies(db, org_id, property_id)
        names = {i["product_id"]: i["label"] for i in items}
        for l in lines:
            if str(l["product_id"]) in names:
                labelled.append({**l, "label": names[str(l["product_id"])]})
    except Exception:
        logger.warning("housekeeping: supplies setup failed org=%s", org_id, exc_info=True)
    return {"location_id": loc_id, "location_name": loc_name, "defaults": labelled, "items": items}


def _stock_call(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except stock.StockError as e:
        raise hosp.HospError(e.code, e.message, e.status if e.status in (404, 409, 422) else 422, e.field)


def _supply_rows(db, org_id: str) -> list:
    rows = rs._rows(db.table("products").select("id, title, variants, is_active, custom_fields").eq("org_id", org_id).execute())
    return [r for r in rows if (r.get("custom_fields") or {}).get("internal_supply") and r.get("is_active") is not False
            and hs.meta(r)["kind"] == "consumable"]


def list_supplies(db, org_id: str, property_id: Any) -> list:
    """Housekeeping supply items and how many are in the property's supplies stock place (None if no place is chosen)."""
    loc = hosp.get_settings(db, org_id, property_id).get("hk_stock_location_id")
    out = []
    for r in _supply_rows(db, org_id):
        on_hand = None
        if loc:
            try:
                on_hand = int(stock._level(db, org_id, r["id"], "", loc).get("on_hand") or 0)
            except Exception:
                on_hand = None
        out.append({"product_id": r["id"], "label": r.get("title"), "variant": "", "on_hand": on_hand})
    out.sort(key=lambda r: str(r["label"] or "").lower())
    return out


def _supplies_place(db, org_id: str, property_id: Any) -> str:
    loc = hosp.get_settings(db, org_id, property_id).get("hk_stock_location_id")
    if not loc:
        raise hosp._bad("Choose where cleaning supplies are kept in the hotel settings first.", "hk_stock_location_id")
    return loc


def create_supply(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    """A new supply item (soap, towels...), kept out of the till, the website and WhatsApp orders. Optional starting stock and cost each."""
    out = hs.create_item(db, org_id, user_id, property_id, {**body, "kind": "consumable", "unit": "pcs"})
    return {**out, "on_hand": out["on_hand"]}


def receive_supply(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict) -> dict:
    """Add stock of a supply item to the property's supplies place, with an optional cost each."""
    pid = str(body.get("product_id") or "")
    if not any(str(r["id"]) == pid for r in _supply_rows(db, org_id)):
        raise hosp._missing("Supply")
    return hs.receive_item(db, org_id, user_id, property_id, {**body, "unit": "pcs"})


def _add_supplies(before: Any, now: list) -> list:
    """One line per item: what was already recorded on the job plus what was used this time."""
    out: dict = {}
    for line in list(before or []) + list(now or []):
        key = (str(line.get("product_id")), line.get("variant") or "")
        if key in out:
            out[key] = {**out[key], "quantity": int(out[key].get("quantity") or 0) + int(line.get("quantity") or 0)}
        else:
            out[key] = dict(line)
    return list(out.values())


def use_supplies(db, org_id: str, user_id: Optional[str], unit: dict, supplies: Any) -> list:
    """Take the supplies a cleaner used out of the housekeeping stock place. All or nothing for the room: nothing is
    saved here if any line is short. Returns what was recorded on the job. No supplies given = nothing to do."""
    if not supplies:
        return []
    if not isinstance(supplies, list) or len(supplies) > 30:
        raise hosp._bad("Add up to 30 supplies.", "supplies")
    lines = hosp._clean_supplies([s for s in supplies if int(s.get("quantity") or 0) > 0], "supplies")
    if not lines:
        return []
    loc_id = hosp.get_settings(db, org_id, unit["property_id"]).get("hk_stock_location_id")
    if not loc_id:
        raise hosp._bad("Choose the stock place housekeeping supplies come from in the hotel settings first.", "supplies")
    try:
        res = stock.adjust_many(db, org_id, user_id, {
            "location_id": loc_id, "reason": "other", "note": f"Housekeeping, room {unit['number']}",
            "lines": [{**l, "mode": "remove"} for l in lines]})
    except stock.StockError as e:
        raise hosp.HospError(e.code, e.message, e.status if e.status in (404, 409, 422) else 422, "supplies")
    hb.consumed(db, org_id, loc_id, [(l["product_id"], l["quantity"]) for l in lines])
    done = {(d["product_id"], d["variant"]): d["label"] for d in res["lines"]}
    return [{**l, "label": done.get((l["product_id"], l["variant"]), "")} for l in lines]


def _inspect_task(db, org_id: str, unit_id: Any) -> tuple:
    unit = _unit(db, org_id, unit_id)
    task = _live_task(db, org_id, unit["id"])
    if not task or task["status"] != "inspect":
        raise hosp.HospError("INVALID_STATE", f"Room {unit['number']} is not waiting for inspection.", 409)
    return unit, task


def approve(db, org_id: str, user_id: Optional[str], unit_id: Any) -> dict:
    unit, task = _inspect_task(db, org_id, unit_id)
    patch = {"status": "done", "signed_off_by": user_id, "signed_off_at": rs._now()}
    _patch_task(db, org_id, task["id"], patch)
    _set_unit(db, org_id, unit["id"], "clean")
    return {**task, **patch}


def reject(db, org_id: str, user_id: Optional[str], unit_id: Any, reason: Any) -> dict:
    unit, task = _inspect_task(db, org_id, unit_id)
    why = hosp._text(reason, "reason", 300)
    if not why or len(why) < 3:
        raise rs._bad("Say what still needs doing.", "reason")
    items = [{**x, "done": False} for x in (task.get("checklist") or [])]
    patch = {"status": "cleaning", "note": f"Sent back: {why}", "checklist": items, "finished_by": None, "finished_at": None}
    _patch_task(db, org_id, task["id"], patch)
    _set_unit(db, org_id, unit["id"], "cleaning")
    return {**task, **patch}


def mark_clean(db, org_id: str, user_id: Optional[str], unit_id: Any, reason: Any = None) -> dict:
    """Supervisor or manager: the room is clean now, whatever step it was at."""
    unit = _unit(db, org_id, unit_id)
    if unit.get("hk_status") == "out_of_service":
        raise hosp.HospError("INVALID_STATE", "This room is out of service. Resolve its problem report first.", 409)
    task = _live_task(db, org_id, unit["id"])
    if task:
        _patch_task(db, org_id, task["id"], {"status": "done", "signed_off_by": user_id, "signed_off_at": rs._now(),
                                             "note": hosp._text(reason, "reason", 300) or "Marked clean by a supervisor"})
    _set_unit(db, org_id, unit["id"], "clean")
    return {"unit_id": unit["id"], "hk_status": "clean"}


# ---------------------------------------------------------------- problem reports
def report_issue(db, org_id: str, user_id: Optional[str], unit_id: Any, body: dict, can_block: bool = False,
                 today=None) -> dict:
    unit = _unit(db, org_id, unit_id)
    kind = body.get("kind")
    if kind not in ISSUE_KINDS:
        raise rs._bad("Choose damaged, missing or needs repair.", "kind")
    title = hosp._text(body.get("title"), "title", 120)
    if not title:
        raise rs._bad("Say what the problem is.", "title")
    details = hosp._text(body.get("details"), "details", 1000)
    blocks = bool(body.get("blocks_room"))
    if blocks and not can_block:
        raise hosp.HospError("FORBIDDEN", "Only a supervisor or manager can take a room out of sale.", 403)
    row = {"org_id": org_id, "property_id": unit["property_id"], "unit_id": unit["id"], "kind": kind, "title": title,
           "details": details, "status": "open", "blocks_room": False, "reported_by": user_id, "created_at": rs._now()}
    if blocks:
        prop = rs._property(db, org_id, unit["property_id"])
        start = today or rs.today_for(prop)
        back = rs._date(body.get("back_on"), "back_on") if body.get("back_on") else start + timedelta(days=1)
        if back <= start:
            raise rs._bad("Choose a day after today for when the room is back.", "back_on")
        block = rs.create_block(db, org_id, user_id, unit["id"], start.isoformat(), back.isoformat(), "maintenance", title)
        row.update(blocks_room=True, block_id=block["id"])
        _set_unit(db, org_id, unit["id"], "out_of_service")
        live = _live_task(db, org_id, unit["id"])
        if live:
            _patch_task(db, org_id, live["id"], {"status": "cancelled", "note": "Room taken out of sale"})
    return rs._rows(db.table("hk_issues").insert(row).execute())[0]


def list_issues(db, org_id: str, property_id: Any, status: Optional[str] = None) -> list:
    prop = rs._property(db, org_id, property_id)
    rows = rs._rows(db.table("hk_issues").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"])).execute())
    if status:
        rows = [r for r in rows if r.get("status") == status]
    units = {str(u["id"]): u["number"] for u in rs._all_units(db, org_id, prop["id"])}
    names = inv.staff_names(db, org_id, [r.get("reported_by") for r in rows])
    for r in rows:
        r["unit_number"] = units.get(str(r["unit_id"]), "?")
        r["reported_by_name"] = names.get(r.get("reported_by"))
    rows.sort(key=lambda r: (r.get("status") != "open", str(r.get("created_at"))), reverse=False)
    return rows


def resolve_issue(db, org_id: str, user_id: Optional[str], issue_id: Any, note: Any = None) -> dict:
    rows = rs._rows(db.table("hk_issues").select("*").eq("org_id", org_id).eq("id", str(issue_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Problem report")
    issue = rows[0]
    if issue.get("status") == "resolved":
        raise hosp.HospError("INVALID_STATE", "This problem is already resolved.", 409)
    patch = {"status": "resolved", "resolved_by": user_id, "resolved_at": rs._now(), "resolve_note": hosp._text(note, "note", 500)}
    db.table("hk_issues").update(patch).eq("org_id", org_id).eq("id", issue["id"]).execute()
    if issue.get("block_id"):
        try:
            rs.end_block(db, org_id, issue["block_id"], rs.today_for(rs._property(db, org_id, issue["property_id"])))
        except hosp.HospError:
            pass     # someone already removed the block from Room blocks
        still = [i for i in rs._rows(db.table("hk_issues").select("*").eq("org_id", org_id).eq("unit_id", issue["unit_id"]).execute())
                 if i.get("status") == "open" and i.get("blocks_room") and i["id"] != issue["id"]]
        unit = _unit(db, org_id, issue["unit_id"])
        if not still and unit.get("hk_status") == "out_of_service":
            _set_unit(db, org_id, unit["id"], "dirty")           # repaired: it needs a clean before the next guest
            ensure_task(db, org_id, unit, "repair")
    return {**issue, **patch}


def return_to_service(db, org_id: str, user_id: Optional[str], unit_id: Any, note: Any = None) -> dict:
    """Bring a room that is out of service back into use: closes its open 'out of sale' reports, lifts the block and
    leaves the room dirty with a cleaning job. Problems that do not block the room stay open."""
    unit = _unit(db, org_id, unit_id)
    if unit.get("hk_status") != "out_of_service":
        raise hosp.HospError("INVALID_STATE", "This room is not out of service.", 409)
    text = hosp._text(note, "note", 500) or "Returned to service"
    open_blocking = [i for i in rs._rows(db.table("hk_issues").select("*").eq("org_id", org_id).eq("unit_id", unit["id"]).execute())
                     if i.get("status") == "open" and i.get("blocks_room")]
    for i in open_blocking:
        resolve_issue(db, org_id, user_id, i["id"], text)
    unit = _unit(db, org_id, unit["id"])
    if unit.get("hk_status") == "out_of_service":     # nothing was holding it any more (block removed elsewhere)
        _set_unit(db, org_id, unit["id"], "dirty")
        ensure_task(db, org_id, unit, "repair")
    return {"unit_id": str(unit["id"]), "closed": len(open_blocking)}
