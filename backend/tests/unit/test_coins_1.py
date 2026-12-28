"""COINS-1: game coins are counted stock. A desk holds a full batch, sells it out, sends the used coins back and only then gets more.
Runs the real order, store request and stock transfer services on the Python copy of stock_apply."""
import pytest

from app.services import coin_service as coins
from app.services import hotel_alerts as alerts
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import orders_service as orders
from app.services import rep_move_service as rm
from app.services import restaurant_service as rest
from app.services import store_request_service as ss
from tests.unit.test_stock_1 import ORG, StockDB

MAIN, DESK1, DESK2 = ("a0000000-0000-4000-8000-00000000000%d" % n for n in range(1, 4))
FAITH, BOSS, SAM = ("b0000000-0000-4000-8000-00000000000%d" % n for n in range(1, 4))
G1, S1, G2 = ("c0000000-0000-4000-8000-00000000000%d" % n for n in range(1, 4))
faith = {"id": FAITH, "org_id": ORG, "roles": {"template": "staff", "permissions": {"front_desk": True}}}
boss = {"id": BOSS, "org_id": ORG, "roles": {"template": "owner", "permissions": {}}}


@pytest.fixture
def biz(monkeypatch):
    loc = lambda i, name, prop=None: {"id": i, "org_id": ORG, "name": name, "is_active": True, "kind": "showroom", "property_id": prop}
    setting = lambda p, bar: {"id": f"s-{p}", "org_id": ORG, "property_id": p, "bar_stock_location_id": bar, "store_stock_location_id": MAIN}
    game = lambda i, prop, name: {"id": i, "org_id": ORG, "property_id": prop, "name": name, "category": "Games", "outlet": "games",
                                   "price_kobo": 70000, "is_active": True, "needs_prep": False}
    db = StockDB(
        organisations=[{"id": ORG, "name": "Homes", "vertical": "hospitality"}],
        properties=[{"id": "p1", "org_id": ORG, "name": "Homes", "is_active": True}, {"id": "p2", "org_id": ORG, "name": "Homes2", "is_active": True}],
        hospitality_settings=[setting("p1", DESK1), setting("p2", DESK2)],
        stock_locations=[{**loc(MAIN, "Main store"), "is_default": True}, loc(DESK1, "Front desk - Homes", "p1"), loc(DESK2, "Front desk - Homes2", "p2")],
        users=[{"id": u, "org_id": ORG, "full_name": n, "is_active": True} for u, n in ((FAITH, "Faith"), (BOSS, "Boss"), (SAM, "Sam"))],
        menu_items=[game(G1, "p1", "coin"), game(S1, "p1", "Snooker"), game(G2, "p2", "coin")],
        products=[], recipe_lines=[], hotel_sections=[], user_properties=[], audit_logs=[], stock_transfers=[], stock_transfer_lines=[],
        stock_items=[], stock_levels=[], stock_moves=[], store_requests=[], store_request_lines=[], pos_orders=[], pos_order_lines=[])
    stock.save_settings(db, ORG, BOSS, {"enabled": True})
    monkeypatch.setattr(alerts, "tell", lambda *a, **kw: 1)
    monkeypatch.setattr(stock, "refresh_product", lambda *a: None)
    return db


def setup(db):
    return coins.setup(db, ORG, BOSS, "p1", {"batch": 30, "store_qty": 40, "desks": [
        {"property_id": "p1", "menu_item_id": G1, "hide": [S1], "quantity": 30},
        {"property_id": "p2", "menu_item_id": G2, "quantity": 30}]})


def sell(db, qty, prop="p1", item=G1):
    order = orders.open_order(db, ORG, FAITH, prop, {"outlet": "restaurant"})
    orders.add_line(db, ORG, FAITH, order["id"], {"menu_item_id": item, "quantity": qty})
    return orders.send(db, ORG, FAITH, order["id"])


def ask(db, sent=30, why=None):
    pid = coins.product(db, ORG)["id"]
    ss.ask(db, ORG, FAITH, "p1", {"place": "bar", "lines": [{"product_id": pid, "quantity": 5, "used_sent": sent, "used_reason": why}]})
    return db.rows("store_request_lines")[-1]


def refused(fn, *a, **kw):
    with pytest.raises((hosp.HospError, stock.StockError)) as e:
        fn(*a, **kw)
    return e.value.message


def test_setup_puts_the_coins_in_place_and_leaves_one_button(biz):
    db = biz
    out = setup(db)
    assert out["main"] == 40 and [d["on_hand"] for d in out["desks"]] == [30, 30] and out["total"] == 100
    menu = {m["id"]: m for m in rest.list_menu(db, ORG, "p1", True)}
    assert menu[G1]["name"] == "Game coin" and menu[G1]["portions"] == 30 and menu[G1]["is_shop"] is False
    assert menu[G1]["coin"]["batch"] == 30 and menu[S1]["is_active"] is False
    assert "already" in refused(setup, db)


def test_sell_out_then_send_back_and_get_thirty_more(biz):
    db = biz
    setup(db)
    sell(db, 29)
    assert "still has 1" in refused(ask, db)
    assert "Only 1 game coin left" in refused(sell, db, 2)
    sell(db, 1)
    assert "No game coins left" in refused(sell, db, 1)
    d = coins.desk(db, ORG, "p1")
    assert d["left"] == 0 and d["expected"] == 30 and d["can_ask"] is True
    assert "how many used coins" in refused(ask, db, None)
    assert "Say why" in refused(ask, db, 28)
    assert "Only 30" in refused(ask, db, 31)
    line = ask(db)
    assert line["asked"] == 30                                   # whatever was typed, a full batch
    assert "already waiting" in refused(ask, db)
    assert coins.desk(db, ORG, "p1")["can_ask"] is False
    shown = ss.list_requests(db, ORG, SAM, "p1", "open", True)["items"][0]
    assert shown["coins"] == {"used_sent": 30, "expected": 30, "reason": None}
    assert "full set" in refused(ss.change, db, ORG, FAITH, "p1", line["id"], {"quantity": 10})
    assert "Count the used coins" in refused(ss.give, db, ORG, SAM, "p1", line["id"], {})
    ss.give(db, ORG, SAM, "p1", line["id"], {"used_received": 30})
    out = coins.status(db, ORG, "p1")
    assert out["main"] == 40 and out["desks"][0]["on_way"] == 30 and out["desks"][0]["not_returned"] == 0 and out["total"] == 100
    assert "still has 30" in refused(ask, db)


def test_a_short_count_stays_owed_until_a_manager_writes_it_off(biz):
    db = biz
    setup(db)
    sell(db, 30)
    line = ask(db, 29, "One stuck in the table")
    assert "Say why you received" in refused(ss.give, db, ORG, SAM, "p1", line["id"], {"used_received": 28})
    ss.give(db, ORG, SAM, "p1", line["id"], {"used_received": 29})
    out = coins.status(db, ORG, "p1")
    assert out["desks"][0]["not_returned"] == 1 and out["main"] == 39 and out["total"] == 100
    out = coins.remove(db, ORG, BOSS, "p1", {"where": "out", "quantity": 1, "reason": "Lost in the table"})
    assert out["desks"][0]["not_returned"] == 0 and out["total"] == 99
    assert "Only 0" in refused(coins.remove, db, ORG, BOSS, "p1", {"where": "out", "quantity": 1, "reason": "again"})


def test_no_desk_can_be_sent_more_than_thirty(biz):
    db = biz
    setup(db)
    sell(db, 5)
    pid = coins.product(db, ORG)["id"]
    move = lambda n: rm.send(db, boss, "p2", {"from_location_id": DESK2, "to_location_id": DESK1, "lines": [{"product_id": pid, "variant": "", "quantity": n}]})
    assert "can take 5" in refused(move, 6)
    move(5)
    assert "can take 0" in refused(move, 1)


def test_new_coins_go_to_the_main_store(biz):
    db = biz
    setup(db)
    pid = coins.product(db, ORG)["id"]
    hs.receive_item(db, ORG, BOSS, "p1", {"product_id": pid, "quantity": 10})
    assert coins.status(db, ORG, "p1")["main"] == 50
    out = coins.add(db, ORG, BOSS, "p1", 50)
    assert out["main"] == 100 and out["total"] == 160
