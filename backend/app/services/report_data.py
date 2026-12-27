"""
backend/app/services/report_data.py
REPORTS-4a - the money facts of a period, read once and shared by the four reports (report_sheet_service, report_customer_service).

A business day runs from `day_ends_hour` to the same hour the next morning (0 = midnight), Lagos time.
All money here is in kobo (whole numbers).

  money received   receipts paid that day, less money handed back.
  income earned    each night of a guest who stayed (less that night's complimentary and its share of the booking's discounts),
                   restaurant and bar orders closed that day, extras added to a bill that day, and invoices issued that day.
                   A paid deposit for a later night is money received now and income earned on the night.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Optional

from app.services import day_close_service as dayclose
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_report_service as hsr
from app.services import hospitality_stock_service as hs
from app.services import invoice_service as inv
from app.services import order_pages_service as pages
from app.services import orders_service as orders

logger = logging.getLogger(__name__)
MAX_DAYS = 92
STAYED = ("checked_in", "checked_out")
DEPT = {"room": "Rooms", "restaurant": "Restaurant", "bar": "Bar", "shop": "Shop", "games": "Games", "services": "Laundry and services", "extras": "Extras", "other": "Other sales"}
METHOD = {"cash": "Cash", "bank_transfer": "Bank transfer", "pos": "Card / POS", "ussd": "USSD", "paystack": "Paystack", "other": "Other"}
PAID_FROM = {"till_cash": "Till cash", "petty_cash": "Petty cash", "bank_transfer": "Bank transfer", "card": "Card"}
CHUNK = 80


def kobo(naira: Any) -> int:
    return int((inv._money(naira) * 100).to_integral_value())


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def parse_time(v: Any) -> Optional[datetime]:
    try:
        t = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None
    return (t if t.tzinfo else t.replace(tzinfo=inv.LAGOS)).astimezone(inv.LAGOS)


def _parts(ids: list):
    ids = sorted({str(i) for i in ids if i})
    for i in range(0, len(ids), CHUNK):
        yield ids[i:i + CHUNK]


class Period:
    def __init__(self, db, org_id: str, start_day: date, end_day: date):
        self.db, self.org_id = db, org_id
        self.first, self.last = start_day, end_day
        self.hour = dayclose.day_ends_hour(db, org_id)
        self.start = (datetime(start_day.year, start_day.month, start_day.day, tzinfo=inv.LAGOS) + timedelta(hours=self.hour)).isoformat()
        self.end = (datetime(end_day.year, end_day.month, end_day.day, tzinfo=inv.LAGOS) + timedelta(days=1, hours=self.hour)).isoformat()
        self.days = [(start_day + timedelta(days=i)).isoformat() for i in range((end_day - start_day).days + 1)]
        self._cache: dict = {}

    def day_of(self, ts: Any) -> str:
        """The business day a moment belongs to."""
        t = parse_time(ts)
        return (t - timedelta(hours=self.hour)).date().isoformat() if t else ""

    def today(self) -> date:
        return (datetime.now(inv.LAGOS) - timedelta(hours=self.hour)).date()

    # ------------------------------------------------------------ plumbing
    def q(self, table: str, cols: str = "*"):
        return self.db.table(table).select(cols).eq("org_id", self.org_id)

    def all(self, build) -> list:
        return pages.fetch_all(build)

    def by_ids(self, table: str, column: str, ids: list, cols: str = "*") -> list:
        out: list = []
        for part in _parts(ids):
            out += self.all(lambda p=part: self.q(table, cols).in_(column, p).order("id"))
        return out

    def between(self, table: str, column: str, cols: str = "*", extra=None) -> list:
        """Rows whose time `column` falls inside the period."""
        def build():
            q = self.q(table, cols).gte(column, self.start).lt(column, self.end)
            return (extra(q) if extra else q).order("id")
        return self.all(build)

    def once(self, key: str, fn):
        if key not in self._cache:
            self._cache[key] = fn()
        return self._cache[key]

    def names(self, ids) -> dict:
        return inv.staff_names(self.db, self.org_id, list(ids))

    # ------------------------------------------------------------ hotel look-ups
    def units(self) -> dict:
        def read():
            types = {t["id"]: t.get("name") for t in self.all(lambda: self.q("unit_types", "id, name").order("id"))}
            return {u["id"]: {"number": u.get("number"), "type": types.get(u.get("unit_type_id")) or "Room"}
                    for u in self.all(lambda: self.q("units", "id, number, unit_type_id").order("id"))}
        return self.once("units", read)

    def charge_lines(self, property_id: Any) -> list:
        return self.once(f"charges:{property_id}", lambda: hosp.get_settings(self.db, self.org_id, property_id).get("charge_lines") or [])

    def reservations(self, ids) -> dict:
        return {r["id"]: r for r in self.by_ids("reservations", "id", list(ids))}

    def room_of(self, r: dict) -> str:
        u = self.units().get(r.get("unit_id")) or {}
        return f"Room {u['number']}" if u.get("number") else "Room not set"

    # ------------------------------------------------------------ shop goods
    def shop_dishes(self) -> set:
        """REPORT-SHOP-1: menu entries that only hand over shop goods. Their sales count as Shop, not Bar or Restaurant.
        Goes by the recipe as it stands now; nothing stored on an order changes."""
        def read():
            goods = {str(r["id"]) for r in hs._rows_all(self.db, self.org_id) + hs._rows_all(self.db, self.org_id, archived=True)
                     if hs.meta(r)["kind"] == "shop"}
            if not goods:
                return set()
            used: dict = {}
            for r in self.all(lambda: self.q("recipe_lines", "id, menu_item_id, product_id").order("id")):
                used.setdefault(str(r["menu_item_id"]), set()).add(str(r["product_id"]))
            return {dish for dish, products in used.items() if products <= goods}
        return self.once("shop_dishes", read)

    def as_shop(self, ln: dict) -> dict:
        """The order line as the reports count it (a copy when it is shop goods)."""
        return {**ln, "outlet": "shop"} if str(ln.get("menu_item_id")) in self.shop_dishes() else ln

    # ------------------------------------------------------------ money received
    def receipts(self) -> list:
        def read():
            rows = [r for r in self.between("receipts", "paid_at") if not r.get("voided_at")]
            res = self.reservations({r.get("reservation_id") for r in rows if r.get("reservation_id")})
            pos = {o["id"]: o for o in self.by_ids("pos_orders", "id", [r.get("pos_order_id") for r in rows if r.get("pos_order_id")])}
            names = self.names({r.get("recorded_by") for r in rows})
            by_order: dict = {}
            for ln in self.by_ids("pos_order_lines", "order_id", list(pos)):
                if ln.get("status") != "void":
                    by_order.setdefault(str(ln["order_id"]), []).append(self.as_shop(ln))
            mixed = {k: v for k, v in by_order.items() if any(ln.get("outlet") in ("shop", "games") for ln in v)}
            out = []
            for r in rows:
                stay, order = res.get(r.get("reservation_id")), pos.get(r.get("pos_order_id"))
                if stay:
                    who, dept, key = f"{stay.get('guest_name') or 'Guest'} · {self.room_of(stay)}", "room", f"res:{stay['id']}"
                elif order:
                    where = order.get("table_name") or order.get("guest_name") or "Walk-in"
                    who, dept, key = f"{where} · order #{order.get('number')}", dept_of(order.get("outlet")), f"pos:{order['id']}"
                else:
                    who, dept, key = r.get("customer_name") or "Sale", "other", f"inv:{r.get('invoice_id') or r['id']}"
                money = [(dept, kobo(r.get("amount")))]
                if order and not stay and str(order["id"]) in mixed:             # GAMES-1: one payment, shared by what it paid for
                    money = list(split_order({"lines": mixed[str(order["id"])], "total_kobo": kobo(r.get("amount"))}).items()) or money
                for part, amount in money:
                    out.append({"day": self.day_of(r.get("paid_at")), "at": parse_time(r.get("paid_at")), "who": who, "dept": part, "key": key,
                                "method": r.get("method") if r.get("method") in METHOD else "other", "kobo": amount,
                                "by": names.get(r.get("recorded_by")) or "Online"})
            return sorted(out, key=lambda x: str(x["at"]), reverse=True)
        return self.once("receipts", read)

    def refunds(self) -> list:
        def read():
            hotel = [e for e in self.between("folio_entries", "created_at", extra=lambda q: q.eq("kind", "refund")) if not e.get("voided_at")]
            res = self.reservations({e.get("reservation_id") for e in hotel})
            out = [{"day": self.day_of(e.get("created_at")), "at": parse_time(e.get("created_at")), "dept": "room",
                    "key": f"res:{e.get('reservation_id')}", "who": f"Money returned · {(res.get(e.get('reservation_id')) or {}).get('guest_name') or 'Guest'}",
                    "method": e.get("method") if e.get("method") in METHOD else "other", "kobo": _int(e.get("amount_kobo"))} for e in hotel]
            # ORDER-CORR-1: money handed back on an order whose day was already closed
            for c in self.between("order_corrections", "decided_at", extra=lambda q: q.eq("status", "approved").eq("closed_day", True)):
                words = c.get("summary") or {}
                for m in c.get("refunds") or []:
                    out.append({"day": self.day_of(c.get("decided_at")), "at": parse_time(c.get("decided_at")), "dept": dept_of(words.get("dept")),
                                "key": f"pos:{c.get('order_id')}", "who": f"Money returned · order #{words.get('order_number')}",
                                "method": m.get("method") if m.get("method") in METHOD else "other", "kobo": _int(m.get("kobo"))})
            for r in self.between("sale_returns", "decided_at", extra=lambda q: q.eq("status", "approved")):
                if r.get("refund_method") in dayclose.CASH_OUT:
                    out.append({"day": self.day_of(r.get("decided_at")), "at": parse_time(r.get("decided_at")), "dept": "other",
                                "key": f"inv:{r.get('invoice_id')}", "who": f"Money returned · {r.get('customer_name') or 'Customer'}",
                                "method": r["refund_method"], "kobo": kobo(r.get("amount"))})
            return out
        return self.once("refunds", read)

    # ------------------------------------------------------------ restaurant and bar
    def orders(self) -> list:
        """Orders closed in the period (paid or charged to a room), each with its lines."""
        def read():
            rows = self.between("pos_orders", "settled_at", extra=lambda q: q.in_("status", ["paid", "charged"]))
            lines: dict = {}
            for ln in self.by_ids("pos_order_lines", "order_id", [o["id"] for o in rows]):
                if ln.get("status") != "void":
                    lines.setdefault(ln["order_id"], []).append(self.as_shop(ln))
            return [{**o, "lines": lines.get(o["id"], []), "day": self.day_of(o.get("settled_at"))} for o in rows]
        return self.once("orders", read)

    # ------------------------------------------------------------ rooms: income earned, night by night
    def _stays(self) -> list:
        return self.once("stays", lambda: self.all(lambda: self.q("reservations").in_("status", list(STAYED))
                                                   .lte("check_in", self.last.isoformat()).gte("check_out", self.first.isoformat()).order("id")))

    def short_stays(self) -> list:
        """SHORT-STAY-1: one row per short stay that started in the period: what it earned after discounts. Not a night."""
        def read():
            mine = [r for r in self._stays() if r.get("kind") == "hours" and str(r.get("check_in"))[:10] in set(self.days)
                    and str(r.get("check_in"))[:10] <= self.today().isoformat()]
            off: dict = {}
            for e in self.by_ids("folio_entries", "reservation_id", [r["id"] for r in mine]):
                if not e.get("voided_at") and e.get("kind") == "discount":
                    off[e["reservation_id"]] = off.get(e["reservation_id"], 0) + _int(e.get("amount_kobo"))
            return [{"day": str(r["check_in"])[:10], "res": r, "kobo": max(0, _int(r.get("total_kobo")) - off.get(r["id"], 0))} for r in mine]
        return self.once("short_stays", read)

    def nights(self) -> list:
        """One row per guest night in the period: what it earned after complimentary and discounts."""
        def read():
            stays = self._stays()
            entries: dict = {}
            for e in self.by_ids("folio_entries", "reservation_id", [r["id"] for r in stays]):
                if not e.get("voided_at") and e.get("kind") == "discount":
                    entries.setdefault(e["reservation_id"], []).append(e)
            wanted, out, today = set(self.days), [], self.today().isoformat()
            for r in stays:
                mine = entries.get(r["id"], [])
                comps: dict = {}
                for e in mine:
                    if e.get("is_comp"):
                        d = str(e.get("comp_night"))[:10]
                        comps[d] = comps.get(d, 0) + _int(e.get("amount_kobo"))
                plain = sum(_int(e.get("amount_kobo")) for e in mine if not e.get("is_comp"))
                rates = r.get("nightly_rates") or []
                total = sum(_int(n.get("rate_kobo")) for n in rates)
                for n in folio.in_opsra(r):
                    d, rate = str(n.get("date"))[:10], _int(n.get("rate_kobo"))
                    if d not in wanted or d > today:
                        continue
                    share = int(Decimal(plain) * rate / total) if total else 0
                    out.append({"day": d, "res": r, "rate": rate, "kobo": max(0, rate - comps.get(d, 0) - share), "comp": comps.get(d, 0)})
            return out
        return self.once("nights", read)

    def extras(self) -> list:
        """Things added to a guest's bill that day, other than restaurant and bar orders (those are counted as orders)."""
        def read():
            rows = [e for e in self.between("folio_entries", "created_at", extra=lambda q: q.eq("kind", "extra")) if not e.get("voided_at")]
            from_orders = {o.get("folio_entry_id") for o in self.by_ids("pos_orders", "folio_entry_id", [e["id"] for e in rows], "id, folio_entry_id")}
            rows = [e for e in rows if e["id"] not in from_orders]
            res = self.reservations({e.get("reservation_id") for e in rows})
            # SERVICES-1: laundry and other hotel services get their own line, apart from other things added to a bill
            served = {q.get("folio_entry_id") for q in self.by_ids("hotel_guest_requests", "folio_entry_id", [e["id"] for e in rows], "id, folio_entry_id")}
            return [{"dept": "services" if e["id"] in served else "extras", "day": self.day_of(e.get("created_at")), "kobo": _int(e.get("amount_kobo")), "what": e.get("description"),
                     "res": res.get(e.get("reservation_id")) or {}, "by": e.get("created_by")} for e in rows
                    if (res.get(e.get("reservation_id")) or {}).get("status") != "cancelled"]
        return self.once("extras", read)

    def invoices(self) -> list:
        def read():
            return self.all(lambda: self.q("invoices").eq("doc_type", "invoice").in_("status", ["issued", "part_paid", "paid"])
                            .gte("issue_date", self.first.isoformat()).lte("issue_date", self.last.isoformat()).order("id"))
        return self.once("invoices", read)

    def earned(self) -> list:
        """Every piece of income of the period: {day, dept, kobo, key, who, what}."""
        def read():
            out = []
            for n in self.nights():
                r = n["res"]
                out.append({"day": n["day"], "dept": "room", "kobo": n["kobo"], "key": f"res:{r['id']}", "point": None, "staff": r.get("created_by"), "property": r.get("property_id"),
                            "who": f"{r.get('guest_name') or 'Guest'} · {self.room_of(r)}", "what": "Room night"})
            for n in self.short_stays():
                r = n["res"]
                out.append({"day": n["day"], "dept": "room", "kobo": n["kobo"], "key": f"res:{r['id']}", "point": None, "staff": r.get("created_by"), "property": r.get("property_id"),
                            "who": f"{r.get('guest_name') or 'Guest'} · {self.room_of(r)}", "what": "Short stay"})
            for e in self.extras():
                r = e["res"]
                out.append({"day": e["day"], "dept": e["dept"], "kobo": e["kobo"], "key": f"res:{r.get('id')}", "point": None, "staff": e.get("by"), "property": r.get("property_id"),
                            "who": f"{r.get('guest_name') or 'Guest'} · {self.room_of(r)}", "what": e["what"]})
            for o in self.orders():
                for dept, amount in split_order(o).items():
                    key = f"res:{o['reservation_id']}" if o.get("status") == "charged" and o.get("reservation_id") else f"pos:{o['id']}"
                    where = o.get("table_name") or (f"Room {o['room_number']}" if o.get("room_number") else o.get("guest_name") or "Walk-in")
                    out.append({"day": o["day"], "dept": dept, "kobo": amount, "key": key, "point": o.get("section_id"), "staff": o.get("opened_by"), "property": o.get("property_id"), "who": f"{where} · order #{o.get('number')}", "what": DEPT[dept]})
            for i in self.invoices():
                out.append({"day": str(i.get("issue_date"))[:10], "dept": "other", "kobo": kobo(i.get("total")), "key": f"inv:{i['id']}", "point": None, "staff": i.get("created_by"), "property": None,
                            "who": i.get("customer_name") or "Customer", "what": f"Invoice {i.get('number') or ''}".strip()})
            return out
        return self.once("earned", read)

    # ------------------------------------------------------------ money paid out
    def paid_out(self, include_waiting: bool = False) -> list:
        """ACCOUNTS-3: money paid out = approved expenses that were paid + bill payments that are not cancelled, on the day paid.
        Expenses still waiting for approval are left out (see waiting_expenses); the till view asks for them, because the cash has
        already left the drawer. Each row says which category and department it belongs to, and whether it paid for stock."""
        def read():
            first, last = self.first.isoformat(), self.last.isoformat()
            states = ["waiting", "approved"] if include_waiting else ["approved"]
            ex = self.all(lambda: self.q("expenses").in_("status", states).gte("paid_on", first).lte("paid_on", last).order("id"))
            ex = [e for e in ex if e.get("paid_from")]
            bills = [p for p in self.all(lambda: self.q("supplier_bill_payments").gte("paid_on", first).lte("paid_on", last).order("id"))
                     if not p.get("cancelled_at")]
            from app.services import supplier_bill_service as sbs
            what = sbs.labels(self.db, self.org_id, [p["bill_id"] for p in bills]) if bills else {}
            info = sbs._bills_by_id(self.db, self.org_id, [p["bill_id"] for p in bills]) if bills else {}
            names = self.names({e.get("recorded_by") for e in ex} | {p.get("paid_by") for p in bills})
            out = [{"day": str(e.get("paid_on"))[:10], "what": e.get("description") or "Expense", "to": e.get("paid_to"),
                    "from": e.get("paid_from"), "kobo": kobo(e.get("amount")), "by": names.get(e.get("recorded_by")),
                    "note": "Waiting for approval" if e.get("status") == "waiting" else (e.get("category_name") or ""),
                    "category": e.get("category_name") or "Other", "dept": e.get("department") or "Shared", "stock": False,
                    "bill": False, "region": e.get("region") or ""} for e in ex]
            for p in bills:
                b = info.get(p["bill_id"]) or {}
                out.append({"day": str(p.get("paid_on"))[:10], "what": what.get(p["bill_id"], "Supplier bill"), "to": None, "from": p.get("paid_from"),
                            "kobo": kobo(p.get("amount")), "by": names.get(p.get("paid_by")), "note": "Supplier bill",
                            "category": b.get("category_name") or ("Stock" if b.get("is_stock") else "Other"), "dept": b.get("department") or "Shared",
                            "stock": bool(b.get("is_stock")), "bill": True, "region": p.get("region") or ""})
            return sorted(out, key=lambda x: (x["day"], -x["kobo"]))
        return self.once("paid_out_w" if include_waiting else "paid_out", read)

    def waiting_expenses(self) -> list:
        """Expenses recorded in the period that still wait for approval. They are not money paid out yet."""
        def read():
            first, last = self.first.isoformat(), self.last.isoformat()
            ex = self.all(lambda: self.q("expenses").eq("status", "waiting").gte("spent_on", first).lte("spent_on", last).order("id"))
            names = self.names({e.get("recorded_by") for e in ex})
            return sorted([{"day": str(e.get("spent_on"))[:10], "what": e.get("description") or "Expense", "to": e.get("paid_to"),
                            "kobo": kobo(e.get("amount")), "by": names.get(e.get("recorded_by")), "category": e.get("category_name") or "Other",
                            "dept": e.get("department") or "Shared"} for e in ex], key=lambda x: (x["day"], -x["kobo"]))
        return self.once("waiting_expenses", read)

    # ------------------------------------------------------------ given free, wasted, reduced, cancelled
    def comps(self) -> list:
        def read():
            lines = [ln for ln in self.between("pos_order_lines", "comp_at", extra=lambda q: q.eq("comp", True)) if ln.get("status") != "void"]
            pos = {o["id"]: o for o in self.by_ids("pos_orders", "id", [ln["order_id"] for ln in lines])}
            nights = [e for e in self.between("folio_entries", "created_at", extra=lambda q: q.eq("is_comp", True)) if not e.get("voided_at")]
            res = self.reservations({e.get("reservation_id") for e in nights})
            names = self.names({e.get("created_by") for e in nights})
            out = []
            for ln in lines:
                o = pos.get(ln["order_id"]) or {}
                where = o.get("table_name") or (f"Room {o['room_number']}" if o.get("room_number") else o.get("guest_name") or "Walk-in")
                out.append({"day": self.day_of(ln.get("comp_at")), "what": f"{ln['quantity']} × {ln['name']}", "who": f"{where} · order #{o.get('number')}",
                            "value": _int(ln.get("price_kobo")) * _int(ln.get("quantity")), "cost": ln.get("comp_cost_kobo"),
                            "dept": dept_of(self.as_shop(ln).get("outlet")), "point": o.get("section_id"), "staff": o.get("opened_by"), "property": o.get("property_id")})
            for e in nights:
                r = res.get(e.get("reservation_id")) or {}
                out.append({"day": self.day_of(e.get("created_at")), "what": e.get("description"), "who": f"{r.get('guest_name') or 'Guest'} · {self.room_of(r)}",
                            "value": _int(e.get("amount_kobo")), "cost": 0, "dept": "room", "point": None, "staff": e.get("created_by"),
                            "property": r.get("property_id"), "by": names.get(e.get("created_by"))})
            return out
        return self.once("comps", read)

    def discounts(self) -> list:
        def read():
            rows = [e for e in self.between("folio_entries", "created_at", extra=lambda q: q.eq("kind", "discount"))
                    if not e.get("voided_at") and not e.get("is_comp")]
            res = self.reservations({e.get("reservation_id") for e in rows})
            out = [{"day": self.day_of(e.get("created_at")), "kobo": _int(e.get("amount_kobo")), "what": e.get("description"), "dept": "room",
                    "property": (res.get(e.get("reservation_id")) or {}).get("property_id"),
                    "who": (res.get(e.get("reservation_id")) or {}).get("guest_name") or "Guest"} for e in rows]
            out += [{"day": str(i.get("issue_date"))[:10], "kobo": kobo(i.get("discount")), "what": f"Invoice {i.get('number') or ''}".strip(),
                     "dept": "other", "who": i.get("customer_name") or "Customer"} for i in self.invoices() if inv._money(i.get("discount")) > 0]
            out += self._order_discounts()
            return out
        return self.once("discounts", read)

    def _order_discounts(self) -> list:
        """ORDER-DISC-1: discounts on food and drink orders settled in the period, with who gave them and why."""
        done = self.between("pos_orders", "settled_at", extra=lambda q: q.in_("status", ["paid", "charged"]))
        done = {o["id"]: o for o in done if o.get("discount_percent") or o.get("discount_amount_kobo")}
        if not done:
            return []
        by: dict = {}
        for ln in self.by_ids("pos_order_lines", "order_id", list(done)):
            if ln.get("status") != "void" and _int(ln.get("discount_kobo")):
                key = (ln["order_id"], dept_of(self.as_shop(ln).get("outlet")))
                by[key] = by.get(key, 0) + _int(ln.get("discount_kobo"))
        names = self.names({o.get("discount_approved_by") or o.get("discount_by") for o in done.values()})
        out = []
        for (order_id, dept), amount in by.items():
            o = done[order_id]
            giver = names.get(o.get("discount_approved_by") or o.get("discount_by"))
            where = o.get("table_name") or (f"Room {o['room_number']}" if o.get("room_number") else o.get("guest_name") or "Walk-in")
            out.append({"day": self.day_of(o.get("settled_at")), "kobo": amount, "dept": dept, "property": o.get("property_id"),
                        "what": f"{o.get('discount_reason') or 'Discount'}{f' (by {giver})' if giver else ''}",
                        "who": f"{where} · order #{o.get('number')}", "point": o.get("section_id"), "staff": o.get("opened_by")})
        return out

    def voids(self) -> list:
        def read():
            lines = self.between("pos_order_lines", "voided_at", extra=lambda q: q.eq("status", "void"))
            pos = {o["id"]: o for o in self.by_ids("pos_orders", "id", [ln["order_id"] for ln in lines])}
            names = self.names({ln.get("voided_by") for ln in lines})
            return [{"day": self.day_of(ln.get("voided_at")), "what": f"{ln['quantity']} × {ln['name']}",
                     "who": (pos.get(ln["order_id"]) or {}).get("table_name") or f"Order #{(pos.get(ln['order_id']) or {}).get('number')}",
                     "kobo": _int(ln.get("price_kobo")) * _int(ln.get("quantity")), "why": ln.get("void_reason") or "", "by": names.get(ln.get("voided_by")),
                     "dept": dept_of(self.as_shop(ln).get("outlet")), "point": (pos.get(ln["order_id"]) or {}).get("section_id"),
                     "property": (pos.get(ln["order_id"]) or {}).get("property_id"),
                     "staff": (pos.get(ln["order_id"]) or {}).get("opened_by")} for ln in lines]
        return self.once("voids", read)

    def waste(self) -> list:
        """Stock written off as wasted, damaged, expired, lost or stolen, at cost."""
        def read():
            moves = [m for m in self.between("stock_moves", "created_at", extra=lambda q: q.lt("d_on_hand", 0))
                     if hsr.bucket(m) in ("wasted", "lost")]
            items = {i["id"]: i for i in self.by_ids("stock_items", "id", [m.get("item_id") for m in moves], "id, product_id, cost_price")}
            prods = {p["id"]: p.get("title") or p.get("name") for p in self.by_ids("products", "id", [i.get("product_id") for i in items.values()])}
            out = []
            for m in moves:
                item = items.get(m.get("item_id")) or {}
                cost = m.get("unit_cost") if m.get("unit_cost") is not None else item.get("cost_price")
                units = -_int(m.get("d_on_hand"))
                out.append({"day": self.day_of(m.get("created_at")), "what": prods.get(item.get("product_id")) or "Stock item",
                            "units": units, "why": m.get("reason") or "",
                            "kobo": None if cost is None else int((Decimal(str(cost)) * units * 100).to_integral_value())})
            return out
        return self.once("waste", read)

    # ------------------------------------------------------------ owed and held (as they stand now)
    def _views(self, statuses: tuple, since: Optional[date] = None) -> list:
        def build():
            q = self.q("reservations").in_("status", list(statuses))
            if since:
                q = q.gte("check_out", since.isoformat())
            return q.order("id")
        rows = self.all(build)
        figures = folio.views(self.db, self.org_id, rows)
        return [(r, figures[str(r["id"])]) for r in rows if str(r["id"]) in figures]

    def owing(self) -> list:
        """Who owes money now: guests who stayed, open restaurant and bar bills, and unpaid invoices."""
        def read():
            out = []
            for r, f in self._views(STAYED, self.today() - timedelta(days=120)):
                if f["balance_kobo"] > 0:
                    out.append({"who": r.get("guest_name") or "Guest", "where": self.room_of(r), "kobo": f["balance_kobo"], "dept": "room",
                                "key": f"res:{r['id']}", "phone": r.get("guest_phone")})
            opened = self.all(lambda: self.q("pos_orders").eq("status", "open").order("id"))
            lines: dict = {}
            for ln in self.by_ids("pos_order_lines", "order_id", [o["id"] for o in opened]):
                lines.setdefault(ln["order_id"], []).append(ln)
            for o in opened:
                sent = [ln for ln in lines.get(o["id"], []) if ln.get("status") not in ("new", "void")]
                total = orders.totals(orders.apply_discount(sent, o), self.charge_lines(o.get("property_id")))["total_kobo"] if sent else 0
                if total > 0:
                    parts = split_order({"lines": sent, "total_kobo": total}) if any(ln.get("outlet") == "games" for ln in sent) else {dept_of(o.get("outlet")): total}
                    for part, amount in parts.items():
                        out.append({"who": o.get("guest_name") or "Unpaid bill", "where": o.get("table_name") or (f"Room {o['room_number']}" if o.get("room_number") else f"Order #{o.get('number')}"),
                                    "kobo": amount, "dept": part, "key": f"pos:{o['id']}", "phone": None})
            for i in self.all(lambda: self.q("invoices").eq("doc_type", "invoice").in_("status", ["issued", "part_paid"]).order("id")):
                left = kobo(i.get("total")) - kobo(i.get("amount_paid"))
                if left > 0:
                    out.append({"who": i.get("customer_name") or "Customer", "where": f"Invoice {i.get('number') or ''}".strip(), "kobo": left,
                                "dept": "other", "key": f"inv:{i['id']}", "phone": i.get("customer_phone")})
            return sorted(out, key=lambda x: -x["kobo"])
        return self.once("owing", read)

    def held(self) -> list:
        """Money already paid for nights not yet stayed."""
        def read():
            out = []
            for r, f in self._views(("held", "confirmed", "checked_in")):
                if f["left_kobo"] > 0:
                    out.append({"who": r.get("guest_name") or "Guest", "where": self.room_of(r), "when": str(r.get("check_in"))[:10],
                                "until": str(r.get("check_out"))[:10], "kobo": f["left_kobo"]})
            return sorted(out, key=lambda x: x["when"])
        return self.once("held", read)

    def bills_owed(self) -> list:
        def read():
            rows = [b for b in self.all(lambda: self.q("supplier_bills").in_("status", ["waiting", "open"]).order("id"))]
            from app.services import supplier_bill_service as sbs
            what = sbs.labels(self.db, self.org_id, [b["id"] for b in rows]) if rows else {}
            out = [{"what": what.get(b["id"], "Supplier bill"), "due": str(b.get("due_date") or "")[:10],
                    "kobo": kobo(b.get("amount")) - kobo(b.get("paid_total"))} for b in rows]
            return sorted([x for x in out if x["kobo"] > 0], key=lambda x: x["due"] or "9999")
        return self.once("bills_owed", read)

    def closings(self) -> dict:
        def read():
            rows = self.all(lambda: self.q("day_closings").eq("region", "").eq("status", "closed").gte("day", self.first.isoformat())
                            .lte("day", self.last.isoformat()).order("id"))
            names = self.names({r.get("closed_by") for r in rows})
            return {str(r["day"])[:10]: {**r, "closed_by_name": names.get(r.get("closed_by"))} for r in rows}
        return self.once("closings", read)


def dept_of(outlet: Any) -> str:
    """Where a sale is counted. Room service counts as restaurant."""
    return outlet if outlet in ("bar", "shop", "games") else "restaurant"


def split_order(o: dict) -> dict:
    """{'restaurant': kobo, 'bar': kobo, 'shop': kobo, 'games': kobo}: the order's frozen total shared by what was sold where."""
    by = {"restaurant": 0, "bar": 0, "shop": 0, "games": 0}
    for ln in o.get("lines") or []:
        if not ln.get("comp"):
            by[dept_of(ln.get("outlet"))] += orders.line_net(ln)
    sub, total = sum(by.values()), _int(o.get("total_kobo"))
    if not sub:
        return {}
    out = {k: int(Decimal(total) * v / sub) for k, v in by.items() if v}
    out[next(iter(out))] += total - sum(out.values())          # the rounding kobo
    return out
