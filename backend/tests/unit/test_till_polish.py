"""CATEGORY-1 / PHOTO-1: till category chips and the first product photo becoming the till picture."""
from app.services import invoice_service as inv
from app.services import catalog_service as cat


class _Res:
    def __init__(self, data): self.data = data


class _Q:
    def __init__(self, rows, log=None, table=""): self.rows, self.log, self.table = rows, log, table
    def select(self, *a, **k): return self
    def eq(self, *a, **k): return self
    def ilike(self, *a, **k): return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def update(self, patch): self.log.append(patch); return self
    def execute(self): return _Res(self.rows)


class _DB:
    def __init__(self, rows): self.rows, self.log = rows, []
    def table(self, name): return _Q(self.rows, self.log, name)


ROWS = [
    {"id": "1", "title": "Bed A", "price": 1, "is_active": True, "variants": None, "tags": {"category": ["Mattresses"]}},
    {"id": "2", "title": "Pillow B", "price": 1, "is_active": True, "variants": None, "tags": {"category": ["Pillows", "Gifts"]}},
    {"id": "3", "title": "Plain", "price": 1, "is_active": True, "variants": None, "tags": {}},
    {"id": "4", "title": "Old", "price": 1, "is_active": False, "variants": None, "tags": {"category": ["Pillows"]}},
]


def _no_inventory_categories(monkeypatch):
    from app.services import product_category_service as pcats
    monkeypatch.setattr(pcats, "lookup", lambda db, org: {})
    monkeypatch.setattr(pcats, "product_links", lambda db, org: {})


def test_search_products_returns_storefront_categories_and_filters(monkeypatch):
    _no_inventory_categories(monkeypatch)
    allp = inv.search_products(_DB(ROWS), "o1")
    assert [p["id"] for p in allp] == ["1", "2", "3"] and allp[1]["categories"] == ["Pillows", "Gifts"]
    assert [p["id"] for p in inv.search_products(_DB(ROWS), "o1", category="pillows")] == ["2"]   # case-insensitive, inactive hidden


def test_till_tree_keeps_storefront_names_in_owner_order(monkeypatch):
    _no_inventory_categories(monkeypatch)
    monkeypatch.setattr(cat, "get_catalog_config", lambda db, org: {"tag_dimensions": [{"key": "category", "options": ["Pillows", "Mattresses", "Empty"]}]})
    assert inv.product_category_tree(_DB(ROWS), "o1") == [{"name": "Pillows", "children": []}, {"name": "Mattresses", "children": []}]


def test_till_tree_never_breaks_the_till(monkeypatch):
    _no_inventory_categories(monkeypatch)
    def boom(db, org): raise RuntimeError("x")
    monkeypatch.setattr(cat, "get_catalog_config", boom)
    assert inv.product_category_tree(_DB(ROWS), "o1") == []


class _Store:
    def from_(self, b): return self
    def upload(self, **k): return None
    def get_public_url(self, p): return "https://x/" + p


def _upload(monkeypatch, item):
    db = _DB([])
    db.storage = _Store()
    monkeypatch.setattr(cat, "get_catalog_item", lambda d, o, i: item)
    cat.upload_catalog_image(db, "o1", "i1", b"x", "a.jpg", "image/jpeg")
    return db.log[0]


def test_first_photo_becomes_the_till_picture(monkeypatch):
    patch = _upload(monkeypatch, {"image_url": None, "catalog_images": []})
    assert patch["image_url"].startswith("https://x/") and len(patch["catalog_images"]) == 1


def test_later_photo_keeps_the_existing_picture(monkeypatch):
    patch = _upload(monkeypatch, {"image_url": "https://old", "catalog_images": ["https://old"]})
    assert "image_url" not in patch and len(patch["catalog_images"]) == 2
