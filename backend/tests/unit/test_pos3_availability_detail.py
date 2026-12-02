"""POS-3: the till knows what is here, what is low, and which other locations have it."""
from app.services import invoice_stock_service as svc


class _Q:
    def __init__(self, rows): self.rows = rows
    def select(self, *a, **k): return self
    def eq(self, *a, **k): return self
    def in_(self, *a, **k): return self
    def execute(self):
        class R: pass
        r = R(); r.data = self.rows; return r


class _DB:
    def __init__(self, tables): self.tables = tables
    def table(self, name): return _Q(self.tables.get(name, []))


def test_detail_lists_other_locations_and_reorder(monkeypatch):
    monkeypatch.setattr(svc.stock, "get_settings", lambda db, o: {"default_reorder_level": 5})
    monkeypatch.setattr(svc.stock, "list_locations", lambda db, o, include_inactive=True: [
        {"id": "L1", "name": "Lekki", "kind": "showroom", "is_active": True},
        {"id": "L2", "name": "Lagos Warehouse", "kind": "warehouse", "is_active": True},
        {"id": "L3", "name": "Old", "kind": "showroom", "is_active": False}])
    db = _DB({"stock_items": [{"id": "I1", "product_id": "P1", "variant": "", "reorder_level": None},
                              {"id": "I2", "product_id": "P2", "variant": "Queen", "reorder_level": 2}],
              "stock_levels": [{"item_id": "I1", "location_id": "L1", "on_hand": 0, "held": 0, "sold_pending": 0},
                               {"item_id": "I1", "location_id": "L2", "on_hand": 14, "held": 1, "sold_pending": 0},
                               {"item_id": "I1", "location_id": "L3", "on_hand": 9, "held": 0, "sold_pending": 0},
                               {"item_id": "I2", "location_id": "L1", "on_hand": 2, "held": 0, "sold_pending": 0}]})
    out = svc.availability_detail(db, "o", "L1", ["P1", "P2", "P3"])
    p1 = out["P1"][""]
    assert p1["here"] == 0 and p1["reorder"] == 5
    assert [o["name"] for o in p1["others"]] == ["Lagos Warehouse"] and p1["others"][0]["available"] == 13
    assert p1["others"][0]["kind"] == "warehouse"          # inactive locations are not offered
    assert out["P2"]["Queen"] == {"here": 2, "reorder": 2, "others": []}   # the item's own level wins
    assert out["P3"] == {}


def test_detail_empty():
    assert svc.availability_detail(None, "o", "L1", []) == {}
