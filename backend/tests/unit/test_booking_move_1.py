"""BOOKING-MOVE-1: moving to another room type reprices the nights not yet slept (or keeps the price when asked), and
new dates can be saved together with a new room when the present one is taken."""
import pytest

from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, USER, book, client, env, fixed_today, d  # noqa: F401


def row(db, r):
    return next(x for x in db.t["reservations"] if x["id"] == r["id"])


def nightly(db, r):
    return [x["rate_kobo"] for x in row(db, r)["nightly_rates"]]


def test_moving_to_another_type_charges_its_rate_and_the_bill_follows(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(1), d(3), unit_id=units["101"]["id"])
    rs.move_unit(db, ORG, USER, r["id"], units["S1"]["id"])
    now = row(db, r)
    assert now["unit_type_id"] == suite["id"] and nightly(db, r) == [suite["base_rate_kobo"]] * 2
    assert folio.get_folio(db, ORG, r["id"])["room_kobo"] == suite["base_rate_kobo"] * 2
    assert db.t["reservation_events"][-1]["detail"]["price"] == "new_rate"


def test_keeping_the_price_still_records_the_new_room_type(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(1), d(3), unit_id=units["101"]["id"])
    rs.move_unit(db, ORG, USER, r["id"], units["S1"]["id"], keep_price=True)
    assert row(db, r)["unit_type_id"] == suite["id"] and row(db, r)["total_kobo"] == r["total_kobo"]


def test_a_move_within_the_same_type_does_not_change_the_price(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(1), d(3), unit_id=units["101"]["id"])
    rs.move_unit(db, ORG, USER, r["id"], units["102"]["id"])
    assert row(db, r)["total_kobo"] == r["total_kobo"]


def test_a_guest_in_house_pays_the_new_rate_only_from_tonight(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(0), d(3), unit_id=units["101"]["id"])
    rs.check_in(db, ORG, USER, r["id"], {})
    rs.move_unit(db, ORG, USER, r["id"], units["S1"]["id"], today=rs._date(d(1), "x"))
    assert nightly(db, r) == [std["base_rate_kobo"]] + [suite["base_rate_kobo"]] * 2


def test_options_for_new_dates_leave_out_taken_rooms_and_price_each(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(1), d(2), unit_id=units["101"]["id"])
    book(db, prop, std, d(5), d(6), unit_id=units["101"]["id"])
    book(db, prop, std, d(5), d(6), unit_id=units["102"]["id"])
    with pytest.raises(hosp.HospError) as e:
        rs.change_dates(db, ORG, USER, r["id"], d(5), d(6))
    assert e.value.code == "DATES_BLOCKED"
    out = rs.room_options(db, ORG, r["id"], d(5), d(6))
    numbers = [x["number"] for x in out["rooms"]]
    assert "101" not in numbers and "102" not in numbers and "S1" in numbers
    dear = next(x for x in out["rooms"] if x["number"] == "S1")
    assert dear["new_total_kobo"] == suite["base_rate_kobo"] and dear["keep_total_kobo"] == std["base_rate_kobo"]
    assert [x["same_type"] for x in out["rooms"]] == sorted([x["same_type"] for x in out["rooms"]], reverse=True)


def test_new_dates_and_a_new_room_are_saved_in_one_step(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(1), d(2), unit_id=units["101"]["id"])
    book(db, prop, std, d(5), d(6), unit_id=units["101"]["id"])
    rs.change_dates(db, ORG, USER, r["id"], d(5), d(6), unit_id=units["S1"]["id"], keep_price=True)
    now = row(db, r)
    assert (now["check_in"], now["unit_id"], now["unit_type_id"]) == (d(5), units["S1"]["id"], suite["id"])
    assert now["total_kobo"] == std["base_rate_kobo"]


def test_a_failed_room_leaves_dates_and_room_as_they_were(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(1), d(2), unit_id=units["101"]["id"])
    book(db, prop, std, d(5), d(6), unit_id=units["102"]["id"])
    with pytest.raises(hosp.HospError):
        rs.change_dates(db, ORG, USER, r["id"], d(5), d(6), unit_id=units["102"]["id"])
    assert row(db, r)["check_in"] == d(1) and row(db, r)["unit_id"] == units["101"]["id"]


def test_extending_into_another_room_leaves_the_old_one_to_be_cleaned(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(0), d(1), unit_id=units["101"]["id"])
    rs.check_in(db, ORG, USER, r["id"], {})
    book(db, prop, std, d(1), d(2), unit_id=units["101"]["id"])
    rs.change_dates(db, ORG, USER, r["id"], None, d(2), unit_id=units["102"]["id"])
    assert row(db, r)["unit_id"] == units["102"]["id"]
    assert [t for t in db.t["hk_tasks"] if t["unit_id"] == units["101"]["id"] and t["status"] in hk.LIVE]


def test_the_history_says_who_did_it_and_which_rooms(env):
    db, prop, std, suite, units = env
    db.t.setdefault("users", []).append({"id": USER, "org_id": ORG, "full_name": "Ada Front"})
    r = book(db, prop, std, d(1), d(3), unit_id=units["101"]["id"])
    rs.move_unit(db, ORG, USER, r["id"], units["102"]["id"])
    events = rs.get_reservation(db, ORG, r["id"])["events"]
    moved = next(e for e in events if e["kind"] == "moved")
    assert (moved["by_name"], moved["from_room"], moved["to_room"]) == ("Ada Front", "101", "102")
