"""PLACE-LEVEL-1: an optional low-stock level per product size per place. It never changes the business-wide low flag
(which feeds alerts, purchase suggestions and reports); it only travels with each place's numbers for the Compare screen."""
import pytest

from app.services import inventory_service as stock
from tests.unit.test_stock_1 import (ORG, USER, P_PLAIN, P_SIZED, _db, _loc, _on, _plan_allows)  # noqa: F401


def _two_places():
    db = _db()
    _on(db)
    main = _loc(db)
    bar = stock.create_location(db, ORG, {"name": "Bar"})
    stock.receive(db, ORG, USER, {"location_id": bar["id"], "lines": [{"product_id": P_PLAIN, "variant": "", "quantity": 4}]})
    return db, main, bar


def _row(db, product=P_PLAIN):
    return next(r for r in stock.overview(db, ORG, manager=True)["items"] if r["product_id"] == product)


def test_default_is_empty_everywhere():
    db, main, bar = _two_places()
    assert all(x["reorder_level"] is None for x in _row(db)["locations"])


def test_set_change_and_clear_a_place_level_without_touching_the_business_level():
    db, main, bar = _two_places()
    stock.update_item(db, ORG, {"product_id": P_PLAIN, "reorder_level": 10})
    before = _row(db)
    stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": bar["id"], "reorder_level": 20}]}, user_id=USER)
    row = _row(db)
    assert {x["location_id"]: x["reorder_level"] for x in row["locations"]}[bar["id"]] == 20
    assert row["reorder_level"] == 10 and row["low"] == before["low"] and row["on_hand"] == before["on_hand"]   # business-wide numbers unchanged
    stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": bar["id"], "reorder_level": None}]})
    assert {x["location_id"]: x["reorder_level"] for x in _row(db)["locations"]}[bar["id"]] is None


def test_a_place_that_never_held_it_gets_an_empty_row_so_it_reads_as_zero():
    db, main, bar = _two_places()
    lounge = stock.create_location(db, ORG, {"name": "Lounge"})
    assert lounge["id"] not in {x["location_id"] for x in _row(db)["locations"]}
    stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": lounge["id"], "reorder_level": 6}]})
    got = {x["location_id"]: x for x in _row(db)["locations"]}[lounge["id"]]
    assert got["on_hand"] == 0 and got["available"] == 0 and got["reorder_level"] == 6


def test_clearing_a_place_that_has_no_row_creates_nothing():
    db, main, bar = _two_places()
    lounge = stock.create_location(db, ORG, {"name": "Lounge"})
    n = len(db.rows("stock_levels"))
    stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": lounge["id"], "reorder_level": None}]})
    assert len(db.rows("stock_levels")) == n


def test_rules():
    db, main, bar = _two_places()
    with pytest.raises(stock.StockError):
        stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": "99999999-9999-4999-8999-999999999999", "reorder_level": 3}]})
    with pytest.raises(stock.StockError):
        stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": bar["id"], "reorder_level": -1}]})
    with pytest.raises(stock.StockError):
        stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": "junk"})
    off = stock.create_location(db, ORG, {"name": "Old shed"})
    stock.update_location(db, ORG, off["id"], {"is_active": False})
    with pytest.raises(stock.StockError):
        stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": off["id"], "reorder_level": 2}]})


def test_the_audit_trail_names_the_place():
    db, main, bar = _two_places()
    stock.update_item(db, ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": bar["id"], "reorder_level": 20}]}, user_id=USER)
    logs = [r for r in db.rows("audit_logs") if "Low stock level at Bar" in (r.get("new_value") or {})]
    assert logs and logs[0]["new_value"]["Low stock level at Bar"] == 20 and logs[0]["old_value"]["Low stock level at Bar"] is None


def test_the_list_still_loads_if_the_migration_has_not_run(monkeypatch):
    db, main, bar = _two_places()
    calls = {"n": 0}

    class Boom:
        def __init__(self, inner): self.inner = inner
        def __getattr__(self, k): return getattr(self.inner, k)
        def select(self, cols, *a, **kw):
            if "reorder_level" in cols:
                calls["n"] += 1
                raise RuntimeError("column stock_levels.reorder_level does not exist")
            return self.inner.select(cols, *a, **kw)

    class OldDB:
        def __init__(self, inner): self.inner = inner
        def table(self, name): return Boom(self.inner.table(name)) if name == "stock_levels" else self.inner.table(name)
        def __getattr__(self, k): return getattr(self.inner, k)

    data = stock.overview(OldDB(db), ORG, manager=True)
    assert calls["n"] == 1 and data["items"] and all(x["reorder_level"] is None for r in data["items"] for x in r["locations"])
    with pytest.raises(stock.StockError) as e:
        stock.update_item(OldDB(db), ORG, {"product_id": P_PLAIN, "place_levels": [{"location_id": bar["id"], "reorder_level": 5}]})
    assert e.value.code == "NOT_READY"
