"""DISCOUNT-1: preset offers and manager-approved extra discounts."""
from decimal import Decimal
import pytest
from app.services import discount_service as ds
from app.services import invoice_service as inv
from app.services import invoice_stock_service as inv_stock
from app.services import invoice_payment_service as pay


class _Res:
    def __init__(self, data): self.data = data


class _Q:
    def __init__(self, db, t): self.db, self.t, self.f, self.op, self.payload = db, t, [], "select", None
    def select(self, *a, **k): return self
    def eq(self, c, v):
        if c != "org_id": self.f.append(lambda r: str(r.get(c)) == str(v))
        return self
    def in_(self, c, vs): vs = [str(v) for v in vs]; self.f.append(lambda r: str(r.get(c)) in vs); return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def insert(self, row): self.op, self.payload = "insert", row; return self
    def update(self, patch): self.op, self.payload = "update", patch; return self
    def delete(self): self.op = "delete"; return self
    def execute(self):
        rows = self.db.tables.setdefault(self.t, [])
        if self.op == "insert":
            row = {"id": f"n{len(rows) + 1}", **self.payload}; rows.append(row); return _Res([dict(row)])
        hit = [r for r in rows if all(f(r) for f in self.f)]
        if self.op == "update":
            for r in hit: r.update(self.payload)
        if self.op == "delete":
            ids = {r["id"] for r in hit}; rows[:] = [r for r in rows if r["id"] not in ids]
        return _Res([dict(r) for r in hit])


class _DB:
    def __init__(self, **t): self.tables = {k: [dict(r) for r in v] for k, v in t.items()}
    def table(self, n): return _Q(self, n)


VARIANTS = [{"title": "Queen", "price": 1000}, {"title": "King", "price": 2000}]
OWNER = {"org_id": "o", "id": "m1", "roles": {"template": "owner"}}
REP = {"org_id": "o", "id": "r1", "roles": {"template": "sales_rep"}}


def _db(**extra):
    return _DB(products=[{"id": "p1", "title": "Bed", "price": 1000, "variants": VARIANTS, "is_active": True},
                         {"id": "p2", "title": "Pillow", "price": 500, "variants": None, "is_active": True}],
               product_offers=[], invoices=[], users=[{"id": "r1", "full_name": "Khadijat"}], notifications=[], **extra)


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    monkeypatch.setattr(inv, "_audit", lambda *a, **k: None)
    monkeypatch.setattr(inv_stock, "_manager_ids", lambda db, org: ["m1"])


def test_offer_price_percent_amount_and_floor():
    assert ds.offer_price(8000000, "percent", 10) == Decimal("7200000.00")
    assert ds.offer_price(945000, "amount", 50000) == Decimal("895000.00")
    assert ds.offer_price(100, "amount", 500) == Decimal("0.00")


def test_set_offer_validates_saves_replaces_and_clears():
    db = _db()
    assert ds.set_offer(db, "o", "p1", "Queen", "percent", 10)["price"] == 900.0
    ds.set_offer(db, "o", "p1", "Queen", "amount", 100)                      # replaces, one row
    assert len(db.tables["product_offers"]) == 1 and db.tables["product_offers"][0]["kind"] == "amount"
    with pytest.raises(ds.StockError):
        ds.set_offer(db, "o", "p1", "Queen", "percent", 100)                 # not 100%
    with pytest.raises(ds.StockError):
        ds.set_offer(db, "o", "p1", "Queen", "amount", 1000)                 # not the whole price
    with pytest.raises(ds.StockError):
        ds.set_offer(db, "o", "p1", "Giant", "percent", 5)                   # not one of its sizes
    with pytest.raises(ds.StockError):
        ds.set_offer(db, "o", "nope", "", "percent", 5)
    assert ds.set_offer(db, "o", "p1", "Queen", None, None) == {"cleared": True} and db.tables["product_offers"] == []
    assert ds.set_offer(db, "o", "p2", "", "percent", 20)["price"] == 400.0   # a one-size product


def test_till_gets_offer_prices_and_labels():
    db = _db()
    ds.set_offer(db, "o", "p1", "Queen", "percent", 10); ds.set_offer(db, "o", "p2", "", "amount", 50)
    shaped = [{"id": "p1", "price": 1000, "sizes": inv.product_sizes(db.tables["products"][0])}, {"id": "p2", "price": 500, "sizes": []}]
    ds.attach_to_products(db, "o", shaped)
    assert shaped[0]["sizes"][0]["offer_price"] == 900.0 and shaped[0]["sizes"][0]["offer_label"] == "10% off"
    assert "offer_price" not in shaped[0]["sizes"][1]
    assert shaped[1]["offer_price"] == 450.0 and shaped[1]["offer_label"] == "₦50 off"


def test_extra_is_only_what_goes_beyond_the_offer():
    db = _db(); ds.set_offer(db, "o", "p1", "Queen", "percent", 10)
    doc = {"discount": 0, "items": [{"product_id": "p1", "variant": "Queen", "quantity": 1, "unit_price": 900}]}
    assert ds.extra_for_doc(db, "o", doc) == 0                                # sold at the offer: nothing extra
    doc["items"][0]["unit_price"] = 800                                       # price edited 100 under the offer price
    assert ds.extra_for_doc(db, "o", doc) == Decimal("100.00")
    doc["items"][0].update(quantity=3)
    doc["discount"] = 50                                                      # plus a typed discount
    assert ds.extra_for_doc(db, "o", doc) == Decimal("350.00")
    assert ds.extra_for_doc(db, "o", {"discount": 20, "items": [{"description": "typed", "quantity": 1, "unit_price": 5}]}) == Decimal("20.00")
    plain = {"discount": 0, "items": [{"product_id": "p1", "variant": "King", "quantity": 1, "unit_price": 1900}]}   # no offer on King
    assert ds.extra_for_doc(db, "o", plain) == Decimal("100.00")


def test_only_managers_skip_the_approval():
    assert ds.needs_approval(REP) and not ds.needs_approval(OWNER)


def _pending(db):
    db.tables["invoices"].append({"id": "i1", "status": "issued", "customer_name": "Chinedu", "total": 7575000, "discount": 500000, "location_id": "l1"})
    ds.request(db, REP, db.tables["invoices"][0], Decimal("500000"), "  repeat   customer ")


def test_request_notifies_managers_and_lists_it(monkeypatch):
    monkeypatch.setattr(ds.stock, "list_locations", lambda db, org: [{"id": "l1", "name": "Lekki Showroom"}])
    db = _db(); _pending(db)
    inv_row = db.tables["invoices"][0]
    assert inv_row["discount_approval"] == "pending" and inv_row["discount_reason"] == "repeat customer"
    assert db.tables["notifications"][0]["user_id"] == "m1" and "Khadijat" in db.tables["notifications"][0]["body"]
    got = ds.pending(db, "o")
    assert got[0]["rep_name"] == "Khadijat" and got[0]["extra"] == 500000 and got[0]["percent"] == 6.2 and got[0]["location"] == "Lekki Showroom"
    assert ds.pending_count(db, "o") == 1


def test_approve_is_for_managers_once_and_tells_the_rep(monkeypatch):
    monkeypatch.setattr(inv, "get_doc", lambda db, org, i: {"id": i})
    db = _db(); _pending(db)
    with pytest.raises(inv.InvoiceError):
        ds.approve(db, REP, "i1")
    ds.approve(db, OWNER, "i1")
    assert db.tables["invoices"][0]["discount_approval"] == "approved"
    assert any(n["user_id"] == "r1" and "approved" in n["body"] for n in db.tables["notifications"])
    with pytest.raises(inv.InvoiceError):
        ds.approve(db, OWNER, "i1")                                           # already decided


def test_decline_cancels_the_sale_and_releases_the_goods(monkeypatch):
    calls = []
    monkeypatch.setattr(inv, "void", lambda db, org, uid, i, reason: calls.append(("void", i, reason)))
    monkeypatch.setattr(inv, "delete_draft", lambda db, org, uid, i: calls.append(("delete", i)))
    monkeypatch.setattr(inv_stock, "undo_issue", lambda db, org, uid, i: calls.append(("undo", i)))
    db = _db(); _pending(db)
    ds.reject(db, OWNER, "i1", "Too deep")
    assert calls[0][0] == "void" and "Too deep" in calls[0][2]
    assert db.tables["invoices"][0]["discount_approval"] == "rejected"
    assert any(n["user_id"] == "r1" and "declined" in n["body"] for n in db.tables["notifications"])
    db2 = _db(); _pending(db2); db2.tables["invoices"][0]["status"] = "draft"; calls.clear()
    ds.reject(db2, OWNER, "i1"); assert [c[0] for c in calls] == ["undo", "delete"]


def test_no_payment_while_a_discount_waits(monkeypatch):
    monkeypatch.setattr(inv, "get_doc", lambda db, org, i: {"doc_type": "invoice", "status": "issued", "discount_approval": "pending"})
    with pytest.raises(inv.InvoiceError) as e:
        pay.record_payment(object(), "o", "u", "i1", {"amount": 1, "method": "cash"})
    assert "approve" in e.value.message


def test_a_missing_offers_table_never_breaks_the_till():
    class _Boom:
        def table(self, n): raise RuntimeError("relation does not exist")
    assert ds.offers(_Boom(), "o") == {} and ds.pending_count(_Boom(), "o") == 0
