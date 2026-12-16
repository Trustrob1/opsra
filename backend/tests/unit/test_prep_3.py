"""PREP-3: menu items that need nothing made (a bottle, a can) are ready to carry the moment the order is sent and never show on Kitchen & bar."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import live_orders_service as lo
from app.services import orders_service as orders
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp
from tests.unit.test_hosp_2a import ORG, env  # noqa: F401  (fixture reused)

NOW = datetime(2027, 1, 14, 18, 0, tzinfo=timezone.utc)


def at(mins):
    return (NOW - timedelta(minutes=mins)).isoformat()


@pytest.fixture(autouse=True)
def clean(env):
    db, prop, *_ = env
    for t in ("pos_orders", "pos_order_lines", "menu_items", "products"):
        db.t[t] = []
    return db, prop


def item(db, iid, needs_prep):
    db.t.setdefault("menu_items", []).append({"id": iid, "org_id": ORG, "name": iid, "needs_prep": needs_prep})


def test_ready_at_once_items_are_split_from_the_ones_to_make(clean):
    db, _ = clean
    item(db, "beer", False)
    item(db, "chapman", True)
    item(db, "old", None)                                    # a row from before the column existed counts as made to order
    lines = [{"id": "1", "menu_item_id": "beer"}, {"id": "2", "menu_item_id": "chapman"}, {"id": "3", "menu_item_id": "old"}, {"id": "4", "menu_item_id": None}]
    ready, make = orders._split_by_prep(db, ORG, lines)
    assert [x["id"] for x in ready] == ["1"] and [x["id"] for x in make] == ["2", "3", "4"]


def test_nothing_to_split_without_menu_items(clean):
    db, _ = clean
    assert orders._split_by_prep(db, ORG, [{"id": "1", "menu_item_id": None}]) == ([], [{"id": "1", "menu_item_id": None}])


def test_kitchen_and_bar_board_ignores_ready_at_once_lines(clean):
    db, prop = clean
    db.t["pos_orders"].append({"id": "o1", "org_id": ORG, "property_id": str(prop["id"]), "number": "A1", "outlet": "restaurant", "table_name": "T4", "status": "open", "section_id": None, "opened_by": None})
    db.t["pos_order_lines"] += [
        {"id": "l1", "org_id": ORG, "order_id": "o1", "name": "Star beer", "quantity": 2, "outlet": "bar", "status": "ready", "needs_prep": False, "sent_at": at(300), "ready_at": at(300), "created_at": at(300)},
        {"id": "l2", "org_id": ORG, "order_id": "o1", "name": "Chapman", "quantity": 1, "outlet": "bar", "status": "sent", "needs_prep": True, "sent_at": at(3), "created_at": at(3)}]
    r = lo.live(db, ORG, prop["id"], "all", sp.ALL, NOW)
    names = [ln["name"] for o in r["orders"] for ln in o["lines"]]
    assert names == ["Chapman"]
    assert r["counts"]["late"] == 0 and r["counts"]["ready"] == 0              # the beer, 5 hours old, is neither late nor counted


def test_an_order_with_only_a_ready_at_once_drink_is_not_on_the_board(clean):
    db, prop = clean
    db.t["pos_orders"].append({"id": "o1", "org_id": ORG, "property_id": str(prop["id"]), "number": "A1", "outlet": "restaurant", "table_name": "T4", "status": "open", "section_id": None, "opened_by": None})
    db.t["pos_order_lines"].append({"id": "l1", "org_id": ORG, "order_id": "o1", "name": "Water", "quantity": 1, "outlet": "bar", "status": "ready", "needs_prep": False, "sent_at": at(2), "created_at": at(2)})
    assert lo.live(db, ORG, prop["id"], "all", sp.ALL, NOW)["orders"] == []


def test_lines_from_before_the_column_still_show(clean):
    db, prop = clean
    db.t["pos_orders"].append({"id": "o1", "org_id": ORG, "property_id": str(prop["id"]), "number": "A1", "outlet": "restaurant", "table_name": "T4", "status": "open", "section_id": None, "opened_by": None})
    db.t["pos_order_lines"].append({"id": "l1", "org_id": ORG, "order_id": "o1", "name": "Rice", "quantity": 1, "outlet": "restaurant", "status": "sent", "sent_at": at(2), "created_at": at(2)})
    assert len(lo.live(db, ORG, prop["id"], "all", sp.ALL, NOW)["orders"]) == 1


def prod(db, pid, kind, unit):
    db.t.setdefault("products", []).append({"id": pid, "org_id": ORG, "title": pid, "variants": [], "is_active": True, "custom_fields": {"internal_supply": True, "item_kind": kind, "unit": unit}})


def test_starting_value_follows_the_recipe(clean):
    db, _ = clean
    prod(db, "beer", "drink", "pcs")
    prod(db, "gin", "drink", "ml")
    prod(db, "rice", "ingredient", "g")
    auto = lambda *ids: rest._auto_needs_prep(db, ORG, [{"product_id": i} for i in ids])  # noqa: E731
    assert auto("beer") is False                              # a bottle counted in pieces
    assert auto("gin") is True                                # poured by the millilitre
    assert auto("beer", "rice") is True                       # a drink with a plate
    assert auto() is True                                     # no recipe yet
