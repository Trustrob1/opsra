"""HOSP-9c: kitchen progress on guest orders, waiter and reception calls, and the hotel info page."""
import pytest

from app.services import hospitality_guest_calls as gc
from app.services import hospitality_guest_services as gs
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, USER, client, _payload, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401
from tests.unit.test_hosp_9a import venue, lines  # noqa: F401


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    monkeypatch.setattr(gc, "_tell", lambda *a, **k: None)


def move(db, ids, status):
    for ln in db.t["pos_order_lines"]:
        if str(ln["id"]) in ids:
            ln["status"] = status


# ---------------------------------------------------------------- kitchen progress
def test_a_table_guest_sees_the_kitchen_move_the_slowest_item_decides(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    out = ro.place_table(db, ttok, {"pay": "table", "lines": lines([(suya, 1), (beer, 1)])})
    assert ro.status(db, out["token"])["progress"] is None                         # nothing to show before the team confirms
    ro.confirm(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"])
    assert ro.status(db, out["token"])["progress"] == "received"
    mine = {str(i) for i in db.t["hotel_guest_orders"][0]["pos_line_ids"]}
    assert len(mine) == 2
    suya_line = next(str(ln["id"]) for ln in db.t["pos_order_lines"] if str(ln["id"]) in mine and ln["menu_item_id"] == suya["id"])
    move(db, {suya_line}, "preparing")
    assert ro.status(db, out["token"])["progress"] == "received"                    # the drink has not started, so the order has not either
    move(db, mine, "preparing")
    assert ro.status(db, out["token"])["progress"] == "preparing"
    move(db, mine, "ready")
    assert ro.status(db, out["token"])["progress"] == "ready"
    move(db, mine, "served")
    assert ro.status(db, out["token"])["progress"] == "served"


def test_a_room_order_shows_progress_too_and_only_its_own_items_count(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    other = ro.place_table(db, ttok, {"pay": "table", "lines": lines([(suya, 1)])})
    ro.confirm(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"])             # someone else's food, same kitchen
    placed = ro.place(db, rtok, {"surname": "Eze", "phone": "08031234567", "pay": "room", "lines": lines([(soup, 1)])})
    ro.confirm(db, ORG, USER, next(w["id"] for w in ro.waiting(db, ORG, prop["id"])))
    assert ro.status(db, placed["token"])["progress"] == "received"
    theirs = {str(i) for i in next(o for o in db.t["hotel_guest_orders"] if o["source"] == "room")["pos_line_ids"]}
    assert len(theirs) == 1
    move(db, theirs, "ready")
    assert ro.status(db, placed["token"])["progress"] == "ready"
    assert ro.status(db, other["token"])["progress"] == "received"                  # the other guest's order is not dragged along


# ---------------------------------------------------------------- call a waiter
def test_a_table_can_call_a_waiter_or_ask_for_the_bill_without_pinging_twice(venue):
    db, prop, guest, unit_no, rtok, ttok, *_ = venue
    assert gc.call_waiter(db, ttok, {})["already"] is False
    assert gc.call_waiter(db, ttok, {"kind": "waiter"})["already"] is True
    assert gc.call_waiter(db, ttok, {"kind": "bill", "name": "Tunde"})["already"] is False
    with pytest.raises(hosp.HospError):
        gc.call_waiter(db, ttok, {"kind": "reception"})
    with pytest.raises(hosp.HospError):
        gc.call_waiter(db, "x" * 30, {})
    calls = gc.list_calls(db, ORG, prop["id"], "restaurant")
    assert [(c["label"], c["where"]) for c in calls] == [("Call a waiter", "T4"), ("Ask for the bill", "T4")]
    assert gc.list_calls(db, ORG, prop["id"], "reception") == []
    gc.finish(db, ORG, USER, calls[0]["id"])
    assert len(gc.list_calls(db, ORG, prop["id"], "restaurant")) == 1
    assert gc.call_waiter(db, ttok, {})["already"] is False                          # once handled, the table can call again


# ---------------------------------------------------------------- call reception
def test_a_guest_can_ask_reception_to_get_in_touch_and_must_be_the_guest(venue):
    db, prop, guest, unit_no, rtok, *_ = venue
    with pytest.raises(hosp.HospError) as e:
        gc.call_reception(db, rtok, {"surname": "Obi"})
    assert e.value.status == 403
    assert gc.call_reception(db, rtok, {"surname": "Eze", "phone": "08031234567", "message": "The key card stopped working"})["already"] is False
    assert gc.call_reception(db, rtok, {"surname": "Eze", "phone": "08031234567"})["already"] is False
    assert gc.call_reception(db, rtok, {"surname": "Eze", "phone": "08031234567"})["already"] is True        # two open calls from one room is plenty
    calls = gc.list_calls(db, ORG, prop["id"], "reception")
    assert len(calls) == 2 and calls[0]["where"] == f"Room {unit_no}" and calls[0]["message"] == "The key card stopped working"
    assert gc.list_calls(db, ORG, prop["id"], "restaurant") == []


# ---------------------------------------------------------------- hotel info
def test_hotel_info_is_hidden_until_set_and_shown_on_the_room_page(venue):
    db, prop, guest, unit_no, rtok, *_ = venue
    assert gs.menu(db, rtok)["info"] == {}
    saved = gc.save_info(db, ORG, prop["id"], {"reception_phone": "+234 801 234 5678 ext", "wifi_name": "Kcee-Guest", "wifi_password": "welcome2026",
                                               "checkout_time": "12:00 noon", "items": [{"title": "Breakfast", "text": "7am to 10am at the restaurant"}, {"title": "", "text": "ignored"}]})
    assert saved["reception_phone"] == "+234 801 234 5678" and len(saved["items"]) == 1            # letters are dropped from a phone number, half-empty notes are dropped
    info = gs.menu(db, rtok)["info"]
    assert info["wifi_name"] == "Kcee-Guest" and info["items"][0]["title"] == "Breakfast"
    gc.save_info(db, ORG, prop["id"], {"wifi_name": "New"})                                            # saving again replaces, it does not duplicate
    assert len(db.t["hotel_info"]) == 1 and gc.get_info(db, ORG, prop["id"])["wifi_name"] == "New"
    with pytest.raises(hosp.HospError):
        gc.save_info(db, ORG, prop["id"], {"items": [{"title": "a", "text": "b"}] * 13})


# ---------------------------------------------------------------- who may do what
def test_info_is_for_managers_and_calls_for_the_right_team(client):
    db, prop, std, suite, units = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    client.state["org"] = _payload("sales_agent", {"front_desk": True})
    assert client.get(f"{base}/hotel-info").status_code == 403
    assert client.put(f"{base}/hotel-info", json={"wifi_name": "x"}).status_code == 403
    assert client.get(f"{base}/guest-calls?scope=reception").status_code == 200
    assert client.get(f"{base}/guest-calls?scope=restaurant").status_code == 200
    client.state["org"] = _payload("sales_agent", {"pos_cashier": True})
    assert client.get(f"{base}/guest-calls?scope=restaurant").status_code == 200
    assert client.get(f"{base}/guest-calls?scope=reception").status_code == 403
    client.state["org"] = _payload("sales_agent")
    assert client.get(f"{base}/guest-calls?scope=restaurant").status_code == 403
    client.state["org"] = _payload("owner")
    assert client.put(f"{base}/hotel-info", json={"wifi_name": "Kcee", "items": []}).status_code == 200
    assert client.get(f"{base}/hotel-info").json()["data"]["wifi_name"] == "Kcee"
    assert client.put(f"{base}/hotel-info", json={"bogus": 1}).status_code == 422
