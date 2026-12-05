"""HOSP-6a: hotel stock items (units, cost each), the menu with recipes and portions left, tables, kitchen and bar stock places."""
import pytest

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import restaurant_service as rest
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, DB, client, env, fixed_today, _payload,
)

KITCHEN, BAR, STORE = ("a1111111-1111-4111-8111-111111111111", "a2222222-2222-4222-8222-222222222222", "a3333333-3333-4333-8333-333333333333")
RICE, OIL, BEER = "b1111111-1111-4111-8111-111111111111", "b2222222-2222-4222-8222-222222222222", "b3333333-3333-4333-8333-333333333333"


@pytest.fixture(autouse=True)
def fake_stock(monkeypatch):
    calls = []
    monkeypatch.setattr(hs.stock, "_require_on", lambda db, org: {})
    monkeypatch.setattr(hs.stock, "_location", lambda db, org, lid: {"id": str(lid), "name": "Place"})

    def fake_receive(db, org, user, body):
        calls.append(body)
        return {"lines": [{"on_hand": 12000}]}
    monkeypatch.setattr(hs.stock, "receive", fake_receive)
    return calls


def places(db, prop):
    hosp.update_settings(db, ORG, prop["id"], {"kitchen_stock_location_id": KITCHEN, "bar_stock_location_id": BAR, "hk_stock_location_id": STORE})


def stock_item(db, pid, title, kind, unit, on_hand=None, loc=None):
    db.t.setdefault("products", []).append({"id": pid, "org_id": ORG, "title": title, "variants": [], "is_active": True,
                                            "custom_fields": {"internal_supply": True, "item_kind": kind, "unit": unit}})
    if on_hand is not None:
        db.t.setdefault("stock_items", []).append({"id": f"si-{pid}", "org_id": ORG, "product_id": pid, "variant": ""})
        db.t.setdefault("stock_levels", []).append({"org_id": ORG, "item_id": f"si-{pid}", "location_id": loc, "on_hand": on_hand, "held": 0, "sold_pending": 0})


def test_units_and_cost_conversion():
    assert hs.to_base("2.5", "kg", "g") == 2500
    assert hs.to_base(3, "l", "ml") == 3000
    assert hs.to_base("12", "pcs", "pcs") == 12
    for bad in (("0.0005", "kg", "g"), ("1", "l", "g"), ("0", "g", "g"), ("abc", "g", "g"), ("1.5", "pcs", "pcs")):
        with pytest.raises(hosp.HospError):
            hs.to_base(*bad)
    assert str(hs.cost_per_base("1200", "kg", "g")) == "1.20"
    assert str(hs.cost_per_base("450", "pcs", "pcs")) == "450.00"
    assert str(hs.cost_per_base("0.5", "kg", "g")) == "0.01"          # very cheap: never rounds to free
    assert hs.cost_per_base("", "kg", "g") is None
    assert hs.label_qty(2500, "g") == "2.5 kg" and hs.label_qty(900, "ml") == "900 ml" and hs.label_qty(12, "pcs") == "12"


def test_create_ingredient_with_starting_stock_and_cost_each(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    out = hs.create_item(db, ORG, USER, prop["id"], {"name": "Rice", "kind": "ingredient", "unit": "g", "quantity": "5", "quantity_unit": "kg", "unit_cost": "1200", "cost_unit": "kg"})
    assert out["on_hand"] == 5000 and out["on_hand_label"] == "5 kg" and out["kind"] == "ingredient"
    call = fake_stock[0]
    assert call["location_id"] == KITCHEN                             # ingredients go to the kitchen
    assert call["lines"][0]["quantity"] == 5000 and call["lines"][0]["unit_cost"] == "1.20"
    row = next(p for p in db.t["products"] if p["id"] == out["product_id"])
    assert row["catalog_visible"] is False and row["custom_fields"] == {"internal_supply": True, "item_kind": "ingredient", "unit": "g"}


def test_each_kind_uses_its_own_place_and_needs_it_set(env, fake_stock):
    db, prop, *_ = env
    with pytest.raises(hosp.HospError) as e:
        hs.create_item(db, ORG, USER, prop["id"], {"name": "Beer", "kind": "drink", "unit": "pcs"})
    assert e.value.field == "bar_stock_location_id"
    places(db, prop)
    hs.create_item(db, ORG, USER, prop["id"], {"name": "Star beer", "kind": "drink", "unit": "pcs", "quantity": 24, "unit_cost": 600})
    assert fake_stock[-1]["location_id"] == BAR and fake_stock[-1]["lines"][0]["unit_cost"] == "600.00"
    hs.create_item(db, ORG, USER, prop["id"], {"name": "Soap", "kind": "consumable", "unit": "pcs", "quantity": 10})
    assert fake_stock[-1]["location_id"] == STORE


def test_item_rules(env):
    db, prop, *_ = env
    places(db, prop)
    hs.create_item(db, ORG, USER, prop["id"], {"name": "Rice", "kind": "ingredient", "unit": "g"})
    for body in ({"name": "rice", "kind": "ingredient", "unit": "g"}, {"name": " ", "kind": "ingredient", "unit": "g"},
                 {"name": "X", "kind": "snack", "unit": "g"}, {"name": "Y", "kind": "ingredient", "unit": "oz"}):
        with pytest.raises(hosp.HospError):
            hs.create_item(db, ORG, USER, prop["id"], body)


def test_receive_item_converts_units_cost_and_refuses_wrong_unit(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, OIL, "Vegetable oil", "ingredient", "ml")
    out = hs.receive_item(db, ORG, USER, prop["id"], {"product_id": OIL, "quantity": "2.5", "unit": "l", "unit_cost": "1800", "cost_unit": "l"})
    assert fake_stock[-1]["lines"][0] == {"product_id": OIL, "variant": "", "quantity": 2500, "unit_cost": "1.80"}
    assert out["on_hand_label"] == "12 L"
    with pytest.raises(hosp.HospError):                                # kg for something counted in ml
        hs.receive_item(db, ORG, USER, prop["id"], {"product_id": OIL, "quantity": "1", "unit": "kg"})
    with pytest.raises(hosp.HospError) as e:
        hs.receive_item(db, ORG, USER, prop["id"], {"product_id": "b9999999-9999-4999-8999-999999999999", "quantity": 1})
    assert e.value.status == 404


def test_list_items_shows_what_is_in_each_place(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 2500, KITCHEN)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 24, BAR)
    items = {i["label"]: i for i in hs.list_items(db, ORG, prop["id"])}
    assert items["Rice"]["on_hand_label"] == "2.5 kg" and items["Star beer"]["on_hand"] == 24
    assert [i["label"] for i in hs.list_items(db, ORG, prop["id"], "drink")] == ["Star beer"]


def dish(db, prop, **kw):
    return rest.create_item(db, ORG, prop["id"], {"name": "Jollof rice", "category": "Mains", "outlet": "restaurant", "price_kobo": 350000,
                                                  "recipe": [{"product_id": RICE, "quantity": "150", "unit": "g"}, {"product_id": OIL, "quantity": "20", "unit": "ml"}], **kw})


def test_menu_item_with_recipe_and_portions_left(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 2500, KITCHEN)
    stock_item(db, OIL, "Vegetable oil", "ingredient", "ml", 100, KITCHEN)
    m = dish(db, prop)
    assert m["price_kobo"] == 350000 and [r["quantity"] for r in m["recipe"]] == [150, 20]
    assert m["portions"] == 5 and m["stock_status"] == "low" and m["limited_by"] == "Vegetable oil"     # oil: 100 / 20; rice: 16
    db.t["stock_levels"][1]["on_hand"] = 10                                                               # oil nearly gone
    assert rest.get_item(db, ORG, m["id"])["stock_status"] == "out"
    db.t["stock_levels"][1]["on_hand"] = 2000
    assert rest.get_item(db, ORG, m["id"])["stock_status"] == "ok"


def test_a_dish_without_a_recipe_is_untracked_and_a_bottle_is_a_recipe_of_one(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 24, BAR)
    free = rest.create_item(db, ORG, prop["id"], {"name": "Bread basket", "price_kobo": 100000})
    assert free["stock_status"] == "untracked" and free["portions"] is None
    beer = rest.create_item(db, ORG, prop["id"], {"name": "Star beer", "outlet": "bar", "price_kobo": 120000, "recipe": [{"product_id": BEER, "quantity": 1}]})
    assert beer["portions"] == 24 and beer["stock_status"] == "ok"


def test_menu_validation_and_edit(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 2500, KITCHEN)
    for body in ({"name": " "}, {"name": "A", "outlet": "pool"}, {"name": "A", "price_kobo": -1},
                 {"name": "A", "recipe": [{"product_id": "b9999999-9999-4999-8999-999999999999", "quantity": 1}]},
                 {"name": "A", "recipe": [{"product_id": RICE, "quantity": 1, "unit": "g"}, {"product_id": RICE, "quantity": 2, "unit": "g"}]},
                 {"name": "A", "recipe": [{"product_id": RICE, "quantity": 1, "unit": "l"}]}):
        with pytest.raises(hosp.HospError):
            rest.create_item(db, ORG, prop["id"], body)
    m = rest.create_item(db, ORG, prop["id"], {"name": "Fried rice", "recipe": [{"product_id": RICE, "quantity": 200, "unit": "g"}]})
    m2 = rest.update_item(db, ORG, m["id"], {"price_kobo": 400000, "recipe": [{"product_id": RICE, "quantity": "0.3", "unit": "kg"}]})
    assert m2["price_kobo"] == 400000 and [r["quantity"] for r in m2["recipe"]] == [300] and len(db.t["recipe_lines"]) == 1
    rest.update_item(db, ORG, m["id"], {"is_active": False})
    assert rest.list_menu(db, ORG, prop["id"]) == []
    assert len(rest.list_menu(db, ORG, prop["id"], include_inactive=True)) == 1
    with pytest.raises(hosp.HospError):
        rest.update_item(db, ORG, "b9999999-9999-4999-8999-999999999999", {"name": "x"})


def test_tables(env):
    db, prop, *_ = env
    t = rest.create_table(db, ORG, prop["id"], {"name": "T1", "area": "Terrace", "seats": 4})
    with pytest.raises(hosp.HospError):
        rest.create_table(db, ORG, prop["id"], {"name": "t1"})
    rest.create_table(db, ORG, prop["id"], {"name": "T2"})
    rest.update_table(db, ORG, t["id"], {"seats": 6, "is_active": False})
    assert [x["name"] for x in rest.list_tables(db, ORG, prop["id"])] == ["T2"]
    assert len(rest.list_tables(db, ORG, prop["id"], include_inactive=True)) == 2
    with pytest.raises(hosp.HospError):
        rest.create_table(db, ORG, prop["id"], {"name": "X", "seats": 0})


def test_settings_for_kitchen_and_bar_places(env):
    db, prop, *_ = env
    s = hosp.update_settings(db, ORG, prop["id"], {"kitchen_stock_location_id": KITCHEN, "bar_stock_location_id": BAR})
    assert s["kitchen_stock_location_id"] == KITCHEN and s["bar_stock_location_id"] == BAR
    assert hosp.update_settings(db, ORG, prop["id"], {"bar_stock_location_id": None})["bar_stock_location_id"] is None


def test_routes_and_permissions(client, fake_stock):
    db, prop, *_ = client.env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 2500, KITCHEN)
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    r = client.post(f"{base}/menu", json={"name": "Jollof", "price_kobo": 300000, "recipe": [{"product_id": RICE, "quantity": 150, "unit": "g"}]})
    assert r.status_code == 200 and r.json()["data"]["portions"] == 16
    mid = r.json()["data"]["id"]
    assert client.post(f"{base}/tables", json={"name": "T1"}).status_code == 200
    assert client.post(f"{base}/stock-items/receive", json={"product_id": RICE, "quantity": 2, "unit": "kg", "unit_cost": 1200, "cost_unit": "kg"}).status_code == 200
    assert fake_stock[-1]["lines"][0]["quantity"] == 2000
    client.state["org"] = _payload("sales_agent", {"front_desk": True})           # staff who are not managers
    assert client.get(f"{base}/menu").status_code == 200 and client.get(f"{base}/tables").status_code == 200
    assert client.get(f"{base}/stock-items").status_code == 403                 # front desk does not see stock
    assert client.post(f"{base}/menu", json={"name": "X"}).status_code == 403
    assert client.patch(f"/api/v1/hospitality/menu/{mid}", json={"price_kobo": 1}).status_code == 403
    assert client.post(f"{base}/tables", json={"name": "T9"}).status_code == 403
    assert client.post(f"{base}/stock-items", json={"name": "Salt", "kind": "ingredient"}).status_code == 403
    client.state["org"] = _payload("sales_agent", {"storekeeper": True})          # a storekeeper can add stock
    assert client.post(f"{base}/stock-items", json={"name": "Salt", "kind": "ingredient", "unit": "g", "quantity": 1, "quantity_unit": "kg"}).status_code == 200
    assert client.post(f"{base}/menu", json={"name": "X"}).status_code == 403
    client.state["org"] = _payload("owner")
    assert client.post(f"{base}/menu", json={"name": "X", "extra": 1}).status_code == 422
    assert client.post(f"{base}/stock-items", json={"name": "Y", "kind": "ingredient", "unit": "oz"}).status_code == 422
    assert client.post(f"{base}/stock-items/receive", json={"product_id": "nope", "quantity": 1}).status_code == 422


def test_housekeeping_supplies_take_a_cost_each(env, fake_stock):
    from app.services import housekeeping_service as hk
    db, prop, *_ = env
    places(db, prop)
    out = hk.create_supply(db, ORG, USER, prop["id"], {"name": "Soap", "quantity": 20, "unit_cost": "150"})
    assert fake_stock[-1]["lines"][0]["unit_cost"] == "150.00" and out["on_hand"] == 20
    hk.receive_supply(db, ORG, USER, prop["id"], {"product_id": out["product_id"], "quantity": 5, "unit_cost": "160"})
    assert fake_stock[-1]["lines"][0]["unit_cost"] == "160.00"
    stock_item(db, RICE, "Rice", "ingredient", "g")
    with pytest.raises(hosp.HospError):                                # a kitchen item is not a housekeeping supply
        hk.receive_supply(db, ORG, USER, prop["id"], {"product_id": RICE, "quantity": 1})
