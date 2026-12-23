"""LOC-ROLE-1: stock places for hospitality. A role label (store, kitchen, bar, ...), a tick for owner approval (kept on the
existing "kind"), and kitchen/bar/housekeeping/store places filling the hospitality settings when empty."""
from __future__ import annotations

import pytest

from app.services import hospitality_service as hosp
from app.services import inventory_service as stock
from tests.funnel_fake_db import FakeDB

ORG = "11111111-1111-1111-1111-111111111111"
OTHER = "22222222-2222-2222-2222-222222222222"
PROP = "44444444-4444-4444-4444-444444444444"


def _db(with_property=True):
    return FakeDB(organisations=[{"id": ORG, "name": "Hotel"}, {"id": OTHER, "name": "Other"}],
                  properties=[{"id": PROP, "org_id": ORG, "name": "Main hotel", "is_active": True}] if with_property else [])


def test_roles_and_approval_tick():
    db = _db()
    s = stock.create_location(db, ORG, {"name": "Store room", "role": "store"})
    k = stock.create_location(db, ORG, {"name": "Kitchen", "role": "kitchen"})
    t = stock.create_location(db, ORG, {"name": "Trusted store", "role": "store", "needs_approval": False})
    plain = stock.create_location(db, ORG, {"name": "Warehouse", "kind": "warehouse"})
    old = stock.create_location(db, ORG, {"name": "Showroom"})
    assert (s["role"], s["kind"]) == ("store", "warehouse")          # a store room asks the owner by default
    assert (k["role"], k["kind"]) == ("kitchen", "showroom")
    assert t["kind"] == "showroom"                                   # the tick can switch it off
    assert (plain["role"], plain["kind"]) == (None, "warehouse")     # other businesses are unchanged
    assert old["role"] is None and old["kind"] == "showroom"
    by = {l["name"]: l for l in stock.list_locations(db, ORG)}
    assert by["Store room"]["needs_approval"] is True and by["Kitchen"]["needs_approval"] is False


def test_update_role_and_tick_and_bad_role():
    db = _db()
    k = stock.create_location(db, ORG, {"name": "Bar"})
    saved = stock.update_location(db, ORG, k["id"], {"role": "bar", "needs_approval": True})
    assert saved["role"] == "bar" and saved["kind"] == "warehouse"
    saved = stock.update_location(db, ORG, k["id"], {"needs_approval": False})
    assert saved["kind"] == "showroom" and saved["role"] == "bar"
    assert stock.update_location(db, ORG, k["id"], {"role": None})["role"] is None
    with pytest.raises(stock.StockError) as e:
        stock.update_location(db, ORG, k["id"], {"role": "spa"})
    assert e.value.field == "role"
    with pytest.raises(stock.StockError):
        stock.create_location(db, ORG, {"name": "X", "role": "spa"})


def test_autopick_fills_empty_settings_only():
    db = _db()
    kitchen = stock.create_location(db, ORG, {"name": "Kitchen", "role": "kitchen"})
    bar = stock.create_location(db, ORG, {"name": "Bar", "role": "bar"})
    linen = stock.create_location(db, ORG, {"name": "Linen room", "role": "housekeeping"})
    store = stock.create_location(db, ORG, {"name": "Store room", "role": "store"})
    for loc in (kitchen, bar, linen, store):
        assert hosp.autopick_places(db, ORG, loc) == 1
    s = hosp.get_settings(db, ORG, PROP)
    assert (s["kitchen_stock_location_id"], s["bar_stock_location_id"], s["hk_stock_location_id"], s["store_stock_location_id"]) \
        == (kitchen["id"], bar["id"], linen["id"], store["id"])
    second = stock.create_location(db, ORG, {"name": "Kitchen 2", "role": "kitchen"})
    assert hosp.autopick_places(db, ORG, second) == 0                # a choice already made is kept
    assert hosp.get_settings(db, ORG, PROP)["kitchen_stock_location_id"] == kitchen["id"]
    other = stock.create_location(db, ORG, {"name": "Laundry", "role": "laundry"})
    assert hosp.autopick_places(db, ORG, other) == 0                 # no setting for this role
    off = {**kitchen, "is_active": False}
    assert hosp.autopick_places(db, ORG, off) == 0


def test_routes_post_patch_and_hospitality_flag():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from unittest.mock import patch
    from app.routers import inventory as r
    from app.database import get_supabase
    from app.dependencies import get_current_org

    db = _db()
    app = FastAPI()
    app.include_router(r.router, prefix="/api/v1")
    user = {"id": "33333333-3333-3333-3333-333333333333", "org_id": ORG, "roles": {"template": "owner"}}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: user
    with patch("app.services.plan_gate_service.allowed", return_value=True):
        _routes(app, db)


def _routes(app, db):
    from fastapi.testclient import TestClient
    from app.database import get_supabase
    c = TestClient(app)
    res = c.post("/api/v1/inventory/locations", json={"name": "Kitchen", "role": "kitchen"})
    assert res.status_code == 200 and res.json()["data"]["role"] == "kitchen"
    assert hosp.get_settings(db, ORG, PROP)["kitchen_stock_location_id"] == res.json()["data"]["id"]
    lid = res.json()["data"]["id"]
    res = c.patch(f"/api/v1/inventory/locations/{lid}", json={"needs_approval": True})
    assert res.json()["data"]["kind"] == "warehouse"
    got = c.get("/api/v1/inventory/locations").json()["data"]
    assert got["hospitality"] is True and got["locations"][0]["needs_approval"] is True
    assert c.post("/api/v1/inventory/locations", json={"name": "Spa", "role": "spa"}).status_code == 422
    db2 = _db(with_property=False)
    app.dependency_overrides[get_supabase] = lambda: db2
    assert c.get("/api/v1/inventory/locations").json()["data"]["hospitality"] is False
