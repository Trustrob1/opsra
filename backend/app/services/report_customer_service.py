"""
backend/app/services/report_customer_service.py
REPORTS-4a - customers: who they are, what they spent, who owes, and one customer's history. Same sheet shape as the other reports.

A customer is recognised by phone number, or by name when there is no number. Counted: stays (checked in or out), invoices,
and restaurant or bar orders paid directly in the same name. Walk-ins with no name are not customers.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any, Optional

from app.services import folio_service as folio
from app.services import invoice_service as inv
from app.services.report_data import DEPT, METHOD, STAYED, Period, kobo
from app.services.report_sheet_service import (K, _business, _card, _n, _naira, _row, _section, _short, _table, _total, need_reports, period)

PAGE = 25
SORTS = {"spent": "Most spent", "visits": "Most visits", "recent": "Last visit", "name": "Name"}


def _spend_title(p) -> str:
    """GAMES-1: only a business that sells games sees them named."""
    return "Food, drinks and games" if p.q("menu_items").eq("outlet", "games").limit(1).execute().data else "Food and drink"


def key_of(name: Any, phone: Any) -> Optional[str]:
    digits = re.sub(r"\D", "", str(phone or ""))
    if len(digits) >= 7:
        return "p" + digits[-10:]
    clean = " ".join(str(name or "").lower().split())
    return "n" + clean if clean else None


def _load(db, org_id: str, since: Optional[str]) -> dict:
    """{key: customer} with their stays, invoices and direct orders."""
    p = period(db, org_id, None, None)
    p.start = f"{since or '2000-01-01'}T00:00:00+01:00"

    def build():
        q = p.q("reservations").in_("status", list(STAYED))
        if since:
            q = q.gte("check_out", since)
        return q.order("id")
    stays = p.all(build)
    figures = folio.views(db, org_id, stays)
    people: dict = {}
    by_name: dict = {}

    def person(name, phone):
        key = key_of(name, phone)
        if key and key.startswith("n") and key[1:] in by_name:
            key = by_name[key[1:]]
        if not key:
            return None
        c = people.setdefault(key, {"key": key, "name": name or "Guest", "phone": phone or "", "stays": [], "invoices": [], "orders": [],
                                    "nights": 0, "spent": 0, "rooms": 0, "food": 0, "owes": 0, "first": "9999", "last": "", "comp": 0})
        c["phone"] = c["phone"] or phone or ""
        if name:
            by_name.setdefault(" ".join(str(name).lower().split()), key)
        return c

    res_owner: dict = {}
    for r in sorted(stays, key=lambda r: str(r.get("check_in"))):
        c = person(r.get("guest_name"), r.get("guest_phone"))
        f = figures.get(str(r["id"]))
        if not c or not f:
            continue
        c["name"] = r.get("guest_name") or c["name"]
        c["stays"].append((r, f))
        c["nights"] += int(r.get("nights") or 0)
        c["spent"] += f["charges_kobo"]
        c["owes"] += max(0, f["balance_kobo"])
        c["comp"] += sum(int(e["amount_kobo"]) for e in f["entries"] if e.get("is_comp") and not e.get("voided_at"))
        c["first"], c["last"] = min(c["first"], str(r.get("check_in"))[:10]), max(c["last"], str(r.get("check_in"))[:10])
        res_owner[r["id"]] = c

    invoices = p.all(lambda: p.q("invoices").eq("doc_type", "invoice").in_("status", ["issued", "part_paid", "paid"])
                     .gte("issue_date", since or "2000-01-01").order("id"))
    for i in invoices:
        c = person(i.get("customer_name"), i.get("customer_phone"))
        if not c:
            continue
        c["invoices"].append(i)
        c["spent"] += kobo(i.get("total"))
        c["owes"] += max(0, kobo(i.get("total")) - kobo(i.get("amount_paid"))) if i.get("status") != "paid" else 0
        d = str(i.get("issue_date"))[:10]
        c["first"], c["last"] = min(c["first"], d), max(c["last"], d)

    orders = p.all(lambda: p.q("pos_orders").in_("status", ["paid", "charged"]).gte("settled_at", p.start).order("id"))
    for o in orders:
        c = res_owner.get(o.get("reservation_id")) if o.get("status") == "charged" else None
        if c is None and o.get("status") == "paid" and o.get("guest_name"):
            name = " ".join(str(o["guest_name"]).lower().split())
            c = people.get(by_name.get(name) or "n" + name) or person(o["guest_name"], None)
            if c:
                c["spent"] += int(o.get("total_kobo") or 0)
                d = p.day_of(o.get("settled_at"))
                c["first"], c["last"] = min(c["first"], d), max(c["last"], d)
        if c:
            c["orders"].append(o)
            c["food"] += int(o.get("total_kobo") or 0)
    for c in people.values():
        c["visits"] = len(c["stays"]) + len(c["invoices"]) + (0 if c["stays"] or c["invoices"] else len(c["orders"]))
        c["rooms"] = max(0, c["spent"] - c["food"])
    return {"p": p, "people": people}


def _history(c: dict, p: Period) -> list:
    out = [(str(r.get("check_in"))[:10], f"{p.room_of(r)} · {'short stay' if r.get('kind') == 'hours' else _n(int(r.get('nights') or 0), 'night')}", f["charges_kobo"]) for r, f in c["stays"]]
    out += [(str(i.get("issue_date"))[:10], f"Invoice {i.get('number') or ''}".strip(), kobo(i.get("total"))) for i in c["invoices"]]
    out += [(p.day_of(o.get("settled_at")), f"Order #{o.get('number')}", int(o.get("total_kobo") or 0)) for o in c["orders"] if o.get("status") == "paid"]
    return sorted(out, reverse=True)


def _summary(c: dict, p: Period) -> dict:
    stats = [["Spent in all", K(c["spent"])], ["Visits", f"{c['visits']:,} · {_n(c['nights'], 'night')}"], ["Owes now", K(c["owes"])]]
    table = _table("Latest", ["Date", "What", "Amount"], [[_short(d), what, K(v)] for d, what, v in _history(c, p)[:3]], stats)
    table["customer"] = c["key"]
    return table


def customers(db, org_ctx: dict, span: str = "year", q: str = "", sort: str = "spent", offset: int = 0, limit: int = PAGE) -> dict:
    need_reports(org_ctx)
    org_id = org_ctx["org_id"]
    today = date.today()
    since = None if span == "all" else f"{today.year}-01-01"
    data = _load(db, org_id, since)
    p, people = data["p"], list(data["people"].values())
    owing = sorted((c for c in people if c["owes"] > 0), key=lambda c: -c["owes"])
    returning = [c for c in people if c["visits"] > 1]
    comped = [c for c in people if c["comp"] > 0]
    needle = " ".join((q or "").lower().split())
    digits = re.sub(r"\D", "", needle)

    def hit(c):
        return not needle or needle in c["name"].lower() or (len(digits) >= 3 and digits in re.sub(r"\D", "", c["phone"]))

    order = {"spent": lambda c: (-c["spent"], c["name"].lower()), "visits": lambda c: (-c["visits"], c["name"].lower()),
             "recent": lambda c: c["name"].lower(), "name": lambda c: c["name"].lower()}[sort if sort in SORTS else "spent"]
    found = sorted((c for c in people if hit(c)), key=order)
    if sort == "recent":
        found.sort(key=lambda c: c["last"], reverse=True)
    offset, limit = max(0, offset), max(1, min(limit, 2000))
    page = found[offset:offset + limit]
    owe_rows = [_row(c["name"], K(c["owes"]), _short(c["last"]), c["phone"], _summary(c, p), "owed", c["key"]) for c in owing if hit(c)]
    all_rows = [_row(c["name"], K(c["spent"]), f"{c['visits']:,}", c["phone"], _summary(c, p), ident=c["key"]) for c in page]
    everyone = _section("all", "All customers", f"{len(found):,}", ["Visits", "Spent"], all_rows, empty="No customer matches." if needle else "No customers yet.")
    everyone["page"] = {"total": len(found), "offset": offset, "limit": limit}
    cards = [_card("All customers", f"{len(people):,}", "since January" if since else "all time", "all"),
             _card("Returning", f"{len(returning):,}", "came more than once", "all"),
             _card("Customers who owe", K(sum(c["owes"] for c in owing)), _n(len(owing), "customer"), "owing", "owed"),
             _card("Given complimentary", f"{len(comped):,}", f"{_naira(sum(c['comp'] for c in comped))} in room nights", "all")]
    sections = [_section("owing", "Owe you money", K(sum(c["owes"] for c in owing)), ["Last visit", "Owes"], owe_rows, tone="owed", empty="No customer owes you."),
                everyone]
    return {"report": "customers", "title": f"Customers, {'all time' if span == 'all' else today.year}", "business": _business(db, org_id), "small": "",
            "from": since, "to": today.isoformat(), "today": today.isoformat(), "cards": cards, "sections": sections,
            "options": {"sorts": [{"id": k, "name": v} for k, v in SORTS.items()]}}


def one_customer(db, org_ctx: dict, key: str) -> dict:
    need_reports(org_ctx)
    org_id = org_ctx["org_id"]
    data = _load(db, org_id, None)
    p, c = data["p"], data["people"].get(key)
    if not c:
        raise inv.InvoiceError("NOT_FOUND", "That customer wasn't found.", 404, None)

    stay_rows = []
    for r, f in sorted(c["stays"], key=lambda x: str(x[0].get("check_in")), reverse=True):
        lines = [[_short(str(n.get("date"))), "Room night", K(int(n.get("rate_kobo") or 0))] for n in r.get("nightly_rates") or []]
        for e in f["entries"]:
            if e.get("voided_at") or e.get("kind") == "refund":
                continue
            lines.append([_short(p.day_of(e.get("created_at"))), e.get("description"), K(int(e["amount_kobo"]) * (-1 if e["kind"] == "discount" else 1))])
        if f.get("opening_paid_kobo"):                          # HOTEL-OPENING-1
            lines.append([_short(str((r.get("opening") or {}).get("from"))), "Paid before Opsra", K(-f["opening_paid_kobo"])])
        for x in f["payments"]:
            if not x.get("voided_at"):
                lines.append([_short(p.day_of(x.get("paid_at"))), f"Paid by {METHOD.get(x.get('method'), 'other').lower()}", K(-kobo(x.get("amount")))])
        stats = [["Still to pay", K(max(0, f["balance_kobo"]))]]
        stay_rows.append(_row(p.room_of(r), K(f["charges_kobo"]), f"{int(r.get('nights') or 0)}", f"{_short(str(r.get('check_in')))} to {_short(str(r.get('check_out')))}",
                              _table("Bill", ["Date", "What", "Amount"], lines, stats), ident=r["id"]))

    lines_by: dict = {}
    for ln in p.by_ids("pos_order_lines", "order_id", [o["id"] for o in c["orders"]]):
        if ln.get("status") != "void":
            lines_by.setdefault(ln["order_id"], []).append(ln)
    food_rows, favourite = [], {}
    for o in sorted(c["orders"], key=lambda o: str(o.get("settled_at")), reverse=True):
        mine = lines_by.get(o["id"], [])
        for ln in mine:
            favourite[ln.get("name")] = favourite.get(ln.get("name"), 0) + int(ln.get("quantity") or 0)
        what = ", ".join(f"{ln['quantity']} {ln['name']}" for ln in mine[:3]) + ("…" if len(mine) > 3 else "")
        where = o.get("table_name") or (f"Room {o['room_number']}" if o.get("room_number") else "Restaurant")
        food_rows.append(_row(what or f"Order #{o.get('number')}", K(int(o.get("total_kobo") or 0)), where, _short(p.day_of(o.get("settled_at"))),
                              _table("Order", ["Item", "Quantity", "Price"], [[ln["name"], str(ln["quantity"]),
                                     "complimentary" if ln.get("comp") else K(int(ln["price_kobo"]) * int(ln["quantity"]))] for ln in mine]), ident=o["id"]))

    paid = [x for _, f in c["stays"] for x in f["payments"] if not x.get("voided_at")]
    for column, ids in (("pos_order_id", [o["id"] for o in c["orders"] if o.get("status") == "paid"]), ("invoice_id", [i["id"] for i in c["invoices"]])):
        paid += [x for x in p.by_ids("receipts", column, ids) if not x.get("voided_at")]
    paid = sorted({x.get("id"): x for x in paid}.values(), key=lambda x: str(x.get("paid_at")), reverse=True)
    pay_rows = [_row(_short(p.day_of(x.get("paid_at"))), K(kobo(x.get("amount"))), METHOD.get(x.get("method"), "Other"), x.get("number") or "", ident=str(x.get("id")))
                for x in paid]
    invoice_rows = [_row(f"Invoice {i.get('number') or ''}".strip(), K(kobo(i.get("total"))), _short(str(i.get("issue_date"))), ident=i["id"]) for i in c["invoices"]]

    habits = []
    if favourite:
        top = max(favourite.items(), key=lambda kv: kv[1])
        habits.append(_row("Usually orders", top[0], "once" if top[1] == 1 else f"{top[1]} times"))
    kinds: dict = {}
    for r, _ in c["stays"]:
        k = (p.units().get(r.get("unit_id")) or {}).get("type") or "Room"
        kinds[k] = kinds.get(k, 0) + 1
    if kinds:
        habits.append(_row("Usual room", max(kinds.items(), key=lambda kv: kv[1])[0], f"{round(c['nights'] / len(c['stays']), 1):g} nights a visit"))
    ways: dict = {}
    for x in paid:
        ways[x.get("method")] = ways.get(x.get("method"), 0) + 1
    if ways:
        habits.append(_row("Usually pays by", METHOD.get(max(ways.items(), key=lambda kv: kv[1])[0], "Other")))

    cards = [_card("Spent in all", K(c["spent"]), f"since {_short(c['first'])} {c['first'][:4]}" if c["last"] else "", "stays"),
             _card("Visits", f"{c['visits']:,}", _n(c["nights"], "night"), "stays"),
             _card("Owes now", K(c["owes"]), "", "stays", "owed" if c["owes"] else ""),
             _card("Given free", K(c["comp"]), "room nights", "stays")]
    sections = [_section("stays", "Stays", K(sum(f["charges_kobo"] for _, f in c["stays"])), ["Nights", "Amount"], stay_rows, empty="No stays.")]
    if c["invoices"]:
        sections.append(_section("invoices", "Invoices", K(_total([{"kobo": kobo(i.get("total"))} for i in c["invoices"]])), ["Date", "Amount"], invoice_rows))
    sections += [_section("food", _spend_title(p), K(c["food"]), ["Where", "Amount"], food_rows, empty="No food or drink recorded."),
                 _section("payments", "Payments", K(_total([{"kobo": kobo(x.get("amount"))} for x in paid])), ["Paid by", "Amount"], pay_rows, empty="No payments recorded."),
                 _section("habits", "Habits", "", ["", ""], habits, empty="Not enough yet.")]
    return {"report": "customer", "title": c["name"], "business": _business(db, org_id), "small": c["phone"], "from": None, "to": None,
            "today": date.today().isoformat(), "cards": cards, "sections": sections}
