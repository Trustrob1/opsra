"""COUNT-1: stock counts and barcode look-up."""
import pytest

from app.services import inventory_service as stock
from app.services import invoice_service as inv
from app.services import stock_count_service as sc

ORG = "org-1"
LOC = "loc-1"


class Q:
    def __init__(self, db, name):
        self.db, self.name, self.f, self.op, self.payload = db, name, [], "select", None

    def select(self, *a, **k): return self
    def eq(self, c, v): self.f.append((c, "eq", v)); return self
    def in_(self, c, v): self.f.append((c, "in", list(v))); return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def insert(self, p): self.op, self.payload = "insert", p; return self
    def update(self, p): self.op, self.payload = "update", p; return self

    def _match(self, r):
        for c, o, v in self.f:
            x = r.get(c)
            if o == "eq" and str(x) != str(v): return False
            if o == "in" and x not in v: return False
        return True

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        if self.op == "insert":
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            out = []
            for p in items:
                r = dict(p); r.setdefault("id", f"{self.name}-{len(rows) + 1}"); r.setdefault("status", "open") if self.name == "stock_counts" else None
                r.setdefault("started_at", "2026-12-02T09:00:00+00:00") if self.name == "stock_counts" else None
                rows.append(r); out.append(dict(r))
            return type("R", (), {"data": out})()
        hit = [r for r in rows if self._match(r)]
        if self.op == "update":
            for r in hit: r.update(self.payload)
        return type("R", (), {"data": [dict(r) for r in hit]})()


class FakeDB:
    def __init__(self, **t): self.t = {k: [dict(r) for r in v] for k, v in t.items()}
    def table(self, n): return Q(self, n)


def make():
    return FakeDB(
        stock_locations=[{"id": LOC, "org_id": ORG, "name": "Lagos Warehouse", "is_active": True}],
        stock_items=[{"id": "i1", "org_id": ORG, "product_id": "p1", "variant": "Queen", "sku": "EC-Q", "barcode": "111"},
                     {"id": "i2", "org_id": ORG, "product_id": "p1", "variant": "King", "sku": "EC-K", "barcode": None},
                     {"id": "i3", "org_id": ORG, "product_id": "p2", "variant": "", "sku": None, "barcode": "333"}],
        stock_levels=[{"org_id": ORG, "item_id": "i1", "location_id": LOC, "on_hand": 6, "held": 0, "sold_pending": 0},
                      {"org_id": ORG, "item_id": "i2", "location_id": LOC, "on_hand": 2, "held": 1, "sold_pending": 0},
                      {"org_id": ORG, "item_id": "i3", "location_id": LOC, "on_hand": 120, "held": 0, "sold_pending": 0}],
        products=[{"id": "p1", "org_id": ORG, "title": "Elite Cool", "price": 100, "variants": [], "is_active": True},
                  {"id": "p2", "org_id": ORG, "title": "Hotel Pillow", "price": 10, "variants": [], "is_active": True}],
        stock_counts=[], stock_count_lines=[], users=[])


@pytest.fixture(autouse=True)
def wired(monkeypatch):
    calls = []
    monkeypatch.setattr(stock, "_require_on", lambda db, org: {"enabled": True})
    monkeypatch.setattr(stock, "_products", lambda db, org, ids: [p for p in db_holder[0].t["products"] if p["id"] in ids])
    monkeypatch.setattr(stock, "adjust_many", lambda db, org, uid, body: calls.append(body) or {})
    return calls


db_holder = [None]


def fresh():
    db = make(); db_holder[0] = db
    return db


def line(c, title, variant=""):
    return next(l for l in c["lines"] if l["title"] == title and l["variant"] == variant)


def test_start_copies_the_system_numbers():
    db = fresh()
    c = sc.start(db, ORG, "u1", LOC)
    assert c["total_lines"] == 3 and c["counted_lines"] == 0 and c["location_name"] == "Lagos Warehouse"
    assert line(c, "Elite Cool", "Queen")["system_qty"] == 6 and line(c, "Hotel Pillow")["barcode"] == "333"


def test_one_open_count_per_location():
    db = fresh(); sc.start(db, ORG, "u1", LOC)
    with pytest.raises(inv.InvoiceError):
        sc.start(db, ORG, "u1", LOC)


def test_nothing_to_count_is_explained():
    db = fresh(); db.t["stock_levels"] = []
    with pytest.raises(inv.InvoiceError) as e:
        sc.start(db, ORG, "u1", LOC)
    assert "Receive stock" in e.value.message


def test_save_shows_difference_against_stock_now():
    db = fresh(); c = sc.start(db, ORG, "u1", LOC)
    q, k = line(c, "Elite Cool", "Queen"), line(c, "Elite Cool", "King")
    db.t["stock_levels"][0]["on_hand"] = 5          # a sale happened after the count started
    out = sc.save_counts(db, ORG, c["id"], [{"line_id": q["id"], "counted": 5}, {"line_id": k["id"], "counted": 1}])
    assert line(out, "Elite Cool", "Queen")["difference"] == 0 and line(out, "Elite Cool", "King")["difference"] == -1
    assert out["counted_lines"] == 2 and out["changes"] == 1


def test_clearing_a_line_makes_it_not_counted():
    db = fresh(); c = sc.start(db, ORG, "u1", LOC); p = line(c, "Hotel Pillow")
    sc.save_counts(db, ORG, c["id"], [{"line_id": p["id"], "counted": 118}])
    out = sc.save_counts(db, ORG, c["id"], [{"line_id": p["id"], "counted": None}])
    assert out["counted_lines"] == 0 and line(out, "Hotel Pillow")["difference"] is None


def test_bad_numbers_refused():
    db = fresh(); c = sc.start(db, ORG, "u1", LOC)
    with pytest.raises(inv.InvoiceError):
        sc.save_counts(db, ORG, c["id"], [{"line_id": line(c, "Hotel Pillow")["id"], "counted": -1}])
    with pytest.raises(inv.InvoiceError):
        sc.save_counts(db, ORG, c["id"], [{"line_id": line(c, "Hotel Pillow")["id"], "counted": "abc"}])


def test_finish_adjusts_only_counted_lines_that_differ(wired):
    db = fresh(); c = sc.start(db, ORG, "u1", LOC)
    sc.save_counts(db, ORG, c["id"], [{"line_id": line(c, "Elite Cool", "Queen")["id"], "counted": 6},   # matches
                                      {"line_id": line(c, "Hotel Pillow")["id"], "counted": 118}])      # -2; King not counted
    out = sc.finish(db, ORG, "u1", c["id"])
    assert out["status"] == "finished" and out["adjusted"] == 1
    body = wired[0]
    assert body["reason"] == "recount" and body["location_id"] == LOC
    assert body["lines"] == [{"product_id": "p2", "variant": "", "mode": "set", "quantity": 118}]


def test_finish_needs_something_counted_and_cannot_repeat():
    db = fresh(); c = sc.start(db, ORG, "u1", LOC)
    with pytest.raises(inv.InvoiceError):
        sc.finish(db, ORG, "u1", c["id"])
    sc.save_counts(db, ORG, c["id"], [{"line_id": line(c, "Hotel Pillow")["id"], "counted": 120}])
    sc.finish(db, ORG, "u1", c["id"])
    with pytest.raises(inv.InvoiceError):
        sc.finish(db, ORG, "u1", c["id"])


def test_a_failed_adjust_leaves_the_count_open(monkeypatch):
    db = fresh(); c = sc.start(db, ORG, "u1", LOC)
    sc.save_counts(db, ORG, c["id"], [{"line_id": line(c, "Elite Cool", "King")["id"], "counted": 0}])
    def boom(*a, **k): raise stock.StockError("STOCK_SHORT", "held", 422, "quantity")
    monkeypatch.setattr(stock, "adjust_many", boom)
    with pytest.raises(inv.InvoiceError):
        sc.finish(db, ORG, "u1", c["id"])
    assert db.t["stock_counts"][0]["status"] == "open"


def test_cancel_then_a_new_count_can_start():
    db = fresh(); c = sc.start(db, ORG, "u1", LOC)
    assert sc.cancel(db, ORG, c["id"])["status"] == "cancelled"
    assert sc.start(db, ORG, "u1", LOC)["status"] == "open"


def test_lookup_by_barcode_then_sku_and_unknown():
    db = fresh()
    r = sc.lookup(db, ORG, "111")
    assert r["product"]["title"] == "Elite Cool" and r["variant"] == "Queen"
    assert sc.lookup(db, ORG, "EC-K")["variant"] == "King"
    assert sc.lookup(db, ORG, "nope") is None and sc.lookup(db, ORG, "  ") is None


def test_barcode_must_be_unique(monkeypatch):
    db = fresh()
    monkeypatch.setattr(stock, "_product", lambda d, o, pid: {"id": "p1", "title": "Elite Cool", "variants": []})
    monkeypatch.setattr(stock, "clean_variant", lambda prod, v: v or "")
    with pytest.raises(inv.InvoiceError):
        stock.update_item(db, ORG, {"product_id": "p1", "variant": "King", "barcode": "111"})   # 111 belongs to Queen
