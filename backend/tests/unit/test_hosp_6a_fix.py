"""HOSP-6a fix: edit / archive / restore hotel stock items, and the 'not for sale' switch for products and categories."""
import pytest

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import invoice_service as inv
from app.services import product_category_service as pcats
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, DB, client, env, fixed_today, _payload,
)
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item  # noqa: F401

TOWEL = "c1111111-1111-4111-8111-111111111111"
SHIRT = "c2222222-2222-4222-8222-222222222222"
CAT_HK = "d1111111-1111-4111-8111-111111111111"
CAT_SUB = "d2222222-2222-4222-8222-222222222222"
CAT_SHOP = "d3333333-3333-4333-8333-333333333333"


def shop_product(db, pid, title, **extra):
    db.t.setdefault("products", []).append({"id": pid, "org_id": ORG, "title": title, "price": 5000, "is_active": True, "available": True,
                                            "variants": [], "tags": {}, "custom_fields": {}, "catalog_visible": True, **extra})


def category(db, cid, name, parent=None, not_for_sale=False):
    db.t.setdefault("product_categories", []).append({"id": cid, "org_id": ORG, "name": name, "parent_id": parent, "position": 1, "not_for_sale": not_for_sale})


# ───────────────────────────── not for sale ─────────────────────────────

def test_not_sold_rules():
    hidden = {CAT_HK, CAT_SUB}
    assert pcats.not_sold({"custom_fields": {"internal_supply": True}}, set()) is True          # hotel stock item
    assert pcats.not_sold({"custom_fields": {"not_for_sale": True}}, set()) is True             # marked one by one
    assert pcats.not_sold({"id": "p", "custom_fields": {}, "category_id": CAT_HK}, hidden) is True
    assert pcats.not_sold({"id": "p", "custom_fields": {}, "subcategory_id": CAT_SUB}, hidden) is True
    assert pcats.not_sold({"id": "p", "custom_fields": {}, "category_id": CAT_SHOP}, hidden) is False
    assert pcats.not_sold({"id": "p", "custom_fields": None}, set()) is False
    assert pcats.not_sold({"id": "p", "custom_fields": {}}, hidden, {"p": (CAT_HK, None)}) is True   # links work for rows without category columns


def test_marking_products_and_categories_keeps_them_off_the_till(env):
    db, *_ = env
    category(db, CAT_HK, "Room supplies")
    category(db, CAT_SHOP, "Souvenirs")
    shop_product(db, SHIRT, "T-shirt", category_id=CAT_SHOP)
    shop_product(db, TOWEL, "Bath towel", category_id=CAT_HK)
    shop_product(db, "c3333333-3333-4333-8333-333333333333", "Tissues")
    names = lambda: sorted(r["title"] for r in inv.search_products(db, ORG))        # noqa: E731
    assert names() == ["Bath towel", "T-shirt", "Tissues"]

    out = pcats.set_products_sale(db, ORG, ["c3333333-3333-4333-8333-333333333333"], True)           # one item
    assert out["updated"] == 1 and names() == ["Bath towel", "T-shirt"]
    tissues = next(p for p in db.t["products"] if p["title"] == "Tissues")
    assert tissues["custom_fields"]["not_for_sale"] is True and tissues["catalog_visible"] is False   # also off the website

    r = pcats.set_category_sale(db, ORG, CAT_HK, True)                                                 # a whole category
    assert r["not_for_sale"] is True and r["products_hidden_from_website"] == 1 and names() == ["T-shirt"]
    assert next(p for p in db.t["products"] if p["title"] == "Bath towel")["catalog_visible"] is False
    assert pcats.tree(db, ORG)["categories"][0]["not_for_sale"] is True
    assert {p["id"]: p["not_for_sale"] for p in pcats.products(db, ORG)["items"]}[TOWEL] is True
    assert next(p for p in pcats.products(db, ORG)["items"] if p["id"] == TOWEL)["sale_note"] == "Its category is not for sale"

    pcats.set_category_sale(db, ORG, CAT_HK, False)                                                    # sellable again
    pcats.set_products_sale(db, ORG, ["c3333333-3333-4333-8333-333333333333"], False)
    assert names() == ["Bath towel", "T-shirt", "Tissues"]
    assert "not_for_sale" not in next(p for p in db.t["products"] if p["title"] == "Tissues")["custom_fields"]


def test_a_sub_category_under_a_not_for_sale_category_is_not_sold(env):
    db, *_ = env
    category(db, CAT_HK, "Room supplies", not_for_sale=True)
    category(db, CAT_SUB, "Soaps", parent=CAT_HK)
    shop_product(db, TOWEL, "Bar soap", category_id=CAT_HK, subcategory_id=CAT_SUB)
    assert inv.search_products(db, ORG) == []
    assert CAT_SUB in pcats.hidden_ids(db, ORG)


def test_hotel_stock_items_are_never_made_sellable(env):
    db, *_ = env
    stock_item(db, RICE, "Rice", "ingredient", "g")
    out = pcats.set_products_sale(db, ORG, [RICE], False)
    assert out["updated"] == 0 and out["skipped_hotel_items"] == 1
    assert inv.search_products(db, ORG) == []


def test_sale_routes_need_a_manager(client):
    db, *_ = client.env
    category(db, CAT_HK, "Room supplies")
    shop_product(db, TOWEL, "Bath towel")
    r = client.post("/api/v1/inventory/categories/products/sale", json={"product_ids": [TOWEL], "not_for_sale": True})
    assert r.status_code == 200 and r.json()["data"]["updated"] == 1
    assert client.patch(f"/api/v1/inventory/categories/{CAT_HK}/sale", json={"not_for_sale": True}).status_code == 200
    assert client.patch(f"/api/v1/inventory/categories/{CAT_HK}/sale", json={"not_for_sale": "x", "extra": 1}).status_code == 422
    client.state["org"] = _payload("sales_agent")
    assert client.post("/api/v1/inventory/categories/products/sale", json={"product_ids": [TOWEL], "not_for_sale": False}).status_code == 403
    assert client.patch(f"/api/v1/inventory/categories/{CAT_HK}/sale", json={"not_for_sale": False}).status_code == 403


# ───────────────────────────── edit / archive / restore ─────────────────────────────

def test_rename_and_unit_change_rules(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g")
    stock_item(db, OIL, "Oil", "ingredient", "ml")
    out = hs.update_item(db, ORG, USER, RICE, {"name": "Long grain rice"})
    assert out["changed"] is True and out["label"] == "Long grain rice"
    assert hs.update_item(db, ORG, USER, RICE, {"name": "Long grain rice"})["changed"] is False
    with pytest.raises(hosp.HospError) as e:
        hs.update_item(db, ORG, USER, RICE, {"name": "oil"})                             # name already used (ignoring capitals)
    assert e.value.field == "name"
    # nothing has happened to the item yet: type and unit may change
    out = hs.update_item(db, ORG, USER, RICE, {"kind": "consumable", "unit": "pcs"})
    row = next(p for p in db.t["products"] if p["id"] == RICE)
    assert out["kind"] == "consumable" and row["custom_fields"] == {"internal_supply": True, "item_kind": "consumable", "unit": "pcs"}
    with pytest.raises(hosp.HospError):
        hs.update_item(db, ORG, USER, RICE, {"kind": "nonsense"})
    with pytest.raises(hosp.HospError):
        hs.update_item(db, ORG, USER, "nope", {"name": "X"})


def test_type_and_unit_are_locked_once_stock_exists_or_a_recipe_uses_it(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 2500, KITCHEN)
    db.t.setdefault("stock_moves", []).append({"id": "m1", "org_id": ORG, "item_id": f"si-{RICE}", "kind": "receive"})
    with pytest.raises(hosp.HospError) as e:
        hs.update_item(db, ORG, USER, RICE, {"unit": "ml"})
    assert "stock records" in e.value.message
    assert hs.update_item(db, ORG, USER, RICE, {"name": "Rice (long grain)"})["changed"] is True      # renaming is always fine

    stock_item(db, OIL, "Oil", "ingredient", "ml")
    db.t.setdefault("menu_items", []).append({"id": "mi1", "org_id": ORG, "name": "Fried plantain", "is_active": True})
    db.t.setdefault("recipe_lines", []).append({"org_id": ORG, "menu_item_id": "mi1", "product_id": OIL, "quantity": 10})
    with pytest.raises(hosp.HospError) as e:
        hs.update_item(db, ORG, USER, OIL, {"kind": "drink"})
    assert "Fried plantain" in e.value.message


def test_archive_and_restore(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", 2500, KITCHEN)
    stock_item(db, TOWEL, "Towel", "consumable", "pcs")
    assert hs.archive_item(db, ORG, USER, RICE)["archived"] is True
    row = next(p for p in db.t["products"] if p["id"] == RICE)
    assert row["is_active"] is False and row["status"] == "archived"
    assert [i["label"] for i in hs.list_items(db, ORG, prop["id"])] == ["Towel"]
    gone = hs.list_items(db, ORG, prop["id"], archived=True)
    assert [i["label"] for i in gone] == ["Rice"] and gone[0]["archived"] is True
    with pytest.raises(hosp.HospError):
        hs.archive_item(db, ORG, USER, RICE)                                             # already archived: not in the active list
    stock_item(db, "c9999999-9999-4999-8999-999999999999", "Rice", "ingredient", "g")    # someone re-created the name meanwhile
    with pytest.raises(hosp.HospError) as e:
        hs.restore_item(db, ORG, USER, RICE)
    assert e.value.field == "name"
    db.t["products"] = [p for p in db.t["products"] if p["id"] != "c9999999-9999-4999-8999-999999999999"]
    assert hs.restore_item(db, ORG, USER, RICE)["archived"] is False
    assert next(p for p in db.t["products"] if p["id"] == RICE)["is_active"] is True


def test_cannot_archive_an_item_that_is_in_a_recipe_or_the_usual_supplies(env):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, OIL, "Oil", "ingredient", "ml")
    db.t.setdefault("menu_items", []).append({"id": "mi1", "org_id": ORG, "name": "Fried plantain", "is_active": True})
    db.t.setdefault("recipe_lines", []).append({"org_id": ORG, "menu_item_id": "mi1", "product_id": OIL, "quantity": 10})
    with pytest.raises(hosp.HospError) as e:
        hs.archive_item(db, ORG, USER, OIL)
    assert "Fried plantain" in e.value.message
    stock_item(db, TOWEL, "Towel", "consumable", "pcs")
    hosp.update_settings(db, ORG, prop["id"], {"hk_default_supplies": [{"product_id": TOWEL, "variant": "", "quantity": 2}]})
    with pytest.raises(hosp.HospError) as e:
        hs.archive_item(db, ORG, USER, TOWEL)
    assert "usual housekeeping supplies" in e.value.message


def test_item_routes_and_permissions(client, fake_stock):
    db, prop, *_ = client.env
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g")
    base = f"/api/v1/hospitality/stock-items/{RICE}"
    assert client.patch(base, json={"name": "Basmati"}).status_code == 200
    assert client.patch(base, json={"name": "Basmati", "extra": 1}).status_code == 422
    assert client.patch(base, json={"unit": "oz"}).status_code == 422
    assert client.post(f"{base}/archive").status_code == 200
    listed = client.get(f"/api/v1/hospitality/properties/{prop['id']}/stock-items", params={"archived": True}).json()["data"]
    assert [i["label"] for i in listed] == ["Basmati"]
    assert client.get(f"/api/v1/hospitality/properties/{prop['id']}/stock-items").json()["data"] == []
    assert client.post(f"{base}/restore").status_code == 200
    client.state["org"] = _payload("sales_agent", {"front_desk": True})
    assert client.patch(base, json={"name": "X"}).status_code == 403
    assert client.post(f"{base}/archive").status_code == 403
    assert client.post(f"{base}/restore").status_code == 403
    client.state["org"] = _payload("sales_agent", {"storekeeper": True})
    assert client.patch(base, json={"name": "Basmati rice"}).status_code == 200


# ───────────── HOSP-6c: built-in categories for hotel stock items ─────────────

def test_built_in_categories_are_made_locked_and_adopted(env):
    """Built-in categories are made on first use, not for sale and locked; a category the hotel made with that name is adopted."""
    pc = pcats
    db, *_ = env
    org = ORG
    # the hotel already made a "Drinks" category of its own: it is adopted, not duplicated
    db.table("product_categories").insert({"org_id": org, "name": "Drinks", "parent_id": None, "position": 1}).execute()
    drinks = pc.ensure_system(db, org, "drink")      # the hotel's old "Drinks" is adopted
    assert drinks == pc.ensure_system(db, org, "drink")
    cats = {r["name"]: r for r in pc._all(db, org)}
    assert len(cats) == 1 and cats["Drinks"]["system_key"] == "drinks" and cats["Drinks"]["not_for_sale"] is True
    hk = pc.ensure_system(db, org, "consumable")
    row = next(r for r in pc._all(db, org) if r["id"] == hk)
    assert row["name"] == "Housekeeping supplies" and row["not_for_sale"] is True
    other = pcats.ensure_system(db, "org-two", "drink")            # a new business gets the name Bar stock
    assert next(r for r in pc._all(db, "org-two") if r["id"] == other)["name"] == "Bar stock"
    tree = {c["name"]: c for c in pc.tree(db, org)["categories"]}
    assert tree["Housekeeping supplies"]["locked"] is True
    assert pc.rename(db, org, hk, "Room supplies")["name"] == "Room supplies"          # built-in ones can be renamed (found by key)
    assert pc.ensure_system(db, org, "consumable") == hk
    try:
        pc.delete(db, org, hk)
        assert False, "a built-in category must not be deleted"
    except Exception as e:
        assert "built-in" in str(getattr(e, "message", e))
    # the hotel's own categories are still free to add, rename and delete
    mine = pc.create(db, org, "Linen")
    pc.rename(db, org, mine["id"], "Bed linen")
    assert pc.delete(db, org, mine["id"])["deleted"] is True


def test_a_new_hotel_stock_item_is_filed_in_its_built_in_category(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    out = hs.create_item(db, ORG, USER, prop["id"], {"name": "Rice", "kind": "ingredient", "unit": "g"})
    out2 = hs.create_item(db, ORG, USER, prop["id"], {"name": "Soap", "kind": "consumable", "unit": "pcs"})
    cats = {r["system_key"]: r["id"] for r in db.t["product_categories"]}
    rows = {p["id"]: p for p in db.t["products"]}
    assert rows[out["product_id"]]["category_id"] == cats["ingredients"]
    assert rows[out2["product_id"]]["category_id"] == cats["housekeeping"]
    # changing a supply to a drink moves it to the Drinks category too
    hs.update_item(db, ORG, USER, out2["product_id"], {"kind": "drink"})
    assert {p["id"]: p for p in db.t["products"]}[out2["product_id"]]["category_id"] == {r["system_key"]: r["id"] for r in db.t["product_categories"]}["drinks"]
