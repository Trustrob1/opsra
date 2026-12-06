import pytest
from app.services import invoice_service as inv

SIZED = [
    {"id": "p1", "title": "Elite Cool Mattress", "variants": [{"title": "Standard king: 6/6 ft."}, {"title": "California king: 6/7 ft."}]},
    {"id": "p2", "title": "Elite Cool Mattress", "variants": [{"title": "Emperor king: 7/7 ft."}]},
    {"id": "p3", "title": "Hotel Pillow", "variants": [{"title": "Default Title"}]},
]


def test_typed_text_matches_sized_product():
    sized = [p for p in SIZED if inv.product_sizes(p)]
    title, opts = inv.size_options_for("Elite cool 6/7", sized)
    assert title == "Elite Cool Mattress"
    assert opts == ["Standard king: 6/6 ft.", "California king: 6/7 ft.", "Emperor king: 7/7 ft."]


def test_unsized_or_unknown_text_not_matched():
    sized = [p for p in SIZED if inv.product_sizes(p)]
    assert inv.size_options_for("Hotel Pillow", sized) == (None, [])
    assert inv.size_options_for("Delivery fee", sized) == (None, [])
    assert inv.size_options_for("", sized) == (None, [])


class _Q:
    def __init__(self, data): self._d = data
    def select(self, *a, **k): return self
    def eq(self, *a, **k): return self
    def in_(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def execute(self):
        class R: pass
        r = R(); r.data = self._d; return r


class _DB:
    def __init__(self, items, products): self.t = {"invoice_items": items, "products": products}
    def table(self, name): return _Q(self.t[name])


def test_typed_line_for_sized_product_blocks_issue():
    db = _DB([{"product_id": None, "description": "Elite cool 6/7", "variant": None}], SIZED)
    with pytest.raises(inv.InvoiceError) as e:
        inv._sizes_picked(db, "org", "doc")
    assert "comes in sizes" in str(e.value.message if hasattr(e.value, "message") else e.value)


def test_typed_line_with_size_or_unrelated_passes():
    db = _DB([{"product_id": None, "description": "Elite cool 6/7", "variant": "California king: 6/7 ft."},
              {"product_id": None, "description": "Delivery fee", "variant": None}], SIZED)
    inv._sizes_picked(db, "org", "doc")


def test_catalogue_line_without_size_still_blocked():
    db = _DB([{"product_id": "p1", "description": "Elite Cool Mattress", "variant": None}], SIZED)
    with pytest.raises(inv.InvoiceError):
        inv._sizes_picked(db, "org", "doc")
