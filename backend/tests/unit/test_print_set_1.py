"""PRINT-SET-1 and PAY-DONE-1: 58 mm slips; a desk service paid by POS needs its terminal before anything is saved."""
import pytest

from app.services import hospitality_guest_services as gs
from app.services import invoice_pdf_service as pdf


def test_slip_width_follows_the_paper():
    doc = {"number": "R-1", "amount": 100, "currency": "NGN", "method": "cash"}
    assert "size: 80mm auto" in pdf.build_slip_html(doc, {})
    small = pdf.build_slip_html(doc, {}, paper=58)
    assert "size: 58mm auto" in small and "width: 58mm" in small and "80mm" not in small


def test_no_terminal_means_nothing_is_saved(monkeypatch):
    saved = []
    r = {"id": "q", "status": "confirmed", "kind": "service", "total_kobo": 660000, "title": "Laundry", "reservation_id": "res"}
    monkeypatch.setattr(gs, "_mine", lambda *a: r)
    monkeypatch.setattr(gs, "_pay_states", lambda *a: {})
    monkeypatch.setattr(gs.rs, "_reservation", lambda *a: {"property_id": "p"})
    monkeypatch.setattr(gs.folio, "list_accounts", lambda *a, **k: [{"id": "t1", "kind": "pos", "label": "Till 1"}])
    monkeypatch.setattr(gs.folio, "add_entry", lambda *a, **k: saved.append("charge"))
    monkeypatch.setattr(gs, "_move", lambda *a: saved.append("done"))
    with pytest.raises(gs.hosp.HospError) as e:
        gs.finish(None, "o", "u", "q", None, "pos")
    assert "POS terminal" in str(e.value) and saved == []
