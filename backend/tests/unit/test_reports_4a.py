"""REPORTS-4a: complimentary food and room nights, and the End of day, Sales, Money and Customers reports."""
import io
from datetime import date

import pytest

from app.services import comp_service as comp
from app.services import day_close_service as dc
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import invoice_service as inv
from app.services import orders_service as orders
from app.services import report_customer_service as people
from app.services import report_export_service as export
from app.services import report_sheet_service as sheets
from app.services.report_data import split_order
from tests.unit.test_hosp_2a import ORG, USER, DB, Q, env, fixed_today  # noqa: F401  (fixtures are reused)
from tests.unit.test_hosp_6b import receipts, taken  # noqa: F401

OWNER = {"org_id": ORG, "id": "owner-1", "roles": {"template": "owner"}}
REP = {"org_id": ORG, "id": "rep-1", "roles": {"template": "sales_agent"}}
MON, TUE, WED = "2026-12-07", "2026-12-08", "2026-12-09"


@pytest.fixture(autouse=True)
def lte(monkeypatch):
    def _lte(self, c, v):
        self.f.append(lambda r: str(r.get(c)) <= str(v))
        return self
    monkeypatch.setattr(Q, "lte", _lte, raising=False)


def at(day, hh=12):
    return f"{day}T{hh:02d}:00:00+01:00"


def hotel(env):
    """Adaeze paid for three nights on Monday; Bello stayed Wednesday and has paid part; one restaurant order was paid Wednesday."""
    db, prop, std, *_ = env
    unit = db.t["units"][0]["id"]
    rates = lambda days, kobo: [{"date": d, "rate_kobo": kobo} for d in days]      # noqa: E731
    db.t["reservations"] = [
        {"id": "res-a", "org_id": ORG, "property_id": prop["id"], "unit_id": unit, "guest_name": "Mrs Adaeze", "guest_phone": "08055550102",
         "check_in": MON, "check_out": "2026-12-10", "nights": 3, "status": "checked_in", "total_kobo": 15_000_000,
         "nightly_rates": rates([MON, TUE, WED], 5_000_000), "created_by": USER},
        {"id": "res-b", "org_id": ORG, "property_id": prop["id"], "unit_id": db.t["units"][1]["id"], "guest_name": "Mr Bello", "guest_phone": "+234 802 555 0188",
         "check_in": WED, "check_out": "2026-12-11", "nights": 2, "status": "checked_in", "total_kobo": 9_000_000,
         "nightly_rates": rates([WED, "2026-12-10"], 4_500_000), "created_by": USER}]
    db.t["receipts"] = [
        {"id": "rc1", "org_id": ORG, "reservation_id": "res-a", "amount": 150000, "method": "bank_transfer", "paid_at": at(MON, 14), "recorded_by": USER},
        {"id": "rc2", "org_id": ORG, "reservation_id": "res-b", "amount": 25000, "method": "cash", "paid_at": at(WED, 9), "recorded_by": USER},
        {"id": "rc3", "org_id": ORG, "pos_order_id": "o1", "amount": 7500, "method": "cash", "paid_at": at(WED, 13), "recorded_by": USER},
        {"id": "rc4", "org_id": ORG, "pos_order_id": "o1", "amount": 99, "method": "cash", "paid_at": at(WED, 13), "voided_at": at(WED, 14)}]
    db.t["pos_orders"] = [{"id": "o1", "org_id": ORG, "property_id": prop["id"], "number": 7, "outlet": "restaurant", "status": "paid", "table_name": "Table 4",
                           "guest_name": "Mr Bello", "total_kobo": 750_000, "charges": [], "settled_at": at(WED, 13), "opened_by": USER}]
    db.t["pos_order_lines"] = [
        {"id": "l1", "org_id": ORG, "order_id": "o1", "name": "Grilled fish", "outlet": "restaurant", "price_kobo": 750_000, "quantity": 1, "status": "served"},
        {"id": "l2", "org_id": ORG, "order_id": "o1", "name": "Chapman", "outlet": "bar", "price_kobo": 250_000, "quantity": 1, "status": "served",
         "comp": True, "comp_at": at(WED, 13), "comp_cost_kobo": 90_000},
        {"id": "l3", "org_id": ORG, "order_id": "o1", "name": "Star lager", "outlet": "bar", "price_kobo": 130_000, "quantity": 1, "status": "void",
         "voided_at": at(WED, 12), "void_reason": "wrong table"}]
    db.t["folio_entries"] = []
    db.t["expenses"] = [{"id": "e1", "org_id": ORG, "description": "Diesel", "paid_from": "till_cash", "paid_on": WED, "amount": 4000,
                         "status": "approved", "recorded_by": USER}]
    db.t["users"] = [{"id": USER, "org_id": ORG, "full_name": "Blessing"}]
    return db, prop


def section(sheet, ident):
    return next(s for s in sheet["sections"] if s["id"] == ident)


def card(sheet, label):
    return next(c for c in sheet["cards"] if c["label"] == label)["value"]


# ------------------------------------------------------------------ complimentary
def test_comp_lines_cost_the_guest_nothing():
    t = orders.totals([{"status": "new", "outlet": "bar", "price_kobo": 500, "quantity": 2},
                       {"status": "new", "outlet": "restaurant", "price_kobo": 900, "quantity": 1, "comp": True}], [])
    assert t["total_kobo"] == 1000
    assert split_order({"total_kobo": 1100, "lines": [{"outlet": "bar", "price_kobo": 500, "quantity": 1},
                                                      {"outlet": "restaurant", "price_kobo": 500, "quantity": 1}]}) == {"restaurant": 550, "bar": 550}


def open_order(db, prop):
    db.t["pos_orders"] = [{"id": "o9", "org_id": ORG, "property_id": prop["id"], "number": 9, "outlet": "restaurant", "status": "open", "table_name": "Table 1"}]
    db.t["pos_order_lines"] = [{"id": "a", "org_id": ORG, "order_id": "o9", "name": "Rice", "outlet": "restaurant", "price_kobo": 400_000, "quantity": 2, "status": "new"},
                               {"id": "b", "org_id": ORG, "order_id": "o9", "name": "Water", "outlet": "bar", "price_kobo": 50_000, "quantity": 1, "status": "new"}]


def test_staff_ask_and_a_manager_approves(env):
    db, prop, *_ = env
    open_order(db, prop)
    out = comp.request_order(db, ORG, "waiter", "o9", ["a"], "guest_complaint", "cold", approver=False)
    assert out["request"]["status"] == "pending" and out["order"]["total_kobo"] == 850_000       # the bill does not move yet
    assert comp.waiting_for_order(db, ORG, "o9") == ["a"]
    with pytest.raises(hosp.HospError):
        comp.request_order(db, ORG, "waiter", "o9", ["a"], "promotion", None)                    # already asked
    waiting = comp.list_pending(db, ORG, prop["id"])
    assert waiting[0]["title"] == "Table 1" and waiting[0]["value_kobo"] == 800_000
    done = comp.decide(db, ORG, "boss", waiting[0]["id"], True)
    assert done["status"] == "approved" and orders.get_order(db, ORG, "o9")["total_kobo"] == 50_000
    with pytest.raises(hosp.HospError):
        comp.decide(db, ORG, "boss", waiting[0]["id"], True)
    with pytest.raises(hosp.HospError):
        orders.set_quantity(db, ORG, USER, "a", 5)                                               # a free line can't grow


def test_everything_free_closes_with_no_money(env, taken, receipts):
    db, prop, *_ = env
    open_order(db, prop)
    comp.request_order(db, ORG, "boss", "o9", ["a", "b"], "management_guest", None, approver=True)
    out = orders.settle(db, ORG, "boss", "o9", {"mode": "pay", "method": "cash"})
    assert out["status"] == "paid" and out["total_kobo"] == 0 and not receipts


def test_other_needs_a_note(env):
    db, prop, *_ = env
    open_order(db, prop)
    with pytest.raises(hosp.HospError):
        comp.request_order(db, ORG, "boss", "o9", ["a"], "other", "  ", approver=True)


def test_free_room_night_goes_on_the_bill_and_leaves_the_discount_limit_alone(env):
    db, prop = hotel(env)
    out = comp.request_room(db, ORG, "front", "res-b", [WED], "management_guest", None, approver=False)
    assert out["request"]["value_kobo"] == 4_500_000 and not db.t["folio_entries"]
    assert [n["state"] for n in comp.free_nights(db, ORG, "res-b")["nights"]] == ["waiting", "paid"]
    comp.decide(db, ORG, "boss", out["request"]["id"], True)
    f = folio.get_folio(db, ORG, "res-b")
    assert f["charges_kobo"] == 4_500_000 and f["balance_kobo"] == 2_000_000
    assert comp.free_nights(db, ORG, "res-b")["nights"][0]["state"] == "free"
    with pytest.raises(hosp.HospError):
        comp.request_room(db, ORG, "boss", "res-b", [WED], "promotion", None, approver=True)
    wed = sheets.sales(db, OWNER, WED, WED)
    assert next(r for r in section(wed, "departments")["rows"] if r["label"] == "Rooms")["value"] == {"k": 5_000_000}   # Bello's night earns nothing


# ------------------------------------------------------------------ reports
def test_only_owners_and_managers_see_reports(env):
    db, _ = hotel(env)
    for call in (lambda: sheets.end_of_day(db, REP, WED), lambda: sheets.money(db, REP, WED, WED), lambda: people.customers(db, REP)):
        with pytest.raises(inv.InvoiceError) as e:
            call()
        assert e.value.status == 403


def test_paid_ahead_is_received_monday_and_earned_night_by_night(env):
    db, _ = hotel(env)
    out = sheets.money(db, OWNER, MON, WED)
    rows = {r["id"]: r for r in section(out, "days")["rows"]}
    assert rows[MON]["mid"] == {"k": 15_000_000} and rows[MON]["value"] == {"k": 5_000_000}
    assert rows[TUE]["mid"] == {"k": 0} and rows[TUE]["value"] == {"k": 5_000_000}
    assert rows[WED]["mid"] == {"k": 3_250_000} and rows[WED]["value"] == {"k": 10_250_000}      # 2 nights + the paid order
    assert card(out, "Money received") == {"k": 18_250_000} and card(out, "Income earned") == {"k": 20_250_000}
    assert card(out, "Guests owe") == {"k": 6_500_000}
    differ = [x[0] for x in rows[WED]["detail"]["rows"]]
    assert any("Adaeze" in x for x in differ) and any("Bello" in x for x in differ)


def test_end_of_day(env):
    db, _ = hotel(env)
    out = sheets.end_of_day(db, OWNER, WED)
    assert out["small"] == "Not closed yet"
    assert card(out, "Income earned") == {"k": 10_250_000} and card(out, "Money received") == {"k": 3_250_000}
    assert card(out, "Expenses paid") == {"k": 400_000}
    assert {r["label"]: r["value"] for r in section(out, "received")["rows"]} == {"Cash": {"k": 3_250_000}}
    cash = section(out, "received")["rows"][0]["detail"]["stats"]
    assert ["Should be in the till", {"k": 2_850_000}] in cash
    free = {r["label"]: r["value"] for r in section(out, "free")["rows"]}
    assert free["Complimentary"] == {"k": 250_000} and free["Voided or cancelled"] == {"k": 130_000}


def test_a_closed_day_shows_the_short_count(env):
    db, _ = hotel(env)
    db.t["day_closings"] = [{"id": "c", "org_id": ORG, "day": WED, "region": "", "status": "closed", "closed_by": USER, "closed_at": at("2026-12-10", 7),
                             "lines": [{"method": "cash", "difference": -500, "counted": 28000, "reason": "short change"}]}]
    out = sheets.end_of_day(db, OWNER, WED)
    assert out["small"].startswith("Closed by Blessing")
    row = section(out, "received")["rows"][0]
    assert row["tone"] == "owed" and "₦500 short" in row["note"] and "short change" in row["note"]


def test_day_that_ends_after_midnight(env):
    db, _ = hotel(env)
    db.t["expense_settings"] = [{"org_id": ORG, "day_ends_hour": 6}]
    db.t["receipts"].append({"id": "late", "org_id": ORG, "pos_order_id": "o1", "amount": 1000, "method": "cash", "paid_at": at("2026-12-10", 2)})
    assert card(sheets.end_of_day(db, OWNER, WED), "Money received") == {"k": 3_350_000}
    assert dc.day_ends_hour(db, ORG) == 6
    assert dc._bounds(date(2026, 12, 9), 6)[0] == "2026-12-09T06:00:00+01:00"


def test_sales_filters_and_dates(env):
    db, _ = hotel(env)
    out = sheets.sales(db, OWNER, WED, WED, department="restaurant")
    rows = section(out, "departments")["rows"]
    assert [r["label"] for r in rows] == ["Restaurant"] and rows[0]["value"] == {"k": 750_000}
    assert rows[0]["detail"]["rows"] == [["Grilled fish", "1", {"k": 750_000}, {"k": 750_000}]]
    with pytest.raises(inv.InvoiceError):
        sheets.sales(db, OWNER, "2026-01-01", WED)               # too long
    with pytest.raises(inv.InvoiceError):
        sheets.sales(db, OWNER, "2099-01-01", "2099-01-02")


def test_customers_and_one_customer(env):
    db, _ = hotel(env)
    out = people.customers(db, OWNER, "all")
    owing = section(out, "owing")["rows"]
    assert [r["label"] for r in owing] == ["Mr Bello"] and owing[0]["value"] == {"k": 6_500_000}
    everyone = section(out, "all")
    assert everyone["page"]["total"] == 2 and card(out, "All customers") == "2"
    bello = next(r for r in everyone["rows"] if r["label"] == "Mr Bello")
    assert bello["value"] == {"k": 9_750_000}                     # the stay and the order paid in his name
    assert section(people.customers(db, OWNER, "all", q="0188"), "all")["page"]["total"] == 1
    one = people.one_customer(db, OWNER, bello["id"])
    assert one["title"] == "Mr Bello" and card(one, "Owes now") == {"k": 6_500_000}
    assert section(one, "food")["rows"][0]["value"] == {"k": 750_000}
    with pytest.raises(inv.InvoiceError):
        people.one_customer(db, OWNER, "nobody")


def test_excel_and_pdf_pages(env):
    db, _ = hotel(env)
    sheet = sheets.end_of_day(db, OWNER, WED)
    sheet["sections"][2]["rows"][0]["label"] = "=HYPERLINK(1)"
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(export.to_xlsx(sheet)))
    cells = [c.value for row in wb["Report"].iter_rows() for c in row]
    assert "End of day, Wednesday 9 December" in cells and "'=HYPERLINK(1)" in cells and 102500 in cells
    page = export.to_html(sheet)
    assert "₦102,500" in page and "<script" not in page


def test_shop_goods_count_as_shop_not_bar(env, taken, receipts):
    """REPORT-SHOP-1: a menu entry that only hands over shop goods is a Shop sale in every Accounts report."""
    db, prop = hotel(env)
    db.t["products"] = [{"id": "p-soap", "org_id": ORG, "title": "Soap", "is_active": True, "variants": [],
                         "custom_fields": {"internal_supply": True, "item_kind": "shop", "unit": "pcs"}}]
    db.t["recipe_lines"] = [{"id": "r1", "org_id": ORG, "menu_item_id": "m-soap", "product_id": "p-soap", "quantity": 1}]
    db.t["pos_order_lines"][0].update(menu_item_id="m-soap", outlet="bar", name="Soap")
    sold = sheets.sales(db, OWNER, WED, WED)
    rows = {r["label"]: r["value"]["k"] for r in section(sold, "departments")["rows"]}
    assert rows["Shop"] == 750_000 and "Bar" not in rows and "Restaurant" not in rows
    money = sheets.money(db, OWNER, WED, WED, "shop")
    assert money["title"].startswith("Money")


def test_sales_for_one_branch(env, taken, receipts):
    """REPORT-BRANCH-1: a branch shows only its own orders and stays; the filter is offered only with two branches."""
    db, prop = hotel(env)
    assert sheets.sales(db, OWNER, WED, WED)["options"]["properties"] == []
    other = {**db.t["hotel_properties"][0], "id": "prop-2", "name": "Second branch"} if db.t.get("hotel_properties") else None
    table = "hotel_properties" if other else "properties"
    other = other or {**db.t[table][0], "id": "prop-2", "name": "Second branch"}
    db.t[table].append(other)
    everything = card(sheets.sales(db, OWNER, WED, WED), "Sales")["k"]
    first = card(sheets.sales(db, OWNER, WED, WED, property_id=prop["id"]), "Sales")["k"]
    second = card(sheets.sales(db, OWNER, WED, WED, property_id="prop-2"), "Sales")["k"]
    assert first == everything and second == 0 and first > 0
