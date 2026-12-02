"""POS-2: goods taken from another location are written on the receipt."""
from app.services import invoice_payment_service as pay
from app.services import invoice_pdf_service as pdf


class _Inv:
    pass


def test_receipt_doc_carries_goods_lines(monkeypatch):
    doc = {"id": "i1", "number": "INV-1", "total": "100", "notes": "Thanks\nGoods: 1 x Bed - RV King from Abuja Warehouse, customer collects from Abuja Warehouse.",
           "customer_phone": "080"}
    monkeypatch.setattr(pay.inv, "_one", lambda *a, **k: doc)
    monkeypatch.setattr(pay, "receipts_for_invoice", lambda *a, **k: [])
    out = pay.receipt_doc(None, "o1", {"invoice_id": "i1", "amount": "100", "paid_at": "2026-12-02", "created_at": "x"})
    assert out["goods_note"].startswith("1 x Bed - RV King from Abuja Warehouse")
    assert "Thanks" not in out["goods_note"]


def test_receipt_doc_without_goods_has_no_note(monkeypatch):
    doc = {"id": "i1", "number": "INV-1", "total": "100", "notes": "Just a note"}
    monkeypatch.setattr(pay.inv, "_one", lambda *a, **k: doc)
    monkeypatch.setattr(pay, "receipts_for_invoice", lambda *a, **k: [])
    out = pay.receipt_doc(None, "o1", {"invoice_id": "i1", "amount": "100", "paid_at": "2026-12-02", "created_at": "x"})
    assert "goods_note" not in out


def test_receipt_pdf_shows_goods_box():
    html = pdf.build_html({"number": "RC-1", "amount": "100", "goods_note": "1 x Bed from Abuja, delivered from Abuja."}, {}, "receipt")
    assert ">Goods<" in html and "delivered from Abuja" in html
    plain = pdf.build_html({"number": "RC-2", "amount": "100"}, {}, "receipt")
    assert ">Goods<" not in plain
