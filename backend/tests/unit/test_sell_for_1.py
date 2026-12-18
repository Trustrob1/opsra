"""SELL-FOR-1: a sales point can let another point's staff ring up its sales (the central cashier rings up a Lounge order).
Prices, stock, tickets and reports already follow the point an order is opened for, so this only widens who may open it."""
import pytest

from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, level, kitchen_ready  # noqa: F401
from tests.unit.test_pos_1 import ADA, NGOZI, ROOF, order_with, scene, who


def test_nothing_changes_until_a_point_lists_another(env):
    db, prop, *_ = env
    *_x, restaurant, roof, _r1 = scene(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    ada = sp.access(db, who(ADA, front_desk=True), prop["id"])
    assert ada.can(restaurant["id"]) and not ada.can(roof["id"])                     # as before
    assert sp.overview(db, who(template="owner"), prop["id"])["points"][1]["sold_from_ids"] == []


def test_the_central_cashier_can_then_open_a_rooftop_order(env, taken):
    db, prop, *_ = env
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI], "sold_from_ids": [restaurant["id"]]})
    ada = sp.access(db, who(ADA, front_desk=True), prop["id"])
    assert ada.can(restaurant["id"]) and ada.can(roof["id"]) and ada.can(None)        # still sees her own, and now the rooftop
    shown = sp.overview(db, who(ADA, front_desk=True), prop["id"])
    assert [p["name"] for p in shown["points"]] == ["Restaurant", "Rooftop"] and "sold_from_ids" not in shown["points"][0]
    sp.new_order_check(db, ORG, prop["id"], ada, {"outlet": "restaurant", "table_id": r1["id"]})
    o = order_with(db, prop, r1, [(star, 2)])
    orders.send(db, ORG, USER, o["id"])
    assert level(db, BEER, ROOF) == 3 and level(db, BEER, BAR) == 24                  # the rooftop's own stock went down
    own = orders.kitchen(db, ORG, prop["id"], "bar", roof["id"])
    assert [ln["name"] for ln in own[0]["lines"]] == ["Star beer"] and own[0]["section_name"] == "Rooftop"


def test_it_works_for_chosen_staff_too_and_does_not_leak_sideways(env):
    db, prop, *_ = env
    *_x, restaurant, roof, _r1 = scene(db, prop)
    rest.update_section(db, ORG, restaurant["id"], {"staff_mode": "chosen", "staff_ids": [ADA]})
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI], "sold_from_ids": [restaurant["id"]]})
    ada = sp.access(db, who(ADA, front_desk=True), prop["id"])
    assert ada.chosen and ada.can(roof["id"]) and not ada.rooms
    ngozi = sp.access(db, who(NGOZI, pos_cashier=True), prop["id"])
    assert ngozi.can(roof["id"]) and not ngozi.can(restaurant["id"])                 # it is one way: the Rooftop does not open the Restaurant


def test_save_rules(env):
    db, prop, *_ = env
    *_x, restaurant, roof, _r1 = scene(db, prop)
    with pytest.raises(hosp.HospError):
        rest.update_section(db, ORG, roof["id"], {"sold_from_ids": [roof["id"]]})                       # not itself
    with pytest.raises(hosp.HospError):
        rest.update_section(db, ORG, roof["id"], {"sold_from_ids": ["a9999999-9999-4999-8999-999999999999"]})  # not a stranger
    rest.update_section(db, ORG, roof["id"], {"sold_from_ids": [restaurant["id"]]})
    row = [r for r in db.t["hotel_sections"] if r["id"] == roof["id"]][0]
    assert row["sold_from_ids"] == [restaurant["id"]]
    cur = dict(row)
    assert "sold_from_ids" not in sp.clean(db, ORG, prop["id"], {"sold_from_ids": [restaurant["id"]]}, cur)   # unchanged: not written again
    assert sp.clean(db, ORG, prop["id"], {"sold_from_ids": []}, cur)["sold_from_ids"] == []                   # cleared
    assert "sold_from_ids" not in sp.clean(db, ORG, prop["id"], {"name": "Rooftop"}, cur)                     # a plain save leaves it alone
