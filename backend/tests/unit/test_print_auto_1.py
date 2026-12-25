"""PRINT-AUTO-1: an order's receipt lists what was bought."""
from tests.unit.test_opsra_ai_1 import OWNER  # noqa: F401  (same stand-in database as the hotel tests)

from app.services import invoice_payment_service as pay
from app.services import invoice_pdf_service as pdf


class _Q:
    def __init__(self, rows): self.rows = rows
    def select(self, *a): return self
    def eq(self, k, v):
        self.rows = [r for r in self.rows if str(r.get(k)) == str(v)]
        return self
    def limit(self, n): return self
    def execute(self):
        return type("R", (), {"data": self.rows})()


class Db:
    def __init__(self, **t): self.t = t
    def table(self, name): return _Q(list(self.t.get(name, [])))


def test_an_order_receipt_prints_its_items_and_charges():
    line = dict(org_id="o", order_id="ord", status="served", comp=False, created_at="1")
    db = Db(pos_order_lines=[{**line, "id": "1", "name": "Big Campari", "price_kobo": 1800000, "quantity": 2},
                             {**line, "id": "2", "name": "Water", "price_kobo": 70000, "quantity": 1, "comp": True},
                             {**line, "id": "3", "name": "Removed", "price_kobo": 100, "quantity": 1, "status": "void"}],
            pos_orders=[{"id": "ord", "org_id": "o", "charges": [{"name": "Service", "percent": 10.0, "amount_kobo": 360000, "inclusive": False},
                                                              {"name": "VAT", "percent": 7.5, "amount_kobo": 1, "inclusive": True}]}])
    doc = pay.receipt_doc(db, "o", {"pos_order_id": "ord", "amount": 39600, "currency": "NGN", "method": "cash", "number": "R-1"})
    assert [(i["description"], i["quantity"], i["line_total"]) for i in doc["items"]] == [
        ("Big Campari", 2, 36000.0), ("Water (complimentary)", 1, 0.0), ("Service 10%", 1, 3600.0)]
    html = pdf.build_slip_html(doc, {}, False)
    assert "Big Campari" in html and "Removed" not in html and "COPY" not in html
