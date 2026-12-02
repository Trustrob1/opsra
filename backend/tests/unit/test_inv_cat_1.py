"""INV-CAT-1: optional categories and sub-categories for inventory; the till honours both these and the storefront's."""
import pytest
from app.services import invoice_service as inv
from app.services import catalog_service as catalog
from app.services import product_category_service as svc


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
    def ilike(self, *a, **k): return self
    def insert(self, row): self.op, self.payload = "insert", row; return self
    def update(self, patch): self.op, self.payload = "update", patch; return self
    def delete(self): self.op = "delete"; return self
    def execute(self):
        rows = self.db.tables.setdefault(self.t, [])
        if self.op == "insert":
            row = {"id": f"c{len(rows) + 1}", **self.payload}; rows.append(row); return _Res([dict(row)])
        hit = [r for r in rows if all(f(r) for f in self.f)]
        if self.op == "update":
            for r in hit: r.update(self.payload)
        if self.op == "delete":
            ids = {r["id"] for r in hit} | {r["id"] for r in rows if r.get("parent_id") in {h["id"] for h in hit}}
            rows[:] = [r for r in rows if r["id"] not in ids]                                       # children cascade
            for p in self.db.tables.get("products", []):                                            # products are set to none
                for k in ("category_id", "subcategory_id"):
                    if p.get(k) in ids: p[k] = None
        return _Res([dict(r) for r in hit])


class _DB:
    def __init__(self, **t): self.tables = {k: [dict(r) for r in v] for k, v in t.items()}
    def table(self, n): return _Q(self, n)


def _db():
    return _DB(product_categories=[], products=[
        {"id": "p1", "title": "Cloud Mattress", "is_active": True, "variants": None, "tags": {}},
        {"id": "p2", "title": "Hotel Pillow", "is_active": True, "variants": None, "tags": {"category": ["Gifts"]}},
        {"id": "p3", "title": "Old", "is_active": False, "variants": None, "tags": {}}])


def test_two_levels_names_and_limits():
    db = _db()
    mat = svc.create(db, "o", "  Mattresses ")
    hyb = svc.create(db, "o", "Hybrid", mat["id"])
    assert hyb["parent_id"] == mat["id"]
    with pytest.raises(svc.StockError):
        svc.create(db, "o", "mattresses")                       # same name, same level
    svc.create(db, "o", "Pillows")                              # a different level-1 name is fine
    svc.create(db, "o", "hybrid", svc.create(db, "o", "Beds")["id"])   # the same sub-category name under another category is fine
    with pytest.raises(svc.StockError):
        svc.create(db, "o", "Deep", hyb["id"])                  # no third level
    with pytest.raises(svc.StockError):
        svc.create(db, "o", "   ")
    with pytest.raises(svc.StockError):
        svc.create(db, "o", "x" * 41)


def test_assign_all_combinations_and_validation():
    db = _db()
    mat = svc.create(db, "o", "Mattresses")["id"]
    hyb = svc.create(db, "o", "Hybrid", mat)["id"]
    pil = svc.create(db, "o", "Pillows")["id"]
    assert svc.assign(db, "o", ["p1"], mat, None) == {"updated": 1}                         # category only
    assert [p for p in db.tables["products"] if p["id"] == "p1"][0]["category_id"] == mat
    svc.assign(db, "o", ["p1"], None, hyb)                                                  # sub-category only: its category follows
    p1 = [p for p in db.tables["products"] if p["id"] == "p1"][0]
    assert (p1["category_id"], p1["subcategory_id"]) == (mat, hyb)
    with pytest.raises(svc.StockError):
        svc.assign(db, "o", ["p1"], pil, hyb)                                               # sub-category of another category
    svc.assign(db, "o", ["p1"], None, None)                                                 # neither: clears it
    assert [p for p in db.tables["products"] if p["id"] == "p1"][0]["category_id"] is None
    with pytest.raises(svc.StockError):
        svc.assign(db, "o", [], mat, None)
    with pytest.raises(svc.StockError):
        svc.assign(db, "o", ["p1"], "nope", None)


def test_tree_counts_and_delete_frees_products():
    db = _db()
    mat = svc.create(db, "o", "Mattresses")["id"]
    hyb = svc.create(db, "o", "Hybrid", mat)["id"]
    svc.assign(db, "o", ["p1", "p2"], mat, hyb)
    t = svc.tree(db, "o")["categories"]
    assert t[0]["count"] == 2 and t[0]["children"][0]["count"] == 2
    out = svc.delete(db, "o", mat)
    assert out == {"deleted": True, "products_without_category": 2}
    assert svc.tree(db, "o")["categories"] == []
    assert all(p.get("category_id") is None and p.get("subcategory_id") is None for p in db.tables["products"])


def test_rename_blocks_a_clash_but_allows_the_same_name_back():
    db = _db()
    a = svc.create(db, "o", "A")["id"]
    svc.create(db, "o", "B")
    with pytest.raises(svc.StockError):
        svc.rename(db, "o", a, "b")
    assert svc.rename(db, "o", a, "A")["name"] == "A"


def test_till_sees_inventory_and_storefront_categories(monkeypatch):
    db = _db()
    mat = svc.create(db, "o", "Mattresses")["id"]
    hyb = svc.create(db, "o", "Hybrid", mat)["id"]
    svc.create(db, "o", "Empty")                                                            # no products: not a button
    svc.assign(db, "o", ["p1"], mat, hyb)
    monkeypatch.setattr(catalog, "get_catalog_config", lambda d, o: {"tag_dimensions": [{"key": "category", "options": ["Gifts"]}]})
    assert inv.product_category_tree(db, "o") == [{"name": "Mattresses", "children": ["Hybrid"]}, {"name": "Gifts", "children": []}]
    got = {p["id"]: p for p in inv.search_products(db, "o")}
    assert got["p1"]["categories"] == ["Mattresses"] and got["p1"]["subcategory"] == "Hybrid" and got["p2"]["categories"] == ["Gifts"]
    assert [p["id"] for p in inv.search_products(db, "o", category="mattresses")] == ["p1"]
    assert [p["id"] for p in inv.search_products(db, "o", category="Mattresses", subcategory="hybrid")] == ["p1"]
    assert inv.search_products(db, "o", category="Mattresses", subcategory="Other") == []
    assert [p["id"] for p in inv.search_products(db, "o", category="Gifts")] == ["p2"]


def test_a_business_with_no_categories_is_unaffected(monkeypatch):
    db = _db()
    monkeypatch.setattr(catalog, "get_catalog_config", lambda d, o: {})
    assert inv.product_category_tree(db, "o") == []
    assert len(inv.search_products(db, "o")) == 2


def test_missing_table_never_breaks_anything():
    class _Boom:
        def table(self, n): raise RuntimeError("relation does not exist")
    assert svc.lookup(_Boom(), "o") == {} and svc.product_links(_Boom(), "o") == {}
