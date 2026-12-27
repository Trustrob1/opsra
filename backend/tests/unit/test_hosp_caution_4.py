"""CAUTION-4: the deposit is shown with the payment it was handed over with."""
from app.services import hospitality_caution_service as caution
from app.services import invoice_pdf_service as pdf

ROW = {"received_at": "2026-12-27T02:13:00+00:00", "method": "bank_transfer", "payment_account_label": "Moniepoint",
       "received_kobo": 1_000_000, "damage_used_kobo": 0, "bill_kobo": 0}
PAY = {"id": "p1", "paid_at": "2026-12-27T01:59:45+00:00", "method": "bank_transfer", "payment_account_label": "Moniepoint"}


def test_matches_the_payment_made_together_and_no_other():
    assert caution.paid_with(ROW, [PAY])["id"] == "p1"
    for change in ({"paid_at": "2026-12-26T01:00:00+00:00"}, {"method": "cash"}, {"payment_account_label": "FG1 OPAY"},
                   {"voided_at": "x"}, {"reference": caution.MARK}):
        assert caution.paid_with(ROW, [{**PAY, **change}]) is None


def test_part_already_moved_to_the_bill_is_not_shown_twice():
    assert caution.shown_on_ledger({**ROW, "bill_kobo": 300_000, "damage_used_kobo": 200_000}) == 500_000


def test_the_receipt_adds_the_deposit_to_what_was_paid():
    foot = pdf._paid_rows({"amount": 40000, "caution_amount": 10000}, "NGN")
    assert "Total paid" in foot and "50,000.00" in foot and "refundable" in foot
    assert "Total paid" not in pdf._paid_rows({"amount": 40000}, "NGN")
    slip = pdf.build_slip_html({"amount": 40000, "caution_amount": 10000, "currency": "NGN", "number": "RCT-1"}, {}, False, 80)
    assert "TOTAL PAID" in slip and "50,000.00" in slip
