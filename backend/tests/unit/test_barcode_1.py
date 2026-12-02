"""BARCODE-1: valid EAN-13 codes in the in-store range, one per product size, never changing an existing barcode."""
from app.services import barcode_service as svc


def test_check_digit_known_values():
    assert svc.check_digit("400638133393") == 1          # 4006381333931 is a real EAN-13
    assert svc.valid_ean13("4006381333931")
    assert not svc.valid_ean13("4006381333932")
    assert not svc.valid_ean13("12345")


def test_built_codes_are_valid_and_in_our_range():
    for n in (1, 2, 99, 123456789):
        c = svc._build(n)
        assert len(c) == 13 and c.startswith("200") and svc.valid_ean13(c)
    assert svc._build(1) != svc._build(2)


def test_sequence_continues_after_our_codes_only():
    ours = svc._build(41)
    assert svc.next_sequence([ours, "4006381333931", None, "", "SKU-1"]) == 42
    assert svc.next_sequence([]) == 1
    assert svc.next_sequence(["2000000000009"]) == 1     # wrong check digit: not counted


class _Q:
    def __init__(self, rows): self.rows = rows
    def select(self, *a, **k): return self
    def eq(self, *a, **k): return self
    def execute(self):
        class R: pass
        r = R(); r.data = self.rows; return r


class _DB:
    def __init__(self, items): self.items = items
    def table(self, name): return _Q(self.items)


def _prods(monkeypatch, db_items):
    prods = [{"id": "p1", "title": "Bed", "variants": None, "is_active": True, "status": "active"},
             {"id": "p2", "title": "Old", "variants": None, "is_active": False, "status": "active"}]
    monkeypatch.setattr(svc.stock, "_products", lambda db, o, ids=None: [p for p in prods if ids is None or p["id"] in ids])
    monkeypatch.setattr(svc.stock, "_rows", lambda res: res.data)
    monkeypatch.setattr(svc.inv, "product_sizes", lambda p: [{"title": "Queen"}, {"title": "King"}] if p["id"] == "p1" else [])
    saved = []
    monkeypatch.setattr(svc.stock, "update_item", lambda db, o, body: saved.append(body) or {})
    return saved


def test_only_sizes_without_a_barcode_get_one(monkeypatch):
    items = [{"product_id": "p1", "variant": "Queen", "barcode": "4006381333931"}]
    saved = _prods(monkeypatch, items)
    out = svc.generate(_DB(items), "o1")
    assert out == {"made": 1, "already_had": 1}
    assert saved[0]["variant"] == "King" and svc.valid_ean13(saved[0]["barcode"])    # inactive product skipped


def test_a_clash_takes_the_next_number(monkeypatch):
    saved = _prods(monkeypatch, [])
    calls = {"n": 0}
    def clash_once(db, o, body):
        calls["n"] += 1
        if calls["n"] == 1:
            raise svc.StockError("VALIDATION_ERROR", "taken", 422, "barcode")
        saved.append(body)
    monkeypatch.setattr(svc.stock, "update_item", clash_once)
    out = svc.generate(_DB([]), "o1", ["p1"])
    assert out["made"] == 2 and len({s["barcode"] for s in saved}) == 2
