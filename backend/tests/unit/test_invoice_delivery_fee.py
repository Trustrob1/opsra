"""INV-DELIVERY-1 - an optional delivery fee on quotes and invoices."""
from decimal import Decimal

import pytest

from app.services import invoice_pdf_service as pdf
from app.services import invoice_service as inv

LINES = [{"quantity": 2, "unit_price": 1000}]


def test_fee_is_kept_and_never_part_of_the_total():
    t = inv.compute_totals(LINES, 200, 7.5, 500)
    assert t["vat_amount"] == Decimal("135.00")
    assert t["delivery_fee"] == Decimal("500.00")
    assert t["total"] == Decimal("1935.00")


def test_no_fee_leaves_the_total_and_the_row_as_before():
    t = inv.compute_totals(LINES)
    assert t["total"] == Decimal("2000.00")
    assert "delivery_fee" not in inv._totals_row(t)


def test_removing_a_fee_is_written():
    assert inv._totals_row(inv.compute_totals(LINES), had_fee=500)["delivery_fee"] == 0


def test_negative_fee_is_refused():
    with pytest.raises(inv.InvoiceError):
        inv.compute_totals(LINES, 0, 0, -1)


def test_invoice_and_slip_show_the_fee_apart_from_the_money():
    doc = {"delivery_fee": 500, "total": 2000, "subtotal": 2000, "items": [], "number": "INV-1"}
    html = pdf.build_html(doc, {}, "invoice")
    assert "Delivery fee" in html and pdf.DELIVERY_NOTE in html and "2,500" not in html
    slip = pdf.build_slip_html({"invoice_delivery_fee": 500, "invoice_total": 2000, "amount": 2000, "number": "R-1"}, {})
    assert pdf.DELIVERY_NOTE in slip and "2,500" not in slip
