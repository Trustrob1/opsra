"""INV-DELIVERY-1 - an optional delivery fee on quotes and invoices."""
from decimal import Decimal

import pytest

from app.services import invoice_service as inv
from app.services import sale_return_service as returns

LINES = [{"quantity": 2, "unit_price": 1000}]


def test_fee_is_added_after_discount_and_vat_and_takes_neither():
    t = inv.compute_totals(LINES, 200, 7.5, 500)
    assert t["vat_amount"] == Decimal("135.00")
    assert t["delivery_fee"] == Decimal("500.00")
    assert t["total"] == Decimal("2435.00")


def test_no_fee_leaves_the_total_and_the_row_as_before():
    t = inv.compute_totals(LINES)
    assert t["total"] == Decimal("2000.00")
    assert "delivery_fee" not in inv._totals_row(t)


def test_removing_a_fee_is_written():
    assert inv._totals_row(inv.compute_totals(LINES), had_fee=500)["delivery_fee"] == 0


def test_negative_fee_is_refused():
    with pytest.raises(inv.InvoiceError):
        inv.compute_totals(LINES, 0, 0, -1)


def test_a_return_does_not_refund_the_delivery_in_the_item_price():
    prices = returns._unit_prices({"total": 2500, "delivery_fee": 500}, [{"id": "a", "quantity": 2, "line_total": 2000}])
    assert prices["a"] == Decimal("1000.00")
