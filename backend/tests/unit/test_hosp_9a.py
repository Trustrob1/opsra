"""HOSP-9a: a guest can cancel an order before the team confirms it, and anyone can order from the QR code on a restaurant table."""
import pytest

from app.services import hospitality_online_service as online
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import restaurant_service as rest
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401


@pytest.fixture
def venue(env, taken, receipts, monkeypatch):
    db, prop, std, suite, units = env
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "public_base", lambda: "https://app.test")
    monkeypatch.setattr(online, "_secret", lambda db_, org: "sk_test_x")
    monkeypatch.setattr(ro, "_tell", lambda db_, org, o: None)
    monkeypatch.setattr(ro, "_tell_table", lambda db_, org, o, who: None)
    soup = rest.create_item(db, ORG, prop["id"], {"name": "Pepper soup", "category": "Starters", "outlet": "room_service", "price_kobo": 250000})
    suya = rest.create_item(db, ORG, prop["id"], {"name": "Chicken suya", "category": "Grills", "outlet": "restaurant", "price_kobo": 500000})
    beer = rest.create_item(db, ORG, prop["id"], {"name": "Star beer", "category": "Drinks", "outlet": "bar", "price_kobo": 150000})
    t4 = rest.create_table(db, ORG, prop["id"], {"name": "T4"})
    guest = checked_in(db, prop, std, units, "Chidi Eze")
    room = next(c for c in ro.room_codes(db, ORG, prop["id"]) if str(c["unit_id"]) == str(guest["unit_id"]))
    unit_no = str(room["number"])
    code = next(c for c in ro.table_codes(db, ORG, prop["id"]) if str(c["table_id"]) == str(t4["id"]))
    return db, prop, guest, unit_no, room["url"].rsplit("/", 1)[1], code["url"].rsplit("/", 1)[1], soup, suya, beer, t4


def lines(items):
    return [{"menu_item_id": i["id"], "quantity": q} for i, q in items]


# ---------------------------------------------------------------- cancelling
def test_a_guest_can_cancel_while_the_team_has_not_confirmed(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, *_ = venue
    out = ro.place(db, rtok, {"surname": "Eze", "phone": "08031234567", "pay": "room", "lines": lines([(soup, 1)])})
    assert ro.status(db, out["token"])["can_cancel"] is True
    assert ro.cancel_by_guest(db, out["token"])["cancelled"] is True
    st = ro.status(db, out["token"])
    assert st["status"] == "cancelled" and st["can_cancel"] is False
    assert ro.waiting(db, ORG, prop["id"]) == []


def test_a_cancelled_order_cannot_be_confirmed_and_a_confirmed_one_cannot_be_cancelled(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, *_ = venue
    first = ro.place(db, rtok, {"surname": "Eze", "phone": "08031234567", "pay": "room", "lines": lines([(soup, 1)])})
    oid = ro.waiting(db, ORG, prop["id"])[0]["id"]
    ro.cancel_by_guest(db, first["token"])
    with pytest.raises(hosp.HospError) as e:
        ro.confirm(db, ORG, USER, oid)
    assert e.value.status == 409
    with pytest.raises(hosp.HospError) as e:
        ro.cancel_by_guest(db, first["token"])                                  # already cancelled
    assert e.value.status == 409
    second = ro.place(db, rtok, {"surname": "Eze", "phone": "08031234567", "pay": "room", "lines": lines([(soup, 1)])})
    ro.confirm(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"])
    with pytest.raises(hosp.HospError) as e:
        ro.cancel_by_guest(db, second["token"])
    assert e.value.status == 409


# ---------------------------------------------------------------- table codes
def test_every_table_gets_its_own_code_a_new_code_kills_the_old_one_and_the_token_never_shows_in_the_tables_list(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    rest.create_table(db, ORG, prop["id"], {"name": "T5"})
    codes = ro.table_codes(db, ORG, prop["id"])
    assert len(codes) == 2 and len({c["url"] for c in codes}) == 2 and all(c["url"].startswith("https://app.test/table/") for c in codes)
    assert ro.table_codes(db, ORG, prop["id"]) == codes                          # opening the list twice changes nothing
    assert all("order_token" not in t for t in rest.list_tables(db, ORG, prop["id"]))
    new = ro.rotate_table_code(db, ORG, t4["id"])
    with pytest.raises(hosp.HospError):
        ro.table_menu(db, ttok)
    assert ro.table_menu(db, new["url"].rsplit("/", 1)[1])["table"] == "T4"
    with pytest.raises(hosp.HospError):
        ro.table_menu(db, "not-a-real-code-at-all-xx")


def test_the_table_menu_shows_restaurant_and_bar_items_but_not_room_service(venue):
    db, prop, guest, unit_no, rtok, ttok, *_ = venue
    m = ro.table_menu(db, ttok)
    assert sorted(i["name"] for i in m["items"]) == ["Chicken suya", "Star beer"] and m["table"] == "T4"
    with pytest.raises(hosp.HospError):
        ro.place_table(db, ttok, {"pay": "table", "lines": lines([(venue[6], 1)])})   # a room-service dish cannot be ordered at a table


# ---------------------------------------------------------------- ordering at a table
def test_a_table_order_waits_for_staff_then_goes_to_the_kitchen_on_the_tables_bill(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    out = ro.place_table(db, ttok, {"pay": "table", "name": "Tunde", "lines": lines([(suya, 2), (beer, 1)])})
    assert out["total_kobo"] == 1150000
    w = ro.waiting(db, ORG, prop["id"])
    assert len(w) == 1 and w[0]["source"] == "table" and w[0]["table"] == "T4" and w[0]["guest_name"] == "Tunde" and w[0]["pay"] == "table"
    assert not db.t.get("pos_orders")                                             # nothing reaches the kitchen yet
    st = ro.status(db, out["token"])
    assert st["source"] == "table" and st["table"] == "T4" and st["status"] == "waiting"
    ro.confirm(db, ORG, USER, w[0]["id"])
    orders_now = db.t["pos_orders"]
    assert len(orders_now) == 1 and orders_now[0]["table_id"] == t4["id"] and orders_now[0]["status"] == "open"   # left open: staff take the payment
    assert {ln["status"] for ln in db.t["pos_order_lines"]} == {"sent"}
    ro.place_table(db, ttok, {"pay": "counter", "lines": lines([(beer, 1)])})
    ro.confirm(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"])
    assert len(db.t["pos_orders"]) == 1                                           # a second order joins the same table bill


def test_paying_to_a_room_needs_the_room_and_surname_and_charges_only_that_order(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    for bad in ({"room": unit_no, "surname": "Obi"}, {"room": "999", "surname": "Eze", "phone": "08031234567"}, {"room": None, "surname": "Eze", "phone": "08031234567"}, {"room": unit_no, "surname": ""}):
        with pytest.raises(hosp.HospError) as e:
            ro.place_table(db, ttok, {"pay": "room", "lines": lines([(suya, 1)]), **bad})
        assert e.value.status == 403
    ro.place_table(db, ttok, {"pay": "table", "name": "Someone else", "lines": lines([(beer, 1)])})
    ro.confirm(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"])           # another person's open bill on T4
    ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "surname": "Eze", "phone": "08031234567", "lines": lines([(suya, 1)])})
    w = ro.waiting(db, ORG, prop["id"])[0]
    assert w["guest_name"] == "Chidi Eze" and w["pay"] == "room"
    ro.confirm(db, ORG, USER, w["id"])
    charged = [o for o in db.t["pos_orders"] if o.get("status") == "charged"]
    assert len(charged) == 1 and charged[0]["total_kobo"] == 500000 and charged[0].get("table_id") is None   # the other bill is untouched
    assert any(o.get("status") == "open" and o.get("table_id") == t4["id"] for o in db.t["pos_orders"])


def test_bad_table_orders_are_refused_and_a_table_cannot_flood_the_team(venue):
    db, prop, guest, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    for body in ({"pay": "paystack", "lines": lines([(suya, 1)])}, {"pay": "table", "lines": []}, {"pay": "table", "lines": lines([(suya, 11)])}):
        with pytest.raises(hosp.HospError):
            ro.place_table(db, ttok, body)
    for _ in range(4):
        ro.place_table(db, ttok, {"pay": "table", "lines": lines([(beer, 1)])})
    with pytest.raises(hosp.HospError) as e:
        ro.place_table(db, ttok, {"pay": "table", "lines": lines([(beer, 1)])})
    assert e.value.status == 429
