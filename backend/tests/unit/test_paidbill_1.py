"""PAIDBILL-1: money paid on a supplier bill shows in the Expenses list as a read-only row, dated the day it was paid."""
from datetime import date

import pytest

from app.services import expense_service as ex
from app.services import invoice_service as inv
from app.services import supplier_bill_service as bills
from tests.unit.test_accounts_2 import PAYER, bill, pay, world  # noqa: F401
from tests.unit.test_expense_1 import CASHIER, MGR, OWNER, add, err

TODAY = "2026-12-10"


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    monkeypatch.setattr(inv, "today", lambda: date(2026, 12, 10))
    monkeypatch.setattr(inv, "_audit", lambda *a, **k: None)


def rows(db, org=OWNER, **kw):
    return ex.list_expenses(db, org, **kw)


def test_a_paid_bill_shows_as_a_bill_row_and_counts_this_month():
    db = world()
    b = bill(db, amount=20000)
    assert [x for x in rows(db)["items"] if x.get("kind") == "bill"] == []          # nothing paid yet: an unpaid bill is not an expense
    pay(db, b, 20000, paid_from="bank_transfer", paid_on=TODAY)
    r = rows(db)
    x = next(i for i in r["items"] if i["kind"] == "bill")
    assert x["description"] == "Zenith Fuel" and x["amount"] == 20000 and x["state"] == "paid" and x["spent_on"] == TODAY
    assert x["bill_id"] == b["id"] and x["paid_from_label"] == "Bank transfer" and x["category"]
    assert r["stats"]["month"]["amount"] == 20000 and r["counts"]["all"] == 1 and r["counts"]["paid"] == 1


def test_a_part_payment_is_its_own_row_on_its_own_day():
    db = world()
    b = bill(db, amount=30000)
    pay(db, b, 10000, paid_on="2026-12-08")
    pay(db, b, 20000, paid_on="2026-12-09")
    items = [i for i in rows(db)["items"] if i["kind"] == "bill"]
    assert [(i["spent_on"], i["amount"]) for i in items] == [("2026-12-09", 20000), ("2026-12-08", 10000)]


def test_a_cancelled_payment_leaves_the_list_and_the_totals():
    db = world()
    b = bill(db, amount=20000)
    done = pay(db, b, 20000)
    bills.cancel_payment(db, OWNER, done["payments"][0]["id"], "Paid the wrong supplier")
    r = rows(db)
    assert r["items"] == [] and r["stats"]["month"]["amount"] == 0


def test_a_stock_purchase_is_not_an_expense_but_its_till_cash_is_in_paid_from_the_till():
    db = world()
    b = bill(db, amount=15000, is_stock=True, category_id=None, department="Food and drinks", supplier_id="s1")
    pay(db, b, 15000, paid_from="till_cash", paid_on=TODAY)
    r = rows(db)
    assert r["items"] == [] and r["stats"]["month"]["amount"] == 0
    assert r["stats"]["till_today"]["amount"] == 15000 and r["stats"]["till_today"]["count"] == 1


def test_till_today_adds_expenses_and_bill_payments():
    db = world()
    add(db, MGR, amount=3000, paid_from="till_cash")
    pay(db, bill(db, amount=7000), 7000, paid_from="till_cash", paid_on=TODAY)
    assert rows(db)["stats"]["till_today"] == {"amount": 10000.0, "count": 2}


def test_source_filter_and_the_month_rule():
    db = world()
    add(db, MGR, amount=3000, paid_from="petty_cash")
    pay(db, bill(db, amount=9000), 9000, paid_on=TODAY)
    assert [i["kind"] for i in rows(db, source="bills")["items"]] == ["bill"]
    assert [i["kind"] for i in rows(db, source="expenses")["items"]] == ["expense"]
    assert {i["kind"] for i in rows(db)["items"]} == {"bill", "expense"}
    pay(db, bill(db, amount=4000), 4000, paid_on="2026-11-20")          # last month
    assert len([i for i in rows(db, source="bills")["items"]]) == 1
    assert len([i for i in rows(db, month="last", source="bills")["items"]]) == 1
    assert len([i for i in rows(db, month="all", source="bills")["items"]]) == 2


def test_search_finds_the_supplier_and_the_amount():
    db = world()
    pay(db, bill(db, amount=9000, bill_number="INV-77"), 9000, paid_on=TODAY)
    assert len(rows(db, q="zenith")["items"]) == 1
    assert len(rows(db, q="inv-77")["items"]) == 1
    assert len(rows(db, q="9,000")["items"]) == 1
    assert rows(db, q="nobody")["items"] == []


def test_someone_who_only_sees_their_own_expenses_sees_no_bill_rows():
    db = world()
    pay(db, bill(db, amount=9000), 9000, paid_on=TODAY)
    add(db, CASHIER, amount=1500, paid_from="till_cash")
    r = rows(db, CASHIER)
    assert [i["kind"] for i in r["items"]] == ["expense"] and r["stats"]["month"]["amount"] == 1500
    assert r["stats"]["till_today"]["amount"] == 1500                    # and the bill paid from the till is not added to their figure


def test_recording_an_expense_for_money_already_paid_on_a_bill_is_warned_about():
    db = world()
    pay(db, bill(db, amount=4500), 4500, paid_on=TODAY)
    e = err(lambda: add(db, MGR, amount=4500, paid_to="Zenith Fuel"), "DUPLICATE")
    assert "Zenith Fuel" in e.message and "supplier bill" in e.message
    ok = add(db, MGR, amount=4500, paid_to="Zenith Fuel", confirm_duplicate=True)       # saved anyway, once they confirm
    assert ok["amount"] == 4500
    add(db, MGR, amount=1234, paid_to="Zenith Fuel")                                     # a different amount is not a duplicate
