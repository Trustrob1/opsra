"""HOTEL-OPENING-1: guests already staying. Their earlier money pays the bill but is never today's money or earnings."""
from datetime import timedelta

import pytest

from app.services import day_close_service as dayclose
from app.services import folio_service as folio
from app.services import hospitality_caution_service as caution
from app.services import hosp_statement_service as statement
from app.services import hotel_opening_service as op
from app.services import long_stay_service as ls
from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hosp_2a import ORG, USER, TODAY, book, env, fixed_today, d  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401

OWNER = {"id": USER, "org_id": ORG, "roles": {"template": "owner"}}
N = 1_000_000


@pytest.fixture
def hotel(env):  # noqa: F811
    db = env[0]
    db.t["hotel_setup_plans"] = [{"org_id": ORG, "result": {"ok": 1}}]
    return env


def guest(env, room="101", **kw):
    units = env[4]
    return {"guest_name": "Guest A", "unit_id": units[room]["id"], "arrived": d(-24), "leaves": None,
            "rate_kobo": 1_500_000, "paid_kobo": 36_000_000, "deposit_kobo": 5_000_000, **kw}


def add(env, *guests):
    return op.add_guests(env[0], ORG, OWNER, env[1]["id"], list(guests))


def only(env, name="Guest A"):
    return next(r for r in env[0].t["reservations"] if r["guest_name"] == name)


def test_a_long_stay_and_a_fixed_stay_are_checked_in_with_their_balances(hotel):
    db = hotel[0]
    out = add(hotel, guest(hotel), guest(hotel, "102", guest_name="Guest B", arrived=d(-1), leaves=d(2),
                                         rate_kobo=2_500_000, paid_kobo=7_500_000, deposit_kobo=3_000_000))
    assert out["added"] == 2 and out["failed"] == []
    a, b = only(hotel), only(hotel, "Guest B")
    assert a["status"] == b["status"] == "checked_in" and a["open_ended"] and not b.get("open_ended")
    assert a["nights"] == 25 and a["total_kobo"] == 25 * 1_500_000 and b["nights"] == 3
    fa, fb = folio.get_folio(db, ORG, a["id"]), folio.get_folio(db, ORG, b["id"])
    assert fa["paid_kobo"] == 36_000_000 and fa["balance_kobo"] == 1_500_000 and fa["payments"] == []
    assert fb["balance_kobo"] == 0 and fb["left_kobo"] >= 0
    assert [x["room"] for x in out["branches"][0]["added"]] == ["101", "102"]
    assert "101" not in [x["number"] for x in out["branches"][0]["rooms"]]


def test_nothing_is_money_received_and_old_nights_are_not_earnings(hotel):
    db = hotel[0]
    add(hotel, guest(hotel))
    assert not db.t.get("receipts")
    r = only(hotel)
    assert [n["date"] for n in folio.in_opsra(r)] == [TODAY.isoformat()]
    moves = caution.movements(db, ORG, "2000-01-01T00:00:00+00:00", "2100-01-01T00:00:00+00:00")
    assert moves == []
    row = db.t["hotel_cautions"][0]
    assert row["status"] == "held" and row["opening"] and caution.left_of(row) == 5_000_000
    found = dayclose.brought_forward(db, ORG, "2000-01-01T00:00:00+00:00", "2100-01-01T00:00:00+00:00")
    assert found == {"paid": 360000.0, "deposit": 50000.0, "guests": 1}


def test_the_bill_shows_what_was_paid_before(hotel):
    db = hotel[0]
    add(hotel, guest(hotel))
    page = statement.build(db, ORG, only(hotel)["id"])
    assert "Paid before Opsra" in [x["title"] for x in page["rows"]]


def test_the_long_stay_keeps_adding_nights_at_the_same_rate(hotel):
    db = hotel[0]
    add(hotel, guest(hotel))
    ls.roll(db, ORG, only(hotel), TODAY + timedelta(days=2))
    r = only(hotel)
    assert r["nights"] == 27 and r["total_kobo"] == 27 * 1_500_000
    assert len(folio.in_opsra(r)) == 3


def test_a_bad_line_is_reported_and_the_rest_are_saved_without_duplicates(hotel):
    out = add(hotel, guest(hotel), guest(hotel, "102", guest_name="Future", arrived=d(1)))
    assert out["added"] == 1 and out["failed"][0]["name"] == "Future"
    again = add(hotel, guest(hotel))
    assert again["added"] == 0 and again["failed"][0]["why"]
    fixed = guest(hotel, "103", guest_name="Guest C", leaves=d(3))
    assert add(hotel, fixed)["added"] == 1
    assert add(hotel, fixed)["added"] == 0
    assert len(hotel[0].t["reservations"]) == 2


def test_only_the_owner_of_an_approved_hotel_in_the_first_30_days(hotel):
    db = hotel[0]
    manager = {**OWNER, "roles": {"template": "manager"}}
    assert op.status(db, ORG, manager)["available"] is False
    db.t["organisations"][0]["approval_status"] = "pending"
    assert op.status(db, ORG, OWNER)["available"] is False
    with pytest.raises(HospError):
        add(hotel, guest(hotel))
    db.t["organisations"][0]["approval_status"] = "approved"
    assert op.status(db, ORG, OWNER)["banner"] is True
    op.close(db, ORG, OWNER)
    s = op.status(db, ORG, OWNER)
    assert s["available"] is True and s["banner"] is False
    db.t["hotel_setup_plans"][0]["opening_opened_at"] = "2000-01-01T00:00:00+00:00"
    assert op.status(db, ORG, OWNER)["available"] is False


def test_a_hotel_that_did_not_sign_itself_up_never_sees_it(env):  # noqa: F811
    assert op.status(env[0], ORG, OWNER)["available"] is False


def test_a_mistake_can_be_removed_until_money_is_recorded(hotel):
    db = hotel[0]
    add(hotel, guest(hotel))
    op.remove_guest(db, ORG, OWNER, only(hotel)["id"])
    assert db.t["reservations"] == [] and db.t["hotel_cautions"] == []
    add(hotel, guest(hotel))
    r = only(hotel)
    folio.record_payment(db, ORG, USER, r["id"], 1_500_000, "cash")
    with pytest.raises(HospError):
        op.remove_guest(db, ORG, OWNER, r["id"])


def test_a_guest_who_paid_ahead_is_still_listed_as_money_to_return_after_leaving(hotel):
    db, prop = hotel[0], hotel[1]
    add(hotel, guest(hotel, paid_kobo=50_000_000, deposit_kobo=0))
    r = only(hotel)
    db.t["reservations"][0].update(status="checked_out", checked_out_at="2030-01-10T10:00:00+00:00")
    out = folio.money_to_return(db, ORG, prop["id"])
    assert [x["reservation_id"] for x in out] == [r["id"]]


def test_someone_who_has_stayed_longer_than_a_new_booking_may_be(hotel):
    out = add(hotel, guest(hotel, arrived=d(-200), paid_kobo=0), guest(hotel, "102", guest_name="Fixed", arrived=d(-200), leaves=d(5)))
    assert out["added"] == 2, out["failed"]
    assert only(hotel)["nights"] == 201 and only(hotel, "Fixed")["nights"] == 205
    assert add(hotel, guest(hotel, "103", guest_name="Old", arrived=d(-400)))["added"] == 0
