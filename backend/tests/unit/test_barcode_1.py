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


# ───────── BARCODE-2: import supplier barcodes from a spreadsheet ─────────

def _import_env(monkeypatch, items):
    prods = [{"id": "p1", "title": "Cloud Mattress", "is_active": True, "status": "active"},
             {"id": "p2", "title": "Hotel Pillow", "is_active": True, "status": "active"},
             {"id": "p3", "title": "Twin", "is_active": True, "status": "active"},
             {"id": "p4", "title": "twin", "is_active": True, "status": "active"}]
    sizes = {"p1": [{"title": "Queen: 5/6 ft."}, {"title": "King"}], "p2": [], "p3": [], "p4": [], }
    monkeypatch.setattr(svc.stock, "_products", lambda db, o, ids=None: prods)
    monkeypatch.setattr(svc.stock, "_rows", lambda res: res.data)
    monkeypatch.setattr(svc.inv, "product_sizes", lambda p: sizes[p["id"]])
    saved = []
    def upd(db, o, body):
        if body["barcode"] == "TAKEN":
            raise svc.StockError("VALIDATION_ERROR", "Another product or size already uses that barcode.", 422, "barcode")
        saved.append(body)
    monkeypatch.setattr(svc.stock, "update_item", upd)
    return _DB(items), saved


def test_import_matches_by_name_and_size(monkeypatch):
    db, saved = _import_env(monkeypatch, [])
    out = svc.import_rows(db, "o1", [
        {"product": " cloud  mattress ", "size": "queen: 5/6 FT.", "barcode": "6001"},
        {"product": "Hotel Pillow", "size": "", "barcode": "6002"},
        {"product": "Cloud Mattress", "size": "", "barcode": "6003"},         # several sizes, none named
        {"product": "Cloud Mattress", "size": "Single", "barcode": "6004"},   # no such size
        {"product": "Ghost", "size": "", "barcode": "6005"},
        {"product": "Twin", "size": "", "barcode": "6006"},                   # two products share the name
        {"product": "Hotel Pillow", "size": "", "barcode": ""},               # no barcode
        {"product": "Cloud Mattress", "size": "King", "barcode": "TAKEN"},      # belongs to another size
    ])
    assert out["updated"] == 2 and saved[0] == {"product_id": "p1", "variant": "Queen: 5/6 ft.", "barcode": "6001"}
    reasons = [f["reason"] for f in out["failed"]]
    assert len(reasons) == 6 and any("several sizes" in r for r in reasons) and any("already uses" in r for r in reasons)
    assert [f["row"] for f in out["failed"]] == [3, 4, 5, 6, 7, 8]


def test_import_keeps_existing_barcodes_unless_replace(monkeypatch):
    items = [{"product_id": "p2", "variant": "", "barcode": "OLD"}, {"product_id": "p1", "variant": "King", "barcode": "SAME"}]
    db, saved = _import_env(monkeypatch, items)
    rows = [{"product": "Hotel Pillow", "size": "", "barcode": "NEW"}, {"product": "Cloud Mattress", "size": "King", "barcode": "SAME"}]
    out = svc.import_rows(db, "o1", rows)
    assert out["updated"] == 0 and out["unchanged"] == 1 and "Already has the barcode OLD" in out["failed"][0]["reason"] and not saved
    out = svc.import_rows(db, "o1", rows, replace=True)
    assert out["updated"] == 1 and saved[0]["barcode"] == "NEW"


def test_import_row_limit(monkeypatch):
    db, _ = _import_env(monkeypatch, [])
    import pytest
    with pytest.raises(svc.StockError):
        svc.import_rows(db, "o1", [{"product": "x", "barcode": "1"}] * 1001)
