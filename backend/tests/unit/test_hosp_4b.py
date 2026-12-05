"""HOSP-4b: assigning cleaners to rooms, and supplies used while cleaning (stock deducted from the housekeeping place)."""
import pytest

from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, TODAY, DB, book, client, d, env, fixed_today, _payload,
)
from tests.unit.test_hosp_4a import hk_of, dirty_room, start_it

ANNA, BOLA = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
LOC = "33333333-3333-4333-8333-333333333333"
SOAP, TOWEL = "44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555"


@pytest.fixture(autouse=True)
def staff_and_stock(monkeypatch):
    monkeypatch.setattr(hk, "staff", lambda db, org: [{"id": ANNA, "name": "Anna"}, {"id": BOLA, "name": "Bola"}])
    monkeypatch.setattr(hk.stock, "_location", lambda db, org, lid: {"id": str(lid), "name": "Housekeeping store"})
    monkeypatch.setattr(hk.stock, "_products", lambda db, org, ids=None: [{"id": SOAP, "title": "Soap"}, {"id": TOWEL, "title": "Towel"}])
    calls = []

    def fake_adjust_many(db, org, user, body):
        calls.append(body)
        if any(l["quantity"] > 50 for l in body["lines"]):
            raise hk.stock.StockError("STOCK_SHORT", "Soap: only 50 can be removed at Housekeeping store.", 422, "lines.0.quantity")
        return {"location_id": body["location_id"], "lines": [{"product_id": l["product_id"], "variant": l["variant"],
                "label": "Soap" if l["product_id"] == SOAP else "Towel", "quantity": l["quantity"]} for l in body["lines"]]}
    monkeypatch.setattr(hk.stock, "adjust_many", fake_adjust_many)
    return calls


def seed_supplies(db):
    db.t["products"] = [{"id": SOAP, "title": "Soap", "org_id": ORG, "variants": [], "is_active": True, "custom_fields": {"internal_supply": True}},
                        {"id": TOWEL, "title": "Towel", "org_id": ORG, "variants": [], "is_active": True, "custom_fields": {"internal_supply": True}},
                        {"id": "66666666-6666-4666-8666-666666666666", "title": "Rice", "org_id": ORG, "variants": [], "is_active": True, "custom_fields": {}}]


def set_store(db, prop, lines=None):
    hosp.update_settings(db, ORG, prop["id"], {"hk_stock_location_id": LOC, **({"hk_default_supplies": lines} if lines is not None else {})})


def ready_to_finish(db, unit, who=USER):
    start_it(db, ORG, who, unit["id"])
    for i in range(len(hk._live_task(db, ORG, unit["id"])["checklist"])):
        hk.tick(db, ORG, who, unit["id"], i, True)


def test_assign_and_unassign_a_room(env):
    db, prop, std, suite, units = env
    u = dirty_room(env)
    out = hk.assign(db, ORG, USER, u["id"], ANNA)
    assert out["assigned_name"] == "Anna"
    board = hk.board(db, ORG, prop["id"])
    assert next(x for x in board["units"] if x["id"] == u["id"])["task"]["assigned_to"] == ANNA
    assert hk.assign(db, ORG, USER, u["id"], None)["assigned_to"] is None


def test_assign_rules(env):
    db, prop, std, suite, units = env
    u = units["101"]
    with pytest.raises(hosp.HospError):                    # clean room: nothing to clean
        hk.assign(db, ORG, USER, u["id"], ANNA)
    dirty_room(env)
    with pytest.raises(hosp.HospError):                    # not one of the staff
        hk.assign(db, ORG, USER, u["id"], "99999999-9999-4999-8999-999999999999")


def test_a_room_assigned_to_someone_else_cannot_be_started_by_a_cleaner_but_a_supervisor_can(env):
    db, prop, std, suite, units = env
    u = dirty_room(env)
    hk.assign(db, ORG, USER, u["id"], ANNA)
    with pytest.raises(hosp.HospError) as e:
        start_it(db, ORG, BOLA, u["id"])
    assert e.value.status == 409
    start_it(db, ORG, BOLA, u["id"], can_sign=True)
    assert hk_of(db, u) == "cleaning"


def test_an_unassigned_room_cannot_be_started_until_someone_is_assigned(env):
    db, prop, std, suite, units = env
    u = dirty_room(env)
    with pytest.raises(hosp.HospError) as e:
        hk.start(db, ORG, ANNA, u["id"])
    assert "Assign room" in str(e.value.message if hasattr(e.value, "message") else e.value)
    assert hk_of(db, u) == "dirty"
    hk._patch_task(db, ORG, hk._live_task(db, ORG, u["id"])["id"], {"assigned_to": ANNA})
    hk.start(db, ORG, ANNA, u["id"])
    assert hk_of(db, u) == "cleaning"


def test_finishing_with_supplies_deducts_stock_once_and_records_them(env, staff_and_stock):
    db, prop, std, suite, units = env
    set_store(db, prop)
    u = dirty_room(env)
    ready_to_finish(db, u)
    hk.finish(db, ORG, USER, u["id"], None, [{"product_id": SOAP, "variant": "", "quantity": 2}, {"product_id": TOWEL, "variant": "", "quantity": 0}])
    assert len(staff_and_stock) == 1
    call = staff_and_stock[0]
    assert call["location_id"] == LOC and call["reason"] == "other" and "room 101" in call["note"]
    assert call["lines"] == [{"product_id": SOAP, "variant": "", "quantity": 2, "mode": "remove"}]
    task = next(t for t in db.t["hk_tasks"] if t["unit_id"] == u["id"])
    assert task["supplies"][0]["quantity"] == 2 and task["supplies"][0]["label"] == "Soap"


def test_short_stock_keeps_the_room_in_progress(env):
    db, prop, std, suite, units = env
    set_store(db, prop)
    u = dirty_room(env)
    ready_to_finish(db, u)
    with pytest.raises(hosp.HospError) as e:
        hk.finish(db, ORG, USER, u["id"], None, [{"product_id": SOAP, "variant": "", "quantity": 99}])
    assert e.value.field == "supplies" and "only 50" in e.value.message
    assert hk_of(db, u) == "cleaning"
    hk.finish(db, ORG, USER, u["id"], None, [{"product_id": SOAP, "variant": "", "quantity": 1}])     # try again, fewer
    assert hk_of(db, u) in ("inspect", "clean")


def test_supplies_need_a_stock_place_and_no_supplies_needs_nothing(env, staff_and_stock):
    db, prop, std, suite, units = env
    u = dirty_room(env)
    ready_to_finish(db, u)
    with pytest.raises(hosp.HospError):
        hk.finish(db, ORG, USER, u["id"], None, [{"product_id": SOAP, "variant": "", "quantity": 1}])
    hk.finish(db, ORG, USER, u["id"], None, None)
    assert staff_and_stock == []


def test_incomplete_checklist_deducts_nothing(env, staff_and_stock):
    db, prop, std, suite, units = env
    set_store(db, prop)
    u = dirty_room(env)
    start_it(db, ORG, USER, u["id"])
    with pytest.raises(hosp.HospError):
        hk.finish(db, ORG, USER, u["id"], None, [{"product_id": SOAP, "variant": "", "quantity": 1}])
    assert staff_and_stock == []


def test_settings_for_supplies(env):
    db, prop, std, suite, units = env
    seed_supplies(db)
    s = hosp.update_settings(db, ORG, prop["id"], {"hk_stock_location_id": LOC, "hk_default_supplies": [{"product_id": SOAP, "quantity": 2}]})
    assert s["hk_default_supplies"] == [{"product_id": SOAP, "variant": "", "quantity": 2}]
    with pytest.raises(hosp.HospError):
        hosp.update_settings(db, ORG, prop["id"], {"hk_default_supplies": [{"product_id": SOAP, "quantity": 0}]})
    with pytest.raises(hosp.HospError):
        hosp.update_settings(db, ORG, prop["id"], {"hk_default_supplies": [{"product_id": SOAP, "quantity": 1}, {"product_id": SOAP, "quantity": 2}]})
    setup = hk.board(db, ORG, prop["id"])["supplies"]
    assert setup["location_name"] == "Housekeeping store" and setup["defaults"][0]["label"] == "Soap"
    hosp.update_settings(db, ORG, prop["id"], {"hk_stock_location_id": None})
    assert hk.board(db, ORG, prop["id"])["supplies"]["location_id"] is None


def test_routes_assign_staff_and_finish_with_supplies(client, staff_and_stock):
    db, prop, std, suite, units = client.env
    set_store(db, prop)
    uid = units["101"]["id"]
    base = "/api/v1/hospitality"
    client.post(f"{base}/units/{uid}/dirty")
    client.state["org"] = _payload("sales_agent", {"housekeeping": True})
    assert client.get(f"{base}/housekeeping/staff").status_code == 200
    assert client.post(f"{base}/units/{uid}/assign", json={"user_id": ANNA}).status_code == 403        # cleaners cannot assign
    client.state["org"] = _payload("sales_agent", {"hk_supervisor": True})
    assert client.post(f"{base}/units/{uid}/assign", json={"user_id": ANNA}).status_code == 200
    assert client.post(f"{base}/units/{uid}/assign", json={"user_id": "not-a-uuid"}).status_code == 422
    assert client.post(f"{base}/units/{uid}/assign", json={"user_id": ANNA, "x": 1}).status_code == 422
    client.state["org"] = _payload("sales_agent", {"housekeeping": True})
    r = client.post(f"{base}/units/{uid}/finish", json={"supplies": [{"product_id": SOAP, "quantity": -1}]})
    assert r.status_code == 422
    assert client.post(f"{base}/units/{uid}/finish", json={"supplies": [{"product_id": SOAP, "quantity": 1}]}).status_code == 409


@pytest.fixture
def received(monkeypatch):
    calls = []
    monkeypatch.setattr(hk.stock, "_require_on", lambda db, org: {})
    monkeypatch.setattr(hk.stock, "_level", lambda db, org, pid, variant, loc: {"on_hand": 7})

    def fake_receive(db, org, user, body):
        calls.append(body)
        return {"lines": [{"on_hand": 12}]}
    monkeypatch.setattr(hk.stock, "receive", fake_receive)
    return calls


def test_supplies_list_shows_only_internal_supplies_with_stock_left(env):
    db, prop, std, suite, units = env
    seed_supplies(db)
    set_store(db, prop)
    items = hk.list_supplies(db, ORG, prop["id"])
    assert [i["label"] for i in items] == ["Soap", "Towel"]          # not the catalog's Rice
    assert items[0]["on_hand"] == 0 or items[0]["on_hand"] is not None
    assert hk.board(db, ORG, prop["id"])["supplies"]["items"][0]["label"] == "Soap"


def test_create_supply_makes_a_hidden_product_and_adds_starting_stock(env, received):
    db, prop, std, suite, units = env
    set_store(db, prop)
    out = hk.create_supply(db, ORG, USER, prop["id"], {"name": "  Bath   soap ", "quantity": 20})
    row = next(p for p in db.t["products"] if p["id"] == out["product_id"])
    assert row["title"] == "Bath soap"
    assert row["catalog_visible"] is False and row["available"] is False and row["custom_fields"] == {"internal_supply": True, "item_kind": "consumable", "unit": "pcs"}
    assert received[0]["location_id"] == LOC and received[0]["lines"][0]["quantity"] == 20
    with pytest.raises(hosp.HospError):                               # same name twice
        hk.create_supply(db, ORG, USER, prop["id"], {"name": "bath SOAP"})


def test_create_supply_needs_a_stock_place_and_a_name(env, received):
    db, prop, std, suite, units = env
    with pytest.raises(hosp.HospError) as e:
        hk.create_supply(db, ORG, USER, prop["id"], {"name": "Soap"})
    assert e.value.field == "hk_stock_location_id"
    set_store(db, prop)
    with pytest.raises(hosp.HospError):
        hk.create_supply(db, ORG, USER, prop["id"], {"name": "  "})
    assert received == []


def test_receive_supply_adds_stock_only_for_supply_items(env, received):
    db, prop, std, suite, units = env
    seed_supplies(db)
    set_store(db, prop)
    out = hk.receive_supply(db, ORG, USER, prop["id"], {"product_id": SOAP, "quantity": 5})
    assert out["on_hand"] == 12 and received[0]["lines"] == [{"product_id": SOAP, "variant": "", "quantity": 5}]
    with pytest.raises(hosp.HospError) as e:                          # a catalog product is not a supply
        hk.receive_supply(db, ORG, USER, prop["id"], {"product_id": "66666666-6666-4666-8666-666666666666", "quantity": 5})
    assert e.value.status == 404
    with pytest.raises(hosp.HospError):
        hk.receive_supply(db, ORG, USER, prop["id"], {"product_id": SOAP, "quantity": 0})


def test_supplies_never_show_at_the_till(env):
    from app.services import invoice_service as inv
    db, prop, std, suite, units = env
    seed_supplies(db)
    db.t["products"][2].update({"price": 100})
    titles = [p["title"] for p in inv.search_products(db, ORG, None, 50)]
    assert "Rice" in titles and "Soap" not in titles


def test_supply_routes_and_permissions(client, received):
    db, prop, std, suite, units = client.env
    seed_supplies(db)
    set_store(db, prop)
    base = f"/api/v1/hospitality/properties/{prop['id']}/supplies"
    client.state["org"] = _payload("sales_agent", {"housekeeping": True})
    assert client.get(base).status_code == 200
    assert client.post(base, json={"name": "Mops"}).status_code == 403
    assert client.post(f"{base}/receive", json={"product_id": SOAP, "quantity": 2}).status_code == 403
    client.state["org"] = _payload("sales_agent", {"hk_supervisor": True})
    assert client.post(base, json={"name": "Mops", "quantity": 3}).status_code == 200
    assert client.post(f"{base}/receive", json={"product_id": SOAP, "quantity": 2}).status_code == 200
    assert client.post(f"{base}/receive", json={"product_id": SOAP, "quantity": 0}).status_code == 422
    assert client.post(base, json={"name": "x", "extra": 1}).status_code == 422
