"""LAUNDRY-1: laundry setup - the starting price list, saving prices and fees, and who may."""
import pytest
from fastapi.testclient import TestClient

from app.services import hospitality_service as hosp
from app.services import laundry_service as svc
from tests.funnel_fake_db import FakeDB

ORG = "00000000-0000-0000-0000-0000000000a1"
OTHER = "00000000-0000-0000-0000-0000000000b2"


@pytest.fixture
def db():
    d = FakeDB()
    for org, slug in ((ORG, "opsra-laundry"), (OTHER, "other")):
        d.table("organisations").insert({"id": org, "slug": slug, "vertical": "laundry"}).execute()
    return d


def fees(**over):
    body = {"delivery_fee_to": "rider", "pay_when": "count", "areas": [{"name": "Lekki", "fee": "1500"}],
            "speeds": [{"key": "urgent", "on": True, "percent": 50, "ready_days": 2}],
            "pickup_slots": ["9am - 12pm", " 9am - 12pm ", ""], "visit_slots": [], "visit_fee": ""}
    return {**body, **over}


def test_first_open_loads_the_price_list_once(db):
    first = svc.get_setup(db, ORG)
    by = {s["name"]: s for s in first["services"]}
    assert len(first["services"]) == len(svc.PRICE_LIST) == 31
    assert by["Trouser"]["price"] == 1000 and by["Trouser"]["light_starch"] == 0
    assert by["Sofa (per seat)"]["price"] is None and by["Sofa (per seat)"]["at_customer"] is True
    assert by["Shoes (pair)"]["no_iron_less"] is None
    assert first["settings"]["slug"] == "opsra-laundry" and first["settings"]["is_live"] is False
    assert [s["on"] for s in first["settings"]["speeds"]] == [True, False, False]
    assert len(svc.get_setup(db, ORG)["services"]) == 31


def test_save_services_updates_adds_and_removes(db):
    rows = svc.get_setup(db, ORG)["services"]
    svc.get_setup(db, OTHER)
    keep = [dict(r) for r in rows if r["name"] != "Chair"]
    next(r for r in keep if r["name"] == "Rug (small)")["price"] = "5000"
    keep.append({"category": "Accessories", "name": "  Cap ", "price": 400})
    out = svc.save_services(db, ORG, keep)
    by = {s["name"]: s for s in out}
    assert "Chair" not in by and by["Cap"]["price"] == 400 and by["Rug (small)"]["price"] == 5000
    assert len(svc.list_services(db, OTHER)) == 31


@pytest.mark.parametrize("change,field", [
    ({"price": -1}, "price"), ({"price": "abc"}, "price"), ({"price": float("inf")}, "price"),
    ({"name": "  "}, "name"), ({"category": "Food"}, "category"), ({"no_iron_less": 999999}, "no_iron_less"),
])
def test_bad_service_saves_nothing(db, change, field):
    rows = svc.get_setup(db, ORG)["services"]
    bad = [dict(r) for r in rows]
    bad[0]["price"] = 1
    bad[8] = {**bad[8], **change}
    with pytest.raises(svc.LaundryError) as e:
        svc.save_services(db, ORG, bad)
    assert e.value.field == field
    assert svc.list_services(db, ORG)[0]["price"] == 3500


def test_cannot_touch_another_laundrys_service(db):
    svc.get_setup(db, ORG)
    theirs = svc.get_setup(db, OTHER)["services"]
    with pytest.raises(svc.LaundryError):
        svc.save_services(db, ORG, [dict(theirs[0])])
    assert len(svc.list_services(db, OTHER)) == 31


def test_save_fees(db):
    out = svc.save_fees(db, ORG, fees())
    s = out["settings"]
    assert s["pickup_slots"] == ["9am - 12pm"] and s["visit_fee"] == 0
    assert [a["fee"] for a in out["areas"]] == [1500]
    assert s["speeds"][1] == {"key": "urgent", "name": "Urgent", "on": True, "percent": 50, "ready_days": 2}
    assert s["speeds"][2]["on"] is False


@pytest.mark.parametrize("over,field", [
    ({"delivery_fee_to": "me"}, "delivery_fee_to"), ({"pay_when": "never"}, "pay_when"),
    ({"areas": [{"name": "Lekki", "fee": ""}]}, "areas"),
    ({"speeds": [{"key": "urgent", "on": True, "percent": 50}]}, "urgent_days"),
    ({"speeds": [{"key": "emergency", "on": True, "percent": 900, "ready_days": 1}]}, "emergency_percent"),
])
def test_bad_fees(db, over, field):
    with pytest.raises(svc.LaundryError) as e:
        svc.save_fees(db, ORG, fees(**over))
    assert e.value.field == field
    assert svc.list_areas(db, ORG) == []


def test_routes_need_a_laundry_and_a_manager(db):
    from app.main import app
    from app.database import get_supabase
    from app.dependencies import get_current_org
    who = {"org_id": ORG, "id": "u1", "roles": {"template": "owner", "permissions": {}}}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: who
    try:
        c = TestClient(app)
        assert len(c.get("/api/v1/laundry/setup").json()["data"]["services"]) == 31
        assert c.put("/api/v1/laundry/fees", json=fees()).status_code == 200
        who["roles"] = {"template": "sales_agent", "permissions": {}}
        assert c.get("/api/v1/laundry/setup").status_code == 403
        who["roles"] = {"template": "owner", "permissions": {}}
        hosp.set_vertical(db, ORG, "general")
        assert c.get("/api/v1/laundry/setup").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_superadmin_accepts_the_laundry_kind():
    from app.routers.superadmin import OrgProvisionPayload, VerticalPayload
    base = dict(org_name="Opsra Laundry", slug="opsra-laundry", industry="Laundry", ticket_prefix="OL",
                owner_email="owner@example.com", owner_full_name="Owner", owner_password="x" * 10)
    assert OrgProvisionPayload(**base).vertical == "general"
    assert OrgProvisionPayload(**base, vertical="laundry").vertical == "laundry"
    assert VerticalPayload(vertical="laundry").vertical == "laundry"
