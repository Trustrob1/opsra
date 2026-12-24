"""GAMES-1: games are their own kind of sale - never food or drink, no recipe, no stock, no ticket."""
import pytest

from app.services import orders_service as orders
from app.services import report_data as rd
from app.services import sales_points_service as sp


def _line(outlet, price, qty=1, **more):
    return {"outlet": outlet, "price_kobo": price, "quantity": qty, "status": "served", **more}


def test_an_order_is_shared_between_food_drinks_and_games():
    o = {"lines": [_line("restaurant", 500000), _line("bar", 200000), _line("games", 70000, 3)], "total_kobo": 910000}
    assert rd.split_order(o) == {"restaurant": 500000, "bar": 200000, "games": 210000}


def test_a_games_only_order_has_no_food_share_and_rounding_is_kept():
    assert rd.split_order({"lines": [_line("games", 70000, 2)], "total_kobo": 140000}) == {"games": 140000}
    got = rd.split_order({"lines": [_line("bar", 1), _line("games", 1), _line("games", 1)], "total_kobo": 100})
    assert sum(got.values()) == 100 and set(got) == {"bar", "games"}


def test_room_service_still_counts_as_restaurant():
    assert rd.dept_of("room_service") == "restaurant" and rd.dept_of("games") == "games" and rd.DEPT["games"] == "Games"


def test_a_tax_on_food_or_drinks_leaves_games_alone():
    lines = [_line("restaurant", 100000), _line("games", 70000)]
    food = orders.totals(lines, [{"name": "F", "percent": 10, "applies_to": "food"}])
    assert food["total_kobo"] == 180000
    everything = orders.totals(lines, [{"name": "V", "percent": 10, "applies_to": "all"}])
    assert everything["total_kobo"] == 187000


def test_a_game_goes_to_no_kitchen_or_bar():
    assert sp.station_for({"section_id": "p1"}, "games", [{"id": "p1"}], {}) is None


# ───────────────────────────── a sale from start to finish ─────────────────────────────

from tests.unit.test_hosp_2a import ORG, USER, client, env, fixed_today  # noqa: E402,F401
from tests.unit.test_hosp_6a import fake_stock  # noqa: E402,F401
from tests.unit.test_hosp_6b import kitchen_ready, new_order, receipts, taken  # noqa: E402,F401
from app.services import restaurant_service as rest  # noqa: E402


def test_selling_coins_takes_no_stock_makes_no_ticket_and_is_not_food(env, receipts, taken):  # noqa: F811
    db, prop = env[0], env[1]
    _jollof, _star, _bread, table = kitchen_ready(db, prop)
    coin = rest.create_item(db, ORG, prop["id"], {"name": "Snooker coin", "outlet": "games", "price_kobo": 70000, "category": "Mains"})
    assert coin["category"] == "Games" and coin["needs_prep"] is False and coin["recipe"] == []
    order = new_order(db, prop, table)
    orders.add_line(db, ORG, USER, order["id"], {"menu_item_id": coin["id"], "quantity": 3})
    sent = orders.send(db, ORG, USER, order["id"])
    assert sent["lines"][0]["status"] == "served" and sent["lines"][0]["made_at"] == "Games" and sent["in_kitchen"] == 0
    assert orders.kitchen(db, ORG, prop["id"], "kitchen") == [] and taken == []
    paid = orders.settle(db, ORG, USER, order["id"], {"mode": "pay", "method": "cash"})
    assert paid["total_kobo"] == 210000
    assert rd.split_order(db.t["pos_orders"][-1] | {"lines": db.t["pos_order_lines"]}) == {"games": 210000}


def test_a_game_cannot_become_a_menu_item(env):  # noqa: F811
    db, prop = env[0], env[1]
    coin = rest.create_item(db, ORG, prop["id"], {"name": "Snooker coin", "outlet": "games", "price_kobo": 70000})
    with pytest.raises(Exception):
        rest.update_item(db, ORG, coin["id"], {"outlet": "bar"})
    assert rest.update_item(db, ORG, coin["id"], {"price_kobo": 80000})["price_kobo"] == 80000


def test_money_received_and_sales_show_games_on_their_own_line(env, receipts, taken):  # noqa: F811
    from app.services import report_sheet_service as sheets
    db, prop = env[0], env[1]
    _jollof, star, _bread, table = kitchen_ready(db, prop)
    coin = rest.create_item(db, ORG, prop["id"], {"name": "Snooker coin", "outlet": "games", "price_kobo": 70000})
    order = new_order(db, prop, table)
    for item in (star, coin):
        orders.add_line(db, ORG, USER, order["id"], {"menu_item_id": item["id"], "quantity": 1})
    orders.settle(db, ORG, USER, order["id"], {"mode": "pay", "method": "cash"})
    day = str(db.t["receipts"][-1]["paid_at"])[:10]
    from datetime import date
    p = sheets.period(db, ORG, date.fromisoformat(day), date.fromisoformat(day))
    assert {x["dept"]: x["kobo"] for x in p.receipts()} == {"bar": 120000, "games": 70000}
    assert rd.split_order(p.orders()[0]) == {"bar": 120000, "games": 70000}
