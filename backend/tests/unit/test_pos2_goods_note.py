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


# ---- RECEIPT-1: items on the A4 receipt, and the 80 mm slip
_DOC = {"number": "RC-9", "amount": "845000", "paid_at": "2026-12-02", "method": "cash", "customer_name": "Ada <b>",
        "invoice_number": "INV-9", "invoice_total": "1690000", "invoice_balance": "845000",
        "items": [{"description": "Bed - Queen", "quantity": "2", "unit_price": "845000", "line_total": "1690000"}],
        "goods_note": "1 x Bed from Abuja Showroom, customer collects from Abuja Showroom."}


def test_a4_receipt_lists_items():
    html = pdf.build_html(_DOC, {}, "receipt")
    assert "Bed - Queen" in html and "Invoice total" in html and "Amount paid" in html and "Balance still due" in html


def test_slip_is_80mm_and_escaped():
    html = pdf.build_slip_html(_DOC, {"business_name": "Royal Rest"}, copy=False)
    assert "80mm" in html and "Bed - Queen" in html and "Balance due" in html and "customer collects" in html
    assert "Ada <b>" not in html and "Ada &lt;b&gt;" in html
    assert "COPY" not in html
    assert "*** COPY ***" in pdf.build_slip_html(_DOC, {}, copy=True)
    assert "*** VOID ***" in pdf.build_slip_html({**_DOC, "voided_at": "2026-12-03"}, {}, copy=True)


def test_slip_without_items_still_prints():
    html = pdf.build_slip_html({"number": "RC-1", "amount": "100", "description": "Deposit"}, {}, False)
    assert "Deposit" in html and "PAID" in html
