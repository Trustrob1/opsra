"""PROCESSED-BY-1: every receipt names the staff member who took the money."""
from app.services import invoice_payment_service as pay
from app.services import invoice_pdf_service as pdf
from app.services import hosp_statement_service as statement
from app.services import invoice_service as inv


def _names(monkeypatch):
    monkeypatch.setattr(inv, "staff_names", lambda db, org, ids: {k: v for k, v in {"u1": "Ada Obi", "u2": "Tunde Ade"}.items() if k in ids})


def test_each_payment_names_its_taker(monkeypatch):
    _names(monkeypatch)
    rows = [{"id": "a", "recorded_by": "u1"}, {"id": "b", "recorded_by": "u2"},
            {"id": "c", "recorded_by": None, "method": "paystack"},
            {"id": "d", "recorded_by": None, "method": "other", "description": "Online payment (Paystack), room 1"},
            {"id": "e", "recorded_by": None, "method": "cash"}]
    assert pay.processed_by(None, "o", rows) == {"a": "Processed by Ada Obi", "b": "Processed by Tunde Ade",
                                                 "c": "Paid online", "d": "Paid online"}


def test_receipt_and_till_slip_show_the_line():
    doc = {"number": "R-1", "amount": 500, "method": "cash", "processed_line": "Processed by <Ada>"}
    for html in (pdf.build_html(doc, {}, "receipt"), pdf.build_slip_html(doc, {})):
        assert "Processed by &lt;Ada&gt;" in html
    assert "Processed by" not in pdf.build_slip_html({**doc, "processed_line": None}, {})


def test_an_invoice_never_shows_it():
    assert "Processed by" not in pdf.build_html({"number": "I-1", "processed_line": "Processed by Ada"}, {}, "invoice")


def test_the_guest_statement_names_each_payment():
    from zoneinfo import ZoneInfo
    r = {"status": "checked_out", "nightly_rates": [], "check_in": "2027-01-01"}
    f = {"room_kobo": 0, "entries": [], "payments": [
        {"id": "a", "amount": 100, "method": "cash", "number": "R-1", "paid_at": "2027-01-01T10:00:00+00:00"},
        {"id": "b", "amount": 50, "method": "pos", "number": "R-2", "paid_at": "2027-01-01T11:00:00+00:00"}]}
    rows, _ = statement._rows(r, f, "1", ZoneInfo("Africa/Lagos"), "2027-01-02", {},
                              who={"a": "Processed by Ada", "b": "Processed by Tunde"})
    assert [x["details"] for x in rows] == [["Receipt R-1", "Processed by Ada"], ["Receipt R-2", "Processed by Tunde"]]
