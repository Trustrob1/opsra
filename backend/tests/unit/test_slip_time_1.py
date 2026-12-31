"""SLIP-TIME-1: the till slip shows the time the payment was made."""
from app.services import invoice_pdf_service as pdf


def slip(paid_at):
    return pdf.build_slip_html({"number": "RCT-1", "paid_at": paid_at, "amount": 100, "method": "cash"}, {})


def test_the_time_of_payment_is_printed_in_nigerian_time():
    html = slip("2026-12-31T12:15:07.29269+00:00")
    assert "<span>Date</span><b>31 Dec 2026</b>" in html and "<span>Time</span><b>13:15</b>" in html


def test_a_payment_just_after_midnight_gets_the_right_day():
    html = slip("2026-12-30T23:30:00+00:00")
    assert "31 Dec 2026" in html and "00:30" in html


def test_no_time_is_made_up_for_a_picked_date():
    for value in ("2026-12-31", "2026-12-31T11:00:00+00:00", "2026-12-31T12:00:00+01:00"):
        html = slip(value)
        assert "31 Dec 2026" in html and "<span>Time</span>" not in html


def test_the_pdf_receipt_shows_the_time_too():
    html = pdf.build_html({"number": "RCT-1", "paid_at": "2026-12-31T12:15:07+00:00", "amount": 100}, {}, "receipt")
    assert "31 Dec 2026, 13:15" in html
