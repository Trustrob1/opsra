"""DELIVERY-1: the Deliveries board - waiting list, scheduling, out, delivered (paid and pay on delivery), failed, cancel."""
from __future__ import annotations

from datetime import timedelta

import pytest

from tests.unit.test_invoices_1 import LEAD, ORG, USER, _plan_allows  # noqa: F401
from tests.unit.test_stock_2 import (  # noqa: F401
    BED, OWNER, PILLOW, REP, _client, _draft, _lines, _lv, _no_side_effects, _pay, _sdb,
)
from tests.unit.test_stock_4 import IM, RITA, _setup
from app.services import delivery_service as dl
from app.services import inventory_service as stock
from app.services import invoice_service as inv
from app.services import stock_request_service as req


def _db(warehouse=False, pod=True):
    if warehouse:
        db, main, lagos = _setup()
    else:
        db, main, lagos = _sdb()
        for t in ("notifications", "stock_move_requests"):
            db.tables.setdefault(t, [])
    db.tables.setdefault("deliveries", [])
    stock.save_settings(db, ORG, USER, {"pay_on_delivery": pod})
    return db, main


def _issued(db):
    return inv.issue(db, ORG, REP, _draft(db, user=REP)["id"])


def _day(n=0):
    return (dl._today() + timedelta(days=n)).isoformat()


def test_waiting_lists_paid_and_unpaid_and_hides_booked_units():
    db, main = _db()
    d = _issued(db)
    w = dl.waiting(db, ORG)
    assert len(w) == 1 and not w[0]["paid"] and w[0]["balance"] > 0 and w[0]["units"] == 5
    items = _lines(db, d["id"])
    t = dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day(),
                                "lines": [{"item_id": items["Queen"]["id"], "quantity": 2}]})
    assert t["status"] == "scheduled" and t["units"] == 2 and t["balance"] > 0
    w = dl.waiting(db, ORG)
    assert w[0]["units"] == 3                                     # only the pillows still to book
    dl.schedule(db, IM, {"invoice_id": d["id"], "scheduled_date": _day(1)})
    assert dl.waiting(db, ORG) == []
    with pytest.raises(dl.StockError):
        dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day()})


def test_only_handlers_and_valid_input():
    db, main = _db()
    d = _issued(db)
    with pytest.raises(dl.StockError) as e:
        dl.schedule(db, RITA, {"invoice_id": d["id"], "scheduled_date": _day()})
    assert e.value.status == 403
    with pytest.raises(dl.StockError) as e:
        dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day(-5)})
    assert e.value.field == "scheduled_date"
    items = _lines(db, d["id"])
    with pytest.raises(dl.StockError) as e:
        dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day(),
                                "lines": [{"item_id": items["Queen"]["id"], "quantity": 9}]})
    assert "Only 2" in e.value.message
    with pytest.raises(dl.StockError):
        dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day(), "driver_user_id": "00000000-0000-0000-0000-000000000000"})


def test_paid_delivery_takes_goods_off_stock():
    db, main = _db()
    d = _issued(db)
    _pay(db, d, d["total"])
    t = dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day(), "driver_name": "GIG Logistics",
                                "driver_phone": "0803 000 0000", "delivery_fee": "5000"})
    assert t["driver"] == "GIG Logistics" and t["paid"]
    t = dl.set_out(db, IM, t["id"])
    assert t["status"] == "out"
    t = dl.mark_delivered(db, IM, t["id"], "Mrs Ade")
    assert t["status"] == "delivered" and t["stock_done"] and t["received_by"] == "Mrs Ade"
    assert _lv(db, BED, "Queen", main)["on_hand"] == 3 and _lv(db, BED, "Queen", main)["sold_pending"] == 0
    assert dl.waiting(db, ORG) == []


def test_pay_on_delivery_then_payment_moves_the_stock():
    db, main = _db()
    d = _issued(db)
    t = dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day(), "driver_user_id": REP})
    assert t["driver"] == "Rita Rep"
    t = dl.mark_delivered(db, IM, t["id"])
    assert t["status"] == "delivered" and not t["stock_done"] and t["awaiting_payment"]
    assert _lv(db, BED, "Queen", main)["on_hand"] == 5                       # still on the count until paid
    b = dl.board(db, ORG)
    assert [r["id"] for r in b["problems"]] == [t["id"]] and b["waiting"] == []
    _pay(db, d, d["total"])                                                  # sync -> finish_pending
    row = db.rows("deliveries")[0]
    assert row["stock_done"] is True
    assert _lv(db, BED, "Queen", main)["on_hand"] == 3 and _lv(db, BED, "Queen", main)["sold_pending"] == 0
    assert dl.board(db, ORG)["problems"] == []


def test_unpaid_warehouse_goods_only_owner_marks_delivered():
    db, main = _db(warehouse=True)
    d = _issued(db)
    t = dl.schedule(db, IM, {"invoice_id": d["id"], "scheduled_date": _day()})
    with pytest.raises(dl.StockError) as e:
        dl.mark_delivered(db, IM, t["id"])
    assert e.value.code == "NEEDS_APPROVAL"
    t = dl.mark_delivered(db, OWNER, t["id"])
    _pay(db, d, d["total"])
    assert db.rows("deliveries")[0]["stock_done"] is True
    assert _lv(db, BED, "Queen", main)["on_hand"] == 3
    assert any(r["kind"] == "delivery" and r["status"] == "done" for r in db.rows("stock_move_requests"))


def test_paid_warehouse_goods_need_approval_like_before():
    db, main = _db(warehouse=True)
    d = _issued(db)
    _pay(db, d, d["total"])
    t = dl.schedule(db, IM, {"invoice_id": d["id"], "scheduled_date": _day()})
    with pytest.raises(inv.InvoiceError) as e:
        dl.mark_delivered(db, IM, t["id"])
    assert e.value.code == "NEEDS_APPROVAL"
    assert db.rows("deliveries")[0]["status"] == "scheduled"
    r = req.request_delivery(db, IM, d["id"], None)["request"]
    req.decide(db, OWNER, r["id"], True)
    assert dl.mark_delivered(db, IM, t["id"])["stock_done"]


def test_failed_then_rescheduled_and_cancel():
    db, main = _db()
    d = _issued(db)
    t = dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day()})
    with pytest.raises(dl.StockError):
        dl.mark_failed(db, OWNER, t["id"], "  ")
    t = dl.mark_failed(db, OWNER, t["id"], "Customer not reachable")
    assert t["status"] == "failed" and t["attempts"] == 1
    assert [r["id"] for r in dl.board(db, ORG)["problems"]] == [t["id"]]
    t = dl.update(db, OWNER, t["id"], {"scheduled_date": _day(2), "time_window": "Morning"})
    assert t["status"] == "scheduled" and t["scheduled_date"] == _day(2)
    t = dl.cancel(db, OWNER, t["id"])
    assert t["status"] == "cancelled" and dl.waiting(db, ORG)[0]["units"] == 5
    with pytest.raises(dl.StockError):
        dl.set_out(db, OWNER, t["id"])


def test_void_cancels_open_deliveries():
    db, main = _db()
    d = _issued(db)
    dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day()})
    inv.void(db, ORG, USER, d["id"], "Customer cancelled")
    assert db.rows("deliveries")[0]["status"] == "cancelled"


def test_routes():
    db, main = _db()
    d = _issued(db)
    c = _client(db, IM)
    r = c.get("/api/v1/inventory/trips").json()["data"]
    assert len(r["waiting"]) == 1 and r["counts"]["waiting"] == 1
    assert c.get("/api/v1/inventory/trips/drivers").json()["data"]["items"]
    t = c.post("/api/v1/inventory/trips", json={"invoice_id": d["id"], "scheduled_date": _day()}).json()["data"]
    assert t["status"] == "scheduled"
    assert c.patch(f"/api/v1/inventory/trips/{t['id']}", json={"note": "Call first"}).json()["data"]["note"] == "Call first"
    assert c.post(f"/api/v1/inventory/trips/{t['id']}/out").json()["data"]["status"] == "out"
    assert c.post(f"/api/v1/inventory/trips/{t['id']}/failed", json={"reason": "Gate locked"}).json()["data"]["status"] == "failed"
    assert c.post(f"/api/v1/inventory/trips/{t['id']}/cancel").json()["data"]["status"] == "cancelled"
    bad = c.post("/api/v1/inventory/trips", json={"invoice_id": d["id"], "scheduled_date": _day(-9)})
    assert bad.status_code == 422
    assert _client(db, RITA).get("/api/v1/inventory/trips").json()["data"]["scope"] == "own"   # SCOPE-1: reps see their own
    assert _client(db, RITA).post(f"/api/v1/inventory/trips/{t['id']}/out").status_code == 403


def test_pay_on_delivery_off_shows_only_paid():
    db, main = _db(pod=False)
    assert stock.get_settings(db, ORG)["pay_on_delivery"] is False
    d = _issued(db)
    assert dl.waiting(db, ORG) == []                                          # unpaid waits in Inventory > Held
    with pytest.raises(dl.StockError):
        dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day()})
    _pay(db, d, d["total"])
    w = dl.waiting(db, ORG)
    assert len(w) == 1 and w[0]["paid"]


def test_turning_pay_on_delivery_off_blocks_unpaid_delivered():
    db, main = _db()
    d = _issued(db)
    t = dl.schedule(db, OWNER, {"invoice_id": d["id"], "scheduled_date": _day()})
    stock.save_settings(db, ORG, USER, {"pay_on_delivery": False})
    with pytest.raises(dl.StockError) as e:
        dl.mark_delivered(db, OWNER, t["id"])
    assert "Record the payment first" in e.value.message
