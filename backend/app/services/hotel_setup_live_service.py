"""
app/services/hotel_setup_live_service.py
----------------------------------------
SETUP-REOPEN-1: the sign-up set-up form, reopened after approval and filled with what the hotel has now. Owner only.

The draft is kept beside a copy of the hotel as it was when the draft began, and only what differs between the two is
applied: a box nobody touched is never written, so a change made meanwhile on another screen is not undone.
Rules: a room type with guests or bookings can't be removed or go below the rooms in use; a new price is for new bookings
(a booking keeps the price it was made with); stock quantities are not changed here.
"""
from __future__ import annotations

import logging

from app.services import hospitality_service as hosp
from app.services import hotel_setup_plan_service as sp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

KEY = "_live"
EDITABLE = ("branches", "menu", "place_prices", "stock", "staff")
_EXTRA_CHARGES = ("VAT", "Service charge")


def _naira(kobo) -> str:
    if kobo in (None, ""):
        return "none"
    return f"\u20a6{kobo / 100:,.0f}" if kobo % 100 == 0 else f"\u20a6{kobo / 100:,.2f}"


def _org(db, org_id: str) -> dict:
    rows = rs._rows(db.table("organisations").select("name, approval_status").eq("id", org_id).limit(1).execute())
    return rows[0] if rows else {}


def applies(db, org_id: str, user: dict) -> bool:
    """A hotel that is made and approved, seen by its owner. (Before approval the sign-up form itself is used.)"""
    from app.services import branch_access
    if not branch_access.is_owner(user):
        return False
    return _org(db, org_id).get("approval_status") != "pending" and bool(hosp.list_properties(db, org_id))


def _need(db, org_id: str, user: dict) -> None:
    if not applies(db, org_id, user):
        raise hosp.HospError("FORBIDDEN", "Only the owner can change the set-up of a hotel that is open.", 403)


# ───────────────────────────── the hotel as it is ─────────────────────────────

def _rows(db, table: str, org_id: str, **where) -> list:
    q = db.table(table).select("*").eq("org_id", org_id)
    for k, v in where.items():
        q = q.eq(k, v)
    return rs._rows(q.execute())


def _open_bookings(db, org_id: str, pid: str) -> list:
    """Only bookings still open are asked for, so a long history can't push one past the reader's row limit."""
    return rs._rows(db.table("reservations").select("id, unit_id, unit_type_id, status").eq("org_id", org_id)
                    .eq("property_id", pid).in_("status", list(rs.ACTIVE)).execute())


def _units(db, org_id: str, pid: str) -> list:
    return [u for u in _rows(db, "units", org_id, property_id=pid) if u.get("is_active", True) is not False]


def _menu_rows(db, org_id: str, pid: str) -> list:
    return [m for m in _rows(db, "menu_items", org_id, property_id=pid)
            if m.get("is_active", True) is not False and m.get("outlet") != "games"]


def _points(db, org_id: str, pid: str) -> list:
    from app.services import sales_points_service as sales
    return [r for r in sales.rows(db, org_id, pid) if r.get("is_active", True) is not False]


def _people(db, org_id: str) -> list:
    out = []
    for u in rs._rows(db.table("users").select("id, email, full_name, is_active, roles(name, template)").eq("org_id", org_id).execute()):
        role = u.get("roles") or {}
        if u.get("is_active") is False or role.get("template") == "owner":
            continue
        out.append({**u, "job": str(role.get("name") or "")})
    return sorted(out, key=lambda u: str(u.get("full_name") or "").lower())


def _branch(db, org_id: str, prop: dict, key: str) -> dict:
    from app.services import folio_service as folio
    from app.services import hospitality_caution_service as caution
    from app.services import short_stay_service as short
    pid = str(prop["id"])
    st = hosp.get_settings(db, org_id, pid)
    charges = {c.get("name"): c for c in st.get("charge_lines") or []}
    part = st.get("deposit_type") if st.get("deposit_required") else ""
    units = _units(db, org_id, pid)
    deposit = caution.rules(db, org_id, pid)
    plans = short._plans(db, org_id, pid)
    hourly = short._prices(db, org_id, [p["id"] for p in plans])
    bank = next((a for a in folio.list_accounts(db, org_id, pid) if a.get("kind") == "bank" and a.get("active", True)), {})

    def night(t) -> int:
        if not deposit.get("enabled"):
            return 0
        if deposit.get("mode") == "flat":
            return deposit.get("night_kobo") or 0
        return ((deposit.get("by_type") or {}).get(str(t["id"])) or {}).get("night_kobo") or 0

    hours_kobo = 0
    if deposit.get("enabled"):
        hours_kobo = deposit.get("hours_kobo") or max(
            [int((v or {}).get("hours_kobo") or 0) for v in (deposit.get("by_type") or {}).values()] + [0])
    types = [{"ref": str(t["id"]), "name": t["name"], "count": sum(1 for u in units if str(u.get("unit_type_id")) == str(t["id"])),
              "max_guests": t.get("max_guests") or 2, "price_kobo": t.get("base_rate_kobo"), "deposit_kobo": night(t) or None}
             for t in hosp.list_unit_types(db, org_id, pid)]
    points = [{"ref": str(p["id"]), "name": p["name"], "stock": "own" if p.get("drinks_source") == "own" else "main",
               "staff_mode": p.get("staff_mode") or "all", "staff": []} for p in _points(db, org_id, pid)]
    emails = {str(u["id"]): str(u.get("email") or "").lower() for u in _people(db, org_id)}
    for point, row in zip(points, _points(db, org_id, pid)):
        point["staff"] = [emails[str(i)] for i in row.get("staff_ids") or [] if str(i) in emails]
    return {
        "id": key, "property_id": pid, "name": prop.get("name"), "city": prop.get("city"), "phone": prop.get("phone"),
        "address": prop.get("address"), "kitchen": bool(st.get("kitchen_stock_location_id")), "bar": bool(st.get("bar_stock_location_id")),
        "check_in_time": str(st.get("check_in_time") or "14:00")[:5], "check_out_time": str(st.get("check_out_time") or "12:00")[:5],
        "bank_name": bank.get("bank_name"), "account_number": bank.get("account_number"), "account_name": bank.get("account_name"),
        "discount_limit_pct": float(st.get("staff_discount_limit_pct") or 0),
        "require_clean": st.get("hk_block_checkin") is not False, "inspect": st.get("hk_requires_inspection") is not False,
        "charges": any(n in charges for n in _EXTRA_CHARGES), "vat_pct": (charges.get("VAT") or {}).get("percent"),
        "service_pct": (charges.get("Service charge") or {}).get("percent"),
        "charges_inclusive": any((charges.get(n) or {}).get("inclusive") for n in _EXTRA_CHARGES),
        "short_stay": bool(short.settings_of(db, org_id, pid).get("short_stay_enabled")),
        "ss_hours": (plans[0].get("hours") if plans else None) or 2,
        "ss_price_kobo": hourly[0].get("price_kobo") if hourly else None,
        "ss_extra_kobo": short.settings_of(db, org_id, pid).get("ss_extra_hour_kobo") or None, "ss_caution_kobo": hours_kobo or None,
        "part_type": part or "", "part_pct": st.get("deposit_value") if part == "percent" else None,
        "part_kobo": st.get("deposit_value") if part == "fixed" else None,
        "cancel_hours": 24 if st.get("cancel_cutoff_hours") is None else st.get("cancel_cutoff_hours"),
        "refund_rule": st.get("refund_rule"), "kitchen_screen": st.get("kitchen_screen") is not False,
        "guest_id": ("photo" if st.get("id_photo_enabled") else "number") if st.get("id_details_enabled") else "",
        "stayover_days": (st.get("stayover_every_days") or 1) if st.get("stayover_enabled") else 0,
        "points": points, "stock_point": points[0]["name"] if points else "", "room_types": types,
    }


def live_plan(db, org_id: str) -> dict:
    from app.services import hospitality_stock_service as hs
    props = hosp.list_properties(db, org_id)[:sp.MAX_BRANCHES]
    branches = [_branch(db, org_id, p, f"b{i + 1}") for i, p in enumerate(props)]
    menu: dict = {}
    place: list = []
    for b in branches:
        pid = b["property_id"]
        items = _menu_rows(db, org_id, pid)
        for m in sorted(items, key=lambda m: (str(m.get("outlet")), str(m.get("name")).lower())):
            key = str(m.get("name") or "").lower()
            menu.setdefault(key, {"ref": key[:40], "name": m.get("name"), "category": m.get("category"),
                                  "outlet": m.get("outlet"), "price_kobo": m.get("price_kobo")})
        names = {str(m["id"]): m.get("name") for m in items}
        points = {p["ref"]: p["name"] for p in b["points"]}
        for r in _rows(db, "menu_section_prices", org_id):
            item, point = names.get(str(r.get("menu_item_id"))), points.get(str(r.get("section_id")))
            if item and point:
                place.append({"branch": b["id"], "point": point, "item": item, "price_kobo": r.get("price_kobo"), "not_sold": r.get("not_sold")})
    stock = []
    for r in sorted(hs._rows_all(db, org_id), key=lambda r: str(r.get("title")).lower()):
        m = hs.meta(r)
        stock.append({"ref": str(r["id"]), "name": r.get("title"), "kind": m.get("kind"), "unit": m.get("unit")})
    staff = [{"ref": str(u["id"]), "name": u.get("full_name"), "email": u.get("email"), "job": u["job"], "branch": ""} for u in _people(db, org_id)]
    hotel = {"name": props[0].get("name") if len(props) == 1 else _org(db, org_id).get("name"), "kind": props[0].get("kind") if props else "hotel"}
    return sp.clean_plan({"hotel": hotel, "main_store": "own", "branches": branches, "menu": list(menu.values())[:sp.MAX_MENU],
                          "place_prices": place[:sp.MAX_PLACE_PRICES], "stock": stock[:sp.MAX_STOCK], "staff": staff[:sp.MAX_STAFF]})


def in_use(db, org_id: str, pid: str) -> dict:
    """{room type id: rooms that have a guest or a booking}. A booking with no room yet still needs one of its type."""
    types = {str(u["id"]): str(u.get("unit_type_id")) for u in _units(db, org_id, pid)}
    held: dict = {}
    loose: dict = {}
    for r in _open_bookings(db, org_id, pid):
        unit = str(r.get("unit_id") or "")
        if unit in types:
            held.setdefault(types[unit], set()).add(unit)
        elif r.get("unit_type_id"):
            loose[str(r["unit_type_id"])] = loose.get(str(r["unit_type_id"]), 0) + 1
    return {k: len(held.get(k, ())) + loose.get(k, 0) for k in {*held, *loose}}


# ───────────────────────────── the draft ─────────────────────────────

def _saved(db, org_id: str) -> dict:
    row = sp._row(db, org_id) or {}
    return (row.get("plan") or {}).get(KEY) or {}


def _keep(db, org_id: str, value: dict) -> None:
    row = sp._row(db, org_id)
    plan = dict((row or {}).get("plan") or sp._first_draft(db, org_id))
    plan.pop(KEY, None)
    if value:
        plan[KEY] = value
    sp._store(db, org_id, {"plan": plan})


def _state(db, org_id: str) -> tuple:
    """(base, draft). With nothing changed, the hotel is read afresh."""
    saved = _saved(db, org_id)
    if saved and saved.get("base") != saved.get("draft"):
        return saved["base"], saved["draft"]
    now = live_plan(db, org_id)
    return now, now


def get_live(db, org_id: str, user: dict) -> dict:
    if not applies(db, org_id, user):
        return {"applies": False}
    base, draft = _state(db, org_id)
    found = _changes(db, org_id, user, base, draft)
    counts: dict = {}
    for c in found:
        counts[c["section"]] = counts.get(c["section"], 0) + 1
    locked = {b["id"]: in_use(db, org_id, b["property_id"]) for b in base["branches"]}
    return {"applies": True, "plan": draft, "jobs": list(sp.JOBS), "locked": locked, "waiting": len(found),
            "sections": [{"key": k, "title": t, "changes": counts.get(k, 0)} for k, t in sp.SECTIONS]}


def save_live(db, org_id: str, user: dict, changes: dict) -> dict:
    _need(db, org_id, user)
    base, draft = _state(db, org_id)
    draft = dict(draft)
    for key, value in (changes or {}).items():
        if key not in EDITABLE:
            raise hosp._bad("This section could not be read.", key)
        draft[key] = sp.CLEANERS[key](value)
    real = {b["id"]: b for b in base["branches"]}
    if [b["id"] for b in draft["branches"]] != list(real):
        raise hosp._bad("Branches are added or removed in the hotel settings, not here.", "branches")
    draft["branches"] = [{**b, "property_id": real[b["id"]]["property_id"]} for b in draft["branches"]]
    _keep(db, org_id, {"base": base, "draft": draft})
    return get_live(db, org_id, user)


def discard(db, org_id: str, user: dict) -> dict:
    _need(db, org_id, user)
    _keep(db, org_id, {})
    return get_live(db, org_id, user)


def check_changes(db, org_id: str, user: dict) -> dict:
    _need(db, org_id, user)
    base, draft = _state(db, org_id)
    return {"changes": [{k: v for k, v in c.items() if k != "run"} for c in _changes(db, org_id, user, base, draft)]}


def update(db, org_id: str, user: dict) -> dict:
    _need(db, org_id, user)
    base, draft = _state(db, org_id)
    found = _changes(db, org_id, user, base, draft)
    if not found:
        raise hosp._bad("Nothing has been changed.", "plan")
    _keep(db, org_id, {"base": base, "draft": draft})
    sp._claim(db, org_id)
    report = sp._Report()
    updated = 0
    try:
        failed_groups = set()
        for c in found:
            if c["blocked"]:
                report.failed.append({"item": c["text"], "why": c["blocked"]})
                continue
            group = c.get("group")
            try:
                before = len(report.failed)
                if c["run"]:
                    c["run"](report)
                if len(report.failed) > before:
                    failed_groups.add(group)
                elif group is None or group not in failed_groups:
                    updated += 1
            except Exception as exc:
                logger.warning("setup reopen: change failed org=%s", org_id, exc_info=True)
                failed_groups.add(group)
                report.failed.append({"item": c["text"], "why": sp._message(exc)})
        _keep(db, org_id, {})          # the form shows the hotel as it now is; what failed is listed
    finally:
        db.table(sp.TABLE).update({"applying": False}).eq("org_id", org_id).execute()
    return {"updated": updated, "failed": report.failed, "notes": report.notes}


# ───────────────────────────── what differs, and how to apply it ─────────────────────────────

RULE_LABELS = {
    "discount_limit_pct": "Front desk discount without approval (%)", "require_clean": "Rooms must be clean before check-in",
    "inspect": "Supervisor inspects cleaned rooms", "charges": "Add VAT or service charge", "vat_pct": "VAT (%)",
    "service_pct": "Service charge (%)", "charges_inclusive": "Charges already in prices", "short_stay": "Short stays",
    "ss_hours": "Short stay hours", "ss_price_kobo": "Short stay price", "ss_extra_kobo": "Each extra hour",
    "ss_caution_kobo": "Short stay caution deposit", "part_type": "Part payment when booking", "part_pct": "Part payment (%)",
    "part_kobo": "Part payment amount", "cancel_hours": "Free cancellation (hours before)", "refund_rule": "If the guest cancels in time",
    "kitchen_screen": "Orders on a kitchen screen", "guest_id": "Guest's ID", "stayover_days": "Stay-over cleaning (days)",
}
_SHORT = ("short_stay", "ss_hours", "ss_price_kobo", "ss_extra_kobo", "ss_caution_kobo")


def _show(key: str, v) -> str:
    if isinstance(v, bool):
        return "yes" if v else "no"
    if key.endswith("_kobo"):
        return _naira(v)
    if v in (None, ""):
        return "none"
    words = {"percent": "a percentage", "fixed": "a fixed amount", "first_night": "the first night", "number": "ID number",
             "photo": "number and photo", "full_before_cutoff": "full refund", "deposit_kept": "keep the part payment", "no_refund": "no refund"}
    return words.get(v) or (f"{v:g}" if isinstance(v, float) else str(v))


class _List(list):
    def add(self, section: str, text: str, tag: str = "Changed", run=None, blocked: str = "", group=None) -> None:
        self.append({"section": section, "title": dict(sp.SECTIONS)[section], "text": text, "tag": tag,
                     "blocked": blocked, "run": run, "group": group})


def _changes(db, org_id: str, user: dict, base: dict, draft: dict) -> _List:
    out = _List()
    if base == draft:
        return out
    many = len(base["branches"]) > 1
    new_branches = {b["id"]: b for b in draft["branches"]}
    for old in base["branches"]:
        new = new_branches.get(old["id"])
        if not new:
            continue
        at = f"{old['name']}: " if many else ""
        _branch_changes(db, org_id, old, new, at, out)
        _room_changes(db, org_id, user, old, new, at, out)
    _rule_changes(db, org_id, user, base, new_branches, many, out)
    _staff_changes(db, org_id, user, base, draft, out)
    _point_changes(db, org_id, base, new_branches, many, out)
    _menu_changes(db, org_id, base, draft, out)
    _price_changes(db, org_id, base, draft, out)
    _stock_changes(db, org_id, user, base, draft, out)
    order = [k for k, _ in sp.SECTIONS if k != "staff"]
    out.sort(key=lambda c: order.index(c["section"]) if c["section"] in order else len(order))
    return out


def _branch_changes(db, org_id, old, new, at, out: _List) -> None:
    pid = old["property_id"]
    fields = {k: new[k] for k in ("name", "city", "phone", "address") if new[k] != old[k]}
    for k, v in fields.items():
        out.add("hotel", f"{at}{'branch name' if k == 'name' else k} \u201c{old[k] or 'none'}\u201d becomes \u201c{v or 'none'}\u201d",
                blocked="A branch needs a name." if k == "name" and not v else "",
                run=lambda rep, k=k, v=v: hosp.update_property(db, org_id, pid, {k: v}))
    for k, label in (("check_in_time", "check-in time"), ("check_out_time", "check-out time")):
        if new[k] != old[k]:
            out.add("hotel", f"{at}{label} {old[k]} becomes {new[k]}",
                    run=lambda rep, k=k, v=new[k]: hosp.update_settings(db, org_id, pid, {k: v}))
    bank = ("bank_name", "account_number", "account_name")
    if any(new[k] != old[k] for k in bank):
        def run(rep):
            from app.services import folio_service as folio
            body = {"kind": "bank", **{k: new[k] for k in bank}}
            have = next((a for a in folio.list_accounts(db, org_id, pid)
                         if a.get("kind") == "bank" and str(a.get("account_number")) == old["account_number"]), None)
            if have:
                folio.update_account(db, org_id, None, have["id"], body)
            else:
                folio.create_account(db, org_id, None, pid, body)
        said = " \u00b7 ".join(new[k] for k in bank if new[k]) or "none"
        out.add("hotel", f"{at}bank account for transfers: {said}", "Changed" if old["account_number"] else "New", run=run,
                blocked="" if new["bank_name"] and new["account_number"] else "Enter the bank and the account number.")


def _new_numbers(db, org_id, pid, type_id, t: dict, n: int) -> list:
    """n room numbers that carry on from the type's own (101, 102 -> 103), never one already used in the branch."""
    units = _rows(db, "units", org_id, property_id=pid)
    taken = {str(u.get("number")).lower() for u in units}
    mine = [str(u.get("number")) for u in units if str(u.get("unit_type_id")) == str(type_id)]
    split = [(m[:len(m) - len(m.lstrip("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz -"))], m.lstrip("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz -")) for m in mine]
    split = [(p, int(d)) for p, d in split if d.isdigit()]
    if split:
        prefix, at = max(split, key=lambda x: x[1])
        at += 1
    else:
        prefix, at = t.get("prefix") or "", t["start"] if t.get("start") is not None else 1
    out = []
    while len(out) < n:
        if f"{prefix}{at}".lower() not in taken:
            out.append(f"{prefix}{at}")
        at += 1
    return out


def _add_rooms(db, org_id, pid, type_id, t: dict, n: int) -> None:
    hosp.create_units(db, org_id, pid, type_id, {"names": _new_numbers(db, org_id, pid, type_id, t, n), "floor": t.get("floor") or None})


def _room_changes(db, org_id, user, old, new, at, out: _List) -> None:
    pid = old["property_id"]
    used = in_use(db, org_id, pid)
    before = {t["ref"]: t for t in old["room_types"] if t.get("ref")}
    after = {t.get("ref"): t for t in new["room_types"] if t.get("ref")}

    def free_rooms(ref):
        busy = {str(r.get("unit_id")) for r in _open_bookings(db, org_id, pid)}
        units = [u for u in _units(db, org_id, pid) if str(u.get("unit_type_id")) == ref and str(u["id"]) not in busy]
        return sorted(units, key=lambda u: (len(str(u.get("number"))), str(u.get("number"))), reverse=True)

    for ref, t in before.items():
        now = after.get(ref)
        if now is None:
            def run(rep, ref=ref):
                for u in free_rooms(ref):
                    hosp.update_unit(db, org_id, u["id"], {"is_active": False})
                hosp.update_unit_type(db, org_id, ref, {"is_active": False})
            out.add("rooms", f"{at}remove room type {t['name']} and its {t['count']} rooms", "Removed", run=run,
                    blocked=f"{used[ref]} of its rooms have guests or bookings." if used.get(ref) else "")
            continue
        if now["name"] != t["name"]:
            out.add("rooms", f"{at}room type {t['name']} is renamed {now['name'] or '(no name)'}",
                    blocked="" if now["name"] else "A room type needs a name.",
                    run=lambda rep, ref=ref, v=now["name"]: hosp.update_unit_type(db, org_id, ref, {"name": v}))
        if now["max_guests"] != t["max_guests"] and now["max_guests"]:
            out.add("rooms", f"{at}{t['name']}: guests per room {t['max_guests']} becomes {now['max_guests']}",
                    run=lambda rep, ref=ref, v=now["max_guests"]: hosp.update_unit_type(db, org_id, ref, {"max_guests": v}))
        if now["count"] != t["count"]:
            want = now["count"]
            if want is None:
                out.add("rooms", f"{at}{t['name']}: number of rooms", blocked="Enter how many rooms.")
            elif want > t["count"]:
                out.add("rooms", f"{at}{want - t['count']} more {t['name']} room{'s' if want - t['count'] != 1 else ''} ({t['count']} to {want})", "New",
                        run=lambda rep, ref=ref, now=now, n=want - t["count"]: _add_rooms(db, org_id, pid, ref, now, n))
            else:
                def run(rep, ref=ref, n=t["count"] - want):
                    free = free_rooms(ref)
                    if len(free) < n:
                        raise hosp._bad("Some of those rooms now have guests or bookings.", "count")
                    for u in free[:n]:
                        hosp.update_unit(db, org_id, u["id"], {"is_active": False})
                out.add("rooms", f"{at}{t['name']}: {t['count']} rooms becomes {want}", "Removed", run=run,
                        blocked=f"{used[ref]} rooms have guests or bookings." if want < used.get(ref, 0) else "")
        if now["price_kobo"] != t["price_kobo"]:
            out.add("prices", f"{at}{t['name']} price {_naira(t['price_kobo'])} to {_naira(now['price_kobo'])}. Bookings already made keep their price.",
                    blocked="" if now["price_kobo"] else "Enter a price.",
                    run=lambda rep, ref=ref, v=now["price_kobo"]: hosp.update_unit_type(db, org_id, ref, {"base_rate_kobo": v}))
    for t in new["room_types"]:
        if t.get("ref") or not (t["name"] or t["count"]):
            continue
        def run(rep, t=t):
            ut = hosp.create_unit_type(db, org_id, pid, {"name": t["name"], "max_guests": t["max_guests"] or 2, "base_rate_kobo": t["price_kobo"]})
            _add_rooms(db, org_id, pid, ut["id"], t, t["count"])
        out.add("rooms", f"{at}new room type {t['name'] or '(no name)'}, {t['count'] or 0} rooms at {_naira(t['price_kobo'])}", "New", run=run,
                blocked="" if t["name"] and t["count"] and t["price_kobo"] else "Give it a name, the number of rooms and a price.")


def _rule_changes(db, org_id, user, base, new_branches, many, out: _List) -> None:
    for old in base["branches"]:
        new = new_branches.get(old["id"])
        if not new:
            continue
        pid, at = old["property_id"], f"{old['name']}: " if many else ""
        changed = [k for k in RULE_LABELS if new.get(k) != old.get(k)]
        deposits = {t["ref"]: t["deposit_kobo"] for t in old["room_types"] if t.get("ref")}
        moved = {t["ref"]: t["deposit_kobo"] for t in new["room_types"] if t.get("ref") in deposits and t["deposit_kobo"] != deposits[t["ref"]]}
        added = [t for t in new["room_types"] if not t.get("ref") and t["deposit_kobo"]]
        first = True
        for k in changed:
            run, group = None, ("rules", pid)
            if k in _SHORT:
                group = ("short", pid)
                if first:
                    first, run = False, (lambda rep, pid=pid, new=new: _apply_short(db, org_id, pid, new, rep))
            elif not any(c["group"] == group for c in out):
                run = (lambda rep, pid=pid, new=new, keys=[c for c in changed if c not in _SHORT]: _apply_rules(db, org_id, pid, new, keys))
            blocked = "Enter the short stay price." if k == "short_stay" and new[k] and not new["ss_price_kobo"] else ""
            out.add("rules", f"{at}{RULE_LABELS[k]}: {_show(k, old.get(k))} becomes {_show(k, new.get(k))}", run=run, blocked=blocked, group=group)
        if moved or added or "ss_caution_kobo" in changed:
            run = (lambda rep, pid=pid, moved=moved, added=added, hours=new["ss_caution_kobo"] if "ss_caution_kobo" in changed else False:
                   _apply_deposits(db, org_id, pid, moved, added, hours))
            names = {t["ref"]: t["name"] for t in old["room_types"] if t.get("ref")}
            said = [f"{names[r]} {_naira(deposits[r])} to {_naira(v)}" for r, v in moved.items()] + [f"{t['name']} {_naira(t['deposit_kobo'])}" for t in added]
            out.add("prices", f"{at}caution deposit: {', '.join(said) or 'short stays'}", run=run)


def _apply_rules(db, org_id, pid, new, keys: list) -> None:
    patch: dict = {}
    plain = {"discount_limit_pct": "staff_discount_limit_pct", "require_clean": "hk_block_checkin", "inspect": "hk_requires_inspection",
             "cancel_hours": "cancel_cutoff_hours", "refund_rule": "refund_rule", "kitchen_screen": "kitchen_screen"}
    for k, column in plain.items():
        if k in keys:
            patch[column] = new[k] if new[k] is not None else 0
    if {"charges", "vat_pct", "service_pct", "charges_inclusive"} & set(keys):
        lines = [c for c in hosp.get_settings(db, org_id, pid).get("charge_lines") or [] if c.get("name") not in _EXTRA_CHARGES]
        lines += [{"name": n, "percent": new[f], "applies_to": "all", "inclusive": new["charges_inclusive"]}
                  for n, f in (("VAT", "vat_pct"), ("Service charge", "service_pct")) if new["charges"] and new[f]]
        patch["charge_lines"] = lines
    if {"part_type", "part_pct", "part_kobo"} & set(keys):
        kind = new["part_type"]
        value = new["part_pct"] if kind == "percent" else new["part_kobo"] if kind == "fixed" else 0
        if kind in ("percent", "fixed") and not value:
            raise hosp._bad("Enter the part payment amount.", "part_pct")
        patch.update(deposit_required=bool(kind), **({"deposit_type": kind, "deposit_value": value or 0} if kind else {}))
    if "guest_id" in keys:
        patch.update(id_details_enabled=bool(new["guest_id"]), id_photo_enabled=new["guest_id"] == "photo")
    if "stayover_days" in keys:
        patch.update(stayover_enabled=bool(new["stayover_days"]), **({"stayover_every_days": new["stayover_days"]} if new["stayover_days"] else {}))
    if patch:
        hosp.update_settings(db, org_id, pid, patch)


def _apply_short(db, org_id, pid, new, report) -> None:
    from app.services import short_stay_service as short
    if not new["short_stay"]:
        short.save_settings(db, org_id, pid, {"short_stay_enabled": False})
        return
    plans = short._plans(db, org_id, pid)
    if not plans:
        sp._make_short_stay(db, org_id, pid, new, "", report)
        return
    if len(plans) > 1 or len({p.get("price_kobo") for p in short._prices(db, org_id, [plans[0]["id"]])}) > 1:
        raise hosp._bad("You have more than one short stay price. Change them in the hotel settings.", "ss_price_kobo")
    hours = new["ss_hours"]
    short.update_plan(db, org_id, plans[0]["id"], {"hours": hours})
    short.set_prices(db, org_id, plans[0]["id"], [{"unit_type_id": str(t["id"]), "price_kobo": new["ss_price_kobo"]}
                                                  for t in hosp.list_unit_types(db, org_id, pid)])
    short.save_settings(db, org_id, pid, {"short_stay_enabled": True, "ss_extra_hour_kobo": new["ss_extra_kobo"] or 0})


def _apply_deposits(db, org_id, pid, moved: dict, added: list, hours) -> None:
    from app.services import hospitality_caution_service as caution
    cur = caution.rules(db, org_id, pid)
    types = hosp.list_unit_types(db, org_id, pid)
    by_type = {}
    for t in types:
        key = str(t["id"])
        if not cur.get("enabled"):
            row = {"night_kobo": 0, "hours_kobo": 0}
        elif cur.get("mode") == "flat":
            row = {"night_kobo": cur.get("night_kobo") or 0, "hours_kobo": cur.get("hours_kobo") or 0}
        else:
            row = {"night_kobo": 0, "hours_kobo": 0, **((cur.get("by_type") or {}).get(key) or {})}
        if key in moved:
            row["night_kobo"] = moved[key] or 0
        for new_type in added:
            if str(t["name"]).lower() == new_type["name"].lower():
                row["night_kobo"] = new_type["deposit_kobo"]
        if hours is not False:
            row["hours_kobo"] = hours or 0
        by_type[key] = row
    on = any(v for row in by_type.values() for v in row.values())
    caution.save_rules(db, org_id, pid, {"enabled": on, "mode": "by_type", "by_type": by_type, "long_stays": cur.get("long_stays", True)})


def _staff_changes(db, org_id, user, base, draft, out: _List) -> None:
    old = {p["email"] for p in base["staff"]}
    titles = {b["id"]: b["name"] for b in base["branches"]}
    real = {b["id"]: b["property_id"] for b in base["branches"]}
    for p in draft["staff"]:
        if p["email"] in old or not (p["name"] or p["email"]):
            continue
        ok = p["name"] and p["job"] in sp.JOBS and sp.EMAIL_RX.match(p["email"] or "")
        where = f", at {titles[p['branch']]}" if len(titles) > 1 and p["branch"] in titles else ""
        out.add("staff", f"Add {p['name']}, {p['job']}{where}. They get an email to set a password.", "New",
                blocked="" if ok else "Give a name, a working email and a job.",
                run=lambda rep, p=p: sp._make_staff(db, org_id, user, {**draft, "staff": [p]}, real, rep))


def _point_changes(db, org_id, base, new_branches, many, out: _List) -> None:
    from app.services import restaurant_service as menu

    def staff_ids(emails):
        ids = {str(u.get("email") or "").lower(): str(u["id"]) for u in _people(db, org_id)}
        return [ids[e] for e in emails if e in ids]

    for old in base["branches"]:
        new = new_branches.get(old["id"])
        if not new:
            continue
        pid, at = old["property_id"], f"{old['name']}: " if many else ""
        before = {p["name"].lower(): p for p in old["points"]}
        after = {p["name"].lower(): p for p in new["points"]}
        for key, p in before.items():
            if key not in after:
                out.add("points", f"{at}stop selling at {p['name']}", "Removed",
                        run=lambda rep, ref=p["ref"]: menu.update_section(db, org_id, ref, {"is_active": False}))
        for key, p in after.items():
            was = before.get(key)
            body = {"drinks_source": p["stock"], "staff_mode": p["staff_mode"]}

            def run(rep, p=p, was=was, body=dict(body), pid=pid):
                if p["staff_mode"] == "chosen":
                    body["staff_ids"] = staff_ids(p["staff"])
                if was:
                    menu.update_section(db, org_id, was["ref"], {k: v for k, v in body.items()
                                                                 if k != "drinks_source" or p["stock"] != was["stock"]})
                    return
                hidden = next((r for r in _rows(db, "hotel_sections", org_id, property_id=pid)
                               if str(r.get("name")).lower() == p["name"].lower()), None)
                if hidden:
                    menu.update_section(db, org_id, hidden["id"], {**body, "is_active": True})
                else:
                    menu.create_section(db, org_id, pid, {"name": p["name"], "food_source": "main", **body})

            chosen = p["staff_mode"] == "chosen" and not p["staff"]
            if not was:
                out.add("points", f"{at}new selling place: {p['name']}", "New", run=run, blocked="Choose who sells there." if chosen else "")
            elif (p["stock"], p["staff_mode"], sorted(p["staff"])) != (was["stock"], was["staff_mode"], sorted(was["staff"])):
                out.add("points", f"{at}{p['name']}: change who sells or where its drinks come from", run=run,
                        blocked="Choose who sells there." if chosen else "")


def _menu_changes(db, org_id, base, draft, out: _List) -> None:
    from app.services import restaurant_service as menu
    before = {m["ref"]: m for m in base["menu"] if m.get("ref")}
    after = {m.get("ref"): m for m in draft["menu"] if m.get("ref")}

    def each(name: str, fn):
        for b in base["branches"]:
            for row in _menu_rows(db, org_id, b["property_id"]):
                if str(row.get("name")).lower() == name.lower():
                    fn(row)

    for ref, m in before.items():
        now = after.get(ref)
        if now is None:
            out.add("menu", f"Take {m['name']} off the menu", "Removed",
                    run=lambda rep, n=m["name"]: each(n, lambda row: menu.update_item(db, org_id, row["id"], {"is_active": False})))
            continue
        patch = {k: now[k] for k in ("name", "category", "outlet", "price_kobo") if now[k] != m[k]}
        if not patch:
            continue
        words = []
        if "name" in patch:
            words.append(f"renamed {patch['name'] or '(no name)'}")
        if "price_kobo" in patch:
            words.append(f"price {_naira(m['price_kobo'])} to {_naira(patch['price_kobo'])}")
        if "outlet" in patch:
            words.append(f"sold in {patch['outlet'].replace('_', ' ')}")
        if "category" in patch:
            words.append(f"group {patch['category'] or 'none'}")
        blocked = "Give it a name." if "name" in patch and not patch["name"] else "Enter a price." if "price_kobo" in patch and patch["price_kobo"] is None else ""
        out.add("menu", f"{m['name']}: {', '.join(words)}", blocked=blocked,
                run=lambda rep, n=m["name"], patch=patch: each(n, lambda row: menu.update_item(db, org_id, row["id"], patch)))
    for m in draft["menu"]:
        if m.get("ref") or not m["name"]:
            continue

        def run(rep, m=m):
            for b in base["branches"]:
                if not any(str(r.get("name")).lower() == m["name"].lower() for r in _menu_rows(db, org_id, b["property_id"])):
                    menu.create_item(db, org_id, b["property_id"], {k: m[k] for k in ("name", "category", "outlet", "price_kobo")})
        out.add("menu", f"New on the menu: {m['name']}, {_naira(m['price_kobo'])}", "New", run=run,
                blocked="" if m["price_kobo"] is not None else "Enter a price.")


def _price_changes(db, org_id, base, draft, out: _List) -> None:
    from app.services import restaurant_service as menu
    key = lambda r: (r["branch"], r["point"].lower(), r["item"].lower())
    before = {key(r): r for r in base["place_prices"]}
    after = {key(r): r for r in draft["place_prices"]}
    branches = {b["id"]: b for b in base["branches"]}
    for k in [*before, *[k for k in after if k not in before]]:
        old, new = before.get(k), after.get(k)
        row = new or old
        b = branches.get(row["branch"])
        if not b or (old and new and (old["price_kobo"], old["not_sold"]) == (new["price_kobo"], new["not_sold"])):
            continue
        said = "back to the normal price" if not new else "not sold there" if new["not_sold"] else _naira(new["price_kobo"])

        def run(rep, b=b, row=row, new=new):
            pid = b["property_id"]
            point = next((p for p in _points(db, org_id, pid) if str(p["name"]).lower() == row["point"].lower()), None)
            item = next((m for m in _menu_rows(db, org_id, pid) if str(m["name"]).lower() == row["item"].lower()), None)
            if not point or not item:
                raise hosp._bad("That item or place is not there any more.", "item")
            menu.set_section_prices(db, org_id, item["id"], [{"section_id": point["id"], "price_kobo": new["price_kobo"] if new else None,
                                                              "not_sold": bool(new and new["not_sold"])}])
        out.add("place_prices", f"{row['item']} at {row['point']}{f' ({b[chr(110) + chr(97) + chr(109) + chr(101)]})' if len(branches) > 1 else ''}: {said}",
                "Removed" if not new else "New" if not old else "Changed", run=run)


def _stock_changes(db, org_id, user, base, draft, out: _List) -> None:
    from app.services import hospitality_stock_service as hs
    from app.services import hotel_opening_stock_service as opening
    before = {s["ref"]: s for s in base["stock"] if s.get("ref")}
    after = {s.get("ref"): s for s in draft["stock"] if s.get("ref")}
    for ref, s in before.items():
        now = after.get(ref)
        if now is None:
            out.add("stock", f"Delete {s['name']} from stock", "Removed",
                    run=lambda rep, ref=ref: opening._delete(db, org_id, user, ref, leave_supplies=True))
        elif now["name"] != s["name"]:
            out.add("stock", f"{s['name']} is renamed {now['name'] or '(no name)'}", blocked="" if now["name"] else "Give it a name.",
                    run=lambda rep, ref=ref, v=now["name"]: opening._rename(db, org_id, user, ref, v))
    for s in draft["stock"]:
        if s.get("ref") or not s["name"]:
            continue

        def run(rep, s=s):
            has = [sp._has({**base, "stock": [s], "menu": []}, b) for b in base["branches"]]
            at = 0 if s["kind"] == "ingredient" else 1 if s["kind"] in ("drink", "shop") else None
            b = next((b for b, h in zip(base["branches"], has) if at is None or h[at]), base["branches"][0])
            hs.create_item(db, org_id, user["id"], b["property_id"], {"name": s["name"], "kind": s["kind"], "unit": s["unit"]})
        out.add("stock", f"New stock item: {s['name']}", "New", run=run, blocked="" if s["kind"] else "Choose what kind of item it is.")
