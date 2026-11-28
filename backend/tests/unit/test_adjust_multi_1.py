"""ADJUST-MULTI-1: Adjust stock for several products at once, and the 'Sold before Opsra (delivered)' reason."""
from __future__ import annotations

import pytest

from app.services import inventory_service as stock
from tests.unit.test_stock_1 import (  # noqa: F401
    ORG, P_PLAIN, P_SIZED, USER, _client, _db, _level, _loc, _on, _plan_allows,
)

Q, D = "Queen: 5/6 ft.", "Double: 4.5/6 ft."


def _setup():
    db = _db()
    _on(db)
    return db, _loc(db)


def test_several_lines_one_save():
    db, main = _setup()
    out = stock.adjust_many(db, ORG, USER, {
        "location_id": main["id"], "reason": "sold_before", "note": "alabi Kareem, 19 Nov",
        "lines": [{"product_id": P_SIZED, "variant": Q, "mode": "remove", "quantity": 3},
                  {"product_id": P_PLAIN, "mode": "remove", "quantity": 2}]})
    assert len(out["lines"]) == 2
    assert _level(db, P_SIZED, Q, main["id"])["on_hand"] == 7 and _level(db, P_PLAIN, "", main["id"])["on_hand"] == 5
    reasons = [m["reason"] for m in db.rows("stock_moves")[-2:]]
    assert reasons == ["Sold before Opsra (delivered): alabi Kareem, 19 Nov"] * 2


def test_nothing_changes_when_one_line_is_short():
    db, main = _setup()
    with pytest.raises(stock.StockError) as e:
        stock.adjust_many(db, ORG, USER, {
            "location_id": main["id"], "reason": "damaged",
            "lines": [{"product_id": P_PLAIN, "mode": "remove", "quantity": 2},
                      {"product_id": P_SIZED, "variant": Q, "mode": "remove", "quantity": 11}]})
    assert e.value.code == "STOCK_SHORT" and e.value.field == "lines.1.quantity" and "only 10" in e.value.message
    assert _level(db, P_PLAIN, "", main["id"])["on_hand"] == 7               # the first line was not applied


def test_rules():
    db, main = _setup()
    base = {"location_id": main["id"], "reason": "recount"}
    with pytest.raises(stock.StockError) as e:      # same product and size twice
        stock.adjust_many(db, ORG, USER, {**base, "lines": [{"product_id": P_SIZED, "variant": Q, "mode": "add", "quantity": 1},
                                                            {"product_id": P_SIZED, "variant": Q, "mode": "add", "quantity": 1}]})
    assert "twice" in e.value.message
    with pytest.raises(stock.StockError):           # sold before Opsra only removes
        stock.adjust_many(db, ORG, USER, {**base, "reason": "sold_before",
                                          "lines": [{"product_id": P_PLAIN, "mode": "add", "quantity": 1}]})
    with pytest.raises(stock.StockError) as e:      # other needs a note
        stock.adjust_many(db, ORG, USER, {**base, "reason": "other", "lines": [{"product_id": P_PLAIN, "mode": "add", "quantity": 1}]})
    assert e.value.field == "note"
    out = stock.adjust_many(db, ORG, USER, {**base, "lines": [
        {"product_id": P_SIZED, "variant": Q, "mode": "set", "quantity": 4},
        {"product_id": P_SIZED, "variant": D, "mode": "add", "quantity": 2},
        {"product_id": P_PLAIN, "mode": "set", "quantity": 0}]})
    assert [l["on_hand"] for l in out["lines"]] == [4, 2, 0]
    # the single-line form still takes the new reason
    stock.adjust(db, ORG, USER, {"location_id": main["id"], "product_id": P_SIZED, "variant": Q, "mode": "remove",
                                 "quantity": 1, "reason": "sold_before"})
    assert db.rows("stock_moves")[-1]["reason"] == "Sold before Opsra (delivered)"


def test_route():
    db, main = _setup()
    c = _client(db)
    r = c.post("/api/v1/inventory/adjust/many", json={"location_id": main["id"], "reason": "sold_before", "lines": [
        {"product_id": P_SIZED, "variant": Q, "mode": "remove", "quantity": 1}]})
    assert r.status_code == 200 and r.json()["data"]["lines"][0]["on_hand"] == 9
    r = c.post("/api/v1/inventory/adjust/many", json={"location_id": main["id"], "reason": "damaged", "lines": [
        {"product_id": P_SIZED, "variant": Q, "mode": "remove", "quantity": 99}]})
    assert r.status_code == 422
    assert _client(db, "sales_agent").post("/api/v1/inventory/adjust/many", json={
        "location_id": main["id"], "reason": "damaged", "lines": [{"product_id": P_PLAIN, "mode": "remove", "quantity": 1}]}).status_code == 403
