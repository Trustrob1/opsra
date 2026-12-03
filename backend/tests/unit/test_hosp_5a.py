"""HOSP-5a: pack sizes (cartons), expiry dates with earliest-expiry-first use, the expiring list, write-off and the daily alert."""
from datetime import date, timedelta

import pytest

from app.services import hospitality_batch_service as hb
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import orders_service as orders
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, DB, client, env, fixed_today, _payload, book, d,
)
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, kitchen_ready, level, new_order  # noqa: F401


def day(n):
    return (date.today() + timedelta(days=n)).isoformat()


def batch(db, pid, loc, qty, expiry, ref=None, remaining=None):
    return hb.add_batch(db, ORG, pid, loc, qty, date.fromisoformat(expiry) if expiry else None, ref, None) if remaining is None else \
        {**hb.add_batch(db, ORG, pid, loc, qty, date.fromisoformat(expiry) if expiry else None, ref, None), "qty_remaining": remaining}


def test_pack_sizes_receive_cartons_and_cost_per_carton(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 0, BAR)
    with pytest.raises(hosp.HospError) as e:                                    # no pack size yet
        hs.receive_item(db, ORG, USER, prop["id"], {"product_id": BEER, "quantity": 10, "unit": "pack"})
    assert "pack size" in e.value.message
    hs.update_item(db, ORG, USER, BEER, {"pack_name": "carton", "pack_size": 12})
    m = hs.meta(next(p for p in db.t["products"] if p["id"] == BEER))
    assert m["pack_name"] == "carton" and m["pack_size"] == 12
    out = hs.receive_item(db, ORG, USER, prop["id"], {"product_id": BEER, "quantity": 10, "unit": "pack", "unit_cost": "6000", "cost_unit": "pack"})
    line = fake_stock[-1]["lines"][0]
    assert line["quantity"] == 120 and line["unit_cost"] == "500.00"             # 10 cartons of 12 = 120 bottles at N500 each
    hs.receive_item(db, ORG, USER, prop["id"], {"product_id": BEER, "quantity": "0.5", "unit": "pack"})
    assert fake_stock[-1]["lines"][0]["quantity"] == 6                          # half a carton
    with pytest.raises(hosp.HospError):
        hs.receive_item(db, ORG, USER, prop["id"], {"product_id": BEER, "quantity": "0.3", "unit": "pack"})   # 3.6 bottles
    item = next(i for i in hs.list_items(db, ORG, prop["id"]) if i["product_id"] == BEER)
    assert item["pack_name"] == "carton" and item["pack_size"] == 12
    hs.update_item(db, ORG, USER, BEER, {"pack_size": None})                    # clearing the pack
    assert hs.meta(next(p for p in db.t["products"] if p["id"] == BEER))["pack_size"] is None


def test_an_item_that_tracks_expiry_needs_a_date_and_keeps_a_batch(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 0, KITCHEN)
    hs.update_item(db, ORG, USER, RICE, {"track_expiry": True})
    with pytest.raises(hosp.HospError) as e:
        hs.receive_item(db, ORG, USER, prop["id"], {"product_id": RICE, "quantity": 5, "unit": "kg"})
    assert "expiry date" in e.value.message
    with pytest.raises(hosp.HospError):
        hs.receive_item(db, ORG, USER, prop["id"], {"product_id": RICE, "quantity": 5, "unit": "kg", "expiry_date": "not a date"})
    hs.receive_item(db, ORG, USER, prop["id"], {"product_id": RICE, "quantity": 5, "unit": "kg", "expiry_date": day(30), "batch_ref": "LOT-7"})
    b = db.t["stock_batches"][0]
    assert b["qty_remaining"] == 5000 and b["batch_ref"] == "LOT-7" and b["expiry_date"] == day(30)
    # an item that does not track expiry never makes batches
    stock_item(db, OIL, "Oil", "ingredient", "ml", 0, KITCHEN)
    hs.receive_item(db, ORG, USER, prop["id"], {"product_id": OIL, "quantity": 2, "unit": "l"})
    assert len(db.t["stock_batches"]) == 1


def test_earliest_expiry_is_used_first_and_undated_stock_last(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 10000, KITCHEN)
    late = batch(db, RICE, KITCHEN, 4000, day(60), "LATE")
    soon = batch(db, RICE, KITCHEN, 3000, day(5), "SOON")
    none = batch(db, RICE, KITCHEN, 3000, None, "NODATE")
    hb.consumed(db, ORG, KITCHEN, [(RICE, 4000)])
    left = {b["batch_ref"]: b["qty_remaining"] for b in db.t["stock_batches"]}
    assert left == {"SOON": 0, "LATE": 3000, "NODATE": 3000}                     # SOON emptied first, then 1000 from LATE
    hb.consumed(db, ORG, KITCHEN, [(RICE, 9999)])                                # more than the batches hold: no error, batches just empty
    assert all(b["qty_remaining"] == 0 for b in db.t["stock_batches"])
    hb.consumed(db, ORG, KITCHEN, [("not-a-product", 5)])                        # unknown product: nothing happens


def test_the_expiring_list_statuses_and_capping_to_real_stock(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 5000, KITCHEN)
    batch(db, RICE, KITCHEN, 3000, day(-2), "OLD")
    batch(db, RICE, KITCHEN, 3000, day(4), "SOON")
    batch(db, RICE, KITCHEN, 3000, day(90), "FAR")
    rows = hb.list_batches(db, ORG, prop["id"])
    # 9000 in batches but only 5000 in stock: the earliest batches are shown short first
    assert [(r["batch_ref"], r["quantity"], r["status"]) for r in rows] == [("SOON", 2000, "soon"), ("FAR", 3000, "ok")]
    soon = hb.list_batches(db, ORG, prop["id"], within_days=7)
    assert [b["batch_ref"] for b in soon] == ["SOON"]
    item = next(i for i in hs.list_items(db, ORG, prop["id"]) if i["product_id"] == RICE)
    assert item["next_expiry"] == day(-2)


def test_write_off_removes_stock_and_the_batch(env, taken):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 5000, KITCHEN)
    b = batch(db, RICE, KITCHEN, 2000, day(-1), "OLD")
    out = hb.write_off(db, ORG, USER, b["id"])
    assert out["written_off"] == 2000 and level(db, RICE, KITCHEN) == 3000
    assert taken[-1]["reason"] == "damaged" and "Written off" in taken[-1]["note"] and "OLD" in taken[-1]["note"]
    assert db.t["stock_batches"][0]["qty_remaining"] == 0
    with pytest.raises(hosp.HospError):
        hb.write_off(db, ORG, USER, b["id"])                                     # already gone


def test_an_order_and_housekeeping_use_take_from_the_earliest_batch(env, taken):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    hs.update_item(db, ORG, USER, BEER, {"track_expiry": True})
    far = batch(db, BEER, BAR, 12, day(90), "FAR")
    near = batch(db, BEER, BAR, 12, day(3), "NEAR")
    o = new_order(db, prop, table)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"], "quantity": 5})
    orders.send(db, ORG, USER, o["id"])
    left = {x["batch_ref"]: x["qty_remaining"] for x in db.t["stock_batches"]}
    assert left == {"NEAR": 7, "FAR": 12}                                        # the bottles came from the batch that expires first
    assert level(db, BEER, BAR) == 19


def test_expiry_alert_once_then_again_when_expired(env, monkeypatch):
    from app.services import invoice_stock_service as inv_stock
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 5000, KITCHEN)
    sent = []
    monkeypatch.setattr(inv_stock, "_manager_ids", lambda db, org: ["m1"])
    monkeypatch.setattr(inv_stock, "_notify", lambda db, org, ids, title, body, kind=None: sent.append((title, body, kind)))
    batch(db, RICE, KITCHEN, 1000, day(3), "SOON")
    batch(db, RICE, KITCHEN, 1000, day(40), "FAR")
    assert hb.notify_expiring(db, ORG) == 1 and "SOON" in sent[-1][1] and sent[-1][2] == "stock_expiry"
    assert hb.notify_expiring(db, ORG) == 0                                      # not repeated
    from datetime import datetime, timezone
    later = datetime.now(timezone.utc) + timedelta(days=4)
    assert hb.notify_expiring(db, ORG, later) == 1 and "expired" in sent[-1][1]  # again once it has expired
    assert hb.notify_expiring(db, ORG, later) == 0


def test_stock_batch_routes_and_permissions(client, taken):
    db, prop, *_ = client.env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 5000, KITCHEN)
    b = batch(db, RICE, KITCHEN, 2000, day(2), "LOT")
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    r = client.get(f"{base}/stock-batches", params={"within_days": 7})
    assert r.status_code == 200 and r.json()["data"][0]["batch_ref"] == "LOT"
    assert client.patch(f"/api/v1/hospitality/stock-items/{RICE}", json={"pack_name": "sack", "pack_size": 50000, "track_expiry": True}).status_code == 200
    assert client.patch(f"/api/v1/hospitality/stock-items/{RICE}", json={"pack_size": -1}).status_code == 422
    client.state["org"] = _payload("sales_agent", {})
    assert client.get(f"{base}/stock-batches").status_code == 403
    assert client.post(f"/api/v1/hospitality/stock-batches/{b['id']}/write-off").status_code == 403
    client.state["org"] = _payload("owner")
    assert client.post(f"/api/v1/hospitality/stock-batches/{b['id']}/write-off").status_code == 200
    assert client.post(f"/api/v1/hospitality/stock-batches/{b['id']}/write-off").status_code in (404, 422)
