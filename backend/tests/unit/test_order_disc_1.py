"""ORDER-DISC-1: order discounts (the money rules) and the kitchen screen switch."""
import pytest

from app.services import orders_service as orders
from app.services import order_discount_service as od
from app.services import hospitality_service as hosp
from app.services import report_data as rd


def _line(i, price, qty=1, **extra):
    return {"id": f"l{i}", "price_kobo": price, "quantity": qty, "status": "new", "outlet": "restaurant", **extra}


def test_percent_discount_is_shared_and_adds_up():
    lines = orders.apply_discount([_line(1, 333300), _line(2, 100000, 2, outlet="bar")], {"discount_percent": 10})
    assert sum(ln["discount_kobo"] for ln in lines) == 53330
    t = orders.totals(lines, [])
    assert (t["subtotal_kobo"], t["discount_kobo"], t["total_kobo"]) == (533300, 53330, 479970)


def test_complimentary_and_void_lines_take_no_share():
    lines = orders.apply_discount([_line(1, 500000), _line(2, 200000, comp=True), _line(3, 200000, status="void")],
                                  {"discount_amount_kobo": 100000})
    assert [ln["discount_kobo"] for ln in lines] == [100000, 0, 0]
    assert orders.totals(lines, [])["total_kobo"] == 400000


def test_vat_is_worked_out_after_the_discount():
    lines = orders.apply_discount([_line(1, 100000)], {"discount_percent": 50})
    t = orders.totals(lines, [{"name": "VAT", "percent": 10, "applies_to": "all", "inclusive": False}])
    assert t["total_kobo"] == 55000


def test_reports_count_what_was_paid():
    order = {"total_kobo": 450000, "lines": [_line(1, 500000, discount_kobo=50000)]}
    assert orders.line_net(order["lines"][0]) == 450000
    assert rd.split_order(order) == {"restaurant": 450000}


@pytest.mark.parametrize("body", [{"percent": 100}, {"percent": 0}, {"amount_kobo": 500000}, {"amount_kobo": 0}, {}])
def test_free_or_empty_discounts_are_refused(body):
    with pytest.raises(hosp.HospError):
        od._asked_amount(body, 500000)


def test_amounts():
    assert od._asked_amount({"percent": 10}, 500000) == (10.0, 50000)
    assert od._asked_amount({"amount_kobo": 70000}, 500000) == (None, 70000)


def test_kitchen_screen_is_on_unless_turned_off():
    assert hosp.SETTING_DEFAULTS["kitchen_screen"] is True
