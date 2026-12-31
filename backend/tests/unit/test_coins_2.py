"""tests/unit/test_coins_2.py - COINS-2: buy some game coins, get one free."""
import uuid

import pytest

from app.services import coin_service as coins
from app.services import inventory_service as stock
from app.services import orders_service as orders
from app.services import order_correction_service as corr
from tests.unit.test_coins_1 import biz, setup as put, ORG, G1   # noqa: F401  (biz is a fixture)


@pytest.fixture(autouse=True)
def receipts(monkeypatch):
    monkeypatch.setattr(orders.pay, "_insert_receipt", lambda db, org, row: {"id": str(uuid.uuid4()), "org_id": org, "number": "R-1", **row})


def on(db, buy=5):
    put(db)
    coins.set_offer(db, ORG, "boss", "p1", {"buy": buy, "free": 1})


def order(db, qty):
    o = orders.open_order(db, ORG, "u2", "p1", {"outlet": "restaurant"})
    return orders.add_line(db, ORG, "u2", o["id"], {"menu_item_id": G1, "quantity": qty})


def free(o):
    return sum(l["quantity"] for l in o["lines"] if l["comp"] and l["status"] != "void")


def left(db):
    return coins.desk(db, ORG, "p1")["left"]


def pay(db, o):
    return orders.settle(db, ORG, "u2", o["id"], {"mode": "pay", "method": "cash"})


def test_five_bought_brings_one_free_and_costs_five(biz):
    on(biz)
    start = left(biz)
    o = order(biz, 5)
    assert free(o) == 1 and o["total_kobo"] == 5 * o["lines"][0]["price_kobo"]
    pay(biz, o)
    assert left(biz) == start - 6


def test_four_brings_nothing_and_ten_brings_two_and_the_free_coin_follows_the_count(biz):
    on(biz)
    o = order(biz, 4)
    assert free(o) == 0
    bought = next(l for l in o["lines"] if not l["comp"])
    o = orders.set_quantity(biz, ORG, "u2", bought["id"], 10)
    assert free(o) == 2
    o = orders.set_quantity(biz, ORG, "u2", bought["id"], 3)
    assert free(o) == 0


def test_the_free_line_cannot_be_changed_by_itself(biz):
    on(biz)
    o = order(biz, 5)
    gift = next(l for l in o["lines"] if l["comp"])
    for fn, args in ((orders.void_line, ()), (orders.set_quantity, (3,))):
        try:
            fn(biz, ORG, "u2", gift["id"], *args)
            assert False, "should refuse"
        except Exception as exc:
            assert "free coin" in str(getattr(exc, "detail", exc)).lower()


def test_no_offer_means_no_free_coin(biz):
    put(biz)
    assert free(order(biz, 10)) == 0


def test_a_coin_owed_is_listed_then_given_after_restock(biz):
    on(biz)
    loc = coins.hs.require_place(biz, ORG, "p1", "shop")
    have = left(biz)
    prod = coins.product(biz, ORG)
    stock.adjust_many(biz, ORG, "boss", {"location_id": loc, "reason": "other", "note": "x",
                      "lines": [{"product_id": prod["id"], "variant": "", "quantity": have - 5, "mode": "remove"}]})
    o = order(biz, 5)
    assert free(o) == 0 and o["free_coins_owed"] == 1
    paid = pay(biz, o)
    assert left(biz) == 0 and paid["free_coins_owed"] == 1
    owed = coins.desk(biz, ORG, "p1")["owed"]
    assert [x["quantity"] for x in owed] == [1]
    stock.adjust_many(biz, ORG, "boss", {"location_id": loc, "reason": "other", "note": "x",
                      "lines": [{"product_id": prod["id"], "variant": "", "quantity": 3, "mode": "add"}]})
    after = coins.give_owed(biz, ORG, "u2", "p1", o["id"])
    assert after["owed"] == [] and after["left"] == 2


def test_cancelling_a_paid_sale_returns_the_free_coin_too(biz):
    on(biz)
    start = left(biz)
    paid = pay(biz, order(biz, 5))
    bought = next(l for l in paid["lines"] if not l["comp"])
    live = [l for l in biz.table("pos_order_lines").select("*").eq("org_id", ORG).eq("order_id", paid["id"]).execute().data]
    keep = {str(l["id"]): l["quantity"] for l in live}
    keep[str(bought["id"])] = 4
    off = [{"line": next(l for l in live if l["id"] == bought["id"]), "removed": 1, "left": 4, "returned": True}]
    corr._return_free_coins(live, keep, off)
    assert len(off) == 2 and off[1]["removed"] == 1 and off[1]["returned"] is True
    assert start - left(biz) == 6
