"""HOLDS-1: every held unit with its reason, and the check against the stock totals."""
from __future__ import annotations

from tests.unit.test_invoices_1 import LEAD, ORG, USER, _plan_allows  # noqa: F401
from tests.unit.test_stock_2 import (  # noqa: F401
    BED, OWNER, PILLOW, REP, _client, _draft, _lines, _lv, _no_side_effects, _pay, _sdb,
)
from tests.unit.test_stock_4 import IM, _move_body, _setup
from tests.unit.test_delivery_1 import _day, _db, _issued
from app.services import delivery_service as dl
from app.services import holds_service as hs
from app.services import inventory_service as stock
from app.services import stock_request_service as req


def test_unpaid_and_paid_reasons_add_up():
    db, main = _db()
    d1 = _issued(db)
    d2 = _issued(db)
    _pay(db, d2, d2["total"])
    out = hs.holds(db, ORG)
    assert out["totals"] == {"to_deliver": 5, "unpaid": 5, "move": 0, "on_the_way": 0}
    unpaid = [r for r in out["items"] if r["reason"] == "unpaid"]
    assert {r["ref"] for r in unpaid} == {d1["number"]} and unpaid[0]["balance"] > 0 and unpaid[0]["by"] == "Rita Rep"
    assert all(r["product"] in ("Hybrid Bed", "Pillow") and r["location"] for r in out["items"])
    c = out["check"]
    assert c["ok"] and c["held"] == 5 and c["sold_pending"] == 5 and c["available"] == c["on_hand"] - 10


def test_delivery_shown_and_filters():
    db, main = _db()
    d = _issued(db)
    _pay(db, d, d["total"])
    dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day(1), "driver_name": "GIG"})
    out = hs.holds(db, ORG, product_id=BED, variant="Queen")
    assert len(out["items"]) == 1 and out["items"][0]["delivery"]["driver"] == "GIG" and out["items"][0]["units"] == 2
    assert hs.holds(db, ORG, reason="unpaid")["items"] == []


def test_moves_waiting_and_on_the_way():
    db, main, lagos = _setup()
    db.tables.setdefault("deliveries", [])
    r = req.request_transfer(db, IM, _move_body(main, lagos))["request"]
    out = hs.holds(db, ORG)
    assert out["totals"]["move"] == 2 and out["items"][0]["ref"] == "Move to Lagos Store" and out["check"]["ok"]
    req.decide(db, OWNER, r["id"], True)
    req.send_approved(db, IM, r["id"])
    out = hs.holds(db, ORG)
    assert out["totals"]["move"] == 0 and out["totals"]["on_the_way"] == 2 and out["check"]["ok"]
    assert [x["location"] for x in out["items"]] == ["Lagos Store"]


def test_check_flags_a_drifted_count():
    db, main = _db()
    _issued(db)
    lv = _lv(db, BED, "Queen", main)
    lv["held"] += 1
    c = hs.holds(db, ORG)["check"]
    assert not c["ok"] and c["mismatches"][0]["field"] == "held" and c["mismatches"][0]["count"] == 3


def test_route():
    db, main = _db()
    _issued(db)
    r = _client(db, IM).get("/api/v1/inventory/holds").json()["data"]
    assert r["totals"]["unpaid"] == 5 and r["can_open_invoices"] is False
    r = _client(db, OWNER).get(f"/api/v1/inventory/holds?product_id={PILLOW}&variant=").json()["data"]
    assert [x["units"] for x in r["items"]] == [3] and r["can_open_invoices"] is True
