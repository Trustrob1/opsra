"""ACCOUNTS-2: petty cash box, bank deposits, supplier bills (approval, part payments) and their effect on end of day."""
from datetime import date

import pytest

from app.services import cash_service as cash
from app.services import day_close_service as dc
from app.services import expense_service as ex
from app.services import invoice_service as inv
from app.services import supplier_bill_service as bills
from tests.unit.test_expense_1 import APPROVER, CASHIER, DAY, MGR, NOBODY, ORG, OWNER, add, err, make, who

KEEPER = who("k1", cash_handle=True)
BUYER = who("b1", bills_record=True)
PAYER = who("p1", bills_pay=True)


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    monkeypatch.setattr(inv, "today", lambda: date(2026, 12, 10))
    monkeypatch.setattr(inv, "_audit", lambda *a, **k: None)


def world(**settings):
    db = make(suppliers=[{"id": "s1", "org_id": ORG, "name": "Zenith Fuel", "is_active": True}],
              purchase_orders=[{"id": "po1", "org_id": ORG, "number": "PO-0001", "supplier_id": "s1", "status": "ordered"}])
    ex.save_settings(db, OWNER, {"petty_cash_on": True, "bank_accounts": ["GTBank · main"], "petty_float": 50000, **settings})
    return db


def bill(db, org=BUYER, amount=20000, **kw):
    data = {"supplier_id": "s1", "amount": amount, "category_id": ex.list_categories(db, ORG)[0]["id"], "due_date": "2026-12-20", **kw}
    return bills.create(db, org, data)


def pay(db, b, amount, org=PAYER, paid_from="bank_transfer", **kw):
    return bills.pay(db, org, b["id"], {"amount": amount, "paid_from": paid_from, **kw})


def close(db, closed=True):
    db.t.setdefault("day_closings", []).append({"org_id": ORG, "day": DAY, "region": "", "status": "closed" if closed else "open"})


# ── who may do what ──

def test_new_permissions():
    assert ex.caps(KEEPER)["cash"] and not ex.caps(KEEPER)["bills_view"] and not ex.caps(KEEPER)["record"]
    assert ex.caps(BUYER)["bills_record"] and not ex.caps(BUYER)["bills_pay"]
    assert all(ex.caps(MGR)[k] for k in ("cash", "bills_record", "bills_pay"))
    db = world()
    err(lambda: cash.list_box(db, CASHIER), "FORBIDDEN")
    err(lambda: cash.top_up(db, CASHIER, {"amount": 5, "source": "owner"}), "FORBIDDEN")
    err(lambda: bills.list_bills(db, KEEPER), "FORBIDDEN")
    err(lambda: bill(db, PAYER), "FORBIDDEN")
    err(lambda: bills.list_bills(db, NOBODY), "FORBIDDEN")
    assert ex.setup(db, KEEPER)["staff"]


def test_settings_keep_account_names_not_numbers():
    db = world()
    err(lambda: ex.save_settings(db, OWNER, {"bank_accounts": ["GTBank 0123456789"]}), "VALIDATION_ERROR")
    assert ex.get_settings(db, ORG)["bank_accounts"] == ["GTBank · main"]


# ── petty cash box ──

def test_box_is_worked_out_from_what_was_recorded():
    db = world()
    cash.top_up(db, KEEPER, {"amount": 46000, "source": "bank"})
    add(db, MGR, amount=3600, paid_from="petty_cash")
    cash.deposit(db, KEEPER, {"amount": 2400, "source": "petty_cash", "account_name": "GTBank · main"})
    assert cash.balance(db, ORG) == 40000
    out = cash.list_box(db, KEEPER)
    assert out["stats"]["balance"] == 40000 and out["stats"]["spent"] == {"amount": 3600.0, "count": 1} and out["total"] == 3


def test_first_count_is_the_opening_amount_and_later_differences_need_a_reason():
    db = world()
    assert cash.count_box(db, KEEPER, {"counted": 10000})["difference"] == 10000
    err(lambda: cash.count_box(db, KEEPER, {"counted": 9800}), "VALIDATION_ERROR")
    assert cash.count_box(db, KEEPER, {"counted": 9800, "reason": "change not returned"})["difference"] == -200
    assert cash.balance(db, ORG) == 9800
    assert cash.list_box(db, KEEPER)["stats"]["last_count"]["difference"] == -200
    err(lambda: cash.count_box(db, KEEPER, {"counted": 9800, "expected": 1}), "CONFLICT")


def test_deposit_needs_a_known_account_and_cannot_take_more_than_the_box_has():
    db = world()
    err(lambda: cash.deposit(db, KEEPER, {"amount": 5, "source": "till_cash", "account_name": "Other"}), "VALIDATION_ERROR")
    err(lambda: cash.deposit(db, KEEPER, {"amount": 5, "source": "petty_cash", "account_name": "GTBank · main"}), "VALIDATION_ERROR")


def test_wrong_entry_is_cancelled_with_a_reason_not_deleted():
    db = world()
    made = cash.top_up(db, KEEPER, {"amount": 5000, "source": "owner"})
    err(lambda: cash.cancel(db, KEEPER, made["id"], ""), "VALIDATION_ERROR")
    cash.cancel(db, KEEPER, made["id"], "typed twice")
    assert cash.balance(db, ORG) == 0 and len(db.t["cash_moves"]) == 1


def test_till_cash_moves_respect_a_closed_day():
    db = world()
    made = cash.top_up(db, KEEPER, {"amount": 5000, "source": "till_cash"})
    close(db)
    err(lambda: cash.top_up(db, KEEPER, {"amount": 5000, "source": "till_cash"}), "DAY_CLOSED")
    err(lambda: cash.deposit(db, KEEPER, {"amount": 5, "source": "till_cash", "account_name": "GTBank · main"}), "DAY_CLOSED")
    err(lambda: cash.cancel(db, KEEPER, made["id"], "oops"), "DAY_CLOSED")
    cash.top_up(db, KEEPER, {"amount": 5000, "source": "bank"})   # not till money: fine


# ── supplier bills ──

def test_bill_validation_stock_purchase_and_purchase_order():
    db = world()
    err(lambda: bill(db, category_id=None), "VALIDATION_ERROR")
    err(lambda: bill(db, amount=0), "VALIDATION_ERROR")
    err(lambda: bill(db, supplier_id=None), "VALIDATION_ERROR")
    err(lambda: bill(db, due_date="2026-12-01"), "VALIDATION_ERROR")
    b = bill(db, is_stock=True, category_id=None, department="Food and drinks", supplier_id=None, po_id="po1")
    assert b["what_for"] == "Stock purchase" and b["is_stock"] and b["supplier_name"] == "Zenith Fuel" and b["po_number"] == "PO-0001"
    n = bill(db, supplier_id=None, new_supplier_name="Linen House", amount=300)
    assert n["supplier_name"] == "Linen House" and len(db.t["suppliers"]) == 2


def test_same_invoice_number_twice_is_questioned():
    db = world()
    bill(db, bill_number="INV-1")
    err(lambda: bill(db, bill_number="inv-1", amount=5), "DUPLICATE")
    assert bill(db, bill_number="inv-1", amount=5, confirm_duplicate=True)["state"] == "unpaid"


def test_large_bill_waits_and_only_the_owner_may_approve_their_own():
    db = world()
    b = bill(db, amount=180000)
    assert b["state"] == "waiting"
    err(lambda: pay(db, b, 100), "INVALID_TRANSITION")
    err(lambda: bills.decide(db, BUYER, b["id"], True), "FORBIDDEN")
    theirs = bill(db, MGR, amount=70000)
    assert theirs["can"]["own_waiting"]
    err(lambda: bills.decide(db, MGR, theirs["id"], True), "FORBIDDEN")
    mine = bill(db, OWNER, amount=90000)
    assert mine["state"] == "waiting" and mine["can"]["approve"]
    assert bills.decide(db, OWNER, mine["id"], True)["state"] == "unpaid"
    assert bills.decide(db, APPROVER, b["id"], True)["state"] == "unpaid"


def test_approval_can_be_switched_off_for_bills():
    assert bill(world(bill_approval_on=False), amount=180000)["state"] == "unpaid"


def test_part_payments_until_nothing_is_owed():
    db = world(bill_approval_on=False)
    b = bill(db, amount=250000)
    one = pay(db, b, 100000)
    assert one["state"] == "part_paid" and one["owed"] == 150000 and len(one["payments"]) == 1
    err(lambda: pay(db, b, 150001), "VALIDATION_ERROR")
    two = pay(db, b, 150000)
    assert two["state"] == "paid" and two["owed"] == 0
    err(lambda: pay(db, b, 1), "INVALID_TRANSITION")
    err(lambda: bills.cancel(db, MGR, b["id"], "no"), "INVALID_TRANSITION")


def test_cancelling_a_payment_puts_the_amount_back():
    db = world()
    b = bill(db)
    p = pay(db, b, 20000)["payments"][0]
    err(lambda: bills.cancel_payment(db, PAYER, p["id"], "wrong"), "FORBIDDEN")
    out = bills.cancel_payment(db, MGR, p["id"], "wrong bill")
    assert out["state"] == "unpaid" and out["owed"] == 20000 and out["payments"][0]["cancelled"]
    assert bills.cancel(db, MGR, b["id"], "sent twice")["state"] == "cancelled"


def test_list_totals_filters_and_order():
    db = world()
    old = bill(db, amount=100, bill_date="2026-11-01", due_date="2026-11-20")
    soon = bill(db, amount=50, due_date="2026-12-12")
    paid = bill(db, amount=25)
    pay(db, paid, 25)
    out = bills.list_bills(db, MGR)
    assert out["stats"]["owed"] == {"amount": 150.0, "count": 2} and out["stats"]["overdue"] == {"amount": 100.0, "count": 1}
    assert out["stats"]["due_soon"] == {"amount": 50.0, "count": 1} and out["stats"]["paid_month"] == {"amount": 25.0, "count": 1}
    assert [x["id"] for x in out["items"]] == [old["id"], soon["id"], paid["id"]] and out["items"][0]["days_late"] == 20
    assert out["counts"]["to_pay"] == 2 and out["counts"]["paid"] == 1
    assert bills.list_bills(db, MGR, view="overdue")["total"] == 1
    assert bills.list_bills(db, MGR, q="zenith")["total"] == 3 and bills.list_bills(db, MGR, q="nobody")["total"] == 0


def test_options_leave_out_draft_orders():
    db = world()
    db.t["purchase_orders"].append({"id": "po2", "org_id": ORG, "number": "PO-0002", "supplier_id": "s1", "status": "draft"})
    assert [o["id"] for o in bills.options(db, BUYER)["orders"]] == ["po1"]


# ── end of day ──

def test_end_of_day_takes_off_money_paid_and_money_moved():
    db = world()
    db.t["receipts"] = [{"id": "r1", "org_id": ORG, "invoice_id": "i1", "amount": 186000, "method": "cash", "recorded_by": "c1",
                         "paid_at": "2026-12-10T10:00:00+01:00", "region": "", "voided_at": None}]
    add(db, CASHIER, amount=25500, receipt_path=f"{ORG}/c1/a.jpg")
    pay(db, bill(db), 4000, paid_from="till_cash")
    cash.deposit(db, KEEPER, {"amount": 100000, "source": "till_cash", "account_name": "GTBank · main"})
    cash.top_up(db, KEEPER, {"amount": 20000, "source": "till_cash"})
    cash.top_up(db, KEEPER, {"amount": 999, "source": "bank"})
    day = dc.compute(db, ORG, date(2026, 12, 10))
    line = next(x for x in day["lines"] if x["method"] == "cash")
    assert (line["paid_out"], line["moved"], line["expected"]) == (29500.0, 120000.0, 36500.0)
    assert [m["what"] for m in day["moved"]] == ["Taken to GTBank · main", "Top up petty cash"]
    assert any(e["code"] == "Bill" for e in day["paid_out"])


# ── reminders ──

def test_reminder_goes_once_to_owner_and_managers():
    db = world()
    db.t["users"] = [{"id": "o1", "org_id": ORG, "roles": {"template": "owner"}}, {"id": "m1", "org_id": ORG, "roles": {"template": "ops_manager"}},
                     {"id": "c1", "org_id": ORG, "roles": {"template": "sales_agent"}}]
    bill(db, due_date="2026-12-12")
    bill(db, amount=10, due_date="2026-12-30")
    assert bills.remind(db, date(2026, 12, 10)) == {"sent": 2}
    assert bills.remind(db, date(2026, 12, 11)) == {"sent": 0}
    assert db.t["notifications"][0]["type"] == "bill_due"
