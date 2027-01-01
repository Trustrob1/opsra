"""LAUNDRY-8: orders staff take by phone or WhatsApp, including "pickup only"."""
import pytest

from app.services import laundry_admin_service as board
from app.services import laundry_order_service as orders
from app.services import laundry_service as svc
from tests.unit.test_laundry_2 import KEY, ORG, day, db, sid  # noqa: F401 - db is a fixture

OTHER = "00000000-0000-0000-0000-0000000000b2"


def new(db, items=None, **over):
    data = {"client_key": KEY, "source": "phone", "name": "Ada Obi", "phone": "0801 234 5678",
            "address": "1 Admiralty Way", "area": "Lekki", "speed": "regular", "pickup_date": day(),
            "pickup_slot": None, "items": items or []}
    return orders.create_by_staff(db, ORG, {**data, **over}, "user-1")


def trousers(db, qty=3):
    return [{"service_id": sid(db, "Trouser"), "qty": qty}]


def row(db, made):
    return next(o for o in db.rows("laundry_orders") if o["id"] == made["id"])


def test_staff_order_uses_the_price_list_and_records_who_and_how(db):
    o = row(db, new(db, trousers(db), source="whatsapp"))
    assert (o["items_total"], o["total"], o["source"], o["created_by"]) == (3000, 3000, "whatsapp", "user-1")


def test_works_with_the_booking_page_off_and_saves_once(db):
    svc.set_live(db, ORG, False)
    first, again = new(db, trousers(db)), new(db, trousers(db))
    assert first["id"] == again["id"] and again["new"] is False and len(db.rows("laundry_orders")) == 1


def test_pickup_only_cannot_move_on_or_be_paid_until_counted(db):
    made = new(db)
    assert row(db, made)["has_quote"] is True
    with pytest.raises(svc.LaundryError):
        board.set_payment(db, ORG, made["id"], True, "Cash")
    board.set_status(db, ORG, made["id"], "picked_up", None)
    with pytest.raises(svc.LaundryError):
        board.set_status(db, ORG, made["id"], "washing", None)
    board.save_items(db, ORG, made["id"], [], [{"service_id": sid(db, "Trouser"), "qty": 2}])
    o = row(db, made)
    assert o["has_quote"] is False and o["total"] == 2000
    board.set_status(db, ORG, made["id"], "washing", None)


def test_returning_customer_is_found_by_phone_with_last_items(db):
    new(db, trousers(db, 4))
    new(db, client_key=KEY + "b")                       # a later pickup-only order has no items
    found = orders.lookup(db, ORG, "+234 801 234 5678")
    assert found["found"] and found["name"] == "Ada Obi" and found["items"][0]["qty"] == 4
    assert orders.lookup(db, OTHER, "08012345678") == {"found": False}
    assert orders.lookup(db, ORG, "123") == {"found": False}


def test_bad_input_is_refused(db):
    for over in ({"source": "online"}, {"name": ""}, {"phone": "1"}, {"pickup_date": "2000-01-01"}):
        with pytest.raises(svc.LaundryError):
            new(db, **over)
    assert db.rows("laundry_orders") == []
