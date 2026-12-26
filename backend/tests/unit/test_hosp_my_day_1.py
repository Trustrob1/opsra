"""MY-DAY-1: a staff member's own money, rooms, orders and services; nobody else's."""
from datetime import date

import pytest

from app.services import my_day_service as md
from app.services.hospitality_service import HospError
from tests.unit.test_hosp_2a import ORG, USER, TODAY, book, env, fixed_today, d  # noqa: F401

OTHER = "00000000-0000-0000-0000-0000000000d4"
ME = {"org_id": ORG, "id": USER, "roles": {"template": "front_desk", "permissions": {"front_desk": True}}}
BOSS = {"org_id": ORG, "id": OTHER, "roles": {"template": "owner", "permissions": {}}}
AT = "2030-01-10T12:00:00+01:00"


@pytest.fixture(autouse=True)
def today(monkeypatch):
    monkeypatch.setattr(md, "business_today", lambda db, org_id, now=None: TODAY)


def put(db, table, **row):
    return db.table(table).insert({"org_id": ORG, **row}).execute().data[0]


def test_own_day_adds_up(env):  # noqa: F811
    db, prop, std = env[0], env[1], env[2]
    room = book(db, prop, std, d(0), d(2))
    db.table("reservations").update({"created_at": AT}).eq("id", room["id"]).execute()
    theirs = book(db, prop, std, d(0), d(1), name="Not mine")
    db.table("reservations").update({"created_at": AT, "created_by": OTHER}).eq("id", theirs["id"]).execute()
    order = put(db, "pos_orders", property_id=prop["id"], number=21, table_name="3", status="paid", total_kobo=300_000, opened_by=USER, opened_at=AT)
    put(db, "pos_order_lines", order_id=order["id"], name="Trophy", price_kobo=100_000, quantity=3, status="served", outlet="bar")
    bill = put(db, "pos_orders", property_id=prop["id"], number=24, room_number="5", status="charged", total_kobo=450_000, opened_by=USER, opened_at=AT)
    put(db, "pos_order_lines", order_id=bill["id"], name="Rice", price_kobo=450_000, quantity=1, status="served", outlet="restaurant")
    put(db, "receipts", pos_order_id=order["id"], amount="3000.00", method="cash", recorded_by=USER, paid_at=AT)
    put(db, "receipts", reservation_id=theirs["id"], amount="10000.00", method="pos", recorded_by=USER, paid_at=AT)
    put(db, "receipts", reservation_id=room["id"], amount="20000.00", method="bank_transfer", recorded_by=OTHER, paid_at=AT)

    got = md.my_day(db, ME, prop["id"])
    assert got["collected_kobo"] == 1_300_000 and {m["method"]: m["kobo"] for m in got["by_method"]} == {"cash": 300_000, "pos": 1_000_000}
    assert [r["guest"] for r in got["rooms"]] == ["Ada Obi"] and got["rooms"][0]["tag"] == "Paid"
    assert got["orders_total_kobo"] == 750_000 and got["on_room_bill_kobo"] == 450_000
    paid = next(o for o in got["orders"] if o["number"] == 21)
    assert paid["lines"][0] == {"quantity": 3, "name": "Trophy", "price_kobo": 100_000, "total_kobo": 300_000, "comp": False}
    assert [o["kobo"] for o in got["other"]] == [1_000_000]


def test_staff_see_only_themselves_and_two_days(env):  # noqa: F811
    db, prop = env[0], env[1]
    for kwargs in ({"user_id": OTHER}, {"day": d(-2)}):
        with pytest.raises(HospError) as e:
            md.my_day(db, ME, prop["id"], **kwargs)
        assert e.value.status == 403 if hasattr(e.value, "status") else e.value.code == "FORBIDDEN"
    assert md.my_day(db, ME, prop["id"], day=d(-1))["day"] == d(-1)
    assert md.my_day(db, BOSS, None, day=d(-30), user_id=USER)["user_id"] == USER
