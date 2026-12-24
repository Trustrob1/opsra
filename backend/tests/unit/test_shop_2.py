"""SHOP-2: a sales point that keeps its own supply gets its stock place made for it, and is supplied from the main store."""
from app.services import hospitality_service as hosp
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today  # noqa: F401  (fixtures are reused)
from tests.unit.test_hosp_6a import BAR, STORE, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, level, kitchen_ready  # noqa: F401
from tests.unit.test_pos_1 import ROOF, scene


def place_of(db, location_id):
    return next(r for r in db.t["stock_locations"] if r["id"] == location_id)


def test_own_supply_gets_its_stock_place_and_uses_it_again(env):
    db, prop, *_ = env
    *_x, lounge, _roof, _r1 = scene(db, prop)
    rest.update_section(db, ORG, lounge["id"], {"drinks_source": "own", "bar_location_id": None})
    made = next(r for r in sp.rows(db, ORG, prop["id"]) if r["id"] == lounge["id"])["bar_location_id"]
    assert place_of(db, made)["name"] == "Restaurant stock" and place_of(db, made)["property_id"] == prop["id"]
    rest.update_section(db, ORG, lounge["id"], {"drinks_source": "main", "bar_location_id": None})
    rest.update_section(db, ORG, lounge["id"], {"drinks_source": "own", "bar_location_id": None})
    again = next(r for r in sp.rows(db, ORG, prop["id"]) if r["id"] == lounge["id"])["bar_location_id"]
    assert again == made and sum(1 for r in db.t["stock_locations"] if r["name"].startswith("Restaurant stock")) == 1


def test_a_new_point_with_both_of_its_own(env):
    db, prop, *_ = env
    scene(db, prop)
    pool = rest.create_section(db, ORG, prop["id"], {"name": "Pool", "drinks_source": "own", "food_source": "own"})
    row = next(r for r in sp.rows(db, ORG, prop["id"]) if r["id"] == pool["id"])
    assert place_of(db, row["bar_location_id"])["name"] == "Pool stock"
    assert place_of(db, row["kitchen_location_id"])["name"] == "Pool kitchen"


def test_supply_comes_from_the_main_store(env, monkeypatch):
    db, prop, *_ = env
    *_x, roof, _r1 = scene(db, prop)
    hosp.get_settings(db, ORG, prop["id"])
    db.table("hospitality_settings").update({"store_stock_location_id": STORE}).eq("property_id", str(prop["id"])).execute()
    from app.services import stock_transfer_service as transfers
    seen = []
    monkeypatch.setattr(transfers, "send", lambda d, o, u, body: seen.append(body) or {"id": "t1", "lines": [{"id": "l1"}]})
    monkeypatch.setattr(transfers, "receive", lambda *a: None)
    sp.move_stock(db, ORG, USER, prop["id"], roof["id"], BEER, 2)
    sp.move_stock(db, ORG, USER, prop["id"], roof["id"], BEER, 1, back=True)
    assert [(b["from_location_id"], b["to_location_id"]) for b in seen] == [(STORE, ROOF), (ROOF, STORE)]
    db.t.setdefault("stock_locations", []).append({"id": STORE, "org_id": ORG, "name": "Main store", "is_active": True})
    assert sp.place_names(db, ORG, prop["id"])["store"] == "Main store"
