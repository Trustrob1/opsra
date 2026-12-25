"""ORDER-CORR-1: cancelling sent items and correcting paid orders, with a manager's approval."""
import pytest

from app.services import day_close_service as dayclose
from app.services import hospitality_service as hosp
from app.services import order_correction_service as oc
from app.services import orders_service as orders
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import kitchen_ready, level, new_order, receipts  # noqa: F401


@pytest.fixture
def moves(monkeypatch):
    """adjust_many that really adds or removes."""
    calls = []

    def fake(db, org, user, body):
        calls.append(body)
        for ln in body["lines"]:
            item = next(i for i in db.t["stock_items"] if i["product_id"] == ln["product_id"])
            lv = next(x for x in db.t["stock_levels"] if x["item_id"] == item["id"] and x["location_id"] == body["location_id"])
            lv["on_hand"] += ln["quantity"] if ln["mode"] == "add" else -ln["quantity"]
        return {"lines": []}
    monkeypatch.setattr(orders.stock, "adjust_many", fake)
    return calls


def paid_order(db, prop, star, qty=2, table=None):
    o = new_order(db, prop, table)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"], "quantity": qty})
    return orders.settle(db, ORG, USER, o["id"], {"mode": "pay", "method": "cash"})


def ask(db, order, qty, returned=True, manager=False, **extra):
    body = {"lines": [{"line_id": order["lines"][0]["id"], "quantity": qty, "returned": returned}], "reason": "Entered too many", **extra}
    return oc.request(db, ORG, USER, order["id"], body, manager=manager)


def test_nothing_changes_until_a_manager_approves(env, moves, receipts):
    db, prop, *_ = env
    _, star, *_ = kitchen_ready(db, prop)
    o = paid_order(db, prop, star)
    out = ask(db, o, 1)
    assert out["status"] == "requested" and out["summary"]["money"] == [{"type": "refund", "method": "cash", "kobo": 120000}]
    assert level(db, BEER, BAR) == 22 and orders.get_order(db, ORG, o["id"])["total_kobo"] == 240000
    with pytest.raises(hosp.HospError):
        ask(db, o, 1)                                                            # one request at a time
    oc.decide(db, ORG, USER, out["order"]["correction"]["waiting"]["id"], True)
    done = orders.get_order(db, ORG, o["id"])
    assert done["status"] == "paid" and done["total_kobo"] == 120000 and level(db, BEER, BAR) == 23
    assert len(receipts) == 2 and receipts[0].get("voided_at") and receipts[1]["amount"] == 1200.0
    assert receipts[1]["paid_at"] == receipts[0]["paid_at"] and done["receipt_number"] == "R-2"
    assert [ln["quantity"] for ln in done["lines"] if ln["status"] != "void"] == [1]


def test_wasted_stays_out_and_the_whole_paid_order_can_be_cancelled(env, moves, receipts):
    db, prop, *_ = env
    _, star, *_ = kitchen_ready(db, prop)
    o = paid_order(db, prop, star)
    out = ask(db, o, 0, returned=False, manager=True)
    assert out["status"] == "applied" and out["order"]["status"] == "void" and level(db, BEER, BAR) == 22
    assert len(receipts) == 1 and receipts[0]["voided_at"]


def test_returned_or_wasted_must_be_said(env, moves, receipts):
    db, prop, *_ = env
    _, star, *_ = kitchen_ready(db, prop)
    o = paid_order(db, prop, star)
    with pytest.raises(hosp.HospError) as e:
        oc.request(db, ORG, USER, o["id"], {"lines": [{"line_id": o["lines"][0]["id"], "quantity": 1}], "reason": "oops"})
    assert e.value.field == "returned"


def test_a_closed_day_keeps_its_figures(env, moves, receipts):
    db, prop, *_ = env
    _, star, *_ = kitchen_ready(db, prop)
    o = paid_order(db, prop, star)
    day = oc._business_day(receipts[0]["paid_at"], 0).isoformat()
    db.t.setdefault("day_closings", []).append({"id": "c1", "org_id": ORG, "day": day, "region": "", "status": "closed"})
    out = ask(db, o, 1, manager=True)
    assert out["summary"]["closed_day"] == day and level(db, BEER, BAR) == 23
    same = orders.get_order(db, ORG, o["id"])
    assert same["total_kobo"] == 240000 and len(receipts) == 1 and not receipts[0].get("voided_at")
    back = oc.refunds_between(db, ORG, "2000-01-01", "2100-01-01")
    assert [(r["method"], r["kobo"]) for r in back] == [("cash", 120000)]
    assert dayclose._hotel_refunds(db, ORG, "2000-01-01", "2100-01-01", "", str(prop["id"]))[0]["amount"] == 1200
    with pytest.raises(hosp.HospError):
        ask(db, o, 0, manager=True)                                              # once only after a day is closed


def test_cancelling_sent_items_on_an_open_order(env, moves, receipts):
    db, prop, *_ = env
    _, star, *_ = kitchen_ready(db, prop)
    o = new_order(db, prop)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"], "quantity": 2})
    orders.send(db, ORG, USER, o["id"])
    o = orders.get_order(db, ORG, o["id"])
    out = ask(db, o, 0)
    with pytest.raises(hosp.HospError):
        orders.settle(db, ORG, USER, o["id"], {"mode": "pay", "method": "cash"})  # waiting for the manager
    oc.decide(db, ORG, USER, out["order"]["correction"]["waiting"]["id"], True)
    assert orders.get_order(db, ORG, o["id"])["status"] == "void" and level(db, BEER, BAR) == 24 and receipts == []


def test_adding_and_changing_the_payment_method(env, moves, receipts):
    db, prop, *_ = env
    jollof, star, bread, _ = kitchen_ready(db, prop)
    o = paid_order(db, prop, star, qty=1)
    out = oc.request(db, ORG, USER, o["id"], {"add": [{"menu_item_id": bread["id"], "quantity": 1}], "method": "other", "reason": "Missed bread"},
                     manager=True)
    assert out["order"]["total_kobo"] == 220000 and out["order"]["method"] == "other"
    assert [m["type"] for m in out["summary"]["money"]] == ["refund", "collect"]


def test_a_declined_request_changes_nothing(env, moves, receipts):
    db, prop, *_ = env
    _, star, *_ = kitchen_ready(db, prop)
    o = paid_order(db, prop, star)
    cid = ask(db, o, 1)["order"]["correction"]["waiting"]["id"]
    assert oc.decide(db, ORG, USER, cid, False, "No")["status"] == "declined"
    assert orders.get_order(db, ORG, o["id"])["correction"]["declined"]["decision_note"] == "No" and level(db, BEER, BAR) == 22
    with pytest.raises(hosp.HospError):
        oc.decide(db, ORG, USER, cid, True)
