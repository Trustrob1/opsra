"""BRANCHES-3b: stock places belong to a branch; a limited person does not see or work another branch's stock."""
import pytest

from app.services import branch_access, stock_branches
from app.services import hospitality_service as hosp
from app.services import inventory_service as stock
from tests.unit.test_hosp_2a import ORG, USER, DB

STAFF = {"id": USER, "org_id": ORG, "roles": {"template": "ops_manager", "permissions": {}}}


@pytest.fixture
def world():
    db = DB()
    db.t.setdefault("organisations", [{"id": ORG, "vertical": "hospitality"}])
    one, two = (hosp.create_property(db, ORG, {"name": n}) for n in ("One", "Two"))
    places = {}
    for key, prop in (("one", one), ("two", two), ("all", None)):
        places[key] = stock.create_location(db, ORG, {"name": f"Kitchen {key}", "role": "kitchen",
                                                      "property_id": prop and prop["id"]})
    db.table("user_properties").insert({"org_id": ORG, "user_id": USER, "property_id": one["id"]}).execute()
    branch_access._cache.clear()
    yield db, one, two, places
    stock_branches._hidden.set(frozenset())
    branch_access._cache.clear()


def test_hidden_places_are_only_the_other_branchs(world):
    db, one, two, p = world
    assert stock_branches.start(db, STAFF, "/api/v1/inventory") == {p["two"]["id"]}
    owner = {**STAFF, "roles": {"template": "owner"}}
    assert stock_branches.start(db, owner, "/api/v1/inventory") == frozenset()
    assert stock_branches.start(db, STAFF, "/api/v1/leads") == frozenset()


def test_requests_for_another_branchs_place_are_refused_but_sending_to_it_is_not(world):
    db, one, two, p = world
    stock_branches.start(db, STAFF, "/api/v1/inventory")
    path = "/api/v1/inventory/transfers"
    mine, theirs = p["one"]["id"], p["two"]["id"]
    assert not stock_branches.refused(db, ORG, path, {}, {}, {"from_location_id": mine, "to_location_id": theirs})
    assert stock_branches.refused(db, ORG, path, {}, {}, {"from_location_id": theirs, "to_location_id": mine})
    assert stock_branches.refused(db, ORG, "/api/v1/inventory", {}, {"location_id": theirs}, None)
    assert stock_branches.refused(db, ORG, "/api/v1/inventory/adjust/many", {}, {}, {"location_id": theirs, "lines": []})


def test_the_receiving_branch_confirms_and_the_sending_branch_cancels(world):
    db, one, two, p = world
    move = db.table("stock_transfers").insert({"org_id": ORG, "from_location_id": p["two"]["id"],
                                               "to_location_id": p["one"]["id"]}).execute().data[0]
    stock_branches.start(db, STAFF, "/api/v1/inventory")
    base = f"/api/v1/inventory/transfers/{move['id']}"
    ids = {"transfer_id": move["id"]}
    assert not stock_branches.refused(db, ORG, base + "/receive", ids, {}, {})
    assert stock_branches.refused(db, ORG, base + "/cancel", ids, {}, {})


def test_a_branchs_place_only_fills_that_branchs_settings(world):
    db, one, two, p = world
    hosp.autopick_places(db, ORG, p["two"])
    assert hosp.ensure_settings(db, ORG, two["id"])["kitchen_stock_location_id"] == p["two"]["id"]
    assert not hosp.ensure_settings(db, ORG, one["id"]).get("kitchen_stock_location_id")


def _set_up(db, name, **more):
    hosp.save_onboarding(db, ORG, 6, {"property": {"name": name, "kind": "hotel"}, "has_kitchen": True,
                                      "room_types": [{"name": "Standard", "count": 1, "start": 1}], **more})
    return hosp.apply_onboarding(db, ORG)


@pytest.mark.parametrize("source", ["own", "shared"])
def test_a_second_property_gets_its_own_places(source):
    db = DB()
    db.t.setdefault("organisations", [{"id": ORG, "vertical": "hospitality"}])
    first = _set_up(db, "Lagos")
    assert first["stock_places"] == ["Main store", "Linen room", "Kitchen"]
    second = _set_up(db, "Abuja", stock_source=source)
    places = {l["name"]: l for l in stock.list_locations(db, ORG)}
    assert places["Kitchen"]["property_id"] == first["property_id"]
    assert places["Kitchen - Abuja"]["property_id"] == second["property_id"]
    assert ("Main store - Abuja" in places) == (source == "own")
    wanted = places["Main store - Abuja"] if source == "own" else places["Main store"]
    assert places["Main store"].get("property_id") == (first["property_id"] if source == "own" else None)
    assert hosp.ensure_settings(db, ORG, second["property_id"])["store_stock_location_id"] == wanted["id"]
    stock_branches._hidden.set(frozenset())
