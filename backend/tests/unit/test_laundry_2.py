"""LAUNDRY-2: the booking page - what is shown, how an order is priced and saved, and the order page."""
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app.services import laundry_order_service as orders
from app.services import laundry_service as svc
from tests.funnel_fake_db import FakeDB

ORG = "00000000-0000-0000-0000-0000000000a1"
KEY = "abcdefghijklmnop1234"


def day(n=1):
    return (orders.today() + timedelta(days=n)).isoformat()


@pytest.fixture
def db():
    d = FakeDB()
    d.table("organisations").insert({"id": ORG, "name": "Opsra Laundry", "slug": "opsra-laundry", "vertical": "laundry"}).execute()
    rows = svc.get_setup(d, ORG)["services"]
    for r in rows:
        if r["name"] == "Trouser":
            r.update(no_iron_less=200, light_starch=100, heavy_starch=200)
    svc.save_services(d, ORG, rows)
    svc.save_fees(d, ORG, {"delivery_fee_to": "rider", "pay_when": "count", "areas": [{"name": "Lekki", "fee": 1500}],
                           "speeds": [{"key": "urgent", "on": True, "percent": 50, "ready_days": 2}],
                           "pickup_slots": ["8-10 am"], "visit_slots": ["12-2 pm"], "visit_fee": 1000,
                           "call_phone": "0810 937 4720", "whatsapp_phone": ""})
    svc.set_live(d, ORG, True)
    return d


def sid(db, name):
    return next(s["id"] for s in svc.list_services(db, ORG) if s["name"] == name)


def body(db, items=None, **over):
    b = {"client_key": KEY, "items": items or [{"service_id": sid(db, "Trouser"), "qty": 3, "starch": "light"}],
         "speed": "urgent", "pickup_date": day(), "pickup_slot": "8-10 am", "area": "Lekki",
         "name": "Ada Obi", "phone": "08012345678", "address": "1 Admiralty Way"}
    return {**b, **over}


def test_contact_numbers_are_saved_and_empty_hides(db):
    p = orders.page(db, "opsra-laundry")
    assert p["call_phone"] == "+2348109374720" and p["whatsapp_phone"] is None
    assert p["live"] is True and p["services"] and "org_id" not in p["services"][0]
    assert [s["key"] for s in p["speeds"]] == ["regular", "urgent"]


def test_page_switched_off_shows_only_contacts_and_takes_no_orders(db):
    svc.set_live(db, ORG, False)
    p = orders.page(db, "opsra-laundry")
    assert p["live"] is False and "services" not in p
    with pytest.raises(svc.LaundryError) as e:
        orders.place(db, "opsra-laundry", body(db))
    assert e.value.code == "CLOSED"


def test_cannot_switch_on_without_pickup_times(db):
    db.table("laundry_settings").update({"pickup_slots": [], "is_live": False}).eq("org_id", ORG).execute()
    with pytest.raises(svc.LaundryError):
        svc.set_live(db, ORG, True)


def test_order_is_priced_on_the_server_and_rider_fee_is_not_in_the_total(db):
    out = orders.place(db, "opsra-laundry", body(db))
    assert out["number"] == 1 and len(out["token"]) >= 32
    t = orders.track(db, out["token"])
    o = t["order"]
    assert o["items_total"] == 3300 and o["speed_fee"] == 1650 and o["delivery_fee"] == 1500
    assert o["total"] == 4950 and o["delivery_fee_to"] == "rider" and o["has_quote"] is False
    assert o["ready_by"] == day(3) and t["lines"][0]["unit_total"] == 1100
    assert "customer_phone" not in o and "address" not in o


def test_laundry_delivery_fee_no_ironing_and_quote_items(db):
    db.table("laundry_settings").update({"delivery_fee_to": "laundry"}).eq("org_id", ORG).execute()
    items = [{"service_id": sid(db, "Trouser"), "qty": 1, "ironing": False}, {"service_id": sid(db, "Sofa (per seat)"), "qty": 3}]
    out = orders.place(db, "opsra-laundry", body(db, items, speed="regular", visit_date=day(2), visit_slot="12-2 pm"))
    o = orders.track(db, out["token"])["order"]
    assert o["items_total"] == 800 and o["visit_fee"] == 1000 and o["total"] == 3300
    assert o["has_quote"] is True and o["visit_date"] == day(2)


def test_furniture_only_needs_no_pickup_or_area(db):
    items = [{"service_id": sid(db, "Chair"), "qty": 2}]
    out = orders.place(db, "opsra-laundry", body(db, items, pickup_date=None, pickup_slot=None, area=None,
                                                 visit_date=day(2), visit_slot="12-2 pm"))
    o = orders.track(db, out["token"])["order"]
    assert o["pickup_date"] is None and o["speed"] == "regular" and o["delivery_fee"] == 0 and o["total"] == 1000


def test_same_key_makes_one_order_and_numbers_go_up(db):
    a = orders.place(db, "opsra-laundry", body(db))
    b = orders.place(db, "opsra-laundry", body(db))
    c = orders.place(db, "opsra-laundry", body(db, client_key="another-key-123456"))
    assert a == b and c["number"] == 2 and len(db.table("laundry_orders").select("*").execute().data) == 2


@pytest.mark.parametrize("over", [
    {"phone": "123"}, {"name": "A"}, {"address": ""}, {"area": "Nowhere"}, {"pickup_slot": "midnight"},
    {"pickup_date": "2020-01-01"}, {"speed": "emergency"}, {"client_key": "x"},
])
def test_bad_orders_are_refused_and_nothing_is_saved(db, over):
    with pytest.raises(svc.LaundryError):
        orders.place(db, "opsra-laundry", body(db, **over))
    assert db.table("laundry_orders").select("*").execute().data == []


def test_choices_that_are_not_offered_are_refused(db):
    for item in ({"service_id": sid(db, "Shoes (pair)"), "qty": 1, "starch": "light"},
                 {"service_id": sid(db, "Shoes (pair)"), "qty": 1, "ironing": False},
                 {"service_id": "nope", "qty": 1}, {"service_id": sid(db, "Trouser"), "qty": 0}):
        with pytest.raises(svc.LaundryError):
            orders.place(db, "opsra-laundry", body(db, [item]))


def test_public_routes_work_without_login(db):
    from app.database import get_supabase
    from app.main import app
    app.dependency_overrides[get_supabase] = lambda: db
    try:
        c = TestClient(app)
        assert c.get("/api/v1/public/laundry/opsra-laundry").json()["data"]["name"] == "Opsra Laundry"
        assert c.get("/api/v1/public/laundry/nobody").status_code == 404
        r = c.post("/api/v1/public/laundry/opsra-laundry/orders", json=body(db))
        assert r.status_code == 201, r.text
        token = r.json()["data"]["token"]
        assert c.get(f"/api/v1/public/laundry/order/{token}").json()["data"]["order"]["number"] == 1
        assert c.post("/api/v1/public/laundry/opsra-laundry/orders", json={**body(db), "total": 1}).status_code == 422
        assert c.post("/api/v1/public/laundry/opsra-laundry/orders", json={**body(db), "website": "x"}).status_code == 422
    finally:
        app.dependency_overrides.pop(get_supabase, None)
