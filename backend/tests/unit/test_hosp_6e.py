"""HOSP-6e: selling sections (lounge, rooftop...) with their own menu prices; the price is frozen on the order line."""
import pytest

from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import restaurant_service as rest
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, DB, client, env, fixed_today, _payload, book, d,
)
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, kitchen_ready, level, new_order  # noqa: F401


def two_sections(db, prop):
    lounge = rest.create_section(db, ORG, prop["id"], {"name": "Lounge"})
    roof = rest.create_section(db, ORG, prop["id"], {"name": "Rooftop"})
    return lounge, roof


def test_sections_are_made_renamed_and_names_are_unique(env):
    db, prop, *_ = env
    lounge, roof = two_sections(db, prop)
    assert [s["name"] for s in rest.list_sections(db, ORG, prop["id"])] == ["Lounge", "Rooftop"]
    with pytest.raises(hosp.HospError):
        rest.create_section(db, ORG, prop["id"], {"name": "lounge"})
    assert rest.update_section(db, ORG, roof["id"], {"name": "Sky bar"})["name"] == "Sky bar"
    rest.update_section(db, ORG, lounge["id"], {"is_active": False})
    assert [s["name"] for s in rest.list_sections(db, ORG, prop["id"])] == ["Sky bar"]
    assert len(rest.list_sections(db, ORG, prop["id"], include_inactive=True)) == 2


def test_a_table_takes_its_sections_name_and_must_use_a_real_section(env):
    db, prop, *_ = env
    lounge, roof = two_sections(db, prop)
    t = rest.create_table(db, ORG, prop["id"], {"name": "R1", "section_id": roof["id"]})
    assert t["section_id"] == roof["id"] and t["area"] == "Rooftop"
    assert rest.list_tables(db, ORG, prop["id"])[0]["section_name"] == "Rooftop"
    with pytest.raises(hosp.HospError):
        rest.create_table(db, ORG, prop["id"], {"name": "X", "section_id": "00000000-0000-4000-8000-000000000000"})
    rest.update_section(db, ORG, roof["id"], {"name": "Sky bar"})                  # tables follow a renamed section
    assert rest.list_tables(db, ORG, prop["id"])[0]["section_name"] == "Sky bar"


def test_section_prices_override_the_normal_price_and_not_sold_hides_the_item(env):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    lounge, roof = two_sections(db, prop)
    rest.set_section_prices(db, ORG, star["id"], [{"section_id": roof["id"], "price_kobo": 200000}])
    rest.set_section_prices(db, ORG, bread["id"], [{"section_id": roof["id"], "not_sold": True}])
    price = lambda menu, name: next((m["price_kobo"] for m in menu if m["name"] == name), None)   # noqa: E731
    assert price(rest.list_menu(db, ORG, prop["id"]), "Star beer") == 120000                      # no section: the normal price
    assert price(rest.list_menu(db, ORG, prop["id"], section_id=lounge["id"]), "Star beer") == 120000   # no override: normal
    assert price(rest.list_menu(db, ORG, prop["id"], section_id=roof["id"]), "Star beer") == 200000
    assert price(rest.list_menu(db, ORG, prop["id"], section_id=roof["id"]), "Bread basket") is None   # not sold on the rooftop
    assert price(rest.list_menu(db, ORG, prop["id"], section_id=lounge["id"]), "Bread basket") == 100000
    editor = next(m for m in rest.list_menu(db, ORG, prop["id"]) if m["name"] == "Star beer")
    assert editor["section_prices"][roof["id"]] == {"price_kobo": 200000, "not_sold": False}
    # an empty row goes back to the normal price
    rest.set_section_prices(db, ORG, star["id"], [{"section_id": roof["id"], "price_kobo": None}])
    assert price(rest.list_menu(db, ORG, prop["id"], section_id=roof["id"]), "Star beer") == 120000


def test_an_order_uses_its_sections_price_and_keeps_it_when_the_menu_changes(env, taken):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    lounge, roof = two_sections(db, prop)
    rest.set_section_prices(db, ORG, star["id"], [{"section_id": roof["id"], "price_kobo": 200000}])
    rt = rest.create_table(db, ORG, prop["id"], {"name": "R1", "section_id": roof["id"]})
    o = new_order(db, prop, rt)
    assert o["section_name"] == "Rooftop"
    o = orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"], "quantity": 2})
    assert o["lines"][0]["price_kobo"] == 200000 and o["subtotal_kobo"] == 400000
    rest.set_section_prices(db, ORG, star["id"], [{"section_id": roof["id"], "price_kobo": 999999}])   # later change
    assert orders.get_order(db, ORG, o["id"])["lines"][0]["price_kobo"] == 200000                        # the bill does not move
    # the same beer at a table with no section is the normal price
    plain = new_order(db, prop, table)
    plain = orders.add_line(db, ORG, USER, plain["id"], {"menu_item_id": star["id"], "quantity": 1})
    assert plain["lines"][0]["price_kobo"] == 120000 and plain["section_name"] is None


def test_an_item_not_sold_in_the_section_cannot_be_added(env, taken):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    lounge, roof = two_sections(db, prop)
    rest.set_section_prices(db, ORG, bread["id"], [{"section_id": roof["id"], "not_sold": True}])
    o = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "restaurant", "section_id": roof["id"]})      # a tab with no table, in the rooftop
    assert o["section_name"] == "Rooftop"
    with pytest.raises(hosp.HospError) as e:
        orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": bread["id"], "quantity": 1})
    assert "isn't sold in Rooftop" in e.value.message
    with pytest.raises(hosp.HospError):
        orders.open_order(db, ORG, USER, prop["id"], {"outlet": "bar", "section_id": "00000000-0000-4000-8000-000000000000"})


def test_section_routes_and_permissions(client, taken):
    db, prop, *_ = client.env
    jollof, star, bread, table = kitchen_ready(db, prop)
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    sid = client.post(f"{base}/sections", json={"name": "Rooftop"}).json()["data"]["id"]
    assert client.post(f"{base}/sections", json={"name": "rooftop"}).status_code == 422
    assert client.post(f"{base}/sections", json={"name": "X", "extra": 1}).status_code == 422
    assert client.put(f"/api/v1/hospitality/menu/{star['id']}/section-prices", json={"prices": [{"section_id": sid, "price_kobo": 200000}]}).status_code == 200
    assert client.put(f"/api/v1/hospitality/menu/{star['id']}/section-prices", json={"prices": [{"section_id": sid, "price_kobo": -5}]}).status_code == 422
    menu = client.get(f"{base}/menu", params={"section_id": sid}).json()["data"]
    assert next(m for m in menu if m["name"] == "Star beer")["price_kobo"] == 200000
    r = client.post(f"{base}/tables", json={"name": "R1", "section_id": sid})
    assert r.status_code == 200 and r.json()["data"]["area"] == "Rooftop"
    assert client.patch(f"/api/v1/hospitality/sections/{sid}", json={"name": "Sky bar"}).json()["data"]["name"] == "Sky bar"
    # reading is open to anyone with hotel access; changing needs a manager
    client.state["org"] = _payload("sales_agent", {"pos_cashier": True})
    assert client.get(f"{base}/sections").status_code == 200
    assert client.post(f"{base}/sections", json={"name": "Pool"}).status_code == 403
    assert client.patch(f"/api/v1/hospitality/sections/{sid}", json={"name": "Pool"}).status_code == 403
    assert client.put(f"/api/v1/hospitality/menu/{star['id']}/section-prices", json={"prices": []}).status_code == 403
    r = client.post(f"{base}/orders", json={"outlet": "bar", "section_id": sid})
    assert r.status_code == 200 and r.json()["data"]["section_name"] == "Sky bar"
