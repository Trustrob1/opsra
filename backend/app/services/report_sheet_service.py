"""
backend/app/services/report_sheet_service.py
REPORTS-4a - End of day, Sales and Money, all in one shape that the screen, the Excel file and the PDF read:

  {title, small, cards: [{label, value, sub, tone, section}],
   sections: [{id, title, total, total_mid, tone, cols: [middle, amount],
               rows: [{label, note, mid, value, tone, detail: {title, head, rows, stats, foot}}]}]}

A cell is plain text, or {"k": kobo} for money, or {"pct": n} for a change on the period before.
Who may see a report is checked here: owners, managers and admins.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Optional

from app.services import day_close_service as dayclose
from app.services import hospitality_service as hosp
from app.services import inventory_service as stock
from app.services import invoice_service as inv
from app.services.report_data import DEPT, MAX_DAYS, METHOD, PAID_FROM, Period, dept_of, parse_time

KINDS = ("end-of-day", "sales", "money")
CAP = 500


def need_reports(org_ctx: dict) -> None:
    if not stock.is_manager(org_ctx):
        raise inv.InvoiceError("FORBIDDEN", "Only an owner or manager can see reports.", 403, None)


def K(v: Any) -> dict:
    return {"k": int(v or 0)}


def _total(rows: list, field: str = "kobo") -> int:
    return sum(int(x.get(field) or 0) for x in rows)


def _group(rows: list, key) -> dict:
    out: dict = {}
    for x in rows:
        out.setdefault(key(x), []).append(x)
    return out


def _naira(k: int) -> str:
    return f"₦{k / 100:,.2f}".replace(".00", "")


def _n(count: int, word: str, many: Optional[str] = None) -> str:
    return f"{count:,} {word if count == 1 else many or word + 's'}"


def _day_text(iso: str, long: bool = False) -> str:
    d = date.fromisoformat(iso[:10])
    return f"{d.strftime('%A' if long else '%a')} {d.day} {d.strftime('%B' if long else '%b')}"


def _short(iso: str) -> str:
    try:
        d = date.fromisoformat(iso[:10])
    except ValueError:
        return ""
    return f"{d.day} {d.strftime('%b')}"


def _range_text(first: date, last: date) -> str:
    if first == last:
        return f"{first.day} {first.strftime('%B %Y')}"
    if (first.year, first.month) == (last.year, last.month):
        return f"{first.day} to {last.day} {last.strftime('%B %Y')}"
    return f"{first.day} {first.strftime('%b')} to {last.day} {last.strftime('%b %Y')}"


def _table(title: str, head: list, rows: list, stats: Optional[list] = None) -> Optional[dict]:
    if not rows and not stats:
        return None
    return {"title": title, "head": head, "rows": rows[:CAP], "stats": stats or []}


def _row(label: str, value: Any, mid: Any = "", note: str = "", detail: Optional[dict] = None, tone: str = "", ident: str = "") -> dict:
    return {"id": ident or label, "label": label, "note": note, "mid": mid, "value": value, "tone": tone, "detail": detail}


def _section(ident: str, title: str, total: Any, cols: list, rows: list, total_mid: Any = "", tone: str = "", empty: str = "Nothing here.") -> dict:
    return {"id": ident, "title": title, "total": total, "total_mid": total_mid, "tone": tone, "cols": cols, "rows": rows[:CAP], "empty": empty}


def _card(label: str, value: Any, sub: str, section: str, tone: str = "") -> dict:
    return {"label": label, "value": value, "sub": sub, "section": section, "tone": tone}


def period(db, org_id: str, first: Any, last: Any) -> Period:
    hour = dayclose.day_ends_hour(db, org_id)
    from datetime import datetime
    today = (datetime.now(inv.LAGOS) - timedelta(hours=hour)).date()
    try:
        a = date.fromisoformat(str(first)[:10]) if first else today
        b = date.fromisoformat(str(last)[:10]) if last else a
    except ValueError:
        raise inv.InvoiceError("VALIDATION_ERROR", "Choose valid dates.", 422, "from")
    if b < a:
        a, b = b, a
    if a == today + timedelta(days=1):                    # after midnight, before the day has ended
        a = today
    if a > today:
        raise inv.InvoiceError("VALIDATION_ERROR", "Those dates haven't happened yet.", 422, "from")
    b = min(b, today)
    if (b - a).days + 1 > MAX_DAYS:
        raise inv.InvoiceError("VALIDATION_ERROR", f"Choose {MAX_DAYS} days or fewer.", 422, "to")
    return Period(db, org_id, a, b)


def _business(db, org_id: str) -> str:
    try:
        rows = db.table("organisations").select("name").eq("id", org_id).limit(1).execute().data or []
        return rows[0].get("name") or ""
    except Exception:
        return ""


def _received(p: Period) -> tuple:
    """(receipts, refunds as negative money)."""
    return p.receipts(), [{**r, "kobo": -r["kobo"], "by": ""} for r in p.refunds()]


def _owed_rows(rows: list) -> list:
    return [_row(x["who"], K(x["kobo"]), x["where"], tone="owed", ident=x["key"]) for x in rows]


# ---------------------------------------------------------------- reduced, free, cancelled (End of day and Sales)

def _reduced(p: Period, keep, with_waste: bool) -> dict:
    comps = [c for c in p.comps() if keep(c)]
    cuts = [c for c in p.discounts() if keep(c)]
    voids = [c for c in p.voids() if keep(c)]
    cost = sum(int(c["cost"]) for c in comps if c.get("cost") is not None)
    unknown = any(c.get("cost") is None for c in comps)
    rows = [_row("Complimentary", K(_total(comps, "value")), K(cost), "some costs not known" if unknown else "",
                 _table("Complimentary", ["What", "For", "Cost to you", "Value"],
                        [[c["what"], c["who"], K(c["cost"]) if c.get("cost") is not None else "not known", K(c["value"])] for c in comps]))]
    total = _total(comps, "value") + _total(cuts) + _total(voids)
    if with_waste:
        waste = p.waste()
        worth = sum(int(w["kobo"] or 0) for w in waste)
        total += worth
        rows.append(_row("Waste and damages", K(worth), K(worth), _n(len(waste), "record") if waste else "",
                         _table("Waste and damages", ["What", "Why", "Quantity", "Cost"],
                                [[w["what"], w["why"], f"{w['units']:,}", K(w["kobo"]) if w["kobo"] is not None else "not known"] for w in waste])))
    rows.append(_row("Discounts", K(_total(cuts)), "—", _n(len(cuts), "bill") if cuts else "",
                     _table("Discounts", ["For", "What", "Amount"], [[c["who"], c["what"], K(c["kobo"])] for c in cuts])))
    rows.append(_row("Voided or cancelled", K(_total(voids)), "—", _n(len(voids), "item") if voids else "",
                     _table("Voided or cancelled", ["What", "Order", "Why", "By", "Value"],
                            [[v["what"], v["who"], v["why"], v["by"] or "", K(v["kobo"])] for v in voids])))
    title = "Given free, wasted and reduced" if with_waste else "Given free, reduced and cancelled"
    return _section("free", title, K(total), ["Cost to you", "Value"], rows)


# ---------------------------------------------------------------- End of day

def _sold_rows(p: Period, earned: list) -> list:
    out = []
    by = _group(earned, lambda x: x["dept"])
    nights, shorts = len(p.nights()), len(p.short_stays())
    for dept in DEPT:
        mine = by.get(dept)
        if not mine:
            continue
        if dept == "room":
            count = _n(nights, "night") + (f", {_n(shorts, 'short stay')}" if shorts else "")
        elif dept in ("restaurant", "bar", "shop", "games"):
            count = _n(len(mine), "order")
        else:
            count = _n(len(mine), "item")
        out.append(_row(DEPT[dept], K(_total(mine)), count,
                        detail=_table(DEPT[dept], ["From", "What", "Amount"], [[x["who"], x["what"], K(x["kobo"])] for x in mine])))
    return out


def end_of_day(db, org_ctx: dict, day: Any = None) -> dict:
    need_reports(org_ctx)
    org_id = org_ctx["org_id"]
    p = period(db, org_id, day, day)
    d = p.first.isoformat()
    earned, (receipts, refunds) = p.earned(), _received(p)
    paid_out, owing = p.paid_out(), p.owing()
    live = dayclose.compute(db, org_id, p.first, "")
    closing = p.closings().get(d)
    counted = {ln.get("method"): ln for ln in (closing or {}).get("lines") or []}

    money_rows = []
    by = _group(receipts + refunds, lambda x: x["method"])
    cash = next((ln for ln in live["lines"] if ln["method"] == "cash"), None)
    for m in METHOD:
        mine = by.get(m, [])
        if not mine and not (m == "cash" and cash):
            continue
        note, tone, stats = "", "", []
        if m == "cash" and cash:
            stats = [["Cash received", K(round(cash["received"] * 100))], ["Paid out of the till", K(round(cash["paid_out"] * 100))],
                     ["Moved (bank, petty cash, advances)", K(round(cash["moved"] * 100))], ["Should be in the till", K(round(cash["expected"] * 100))]]
        line = counted.get(m)
        if line:
            diff = round(float(line.get("difference") or 0) * 100)
            if m == "cash":
                stats.append(["Counted", K(round(float(line.get("counted") or 0) * 100))])
            if diff:
                word = "short" if diff < 0 else "over"
                note, tone = f"count {_naira(abs(diff))} {word}: “{line.get('reason') or ''}”", "owed"
        table = _table(f"{_n(len(mine), 'payment')} · {METHOD[m]}", ["Time", "From", "Taken by", "Amount"],
                       [[x["at"].strftime("%H:%M") if x["at"] else "", x["who"], x["by"], K(x["kobo"])] for x in mine], stats)
        money_rows.append(_row(METHOD[m], K(_total(mine)), note=note, detail=table, tone=tone, ident=m))

    paid_rows = [_row(x["what"], K(x["kobo"]), PAID_FROM.get(x["from"], x["from"] or ""),
                      detail=_table(x["what"], ["Paid to", "Recorded by", "Note"], [[x["to"] or "—", x["by"] or "—", x["note"] or "—"]]),
                      ident=f"{i}") for i, x in enumerate(paid_out)]

    waiting = p.waiting_expenses()                     # ACCOUNTS-3: listed, but not counted as paid out
    if waiting:
        paid_rows.append(_row(f"{_n(len(waiting), 'expense')} waiting approval, not counted", K(_total(waiting)), "",
                              detail=_table("Waiting for approval", ["What", "Recorded by", "Amount"],
                                            [[x["what"], x["by"] or "—", K(x["kobo"])] for x in waiting]), ident="waiting"))

    got = _total(receipts) + _total(refunds)
    diff_all = sum(round(float(ln.get("difference") or 0) * 100) for ln in counted.values())
    if closing:
        when = parse_time(closing.get("closed_at"))
        small = f"Closed by {closing.get('closed_by_name') or 'a manager'}" + (f", {when.day} {when.strftime('%b')} {when.strftime('%H:%M')}" if when else "")
        got_sub = "counts match" if not diff_all else f"{_naira(abs(diff_all))} {'short' if diff_all < 0 else 'over'} on the count"
    else:
        small, got_sub = "Not closed yet", "cash, transfer and card"
    departments = sorted({DEPT[x["dept"]].lower() for x in earned})
    cards = [_card("Income earned", K(_total(earned)), ", ".join(departments) or "nothing yet", "sold"),
             _card("Money received", K(got), got_sub, "received"),
             _card("Expenses paid", K(_total(paid_out)), _n(len(paid_out), "payment"), "paid"),
             _card("Guests owe", K(_total(owing)), _n(len(owing), "bill") + (" · owed now" if p.last < p.today() else ""), "owed", "owed")]
    sections = [
        _section("sold", "What was sold", K(_total(earned)), ["Count", "Amount"], _sold_rows(p, earned), empty="Nothing sold on this day."),
        _section("received", "Money received", K(got), ["", "Amount"], money_rows, empty="No money received on this day."),
        _section("paid", "Money paid out", K(_total(paid_out)), ["Paid from", "Amount"], paid_rows, empty="Nothing paid out on this day."),
        _reduced(p, lambda x: True, True),
        _section("owed", "Still owed to you", K(_total(owing)), ["Where", "Amount"], _owed_rows(owing), tone="owed", empty="Nobody owes anything."),
    ]
    hours = f" · day ends {p.hour}:00am" if p.hour else ""
    return {"report": "end-of-day", "title": f"End of day, {_day_text(d, True)}", "business": _business(db, org_id),
            "small": small + hours, "from": d, "to": d, "today": p.today().isoformat(), "cards": cards, "sections": sections}


# ---------------------------------------------------------------- Sales

def _points(db, org_id: str) -> list:
    try:
        rows = db.table("hotel_sections").select("id, name, is_active").eq("org_id", org_id).execute().data or []
        return [{"id": str(r["id"]), "name": r["name"]} for r in rows if r.get("is_active", True)]
    except Exception:
        return []


def _items(p: Period, dept: str, orders: list) -> Optional[dict]:
    items: dict = {}
    total = menu = 0
    from app.services.report_data import split_order
    for o in orders:
        total += split_order(o).get(dept, 0)
        for ln in o["lines"]:
            if ln.get("comp") or dept_of(ln.get("outlet")) != dept:
                continue
            x = items.setdefault(ln.get("name"), [0, 0, 0])
            x[2] = int(ln.get("price_kobo") or 0)
            x[0] += int(ln.get("quantity") or 0)
            x[1] += int(ln.get("price_kobo") or 0) * int(ln.get("quantity") or 0)
            menu += int(ln.get("price_kobo") or 0) * int(ln.get("quantity") or 0)
    rows = [[name, f"{q:,}", K(price), K(v)] for name, (q, v, price) in sorted(items.items(), key=lambda kv: -kv[1][1])]
    if total != menu:
        rows.append(["VAT, service charge and rounding", "", "", K(total - menu)])
    return _table("Items sold", ["Item", "Sold", "Price", "Sales"], rows)


def _change(now: int, before: int) -> Any:
    return {"pct": round((now - before) * 100 / before)} if before else "—"


def sales(db, org_ctx: dict, first: Any = None, last: Any = None, department: str = "", point: str = "", staff: str = "",
          property_id: str = "") -> dict:
    need_reports(org_ctx)
    org_id = org_ctx["org_id"]
    p = period(db, org_id, first, last)
    length = (p.last - p.first).days + 1
    before = Period(db, org_id, p.first - timedelta(days=length), p.first - timedelta(days=1))

    props = hosp.list_properties(db, org_id)
    branch = next((x for x in props if str(x["id"]) == str(property_id)), None)      # REPORT-BRANCH-1

    def keep(x: dict) -> bool:
        return ((not branch or str(x.get("property")) == str(branch["id"]))
                and (not department or x.get("dept") == department) and (not point or str(x.get("point")) == point)
                and (not staff or str(x.get("staff")) == staff))

    earned = [x for x in p.earned() if keep(x)]
    old = _group([x for x in before.earned() if keep(x)], lambda x: x["dept"])
    orders = [o for o in p.orders() if (not point or str(o.get("section_id")) == point) and (not staff or str(o.get("opened_by")) == staff)
              and (not branch or str(o.get("property_id")) == str(branch["id"]))]
    names = p.names({x.get("staff") for x in p.earned() if x.get("staff")} | {o.get("opened_by") for o in p.orders()})

    by = _group(earned, lambda x: x["dept"])
    def stay(n: dict) -> dict:
        return {"dept": "room", "point": None, "staff": n["res"].get("created_by"), "property": n["res"].get("property_id")}

    nights = [n for n in p.nights() if keep(stay(n))]
    shorts = [n for n in p.short_stays() if keep(stay(n))]
    dept_rows = []
    for dept in DEPT:
        mine = by.get(dept)
        if not mine:
            continue
        note, detail = "", None
        if dept == "room":
            note = _n(len(nights), "night") + (f", {_n(len(shorts), 'short stay')}" if shorts else "")
            kinds = _group(nights, lambda n: (p.units().get(n["res"].get("unit_id")) or {}).get("type") or "Room")
            detail = _table("Rooms by type", ["Room type", "Nights", "Sales"],
                            [[k, f"{len(v):,}", K(_total(v))] for k, v in sorted(kinds.items(), key=lambda kv: -_total(kv[1]))]
                            + ([["Short stays", f"{len(shorts):,}", K(_total(shorts))]] if shorts else []))
        elif dept in ("restaurant", "bar", "shop", "games"):
            note = _n(sum(int(ln.get("quantity") or 0) for o in orders for ln in o["lines"]
                          if dept_of(ln.get("outlet")) == dept), "item")
            detail = _items(p, dept, orders)
        else:
            detail = _table(DEPT[dept], ["From", "What", "Amount"], [[x["who"], x["what"], K(x["kobo"])] for x in mine])
        dept_rows.append(_row(DEPT[dept], K(_total(mine)), _change(_total(mine), _total(old.get(dept, []))), note, detail, ident=dept))

    staff_rows = []
    for who, mine in sorted(_group(earned, lambda x: str(x.get("staff") or "")).items(), key=lambda kv: -_total(kv[1])):
        name = names.get(who) or ("Online or system" if not who else "Staff")
        sold = _group(mine, lambda x: x["dept"])
        staff_rows.append(_row(name, K(_total(mine)), f"{len({x['key'] for x in mine}):,}", ident=who or "none",
                               detail=_table(name, ["Department", "Amount"], [[DEPT[k], K(_total(v))] for k, v in sold.items()])))

    times = {"Morning": [], "Afternoon": [], "Evening and night": []}
    for o in orders:
        amount = sum(x for k, x in _split(o).items() if not department or k == department)
        t = parse_time(o.get("settled_at"))
        if amount and t:
            band = "Morning" if 6 <= t.hour < 12 else "Afternoon" if 12 <= t.hour < 18 else "Evening and night"
            times[band].append({"kobo": amount})
    hours = {"Morning": "6am to 12 noon", "Afternoon": "12 noon to 6pm", "Evening and night": "6pm to 6am"}
    time_rows = [_row(k, K(_total(v)), f"{len(v):,}", hours[k]) for k, v in times.items()]

    total, prev = _total(earned), sum(_total(v) for v in old.values())
    cuts = [c for c in p.discounts() if keep({**c, "point": None, "staff": staff or None}) and not point]
    comps = [c for c in p.comps() if keep(c)]
    bookings = len({x["key"] for x in earned if x["key"].startswith("res:")})
    count = len(orders if department in ("", "restaurant", "bar", "shop", "games") else []) + (bookings if department in ("", "room") else 0)
    cards = [_card("Sales", K(total), "VAT and service charge included", "departments"),
             _card("Orders and bookings", f"{count:,}", f"average {_naira(round(total / count / 100) * 100)}" if count else "", "staff"),
             _card("Discounts", K(_total(cuts)), f"{_total(cuts) * 100 / (total + _total(cuts)):.1f}% of sales" if total + _total(cuts) else "", "free"),
             _card("Complimentary", K(_total(comps, "value")), "not counted in sales", "free")]
    sections = [
        _section("departments", "By department", K(total), ["Than last week" if length == 7 else "Than before", "Sales"], dept_rows, _change(total, prev), empty="No sales in these dates."),
        _section("staff", "By staff", K(total), ["Orders and stays", "Sales"], staff_rows, empty="No sales in these dates."),
        _section("time", "Restaurant and bar by time of day", K(sum(_total(v) for v in times.values())), ["Orders", "Sales"],
                 time_rows if any(times.values()) else [], empty="No restaurant or bar sales in these dates."),
        _reduced(p, keep, False),
    ]
    people = sorted(({"id": str(i), "name": n or "Staff"} for i, n in names.items()), key=lambda x: x["name"].lower())
    return {"report": "sales", "title": f"Sales, {_range_text(p.first, p.last)}", "business": _business(db, org_id),
            "small": f"{branch.get('name')} (invoices have no branch, so they show under All branches only)" if branch else "",
            "from": p.first.isoformat(), "to": p.last.isoformat(), "today": p.today().isoformat(), "cards": cards, "sections": sections,
            "options": {"departments": [{"id": k, "name": v} for k, v in DEPT.items()], "points": _points(db, org_id), "staff": people,
                        "properties": [{"id": str(x["id"]), "name": x.get("name")} for x in props] if len(props) > 1 else []}}


def _split(o: dict) -> dict:
    from app.services.report_data import split_order
    return split_order(o)


# ---------------------------------------------------------------- Money

def money(db, org_ctx: dict, first: Any = None, last: Any = None, department: str = "", method: str = "") -> dict:
    need_reports(org_ctx)
    org_id = org_ctx["org_id"]
    p = period(db, org_id, first, last)
    receipts, refunds = _received(p)
    got = [x for x in receipts + refunds if (not department or x["dept"] == department or (department == "extras" and x["dept"] == "room"))
           and (not method or x["method"] == method)]
    earned = [x for x in p.earned() if not department or x["dept"] == department]
    got_by, earn_by = _group(got, lambda x: x["day"]), _group(earned, lambda x: x["day"])

    day_rows = []
    for d in reversed(p.days):
        a, b = got_by.get(d, []), earn_by.get(d, [])
        parties: dict = {}
        for x in a:
            e = parties.setdefault(x["key"], {"who": x["who"], "got": 0, "earned": 0, "what": set()})
            e["got"] += x["kobo"]
        for x in b:
            e = parties.setdefault(x["key"], {"who": x["who"], "got": 0, "earned": 0, "what": set()})
            e["earned"] += x["kobo"]
            e["what"].add(x["what"] or "")
        differ = sorted((e for e in parties.values() if e["got"] != e["earned"]), key=lambda e: -abs(e["got"] - e["earned"]))
        table = _table("Why the two differ", ["Who", "What happened", "Received", "Earned"],
                       [[e["who"], "Paid for an earlier or later day" if e["got"] and not e["earned"] else
                         "Used, not paid today" if e["earned"] and not e["got"] else
                         "Paid more than today's charge" if e["got"] > e["earned"] else "Part paid today",
                         K(e["got"]), K(e["earned"])] for e in differ])
        day_rows.append(_row(_day_text(d, True), K(_total(b)), K(_total(a)), detail=table, ident=d))

    till_rows, till_total = [], 0
    out_by = _group([x for x in p.paid_out(True) if x["from"] == "till_cash"], lambda x: x["day"])
    for d in reversed(p.days):
        close = {ln["method"]: ln for ln in dayclose.compute(db, org_id, date.fromisoformat(d), "")["lines"]}.get("cash")
        if not close:
            continue
        expected, spent, moved = (round(close[k] * 100) for k in ("expected", "paid_out", "moved"))
        till_total += expected
        till_rows.append(_row(_day_text(d, True), K(expected), K(spent), f"received {_naira(round(close['received'] * 100))}",
                              _table("Out of the till", ["What", "Recorded by", "Amount"],
                                     [[x["what"], x["by"] or "", K(x["kobo"])] for x in out_by.get(d, [])],
                                     [["Cash received", K(round(close["received"] * 100))], ["Handed back", K(round(close["refunded"] * 100))],
                                      ["Paid out", K(spent)], ["Moved (bank, petty cash, advances)", K(moved)]]), ident=d))

    held, owing, bills = p.held(), p.owing(), p.bills_owed()
    if department:
        owing = [x for x in owing if x["dept"] == department]
    total_got, total_earned = _total(got), _total(earned)
    cards = [_card("Money received", K(total_got), "on the day it was paid", "days"),
             _card("Income earned", K(total_earned), "on the day of the stay or sale", "days"),
             _card("Held for nights ahead", K(_total(held)), "paid, not yet used · now", "held"),
             _card("Guests owe", K(_total(owing)), "used, not yet paid · now", "owed", "owed")]
    sections = [
        _section("days", "Day by day", K(total_earned), ["Money received", "Income earned"], day_rows, K(total_got)),
        _section("till", "Cash from the till", K(till_total), ["Paid out of till", "To hand over"], till_rows, empty="No cash in these dates."),
        _section("held", "Held for nights ahead", K(_total(held)), ["Staying", "Amount"],
                 [_row(x["who"], K(x["kobo"]), f"{_short(x['when'])} to {_short(x['until'])}", x["where"], ident=f"{i}") for i, x in enumerate(held)],
                 empty="No money is held for later nights."),
        _section("owed", "Guests owe you", K(_total(owing)), ["Where", "Amount"], _owed_rows(owing), tone="owed", empty="Nobody owes anything."),
        _section("bills", "Bills you owe suppliers", K(_total(bills)), ["Due", "Amount"],
                 [_row(x["what"], K(x["kobo"]), _short(x["due"]) if x["due"] else "—", tone="owed", ident=f"{i}") for i, x in enumerate(bills)],
                 tone="owed", empty="No supplier bills to pay."),
    ]
    return {"report": "money", "title": f"Money, {_range_text(p.first, p.last)}", "business": _business(db, org_id), "small": "",
            "from": p.first.isoformat(), "to": p.last.isoformat(), "today": p.today().isoformat(), "cards": cards, "sections": sections,
            "options": {"departments": [{"id": k, "name": v} for k, v in DEPT.items() if k not in ("extras", "services")],
                        "methods": [{"id": k, "name": v} for k, v in METHOD.items()]}}


# ---------------------------------------------------------------- Spending (ACCOUNTS-3)

def guest_balances(db, org_ctx: dict, first: Any = None, last: Any = None, property_id: str = "") -> dict:
    """REPORTS-5 (ROOM-REQ-1 follow-up): the money guests paid in ahead (spending money), what they have used, what is still held and what is to
    return. It is not hotel income until a guest uses it. Same figures as the desk's Top-ups tab, laid out like the other Accounts reports."""
    from app.services import hospitality_topup_panel_service as panel
    need_reports(org_ctx)
    org_id = org_ctx["org_id"]
    p = period(db, org_id, first, last)
    props = hosp.list_properties(db, org_id)
    if not props:
        raise inv.InvoiceError("NOT_FOUND", "Set up a hotel property first.", 404, None)
    prop = next((x for x in props if str(x["id"]) == str(property_id)), props[0])
    b = panel.report_block(db, org_id, prop["id"], p.first, p.last)
    held_rows = [_row(f"{x.get('guest_name') or 'Guest'}{' · Room ' + str(x['unit_number']) if x.get('unit_number') else ''}", K(x["held_kobo"]), K(x["added_kobo"]),
                      note=f"used {_naira(x['spent_kobo'])}", ident=str(x["reservation_id"])) for x in b["held"]]
    if b["held_more"]:
        held_rows.append(_row(f"and {_n(b['held_more'], 'more guest')}", "", "", ident="more"))
    day_rows = [_row(_day_text(x["date"]), K(x["transfer_kobo"]), K(x["card_kobo"]), note=_n(x["count"], "top-up"), ident=x["date"]) for x in b["by_day"] if x["count"] > 0]
    acct_rows = [_row(a["label"], K(a["kobo"]), str(a["count"]), ident=a["label"]) for a in b["by_account"]]
    due = b["to_return_kobo"]
    ret_rows = [_row("Returned in these dates", K(b["returned_kobo"]), "", ident="returned"),
                _row("Still to return to guests", K(due), "", note="after a cancellation, or unspent on a stay that has ended", tone="owed" if due else "", ident="due"),
                _row("Transfers marked not received", K(b["not_received_kobo"]), "", note="not counted as money in", ident="nr")]
    cards = [_card("Received", K(b["in_kobo"]), _n(b["count"], "top-up"), "by-day"),
             _card("Used on services", K(b["held_spent_kobo"]), "by guests in the hotel now", "held"),
             _card("Held for guests now", K(b["held_kobo"]), _n(b["held_people"], "guest") + " in the hotel", "held"),
             _card("To return", K(due), "cancelled stays, unspent", "returned", "owed" if due else "")]
    sections = [
        _section("by-day", "Money in by day", K(b["in_transfer_kobo"]), ["Card", "Bank transfer"], day_rows, K(b["in_card_kobo"]), empty="No guest balances came in during these dates."),
        _section("paid-into", "Paid into", K(b["in_kobo"]), ["Top-ups", "Amount"], acct_rows, str(b["count"]), empty="Nothing was paid in during these dates."),
        _section("held", "Held for guests in the hotel", K(b["held_kobo"]), ["Added", "Still held"], held_rows, empty="No guest in the hotel is holding a balance."),
        _section("returned", "Returned and still to return", K(due), ["Returned", "Still to return"], ret_rows, K(b["returned_kobo"]), "owed" if due else ""),
    ]
    return {"report": "guest-balances", "title": f"Guest balances, {_range_text(p.first, p.last)}", "business": _business(db, org_id), "small": prop.get("name") or "",
            "note": "Guest balances are not hotel income. They become income only when a guest uses them for a service, so the Sales and Money tabs do not include them until then.",
            "from": p.first.isoformat(), "to": p.last.isoformat(), "today": p.today().isoformat(), "cards": cards, "sections": sections,
            "options": {"properties": [{"id": str(x["id"]), "name": x.get("name") or "Property"} for x in props]}}


def _change_text(now: int, before: int) -> str:
    d = now - before
    return "₦0" if d == 0 else f"{'+' if d > 0 else '−'}{_naira(abs(d))}"


def spending(db, org_ctx: dict, first: Any = None, last: Any = None, department: str = "", paid_from: str = "") -> dict:
    """Where the money went: approved expenses plus bill payments, by the day paid. Stock purchases are left out (they cost money when the
    stock is used or sold). Waiting expenses are listed apart and not counted."""
    need_reports(org_ctx)
    org_id = org_ctx["org_id"]
    p = period(db, org_id, first, last)

    def keep(x: dict) -> bool:
        return not x["stock"] and (not department or x["dept"] == department) and (not paid_from or x["from"] == paid_from)

    rows = [x for x in p.paid_out() if keep(x)]
    length = (p.last - p.first).days + 1
    before_last = p.first - timedelta(days=1)
    earlier = Period(db, org_id, before_last - timedelta(days=length - 1), before_last)
    before = [x for x in earlier.paid_out() if keep(x)]
    waiting = [x for x in p.waiting_expenses() if not department or x["dept"] == department]
    total, bills = _total(rows), [x for x in rows if x["bill"]]
    month = before_last.strftime("%B") if length >= 28 or p.first.day == 1 else ""
    against = f"Against {month}" if month else "Against earlier"

    def table_of(items: list, title: str) -> Optional[dict]:
        return _table(title, ["Paid to", "What it was", "Day", "Amount"],
                      [[x["to"] or x["what"], "Supplier bill" if x["bill"] else x["what"], _short(x["day"]), K(x["kobo"])] for x in items])

    cats = _group(rows, lambda x: x["category"])
    was = _group(before, lambda x: x["category"])
    cat_rows = []
    for name, items in sorted(cats.items(), key=lambda kv: -_total(kv[1])):
        depts = sorted({x["dept"] for x in items})
        cat_rows.append(_row(name, K(_total(items)), _change_text(_total(items), _total(was.get(name, []))), note=", ".join(depts),
                             detail=table_of(items, name), ident=f"c:{name}"))
    deps = _group(rows, lambda x: x["dept"])
    dep_rows = [_row(name, K(_total(items)), f"{round(100 * _total(items) / total) if total else 0}%", detail=table_of(items, name), ident=f"d:{name}")
                for name, items in sorted(deps.items(), key=lambda kv: -_total(kv[1]))]
    who = _group(rows, lambda x: (x["what"] if x["bill"] else (x["to"] or x["what"])))
    who_rows = [_row(name, K(_total(items)), f"{len(items)}", note="supplier bill" if all(i["bill"] for i in items) else "",
                     detail=table_of(items, name), ident=f"w:{name}")
                for name, items in sorted(who.items(), key=lambda kv: -_total(kv[1]))[:50]]
    wait_rows = [_row(x["what"], K(x["kobo"]), x["by"] or "—", note=x["dept"], ident=f"x:{i}") for i, x in enumerate(waiting)]

    top = max(cats.items(), key=lambda kv: _total(kv[1]), default=None)
    cards = [_card("Paid out", K(total), "expenses and bill payments", "category"),
             _card("Of this, supplier bills", K(_total(bills)), _n(len(bills), "payment"), "who"),
             _card("Waiting approval", K(_total(waiting)), _n(len(waiting), "expense") + " · not counted", "waiting"),
             _card("Biggest category", K(_total(top[1])) if top else K(0),
                   f"{top[0]}, {round(100 * _total(top[1]) / total)}%" if top and total else "nothing yet", "category")]
    sections = [
        _section("category", "By category", K(total), [against, "Paid"], cat_rows, _change_text(total, _total(before)), empty="Nothing paid out in these dates."),
        _section("department", "By department", K(total), ["Share", "Paid"], dep_rows, empty="Nothing paid out in these dates."),
        _section("who", "Paid to", K(total), ["Payments", "Paid"], who_rows, empty="Nothing paid out in these dates."),
        _section("waiting", "Waiting approval, not counted", K(_total(waiting)), ["Recorded by", "Amount"], wait_rows, empty="Nothing is waiting for approval."),
    ]
    from app.services import expense_service as expenses
    depts = sorted({c["department"] for c in expenses.list_categories(db, org_id)})
    return {"report": "spending", "title": f"Spending, {_range_text(p.first, p.last)}", "business": _business(db, org_id), "small": "",
            "from": p.first.isoformat(), "to": p.last.isoformat(), "today": p.today().isoformat(), "cards": cards, "sections": sections,
            "options": {"departments": [{"id": d, "name": d} for d in depts], "methods": [{"id": k, "name": v} for k, v in PAID_FROM.items()]}}

