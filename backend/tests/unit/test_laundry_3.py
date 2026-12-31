"""LAUNDRY-3: the laundry's order board - count, quote prices, status steps and payment."""
import pytest

from app.services import laundry_admin_service as board
from app.services import laundry_order_service as orders
from app.services import laundry_service as svc
from tests.funnel_fake_db import FakeDB
from tests.unit.test_laundry_2 import KEY, ORG, body, day, db, sid  # noqa: F401 - db is a fixture

SITE = "https://app.example"


def place(db, items=None, **over):
    out = orders.place(db, "opsra-laundry", body(db, items, **over))
    return next(o for o in db.rows("laundry_orders") if o["public_token"] == out["token"])


def see(db, order):
    return board.detail(db, ORG, order["id"], SITE + "/")


def mixed(db):
    return place(db, [{"service_id": sid(db, "Trouser"), "qty": 3, "starch": "light"},
                      {"service_id": sid(db, "Rug (small)"), "qty": 1}])


def test_board_lists_open_orders_urgent_first_with_pieces(db):
    place(db, speed="regular")
    place(db, client_key=KEY + "b")
    rows = board.board(db, ORG)["orders"]
    assert [o["speed"] for o in rows] == ["urgent", "regular"] and rows[0]["pieces"] == 3
    assert "customer_phone" not in rows[0]
    assert board.board(db, ORG, "done")["orders"] == []


def test_another_business_cannot_see_or_change_an_order(db):
    o = place(db)
    other = "00000000-0000-0000-0000-0000000000b2"
    assert board.board(db, other)["orders"] == []
    for call in (lambda: board.detail(db, other, o["id"], SITE),
                 lambda: board.set_status(db, other, o["id"], "picked_up", None),
                 lambda: board.set_payment(db, other, o["id"], True, "Cash"),
                 lambda: board.save_items(db, other, o["id"], [], [])):
        with pytest.raises(svc.LaundryError) as e:
            call()
        assert e.value.status == 404


def test_detail_has_the_customer_link_and_next_step(db):
    o = place(db)
    d = see(db, o)
    assert d["link"] == f"{SITE}/wash/order/{o['public_token']}"
    assert d["next_status"] == "picked_up" and d["previous_status"] is None and d["customer_phone"] == "2348012345678"


def test_count_correction_keeps_old_price_and_speed_percent(db):
    o = place(db)                                        # 3 x (1000 + 100), urgent 50%
    for s in db.rows("laundry_services"):
        if s["name"] == "Trouser":
            s["price"] = 5000                            # a later price change must not touch the order
    line = see(db, o)["lines"][0]
    board.save_items(db, ORG, o["id"], [{"id": line["id"], "qty": 5}], [])
    d = see(db, o)
    assert (d["items_total"], d["speed_fee"], d["total"], d["pieces"]) == (5500, 2750, 8250, 5)
    assert d["delivery_fee"] == 1500                     # the rider's fee stays apart


def test_quote_item_is_priced_and_customer_sees_it(db):
    o = mixed(db)
    assert o["has_quote"] is True
    with pytest.raises(svc.LaundryError):
        board.set_payment(db, ORG, o["id"], True, "Cash")
    rug = next(x for x in see(db, o)["lines"] if x["name"] == "Rug (small)")
    board.save_items(db, ORG, o["id"], [{"id": rug["id"], "qty": 2, "price": "4,000"}], [])
    d = see(db, o)
    assert d["has_quote"] is False and d["items_total"] == 11300 and d["speed_fee"] == 5650
    assert orders.track(db, o["public_token"])["order"]["total"] == d["total"] == 16950


def test_a_listed_price_cannot_be_overwritten(db):
    o = place(db)
    line = see(db, o)["lines"][0]
    board.save_items(db, ORG, o["id"], [{"id": line["id"], "qty": 3, "price": 1}], [])
    assert see(db, o)["items_total"] == 3300


def test_add_and_remove_items(db):
    o = place(db)
    old = see(db, o)["lines"][0]
    shirt = next(s for s in svc.list_services(db, ORG)
                 if s["category"] == "General clothing" and s["name"] != "Trouser" and s["price"])
    board.save_items(db, ORG, o["id"], [{"id": old["id"], "qty": 0}], [{"service_id": shirt["id"], "qty": 2}])
    d = see(db, o)
    assert [x["name"] for x in d["lines"]] == [shirt["name"]] and d["items_total"] == shirt["price"] * 2
    with pytest.raises(svc.LaundryError):
        board.save_items(db, ORG, o["id"], [{"id": d["lines"][0]["id"], "qty": 0}], [])
    with pytest.raises(svc.LaundryError):                # no visit booked
        board.save_items(db, ORG, o["id"], [], [{"service_id": sid(db, "Sofa (per seat)"), "qty": 1}])


def test_status_moves_one_step_and_can_be_undone(db):
    o = place(db)
    with pytest.raises(svc.LaundryError):
        board.set_status(db, ORG, o["id"], "ready", None)
    for to in ("picked_up", "washing", "ready"):
        board.set_status(db, ORG, o["id"], to, "u1")
    board.set_status(db, ORG, o["id"], "washing", "u1")  # undo
    assert see(db, o)["status"] == "washing"
    assert "ready" not in [e["status"] for e in see(db, o)["events"]]
    board.set_status(db, ORG, o["id"], "ready", "u1")
    board.set_status(db, ORG, o["id"], "delivered", "u1")   # collected by the customer
    with pytest.raises(svc.LaundryError):
        board.set_status(db, ORG, o["id"], "cancelled", "u1")


def test_furniture_visit_has_its_own_steps(db):
    o = place(db, [{"service_id": sid(db, "Sofa (per seat)"), "qty": 2}], visit_date=day(), visit_slot="12-2 pm")
    assert see(db, o)["visit_only"] is True and see(db, o)["next_status"] == "washing"
    with pytest.raises(svc.LaundryError):
        board.set_status(db, ORG, o["id"], "picked_up", None)
    board.set_status(db, ORG, o["id"], "washing", None)
    board.set_status(db, ORG, o["id"], "delivered", None)


def test_payment_and_what_it_locks(db):
    o = place(db)
    with pytest.raises(svc.LaundryError):
        board.set_payment(db, ORG, o["id"], True, "Cheque")
    board.set_payment(db, ORG, o["id"], True, "Transfer")
    d = see(db, o)
    assert d["payment_status"] == "paid" and d["amount_paid"] == d["total"] == 4950
    with pytest.raises(svc.LaundryError):
        board.set_status(db, ORG, o["id"], "cancelled", None)
    with pytest.raises(svc.LaundryError):
        board.save_items(db, ORG, o["id"], [{"id": d["lines"][0]["id"], "qty": 9}], [])
    board.set_payment(db, ORG, o["id"], False, None)
    board.set_status(db, ORG, o["id"], "cancelled", None)
    assert see(db, o)["status"] == "cancelled" and board.board(db, ORG)["orders"] == []
    assert len(board.board(db, ORG, "done")["orders"]) == 1


def test_delivered_but_unpaid_stays_on_the_board(db):
    o = place(db)
    for to in ("picked_up", "washing", "ready", "out", "delivered"):
        board.set_status(db, ORG, o["id"], to, None)
    assert [x["number"] for x in board.board(db, ORG)["orders"]] == [o["number"]]
    board.set_payment(db, ORG, o["id"], True, "Cash")
    assert board.board(db, ORG)["orders"] == []
