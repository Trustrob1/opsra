"""PAID-INTO-1: the person recording a bank transfer says which account it reached, and the Sales report shows it."""
from __future__ import annotations

import io
from datetime import timedelta

import pytest

from tests.unit.test_invoices_1 import LEAD, ORG, USER, _plan_allows  # noqa: F401  (autouse fixture)
from tests.unit.test_stock_2 import BED, REP, _no_side_effects  # noqa: F401
from tests.unit.test_sale_1 import OWNER, RITA, _db
from app.services import invoice_payment_service as pay
from app.services import invoice_service as inv
from app.services import payment_approval_service as approvals
from app.services import sale_service as sale
from app.services import sales_report_service as srs

ACCOUNTS = [{"bank_name": "Providus Bank", "account_number": "1111111111", "is_default": True},
            {"bank_name": "Taj Bank", "account_number": "2222222222", "region": None}]


def _setup(confirm=False):
    db, main, _ = _db(confirm)
    inv.save_settings(db, ORG, {"bank_accounts": [dict(a) for a in ACCOUNTS]})
    ids = [a["id"] for a in pay.receiving_accounts(db, ORG)]
    return db, main, ids


def _sell(db, who, main, **payment):
    return sale.create(db, who, {"lead_id": LEAD, "location_id": main["id"], "region": "Abuja Sales",
                                 "items": [{"product_id": BED, "variant": "Queen", "quantity": 1}],
                                 "payment": {"status": "paid", "method": "bank_transfer", **payment}})


@pytest.mark.parametrize("bad", [{}, {"bank_account_id": "nope"}])
def test_a_transfer_without_an_account_saves_nothing(bad):
    db, main, _ = _setup()
    with pytest.raises(inv.InvoiceError) as e:
        _sell(db, RITA, main, **bad)
    assert e.value.field == "payment.bank_account_id"
    assert db.rows("invoices") == [] and db.rows("receipts") == []


def test_the_chosen_account_is_saved_and_cash_needs_none():
    db, main, ids = _setup()
    out = _sell(db, RITA, main, bank_account_id=ids[1])
    assert out["receipt"]["payment_account_label"] == "Taj Bank · 2222222222"
    cash = _sell(db, RITA, main, method="cash")
    assert not cash["receipt"].get("payment_account_label")


def test_no_accounts_saved_or_a_hotel_is_never_asked():
    db, main, _ = _db()
    assert _sell(db, RITA, main)["receipt"]
    db, main, _ = _setup()
    for o in db.rows("organisations"):
        o["vertical"] = "hospitality"
    assert pay.receiving_accounts(db, ORG) == []


def test_a_held_payment_keeps_the_account_and_old_ones_can_still_be_confirmed():
    db, main, ids = _setup(confirm=True)
    held = _sell(db, RITA, main, bank_account_id=ids[1])["pending_payment"]
    assert held["paid_into"] == "Taj Bank · 2222222222"
    assert approvals.approve(db, OWNER, held["id"])["receipt"]["payment_account_label"] == "Taj Bank · 2222222222"
    old = _sell(db, RITA, main, bank_account_id=ids[0])["pending_payment"]
    for a in db.rows("payment_approvals"):
        if a["id"] == old["id"]:
            a["payload"].pop("bank_account_id")   # recorded before this change
    assert approvals.approve(db, OWNER, old["id"])["receipt"]


def test_a_manager_can_fill_it_in_later():
    db, main, ids = _setup()
    rid = _sell(db, RITA, main, bank_account_id=ids[0])["receipt"]["id"]
    assert pay.set_receipt_account(db, ORG, USER, rid, ids[1])["payment_account_label"] == "Taj Bank · 2222222222"
    with pytest.raises(inv.InvoiceError):
        pay.set_receipt_account(db, ORG, USER, rid, "nope")


def test_report_shows_invoice_receipt_bank_and_account():
    db, main, ids = _setup()
    out = _sell(db, RITA, main, bank_account_id=ids[1])
    doc, rct = out["invoice"], out["receipt"]
    sold = {"sale_date": str(inv.today()), "amount": 400000, "units": 1, "invoice_id": doc["id"], "model": "Bed"}
    sheet = {"sale_date": str(inv.today()), "amount": 5, "units": 1, "model": "Bed"}
    rows = srs.attach_payments(db, ORG, [sold, sheet])
    assert (rows[0]["invoice_no"], rows[0]["receipt_no"], rows[0]["bank"], rows[0]["account_no"]) == (
        doc["number"], rct["number"], "Taj Bank", "2222222222")
    assert (rows[1]["invoice_no"], rows[1]["bank"]) == ("", srs.NOT_RECORDED)
    day = str(inv.today())
    payments = srs.fetch_payments(db, ORG, day, day)
    report = srs.build_report(rows, org_name="R", date_from=day, date_to=day, filters={}, payments=payments)
    assert report["by_account"] == [{"bank": "Taj Bank", "account_no": "2222222222", "payments": 1, "amount": 400000.0}]
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(srs.to_xlsx(report)))
    head = [c.value for c in wb["All sales"][5]]
    assert head[-5:] == ["Invoice no.", "Receipt no.", "Date paid", "Bank", "Account number"]
    row = [c.value for c in wb["All sales"][6]][-5:]
    assert row[:2] + row[3:] == [doc["number"], rct["number"], "Taj Bank", "2222222222"]
    assert row[2].date() == inv.today()
    assert wb["By bank account"]["D5"].value == 400000
    html = srs.to_html(report)
    assert "Money received by bank account" in html and "2222222222" in html


def test_a_manager_can_correct_the_date_paid_and_the_sale_moves():
    db, main, ids = _setup()
    rid = _sell(db, RITA, main, bank_account_id=ids[0])["receipt"]["id"]
    day = inv.today() - timedelta(days=3)
    out = pay.set_receipt_account(db, ORG, USER, rid, paid_at=day)
    assert out["paid_at"].startswith(str(day)) and "payment_account_label" not in out
    assert [x for x in db.rows("receipts") if x["id"] == rid][0]["payment_account_label"] == "Providus Bank · 1111111111"
    with pytest.raises(inv.InvoiceError):
        pay.set_receipt_account(db, ORG, USER, rid, paid_at=inv.today() + timedelta(days=5))
    with pytest.raises(inv.InvoiceError):
        pay.set_receipt_account(db, ORG, USER, rid)


@pytest.mark.parametrize("key", ["invoice_id", "receipt_id"])
def test_the_sale_date_follows_a_corrected_payment_date(key):
    from app.services import invoice_sales_service as sales
    db, main, ids = _setup()
    rct = _sell(db, RITA, main, bank_account_id=ids[0])["receipt"]
    if key == "receipt_id":
        rct["invoice_id"] = None
        for x in db.rows("receipts"):
            x["invoice_id"] = None
    db.table("direct_sales").insert({"org_id": ORG, key: rct["invoice_id" if key == "invoice_id" else "id"],
                                     "import_source": sales.SOURCE, "sale_date": str(inv.today())}).execute()
    day = inv.today() - timedelta(days=3)
    pay.set_receipt_account(db, ORG, USER, rct["id"], paid_at=day)
    assert [x["sale_date"] for x in db.rows("direct_sales") if x.get(key)] == [str(day)]
