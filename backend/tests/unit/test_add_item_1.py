"""ADD-ITEM-1: one Add new item flow - stock, delivery, sends to the front desks, barcode and selling price in one go."""
import pytest

from app.routers import hospitality_add_item as route
from app.services import add_item_service as add
from app.services import hospitality_batch_service as hb
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as inv
from tests.unit.test_hosp_2a import ORG, USER, client, env  # noqa: F401  (fixtures are reused)
from tests.unit.test_hosp_6a import stock_item

MAIN, DESK1, DESK2, KITCHEN = ("a4444444-4444-4444-8444-444444444444", "a2222222-2222-4222-8222-222222222222",
                               "a5555555-5555-4555-8555-555555555555", "a1111111-1111-4111-8111-111111111111")
OWNER = {"roles": {"template": "owner", "permissions": {}}}
KEEPER = {"roles": {"template": "staff", "permissions": {"storekeeper": True}}}
DESK = {"roles": {"template": "staff", "permissions": {"front_desk": True}}}


def have(db, pid, loc):
    rows = {r["id"]: r for r in db.t.get("stock_items", [])}
    return sum(r["on_hand"] for r in db.t.get("stock_levels", []) if r["location_id"] == loc and str(rows[r["item_id"]]["product_id"]) == str(pid))


@pytest.fixture
def hotel(env, monkeypatch):
    db, one, *_ = env
    two = hosp.create_property(db, ORG, {"name": "Palm Hotel 2"})
    db.t["stock_locations"] = [{"id": i, "org_id": ORG, "name": n, "is_active": True} for i, n in
                               ((MAIN, "Main store"), (DESK1, "Front desk 1"), (DESK2, "Front desk 2"), (KITCHEN, "Kitchen"))]
    hosp.update_settings(db, ORG, one["id"], {"store_stock_location_id": MAIN, "bar_stock_location_id": DESK1, "kitchen_stock_location_id": KITCHEN})
    hosp.update_settings(db, ORG, two["id"], {"store_stock_location_id": MAIN, "bar_stock_location_id": DESK2})
    monkeypatch.setattr(hs.stock, "_require_on", lambda db, org: {})
    monkeypatch.setattr(hs.stock, "_location", lambda db, org, lid: {"id": str(lid), "name": "Place"})

    def item(pid):
        rows = db.t.setdefault("stock_items", [])
        got = next((r for r in rows if str(r["product_id"]) == str(pid)), None)
        if not got:
            got = {"id": f"si-{pid}", "org_id": ORG, "product_id": str(pid), "variant": ""}
            rows.append(got)
        return got

    def put(pid, loc, qty):
        si = item(pid)
        levels = db.t.setdefault("stock_levels", [])
        got = next((r for r in levels if r["item_id"] == si["id"] and r["location_id"] == loc), None)
        if not got:
            got = {"org_id": ORG, "item_id": si["id"], "location_id": loc, "on_hand": 0, "held": 0, "sold_pending": 0}
            levels.append(got)
        got["on_hand"] += qty
        return got["on_hand"]

    received = []

    def receive(db_, org, user, body):
        received.append(body)
        line = body["lines"][0]
        return {"lines": [{"on_hand": put(line["product_id"], body["location_id"], line["quantity"])}]}
    sent: list = []

    def send(db_, org, user, body):
        line = body["lines"][0]
        put(line["product_id"], body["from_location_id"], -line["quantity"])
        sent.append((body["to_location_id"], line["product_id"], line["quantity"]))
        return {"id": "t", "lines": [{"id": "l", **line}]}

    def arrive(db_, org, user, tid, lines):
        to, pid, qty = sent[-1]
        put(pid, to, qty)
    monkeypatch.setattr(hs.stock, "receive", receive)
    monkeypatch.setattr(inv, "update_item", lambda db_, org, body, user_id=None: item(body["product_id"]).update({k: v for k, v in body.items() if k in ("barcode", "reorder_level")}))
    monkeypatch.setattr(add.transfers, "send", send)
    monkeypatch.setattr(add.transfers, "receive", arrive)
    monkeypatch.setattr(hb, "moved", lambda *a, **k: None)
    return db, one, two, received


def new(db, one, **body):
    return add.create(db, OWNER, ORG, USER, one["id"], body)


def campari(db, one, two, **over):
    return new(db, one, **{"kind": "drink", "name": "Big Campari", "quantity": 2, "pack_size": 12, "pack_name": "carton", "pack_cost": "144,000",
                           "barcode": "8000400123", "price_kobo": 1_800_000, "low_at": 6,
                           "sends": [{"property_id": one["id"], "quantity": 6}, {"property_id": two["id"], "quantity": 4}], **over})


def menu(db, prop):
    return [m for m in db.t.get("menu_items", []) if str(m["property_id"]) == str(prop["id"])]


def test_one_save_makes_the_item_stock_sends_barcode_and_both_prices(hotel):
    db, one, two, received = hotel
    out = campari(db, one, two, prices={two["id"]: 2_000_000})
    pid = out["product_id"]
    assert out["total"] == 24 and out["in_store"] == 14 and [p["quantity"] for p in out["placed"]] == [6, 4]
    assert have(db, pid, MAIN) == 14 and have(db, pid, DESK1) == 6 and have(db, pid, DESK2) == 4
    assert received[0]["location_id"] == MAIN and received[0]["lines"][0]["unit_cost"] == "12000.00"
    assert db.t["stock_items"][0]["barcode"] == "8000400123"
    assert [m["price_kobo"] for m in menu(db, one)] == [1_800_000] and [m["price_kobo"] for m in menu(db, two)] == [2_000_000]
    assert menu(db, one)[0]["needs_prep"] is False and len(db.t["recipe_lines"]) == 2


def test_nothing_is_saved_when_more_is_sent_than_bought(hotel):
    db, one, two, received = hotel
    with pytest.raises(hosp.HospError) as e:
        campari(db, one, two, sends=[{"property_id": one["id"], "quantity": 30}])
    assert e.value.field == "sends" and not db.t.get("products") and not received and not db.t.get("menu_items")


def test_no_name_or_barcode_twice(hotel):
    db, one, two, _ = hotel
    campari(db, one, two)
    for over, field in (({}, "name"), ({"name": "Campari Small"}, "barcode")):
        with pytest.raises(hosp.HospError) as e:
            campari(db, one, two, **over)
        assert e.value.field == field
    assert len(db.t["products"]) == 1


def test_food_ingredient_goes_to_the_kitchen_with_a_total_cost(hotel):
    db, one, two, received = hotel
    out = new(db, one, kind="ingredient", name="Rice", base_unit="g", quantity=50, quantity_unit="kg", total_cost="75000",
              sends=[{"property_id": one["id"], "quantity": 10, "unit": "kg"}])
    assert out["total"] == 50000 and have(db, out["product_id"], KITCHEN) == 10000 and have(db, out["product_id"], MAIN) == 40000
    assert received[0]["lines"][0]["unit_cost"] == "1.50" and not db.t.get("menu_items")


def test_dish_and_game_go_on_the_menu_without_stock(hotel):
    db, one, two, received = hotel
    new(db, one, kind="dish", name="Jollof rice", category="Rice", price_kobo=350_000)
    new(db, one, kind="game", name="Snooker coin", price_kobo=70_000, sell_at=[two["id"]])
    assert {m["name"] for m in menu(db, one)} == {"Jollof rice"} and {m["name"] for m in menu(db, two)} == {"Jollof rice", "Snooker coin"}
    assert next(m for m in menu(db, two) if m["name"] == "Snooker coin")["category"] == "Games" and not received and not db.t.get("products")


def test_search_finds_close_names_barcodes_removed_items_and_services(hotel):
    db, one, two, _ = hotel
    pid = campari(db, one, two)["product_id"]
    stock_item(db, "b3333333-3333-4333-8333-333333333333", "Old Gin", "drink", "pcs")
    db.t["products"][-1]["is_active"] = False
    db.t["hotel_services"] = [{"id": "s1", "org_id": ORG, "property_id": one["id"], "name": "Car wash", "is_active": True}]
    look = lambda q, who=OWNER: add.search(db, who, ORG, one["id"], q)
    hit = look("Campari Big")
    assert hit["exact"] and hit["matches"][0]["product_id"] == pid and hit["matches"][0]["price_kobo"] == 1_800_000
    assert look("8000400123")["matches"][0]["product_id"] == pid
    assert look("old gin")["matches"][0]["removed"] is True
    assert look("car wash")["matches"][0]["type"] == "service"
    assert look("Pepsi")["matches"] == []
    assert "price_kobo" not in look("campari", KEEPER)["matches"][0]


def test_storekeeper_adds_stock_with_cost_but_cannot_make_items_or_prices(hotel):
    db, one, two, received = hotel
    pid = campari(db, one, two)["product_id"]
    out = add.add_stock(db, KEEPER, ORG, USER, one["id"], {"product_id": pid, "quantity": 1, "pack_size": 12, "pack_cost": 156000,
                                                           "sends": [{"property_id": two["id"], "quantity": 20}]})
    assert out["total"] == 12 and out["in_store"] == 6 and have(db, pid, DESK2) == 24
    assert received[-1]["lines"][0]["unit_cost"] == "13000.00" and menu(db, one)[0]["price_kobo"] == 1_800_000
    before = len(received)
    with pytest.raises(hosp.HospError):
        add.add_stock(db, KEEPER, ORG, USER, one["id"], {"product_id": pid, "quantity": 1, "sends": [{"property_id": one["id"], "quantity": 99}]})
    assert len(received) == before


def test_routes_refuse_the_wrong_job(env):
    db, one, *_ = env
    body = route.NewIn(kind="drink", name="X", price_kobo=100)
    for who in (KEEPER, DESK):
        assert route.create(one["id"], body, db=db, org={**who, "org_id": ORG, "id": USER}).status_code == 403
    assert route.more(one["id"], route.MoreIn(product_id=one["id"], quantity=1), db=db, org={**DESK, "org_id": ORG, "id": USER}).status_code == 403
    assert route.search(one["id"], "gin", db=db, org={**DESK, "org_id": ORG, "id": USER}).status_code == 403
