"""ACCOUNTS-3: one rule for money paid out, the Spending report, region on bill payments, the Expenses download, repeating expenses."""
import io
from datetime import date

import pytest

from app.services import expense_service as ex
from app.services import invoice_service as inv
from app.services import recurring_expense_service as rec
from app.services import report_data
from app.services import report_sheet_service as sheets
from app.services import supplier_bill_service as bills
from tests.unit.test_accounts_2 import PAYER, bill, pay, world  # noqa: F401
from tests.unit.test_expense_1 import MGR, OWNER, add, cat, err

TODAY = "2026-12-10"


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    monkeypatch.setattr(inv, "today", lambda: date(2026, 12, 10))
    monkeypatch.setattr(inv, "_audit", lambda *a, **k: None)
    monkeypatch.setattr(sheets.dayclose, "day_ends_hour", lambda db, org: 0)


def period(db, first=TODAY, last=TODAY):
    return sheets.period(db, "org-1", first, last)


# ── item 8: money paid out means money that has left ──

def test_paid_out_counts_approved_expenses_and_bill_payments_but_not_waiting_ones():
    db = world()
    add(db, OWNER, amount=3000, paid_from="bank_transfer", description="Taxi")
    big = add(db, OWNER, amount=60000, paid_from="bank_transfer", description="Generator", receipt_path="org-1/o1/a.jpg")
    assert big["state"] == "waiting"
    pay(db, bill(db, amount=20000), 20000, paid_on=TODAY)
    p = period(db)
    assert sorted(x["kobo"] for x in p.paid_out()) == [300000, 2000000]
    assert [x["kobo"] for x in p.waiting_expenses()] == [6000000]
    assert 6000000 in [x["kobo"] for x in p.paid_out(True)]            # the till view includes it: the cash has gone from the drawer


def test_end_of_day_lists_waiting_expenses_apart_and_does_not_count_them():
    db = world()
    add(db, OWNER, amount=3000, paid_from="bank_transfer", description="Taxi")
    add(db, OWNER, amount=60000, paid_from="bank_transfer", description="Generator", receipt_path="org-1/o1/a.jpg")
    sheet = sheets.end_of_day(db, OWNER, TODAY)
    paid = next(s for s in sheet["sections"] if s["id"] == "paid")
    assert paid["total"] == {"k": 300000}
    assert paid["rows"][-1]["id"] == "waiting" and "not counted" in paid["rows"][-1]["label"]
    assert next(c for c in sheet["cards"] if c["label"] == "Expenses paid")["value"] == {"k": 300000}


# ── item 7: the Spending report ──

def test_spending_groups_by_category_department_and_who_was_paid_and_leaves_stock_out():
    db = world()
    cats = ex.list_categories(db, "org-1")
    add(db, OWNER, amount=3000, paid_from="bank_transfer", description="Taxi", paid_to="Kunle", category_id=cats[0]["id"])
    b = bill(db, amount=20000)
    pay(db, b, 20000, paid_on=TODAY)
    s = sheets.spending(db, OWNER, TODAY, TODAY)
    assert s["report"] == "spending" and s["cards"][0]["value"] == {"k": 2300000}
    assert {x["id"] for x in s["sections"]} == {"category", "department", "who", "waiting"}
    who = next(x for x in s["sections"] if x["id"] == "who")
    assert {r["label"] for r in who["rows"]} == {"Kunle", "Zenith Fuel"}
    cat_section = next(x for x in s["sections"] if x["id"] == "category")
    assert sum(r["value"]["k"] for r in cat_section["rows"]) == 2300000 and cat_section["rows"][0]["detail"]["rows"]
    assert s["options"]["departments"] and {m["id"] for m in s["options"]["methods"]} >= {"till_cash", "bank_transfer"}


def test_spending_compares_with_the_stretch_before_and_filters_by_department():
    db = world()
    c = ex.list_categories(db, "org-1")
    add(db, OWNER, amount=1000, paid_from="bank_transfer", description="Now", spent_on=TODAY, category_id=c[0]["id"])
    add(db, OWNER, amount=4000, paid_from="bank_transfer", description="Before", spent_on="2026-12-09", category_id=c[0]["id"])
    s = sheets.spending(db, OWNER, TODAY, TODAY)
    row = next(x for x in s["sections"] if x["id"] == "category")["rows"][0]
    assert row["mid"] == "−₦3,000" and s["sections"][0]["cols"][0].startswith("Against")
    none = sheets.spending(db, OWNER, TODAY, TODAY, department="Nowhere")
    assert none["cards"][0]["value"] == {"k": 0}


def test_spending_is_for_owners_and_managers_only():
    db = world()
    err(lambda: sheets.spending(db, ex_caps_cashier(), TODAY, TODAY), "FORBIDDEN")


def ex_caps_cashier():
    from tests.unit.test_expense_1 import CASHIER
    return CASHIER


# ── item 10: region on a bill payment ──

def test_a_bill_paid_from_the_till_carries_its_region_to_branch_end_of_day():
    db = world()
    pay(db, bill(db, amount=9000), 9000, paid_from="till_cash", paid_on=TODAY, region="Lagos Island")
    pay(db, bill(db, amount=4000), 4000, paid_from="till_cash", paid_on=TODAY)
    assert [p["amount"] for p in bills.till_payments(db, "org-1", TODAY, "Lagos Island")] == [9000]
    assert len(bills.till_payments(db, "org-1", TODAY, "")) == 2
    assert {r["region"] for r in bills.expense_rows(db, "org-1")} == {"Lagos Island", ""}


def test_a_closed_branch_till_refuses_a_bill_payment_dated_that_day():
    db = world()
    db.t.setdefault("day_closings", []).append({"org_id": "org-1", "day": TODAY, "region": "Lagos Island", "status": "closed"})
    b = bill(db, amount=9000)
    err(lambda: pay(db, b, 9000, paid_from="till_cash", paid_on=TODAY, region="Lagos Island"), "DAY_CLOSED")


# ── item 9: a month view does not read the whole history ──

def test_old_paid_expenses_are_not_read_for_a_month_view_but_old_work_still_is():
    db = world()
    add(db, OWNER, amount=1000, paid_from="bank_transfer", description="Recent")
    add(db, OWNER, amount=2000, paid_from="bank_transfer", description="Ancient", spent_on="2026-05-01")
    add(db, OWNER, amount=2500, paid_from=None, description="Old unpaid", spent_on="2026-05-02")
    add(db, OWNER, amount=60000, paid_from=None, description="Old waiting", spent_on="2026-05-03", receipt_path="org-1/o1/a.jpg")
    names = {i["description"] for i in ex.list_expenses(db, OWNER, view="all", month="this")["items"]}
    assert names == {"Recent"}
    assert {i["description"] for i in ex.list_expenses(db, OWNER, view="waiting", month="this")["items"]} == {"Old waiting"}
    assert {i["description"] for i in ex.list_expenses(db, OWNER, view="to_pay", month="this")["items"]} == {"Old unpaid"}
    assert len(ex.list_expenses(db, OWNER, view="all", month="all")["items"]) == 4


# ── item 11: download ──

def test_the_download_has_the_rows_the_filters_show_and_marks_bills():
    from openpyxl import load_workbook
    db = world()
    add(db, OWNER, amount=3000, paid_from="bank_transfer", description="=SUM(A1)")
    pay(db, bill(db, amount=20000), 20000, paid_on=TODAY)
    ws = load_workbook(io.BytesIO(ex.export_xlsx(db, OWNER))).active
    rows = list(ws.iter_rows(values_only=True))
    assert rows[0][0] == "Date" and rows[0][9] == "Source"
    body = [r for r in rows[1:] if r[0]]
    assert {r[9] for r in body} == {"Expense", "Supplier bill"} and sum(r[10] for r in body) == 23000
    assert next(r for r in body if r[9] == "Expense")[2] == "'=SUM(A1)"                 # typed text never becomes a formula
    only = list(load_workbook(io.BytesIO(ex.export_xlsx(db, OWNER, source="bills"))).active.iter_rows(values_only=True))
    assert [r[9] for r in only[1:] if r[0]] == ["Supplier bill"]
    from tests.unit.test_expense_1 import NOBODY
    err(lambda: ex.export_xlsx(db, NOBODY), "FORBIDDEN")


# ── item 12: repeating expenses ──

def rule(db, org=OWNER, **kw):
    data = {"description": "Office rent", "paid_to": "Landlord", "amount": 450000, "category_id": cat(db), "paid_from": "bank_transfer",
            "repeats": "monthly", "day_of_month": 1, "starts_on": "2026-12-01", **kw}
    return rec.create_rule(db, org, data)


def test_due_days_for_each_kind():
    weekly = {"repeats": "weekly", "day_of_week": 0}
    assert rec.due_on_or_after(weekly, date(2026, 12, 10)) == date(2026, 12, 14) and rec.due_on_or_after(weekly, date(2026, 12, 14)) == date(2026, 12, 14)
    monthly = {"repeats": "monthly", "day_of_month": 31}
    assert rec.due_on_or_after(monthly, date(2026, 2, 5)) == date(2026, 2, 28) and rec.next_after(monthly, date(2026, 2, 28)) == date(2026, 3, 31)
    assert rec.due_on_or_after({"repeats": "monthly", "day_of_month": 1}, date(2026, 12, 2)) == date(2027, 1, 1)
    yearly = {"repeats": "yearly", "month_of_year": 3, "day_of_month": 12}
    assert rec.due_on_or_after(yearly, date(2026, 12, 10)) == date(2027, 3, 12)
    assert rec.label_of({"repeats": "monthly", "day_of_month": 22}) == "Monthly on the 22nd"
    assert rec.label_of({"repeats": "weekly", "day_of_week": 0}) == "Every Monday"
    assert rec.label_of({"repeats": "yearly", "month_of_year": 3, "day_of_month": 12}) == "Every 12 March"


def test_a_rule_is_made_listed_and_waits_for_its_first_due_day():
    db = world()
    r = rule(db)
    assert r["next_due"] == "2027-01-01" and r["status"] == "on" and r["label"] == "Monthly on the 1st"
    got = rec.list_rules(db, OWNER)
    assert got["counts"] == {"on": 1, "all": 1} and got["can"]["manage"] and got["items"][0]["category"]
    assert rec.run_due(db, date(2026, 12, 20)) == {"made": 0, "alerts": 0}


def test_the_due_day_makes_one_expense_waiting_approval_and_never_twice():
    db = world()
    r = rule(db)
    out = rec.run_due(db, date(2027, 1, 1))
    assert out["made"] == 1
    e = db.t["expenses"][-1]
    assert e["status"] == "waiting" and e["spent_on"] == "2027-01-01" and e["amount"] == 450000 and e["recurring_id"] == r["id"]
    assert e["paid_from"] == "bank_transfer" and e["description"] == "Office rent" and e["note"] == "Made by a repeating expense"
    assert rec.run_due(db, date(2027, 1, 1)) == {"made": 0, "alerts": 0}                 # the rule moved on to 1 Feb
    assert db.t["recurring_expenses"][0]["next_due"] == "2027-02-01"
    assert [x["state"] for x in ex.list_expenses(db, OWNER, month="all")["items"]] == ["waiting"]


def test_a_missed_stretch_is_caught_up_and_an_end_date_stops_the_rule():
    db = world()
    rule(db, ends_on="2027-03-15")
    out = rec.run_due(db, date(2027, 4, 2))
    assert out["made"] == 3 and len(db.t["expenses"]) == 3
    r = db.t["recurring_expenses"][0]
    assert r["status"] == "stopped" and r["next_due"] is None


def test_pause_resume_and_stop():
    db = world()
    r = rule(db)
    rec.set_state(db, OWNER, r["id"], "pause")
    assert rec.run_due(db, date(2027, 1, 5))["made"] == 0
    back = rec.set_state(db, OWNER, r["id"], "resume")
    assert back["status"] == "on" and back["next_due"] == "2027-01-01"          # resumed on 10 Dec 2026: nothing old is made
    err(lambda: rec.set_state(db, OWNER, r["id"], "resume"), "INVALID_TRANSITION")
    assert rec.set_state(db, OWNER, r["id"], "stop")["status"] == "stopped"
    err(lambda: rec.update_rule(db, OWNER, r["id"], {}), "INVALID_TRANSITION")


def test_a_change_only_affects_future_expenses():
    db = world()
    r = rule(db)
    rec.run_due(db, date(2027, 1, 1))
    changed = rec.update_rule(db, OWNER, r["id"], {"description": "Office rent", "amount": 500000, "category_id": cat(db),
                                                   "paid_from": "bank_transfer", "repeats": "monthly", "day_of_month": 5, "starts_on": "2026-12-01"})
    assert changed["amount"] == 500000 and db.t["expenses"][0]["amount"] == 450000


def test_who_may_and_what_is_checked():
    db = world()
    from tests.unit.test_expense_1 import CASHIER
    err(lambda: rule(db, CASHIER), "FORBIDDEN")
    err(lambda: rec.list_rules(db, CASHIER), "FORBIDDEN")
    err(lambda: rule(db, repeats="daily"), "VALIDATION_ERROR")
    err(lambda: rule(db, repeats="weekly", day_of_week=9), "VALIDATION_ERROR")
    err(lambda: rule(db, day_of_month=40), "VALIDATION_ERROR")
    err(lambda: rule(db, ends_on="2026-11-01"), "VALIDATION_ERROR")
    err(lambda: rule(db, amount=0), "VALIDATION_ERROR")
    err(lambda: rule(db, category_id="nope"), "VALIDATION_ERROR")
    assert rec.list_rules(db, MGR)["can"]["manage"] is True
