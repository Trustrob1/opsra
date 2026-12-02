"""PO-2: supplier bills (record only, compare-and-set) and reorder suggestions."""
import pytest
from app.services import supplier_bill_service as bills
from app.services import purchase_order_service as po


class _Res:
    def __init__(self, data): self.data = data


class _Q:
    def __init__(self, db, table):
        self.db, self.t, self.f, self.op, self.payload = db, table, [], "select", None
    def select(self, *a, **k): return self
    def eq(self, c, v):
        if c != "org_id":   # the fake holds one business only
            self.f.append(lambda r: str(r.get(c)) == str(v))
        return self
    def in_(self, c, vs): vs = [str(v) for v in vs]; self.f.append(lambda r: str(r.get(c)) in vs); return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def insert(self, row): self.op, self.payload = "insert", row; return self
    def update(self, patch): self.op, self.payload = "update", patch; return self
    def execute(self):
        rows = self.db.tables.setdefault(self.t, [])
        if self.op == "insert":
            row = {"id": f"id{len(rows) + 1}", "status": "open", **self.payload}
            rows.append(row); return _Res([row])
        hit = [r for r in rows if all(f(r) for f in self.f)]
        if self.op == "update":
            for r in hit: r.update(self.payload)
        return _Res([dict(r) for r in hit])


class _DB:
    def __init__(self, **tables): self.tables = {k: [dict(r) for r in v] for k, v in tables.items()}
    def table(self, name): return _Q(self, name)


def _db():
    return _DB(suppliers=[{"id": "s1", "name": "John King"}],
               purchase_orders=[{"id": "p1", "number": "PO-0001", "supplier_id": "s1", "location_id": "l1", "status": "ordered"}])


def test_bill_follows_the_order_supplier_and_validates():
    db = _db()
    b = bills.create(db, "o1", "u1", {"po_id": "p1", "amount": "10200000", "bill_date": "2026-12-01", "due_date": "2026-12-15"})
    assert b["supplier_name"] == "John King" and b["po_number"] == "PO-0001" and b["amount"] == 10200000.0 and b["status"] == "open"
    with pytest.raises(bills.StockError):
        bills.create(db, "o1", "u1", {"supplier_id": "s1", "amount": "0"})
    with pytest.raises(bills.StockError):
        bills.create(db, "o1", "u1", {"supplier_id": "s1", "amount": "5", "bill_date": "2026-12-10", "due_date": "2026-12-01"})
    with pytest.raises(bills.StockError):
        bills.create(db, "o1", "u1", {"amount": "5"})                       # no supplier and no order


def test_pay_once_only():
    db = _db()
    b = bills.create(db, "o1", "u1", {"supplier_id": "s1", "amount": "5000"})
    paid = bills.pay(db, "o1", b["id"], {"paid_at": "2026-12-02", "note": "Bank transfer"})
    assert paid["status"] == "paid" and paid["paid_note"] == "Bank transfer"
    with pytest.raises(bills.StockError) as e:
        bills.pay(db, "o1", b["id"], {})
    assert e.value.status == 409
    with pytest.raises(bills.StockError):
        bills.void(db, "o1", b["id"])


def test_list_totals_and_overdue_first():
    db = _db()
    a = bills.create(db, "o1", "u1", {"supplier_id": "s1", "amount": "100", "bill_date": "2020-01-01", "due_date": "2020-02-01"})
    bills.create(db, "o1", "u1", {"supplier_id": "s1", "amount": "50", "bill_date": "2099-01-01", "due_date": "2099-02-01"})
    c = bills.create(db, "o1", "u1", {"supplier_id": "s1", "amount": "25"})
    bills.pay(db, "o1", c["id"], {})
    out = bills.list_bills(db, "o1")
    assert out["open_count"] == 2 and out["open_total"] == 150.0 and out["overdue_count"] == 1
    assert out["items"][0]["id"] == a["id"] and out["items"][-1]["status"] == "paid"


def _stock_db():
    return _DB(
        stock_items=[{"id": "i1", "product_id": "pr1", "variant": "Queen", "reorder_level": 5, "cost_price": "30000"},
                     {"id": "i2", "product_id": "pr1", "variant": "King", "reorder_level": 5, "cost_price": None},
                     {"id": "i3", "product_id": "pr2", "variant": "", "reorder_level": None, "cost_price": None},
                     {"id": "i4", "product_id": "pr3", "variant": "", "reorder_level": 0, "cost_price": None}],
        stock_levels=[{"item_id": "i1", "location_id": "l1", "on_hand": 3, "held": 1, "sold_pending": 0},     # available 2
                      {"item_id": "i2", "location_id": "l1", "on_hand": 20, "held": 0, "sold_pending": 0},    # fine
                      {"item_id": "i3", "location_id": "l1", "on_hand": 0, "held": 0, "sold_pending": 0},     # default level applies
                      {"item_id": "i4", "location_id": "l1", "on_hand": 0, "held": 0, "sold_pending": 0}],    # level 0: not suggested
        purchase_orders=[], purchase_order_items=[])


def _patch(monkeypatch, db):
    monkeypatch.setattr(po.stock, "_location", lambda d, o, l: {"id": l})
    monkeypatch.setattr(po.stock, "get_settings", lambda d, o: {"default_reorder_level": 4})
    monkeypatch.setattr(po.stock, "_products", lambda d, o, ids=None: [{"id": "pr1", "title": "Bed", "is_active": True}, {"id": "pr2", "title": "Pillow", "is_active": True}])


def test_reorder_suggestions_reach_twice_the_level(monkeypatch):
    db = _stock_db(); _patch(monkeypatch, db)
    out = po.reorder_suggestions(db, "o1", "l1")
    got = {(r["title"], r["variant"]): r for r in out}
    assert set(got) == {("Bed", "Queen"), ("Pillow", "")}
    assert got[("Bed", "Queen")]["suggested"] == 8 and got[("Bed", "Queen")]["unit_cost"] == 30000.0     # 2*5 - 2
    assert got[("Pillow", "")]["suggested"] == 8 and got[("Pillow", "")]["reorder"] == 4                 # business default 4


def test_reorder_suggestions_subtract_what_is_on_order(monkeypatch):
    db = _stock_db(); _patch(monkeypatch, db)
    db.tables["purchase_orders"].append({"id": "p9", "location_id": "l1", "status": "ordered"})
    db.tables["purchase_order_items"].append({"po_id": "p9", "product_id": "pr1", "variant": "Queen", "qty_ordered": 10, "qty_received": 4})
    out = po.reorder_suggestions(db, "o1", "l1")
    queen = [r for r in out if r["variant"] == "Queen"][0]
    assert queen["on_order"] == 6 and queen["suggested"] == 2                    # wants 8, 6 still to come -> order 2 more
