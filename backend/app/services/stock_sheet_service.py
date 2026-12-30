"""
backend/app/services/stock_sheet_service.py
STOCK-SHEET-1 - the daily stock sheet: for one day and one stock place (or all), every item's opening stock, what
moved it, and what is there at the end of the day. Read only.

Figures are worked back from the live balance: end of day = stock now - movements after that day;
opening = end of day - that day's movements. A row is flagged when the end figure does not match the balance the
stock history recorded after the day's last movement.

Who sees what: managers and the storekeeper see every place; a front desk or bar rep sees their own place(s) only,
with no cost figures (sales value is the selling price, which they already see).
"""
from __future__ import annotations

from datetime import date as Date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hospitality_stock_report_service as report
from app.services import invoice_service as inv
from app.services import rep_move_service as reps
from app.services import reservation_service as rs

WAT = timezone(timedelta(hours=1))
ALL = "all"
MAX_BACK = 366
COLUMNS = ("received", "moved_out", "sold", "free", "used", "damaged", "adjusted")


def _paged(make) -> list:
    """Every row of a query, 1,000 at a time."""
    out, start = [], 0
    while True:
        part = rs._rows(make().order("id").range(start, start + 999).execute())
        out.extend(part)
        if len(part) < 1000:
            return out
        start += 1000


def _paged_in(make, values: list) -> list:
    """_paged for a long "in" list, 150 at a time so the request address stays short (several days of orders)."""
    out: list = []
    for i in range(0, len(values), 150):
        part = values[i:i + 150]
        out.extend(_paged(lambda: make(part)))
    return out


def _day(value: Any) -> tuple:
    """(the day asked for, today), both Nigerian dates."""
    today = datetime.now(WAT).date()
    if not value:
        return today, today
    try:
        d = value if isinstance(value, Date) else Date.fromisoformat(str(value))
    except ValueError:
        raise hosp._bad("Choose a date.", "date")
    if d > today or (today - d).days > MAX_BACK:
        raise hosp._bad("Choose a date in the last 12 months, up to today.", "date")
    return d, today


def places(db, org_ctx: dict, property_id: Any, see_all: bool) -> list:
    """[{id, name, property_id}] the places this person may look at."""
    org_id = str(org_ctx["org_id"])
    locs = reps._locations(db, org_id)
    sales = reps.sales_places(db, org_id)
    if not see_all:
        ids = reps.from_places(db, org_ctx, property_id, sales) | reps.receive_places(db, org_ctx, property_id, sales)
    else:
        ids = set(sales)
        for prop in hosp.list_properties(db, org_id):
            pid = str(prop["id"])
            try:
                ids.add(str(hs.main_store(db, org_id, pid)))
            except hosp.HospError:
                pass
            for kind in hs.KINDS:
                loc = hs.place_for(db, org_id, pid, kind)
                if loc:
                    ids.add(str(loc))
    out = [{"id": i, "name": locs[i].get("name"), "property_id": locs[i].get("property_id")}
           for i in ids if i in locs and locs[i].get("is_active", True) is not False]
    out.sort(key=lambda p: str(p["name"] or "").lower())
    return out


def _column(m: dict) -> str:
    kind = m.get("kind")
    if kind == "transfer_in":
        return "received"
    if kind in ("transfer_out", "transfer_cancel"):
        return "moved_out"
    b = report.bucket(m)
    if b == "received" or b == "made":
        return "received"
    if b == "used_orders":
        return "sold"
    if b in ("used_housekeeping", "used_prep", "minibar"):
        return "used"
    if b in ("wasted", "lost"):
        return "damaged"
    return "adjusted"


def _order_split(db, org_id: str, moves: list, loc_property: dict) -> dict:
    """{(product id, location id): {"free": units, "value": naira}} for the day's food and drink orders.
    Free = lines marked complimentary. Value = what was charged for items sold as themselves (drinks, shop goods);
    a dish made of several ingredients has no value per ingredient."""
    net: dict = {}                                   # (property, order number, product, location) -> units gone
    for m in moves:
        number = _order_number(m)
        prop = loc_property.get(str(m["location_id"]))
        if number is None or not prop:
            continue
        key = (str(prop), number, m["product_id"], str(m["location_id"]))
        net[key] = net.get(key, 0) - int(m.get("d_on_hand") or 0)
    if not net:
        return {}
    numbers = sorted({k[1] for k in net})
    orders = {}
    for o in _paged_in(lambda part: db.table("pos_orders").select("id, property_id, number").eq("org_id", org_id).in_("number", part), numbers):
        orders[str(o["id"])] = (str(o["property_id"]), int(o["number"]))
    wanted = {(k[0], k[1]) for k in net}
    ids = [i for i, key in orders.items() if key in wanted]
    lines = _paged_in(lambda part: db.table("pos_order_lines").select("*").eq("org_id", org_id).in_("order_id", part), ids)
    lines = [ln for ln in lines if ln.get("status") != "void" and ln.get("menu_item_id")]
    menu = sorted({str(ln["menu_item_id"]) for ln in lines})
    recipes: dict = {}
    if menu:
        for r in _paged_in(lambda part: db.table("recipe_lines").select("*").eq("org_id", org_id).in_("menu_item_id", part), menu):
            recipes.setdefault(str(r["menu_item_id"]), []).append(r)
    sums: dict = {}                                  # (property, number, product) -> [free units, paid units, kobo, direct]
    for ln in lines:
        order = orders.get(str(ln["order_id"]))
        rec = recipes.get(str(ln["menu_item_id"])) or []
        for r in rec:
            s = sums.setdefault((*order, str(r["product_id"])), [0, 0, 0, True])
            units = int(float(r.get("quantity") or 0) * int(ln.get("quantity") or 0))
            if ln.get("comp"):
                s[0] += units
            else:
                s[1] += units
                if len(rec) == 1:
                    s[2] += int(ln.get("price_kobo") or 0) * int(ln.get("quantity") or 0) - int(ln.get("discount_kobo") or 0)
                else:
                    s[3] = False
    out: dict = {}
    for (prop, number, pid, loc), gone in net.items():
        free, paid, kobo, direct = sums.get((prop, number, pid), [0, 0, 0, False])
        if gone <= 0:
            continue
        here_free = min(gone, free)
        here_paid = gone - here_free
        t = out.setdefault((pid, loc), {"free": 0, "value": None})
        t["free"] += here_free
        if direct and paid and here_paid:
            t["value"] = (t["value"] or 0) + kobo * min(here_paid, paid) / paid / 100
    return out


def _order_number(m: dict) -> Optional[int]:
    why = str(m.get("reason") or "")
    mark = "Restaurant order #"
    if mark not in why:
        return None
    digits = ""
    for ch in why.split(mark, 1)[1]:
        if not ch.isdigit():
            break
        digits += ch
    return int(digits) if digits else None


def sheet(db, org_ctx: dict, property_id: Any, date: Any = None, location_id: Any = None, see_all: bool = False, date_from: Any = None) -> dict:
    """One day (date), or HISTORY-FIND-2: every day from date_from to date, both included."""
    org_id = str(org_ctx["org_id"])
    hosp._property(db, org_id, property_id)
    allowed = places(db, org_ctx, property_id, see_all)
    if not allowed:
        raise hosp.HospError("FORBIDDEN", "You do not have a stock place to look at.", 403)
    ids = {p["id"] for p in allowed}
    if location_id in (None, ""):                    # start on this branch's own front desk or bar
        own = str(hs.place_for(db, org_id, property_id, "drink") or "")
        location_id = own if own in ids else allowed[0]["id"]
    location_id = str(location_id)
    if location_id != ALL and location_id not in ids:
        raise hosp.HospError("FORBIDDEN", "You can only see your own stock place.", 403)
    if location_id == ALL and not see_all:
        raise hosp.HospError("FORBIDDEN", "You can only see your own stock place.", 403)
    looked = ids if location_id == ALL else {location_id}
    day, today = _day(date)
    first = _day(date_from)[0] if date_from else day
    if first > day:
        first, day = day, first
    start = datetime(first.year, first.month, first.day, tzinfo=WAT)
    end = datetime(day.year, day.month, day.day, tzinfo=WAT) + timedelta(days=1)

    products = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    for r in hs._rows_all(db, org_id, True):
        products.setdefault(str(r["id"]), r)
    items = {str(i["id"]): str(i["product_id"]) for i in _paged(lambda: db.table("stock_items").select("id, product_id").eq("org_id", org_id))
             if str(i["product_id"]) in products}
    where = sorted(looked)
    levels = _paged(lambda: db.table("stock_levels").select("id, item_id, location_id, on_hand").eq("org_id", org_id).in_("location_id", where))
    moves = _paged(lambda: db.table("stock_moves").select("*").eq("org_id", org_id).in_("location_id", where)
                   .gte("created_at", start.astimezone(timezone.utc).isoformat()))

    now: dict = {}
    for lv in levels:
        pid = items.get(str(lv["item_id"]))
        if pid:
            key = (pid, str(lv["location_id"]))
            now[key] = now.get(key, 0) + int(lv.get("on_hand") or 0)
    later: dict = {}
    today_moves = []
    for m in moves:
        pid = items.get(str(m["item_id"]))
        t = report._when(m.get("created_at"))
        if not pid or t is None or not int(m.get("d_on_hand") or 0):
            continue
        key = (pid, str(m["location_id"]))
        if t >= end:
            later[key] = later.get(key, 0) + int(m["d_on_hand"])
        elif t >= start:
            today_moves.append({**m, "product_id": pid, "_t": t})
    today_moves.sort(key=lambda m: m["_t"])

    locs = reps._locations(db, org_id)
    split = _order_split(db, org_id, today_moves, {p: locs.get(p, {}).get("property_id") or str(property_id) for p in looked})
    by_key: dict = {}
    for m in today_moves:
        by_key.setdefault((m["product_id"], str(m["location_id"])), []).append(m)
    names = inv.staff_names(db, org_id, [m.get("created_by") for m in today_moves])

    rows: dict = {}
    for key in set(now) | set(by_key) | set(later):
        pid, loc = key
        ms = by_key.get(key, [])
        end_qty = now.get(key, 0) - later.get(key, 0)
        net = sum(int(m["d_on_hand"]) for m in ms)
        cols = {c: 0 for c in COLUMNS}
        for m in ms:
            cols[_column(m)] += int(m["d_on_hand"])
        extra = split.get(key, {})
        free = min(extra.get("free", 0), max(0, -cols["sold"]))
        cols["sold"] += free
        cols["free"] -= free
        ok = True
        if ms:
            last = ms[-1]["_t"]
            ok = end_qty in {int(m.get("on_hand_after") or 0) for m in ms if m["_t"] == last}
        unit = hs.meta(products[pid])["unit"]
        r = rows.setdefault(pid, {"product_id": pid, "label": products[pid].get("title"), "unit": unit, "opening": 0, "current": 0,
                                  **{c: 0 for c in COLUMNS}, "sold_value": None, "adds_up": True, "moves": []})
        r["opening"] += end_qty - net
        r["current"] += end_qty
        for c in COLUMNS:
            r[c] += cols[c]
        if extra.get("value") is not None:
            r["sold_value"] = round((r["sold_value"] or 0) + extra["value"], 2)
        r["adds_up"] = r["adds_up"] and ok
        for m in ms:
            r["moves"].append({"at": m["_t"].astimezone(WAT).isoformat(), "column": _column(m), "change": int(m["d_on_hand"]),
                               "before": int(m.get("on_hand_after") or 0) - int(m["d_on_hand"]), "after": int(m.get("on_hand_after") or 0),
                               "note": report._clean_why(m), "by": names.get(m.get("created_by")),
                               "place": locs.get(str(m["location_id"]), {}).get("name")})

    out = [r for r in rows.values() if r["moves"] or r["opening"] or r["current"]]
    for r in out:
        r["moves"].sort(key=lambda x: x["at"])
        r["moved"] = bool(r["moves"])
    out.sort(key=lambda r: (not r["moved"], str(r["label"] or "").lower()))
    values = [r["sold_value"] for r in out if r["sold_value"] is not None]
    return {"date": day.isoformat(), "from": first.isoformat(), "today": today.isoformat(), "location_id": location_id, "can_see_all": see_all,
            "places": [{"id": p["id"], "name": p["name"]} for p in allowed],
            "place_name": "All places" if location_id == ALL else locs.get(location_id, {}).get("name"),
            "rows": out, "sold_value": round(sum(values), 2), "adds_up": all(r["adds_up"] for r in out)}


HEAD = ["Item", "Opening", "Received", "Moved out", "Sold", "Free", "Used", "Damaged/Lost", "Adjusted", "Current", "Sold value (N)"]


def workbook(data: dict) -> bytes:
    import io
    from openpyxl import Workbook
    from openpyxl.styles import Font
    wb = Workbook()
    ws = wb.active
    ws.title = "Stock sheet"
    several = data.get("from") and data["from"] != data["date"]
    ws.append([f"Stock sheet - {data['place_name']} - {data['from'] + ' to ' if several else ''}{data['date']}"])
    ws.append([HEAD[0], f"Start of {data['from']}", *HEAD[2:9], f"End of {data['date']}", HEAD[10]] if several else HEAD)
    for row in ws.iter_rows(min_row=1, max_row=2):
        for c in row:
            c.font = Font(bold=True)
    for r in data["rows"]:
        title = str(r["label"] or "")
        if title.startswith(("=", "+", "-", "@")):
            title = "'" + title
        ws.append([title, r["opening"], *[r[c] for c in COLUMNS], r["current"], r["sold_value"]])
    ws.append(["Total sold value", *[None] * 9, data["sold_value"]])
    ws.column_dimensions["A"].width = 34
    for col in "BCDEFGHIJ":
        ws.column_dimensions[col].width = 13
    ws.column_dimensions["K"].width = 16
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
