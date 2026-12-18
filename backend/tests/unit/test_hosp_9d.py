"""HOSP-9d: counts for tab badges and sound alerts, and the Order history list."""
import pytest

from app.services import hospitality_activity_service as act
from app.services import hospitality_guest_calls as gc
from app.services import hospitality_roomorder_service as ro
from app.services import orders_service as orders
from tests.unit.test_hosp_2a import ORG, USER, client, _payload, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401
from tests.unit.test_hosp_9a import venue, lines  # noqa: F401

ALL = dict(orders_on=True, kitchen_on=True, desk_on=True, hk_on=True)


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    monkeypatch.setattr(gc, "_tell", lambda *a, **k: None)
    monkeypatch.setattr(act, "CACHE_SECONDS", 0)       # most tests want fresh counts every time
    act._CACHE.clear()


def zero(db, prop):
    return act.pending(db, ORG, prop["id"], **ALL)


def test_the_counts_follow_a_table_order_from_the_qr_to_the_kitchen_and_the_bar(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    assert set(zero(db, prop).values()) == {0}
    ro.place_table(db, ttok, {"pay": "table", "lines": lines([(suya, 1), (beer, 1)])})
    gc.call_waiter(db, ttok, {})
    gc.call_waiter(db, ttok, {"kind": "bill"})
    gc.call_reception(db, rtok, {"surname": "Eze", "phone": "08031234567"})
    p = zero(db, prop)
    assert (p["guest_orders"], p["table_calls"], p["reception_calls"], p["kitchen"], p["bar"]) == (1, 2, 1, 0, 0)    # nothing is in the kitchen until staff confirm
    ro.confirm(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"])
    p = zero(db, prop)
    assert (p["guest_orders"], p["kitchen"], p["bar"]) == (0, 1, 1)
    for ln in db.t["pos_order_lines"]:
        if ln["menu_item_id"] == suya["id"]:
            orders.set_line_status(db, ORG, USER, ln["id"], "preparing")
    assert zero(db, prop)["kitchen"] == 1                                                  # still being cooked: still counts
    for ln in db.t["pos_order_lines"]:
        if ln["menu_item_id"] == suya["id"]:
            orders.set_line_status(db, ORG, USER, ln["id"], "ready")
            assert ln["ready_by"] == USER
    assert zero(db, prop)["kitchen"] == 0 and zero(db, prop)["bar"] == 1                    # ready food is waiting for a waiter, not for the cook


def test_a_person_only_gets_the_counts_they_can_act_on(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    ro.place_table(db, ttok, {"pay": "table", "lines": lines([(suya, 1)])})
    gc.call_reception(db, rtok, {"surname": "Eze", "phone": "08031234567"})
    p = act.pending(db, ORG, prop["id"], orders_on=False, kitchen_on=True, desk_on=False, hk_on=False)
    assert p["guest_orders"] == 0 and p["reception_calls"] == 0
    p = act.pending(db, ORG, prop["id"], orders_on=True, kitchen_on=False, desk_on=True, hk_on=False)
    assert p["guest_orders"] == 1 and p["reception_calls"] == 1 and p["kitchen"] == 0


def test_history_lists_every_order_with_status_place_and_people(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    ro.place_table(db, ttok, {"pay": "table", "name": "Tunde", "lines": lines([(suya, 2)])})
    ro.confirm(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"])
    room = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "room_service", "reservation_id": guest["id"]})
    orders.add_line(db, ORG, USER, room["id"], {"menu_item_id": soup["id"], "quantity": 1})
    orders.void_order(db, ORG, USER, room["id"])
    h = act.history(db, ORG, prop["id"])
    assert [o["status"] for o in h] == ["void", "open"] or [o["status"] for o in h] == ["open", "void"]
    t = next(o for o in h if o["status"] == "open")
    assert t["table_name"] == "T4" and t["guest_name"] == "Tunde" and t["via_qr"] == "table" and t["stage"] == "in_kitchen" and t["fulfilled"] is False and t["item_count"] == 2
    v = next(o for o in h if o["status"] == "void")
    assert v["stage"] == "cancelled" and v["room_number"] == unit_no and v["fulfilled"] is False
    assert [o["status"] for o in act.history(db, ORG, prop["id"], "open")] == ["open"]
    assert [o["status"] for o in act.history(db, ORG, prop["id"], "cancelled")] == ["void"]
    assert act.history(db, ORG, prop["id"], "fulfilled") == []
    assert len(act.history(db, ORG, prop["id"], q="t4")) == 1 and act.history(db, ORG, prop["id"], q="zzz") == []
    assert len(act.history(db, ORG, prop["id"], q=str(t["number"]))) >= 1
    with pytest.raises(Exception):
        act.history(db, ORG, prop["id"], "everything")


def test_an_order_everything_served_counts_as_fulfilled_and_remembers_who_served_it(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    ro.place_table(db, ttok, {"pay": "table", "lines": lines([(suya, 1)])})
    ro.confirm(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"])
    for st in ("preparing", "ready", "served"):
        orders.set_line_status(db, ORG, USER, db.t["pos_order_lines"][0]["id"], st)
    o = act.history(db, ORG, prop["id"], "fulfilled")[0]
    assert o["status"] == "open" and o["stage"] == "served" and o["fulfilled"] is True and o["served_at"] and db.t["pos_order_lines"][0]["served_by"] == USER


def test_who_may_see_counts_and_history(client):
    db, prop, std, suite, units = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    client.state["org"] = _payload("sales_agent", {"kitchen": True})
    assert client.get(f"{base}/pending").status_code == 200
    assert client.get(f"{base}/order-history").status_code == 403
    client.state["org"] = _payload("sales_agent", {"pos_cashier": True})
    assert client.get(f"{base}/order-history?status=open&days=30").status_code == 200
    assert client.get(f"{base}/order-history?status=bogus").status_code == 422
    assert client.get(f"{base}/order-history?days=500").status_code == 422


def test_counts_are_shared_for_a_few_seconds_and_never_across_people_or_properties(venue, monkeypatch):
    db, prop, guest, unit_no, rtok, ttok, *_ = venue
    monkeypatch.setattr(act, "CACHE_SECONDS", 60)
    assert act.pending(db, ORG, prop["id"], **ALL)["table_calls"] == 0
    gc.call_waiter(db, ttok, {})
    assert act.pending(db, ORG, prop["id"], **ALL)["table_calls"] == 0               # same answer for everyone for a moment
    other = act.pending(db, ORG, prop["id"], orders_on=True, kitchen_on=False, desk_on=False, hk_on=False)
    assert other["table_calls"] == 1                                                 # a person with different rights never gets someone else's cached answer
    monkeypatch.setattr(act, "CACHE_SECONDS", 0)
    assert act.pending(db, ORG, prop["id"], **ALL)["table_calls"] == 1
