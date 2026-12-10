"""HK-FIX-1: a room left by a moved guest gets a cleaning job; a sent-back room does not take supplies twice;
the front desk can ask for a mini-bar count before check-out so the missing items can still be billed."""
from datetime import datetime, timezone

import pytest

from app.services import folio_service as folio
from app.services import hospitality_activity_service as act
from app.services import hospitality_minibar_service as mb
from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, USER, TODAY, book, client, env, fixed_today, d  # noqa: F401
from tests.unit.test_hosp_4a import hk_of, start_it, dirty_room
from tests.unit.test_hosp_4b import ANNA, SOAP, TOWEL, staff_and_stock, seed_supplies, set_store, ready_to_finish  # noqa: F401
from tests.unit.test_hosp_6a import fake_stock, places  # noqa: F401
from tests.unit.test_hosp_6b import taken  # noqa: F401
from tests.unit.test_hosp_7a import bar, BEER, WATER  # noqa: F401


def stay(env, number="101"):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(0), d(2), unit_id=units[number]["id"])
    rs.check_in(db, ORG, USER, r["id"], {})
    return r


def live(db, unit):
    return [t for t in db.t.get("hk_tasks", []) if t["unit_id"] == unit["id"] and t["status"] in hk.LIVE]


# ---------------------------------------------------------------- moved guests
def test_moving_a_checked_in_guest_gives_the_old_room_a_job_that_can_be_cleaned(env):
    db, prop, std, suite, units = env
    r = stay(env)
    rs.move_unit(db, ORG, USER, r["id"], units["102"]["id"])
    assert hk_of(db, units["101"]) == "dirty" and len(live(db, units["101"])) == 1
    start_it(db, ORG, USER, units["101"]["id"])
    assert hk_of(db, units["101"]) == "cleaning"


def test_moving_a_guest_who_has_not_arrived_makes_no_job(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(1), d(2), unit_id=units["101"]["id"])
    rs.move_unit(db, ORG, USER, r["id"], units["102"]["id"])
    assert not live(db, units["101"])


def test_check_out_during_a_cleaning_keeps_room_and_job_in_step(env):
    db, prop, std, suite, units = env
    r = stay(env)
    hk.mark_dirty(db, ORG, USER, units["101"]["id"])
    start_it(db, ORG, USER, units["101"]["id"])
    rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test")
    assert hk_of(db, units["101"]) == "cleaning" and live(db, units["101"])[0]["status"] == "cleaning"


def test_check_out_of_a_room_waiting_for_inspection_starts_it_over(env):
    db, prop, std, suite, units = env
    r = stay(env)
    hk.mark_dirty(db, ORG, USER, units["101"]["id"])
    ready_to_finish(db, units["101"])
    hk.finish(db, ORG, USER, units["101"]["id"])
    assert live(db, units["101"])[0]["status"] == "inspect"
    rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test")
    t = live(db, units["101"])
    assert len(t) == 1 and t[0]["status"] == "open" and not any(x["done"] for x in t[0]["checklist"])
    assert hk_of(db, units["101"]) == "dirty"


# ---------------------------------------------------------------- supplies on a sent-back room
def test_a_sent_back_room_keeps_what_was_used_and_adds_only_the_new_use(env, staff_and_stock):
    db, prop, std, suite, units = env
    seed_supplies(db)
    set_store(db, prop)
    u = dirty_room(env)
    ready_to_finish(db, u)
    hk.finish(db, ORG, USER, u["id"], None, [{"product_id": SOAP, "quantity": 2}])
    hk.reject(db, ORG, USER, u["id"], "Hair in the shower")
    on_board = next(x for x in hk.board(db, ORG, prop["id"])["units"] if x["id"] == u["id"])
    assert on_board["task"]["supplies"][0]["quantity"] == 2
    for i in range(7):
        hk.tick(db, ORG, USER, u["id"], i, True)
    out = hk.finish(db, ORG, USER, u["id"])                     # nothing new used: nothing more leaves the store
    assert len(staff_and_stock) == 1 and [(s["product_id"], s["quantity"]) for s in out["supplies"]] == [(SOAP, 2)]
    hk.reject(db, ORG, USER, u["id"], "Towels missing")
    for i in range(7):
        hk.tick(db, ORG, USER, u["id"], i, True)
    out = hk.finish(db, ORG, USER, u["id"], None, [{"product_id": SOAP, "quantity": 1}, {"product_id": TOWEL, "quantity": 2}])
    assert {s["product_id"]: s["quantity"] for s in out["supplies"]} == {SOAP: 3, TOWEL: 2}
    assert [l["quantity"] for c in staff_and_stock for l in c["lines"]] == [2, 1, 2]


# ---------------------------------------------------------------- mini-bar count before check-out
@pytest.fixture
def guest(bar):
    db, prop, std, units = bar
    r = book(db, prop, std, d(0), d(2), unit_id=units["101"]["id"])
    rs.check_in(db, ORG, USER, r["id"], {})
    mb.restock(db, ORG, USER, units["101"]["id"])
    return db, prop, units["101"], r


def count(db, unit, beer, water):
    return mb.check(db, ORG, USER, unit["id"], [{"product_id": BEER, "present": beer}, {"product_id": WATER, "present": water}])


def test_ask_then_count_then_the_charge_is_on_the_bill(guest):
    db, prop, unit, r = guest
    assert mb.check_state(db, ORG, r["id"])["state"] == "can_ask"
    assert mb.ask_check(db, ORG, USER, r["id"])["state"] == "asked"
    mb.ask_check(db, ORG, USER, r["id"])                                      # asking twice records it once
    assert len([e for e in db.t["reservation_events"] if e["kind"] == mb.ASKED]) == 1
    waiting = mb.asked_checks(db, ORG, prop["id"])
    assert [(w["number"], len(w["items"])) for w in waiting] == [("101", 2)]
    act._CACHE.clear()
    assert act.pending(db, ORG, prop["id"], orders_on=False, kitchen_on=False, desk_on=False, hk_on=True)["minibar_asks"] == 1
    count(db, unit, 2, 1)
    s = mb.check_state(db, ORG, r["id"])
    assert s["state"] == "checked" and s["billed"] and s["total_kobo"] == 100000 and s["lines"][0]["quantity"] == 2
    assert mb.asked_checks(db, ORG, prop["id"]) == []
    assert any(e["amount_kobo"] == 100000 for e in folio.get_folio(db, ORG, r["id"])["entries"])
    assert mb.ask_check(db, ORG, USER, r["id"])["state"] == "asked"           # can be asked again later


def test_check_out_is_never_blocked_and_drops_the_request(guest):
    db, prop, unit, r = guest
    mb.ask_check(db, ORG, USER, r["id"])
    rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test")
    assert mb.asked_checks(db, ORG, prop["id"]) == []
    with pytest.raises(hosp.HospError):
        mb.ask_check(db, ORG, USER, r["id"])


def test_nothing_to_ask_for_when_the_room_has_no_stocked_minibar(bar):
    db, prop, std, units = bar
    r = book(db, prop, std, d(0), d(2), unit_id=units["102"]["id"])
    rs.check_in(db, ORG, USER, r["id"], {})
    assert mb.check_state(db, ORG, r["id"]) == {"state": None}
    with pytest.raises(hosp.HospError):
        mb.ask_check(db, ORG, USER, r["id"])


def test_the_today_list_says_where_each_departure_stands(guest):
    db, prop, unit, r = guest
    mb.ask_check(db, ORG, USER, r["id"])
    board = rs.today_board(db, ORG, prop["id"])
    row = next(x for x in board["staying"] + board["departures"] if x["id"] == r["id"])
    assert row["minibar"]["state"] == "asked"


def test_database_timestamps_with_any_number_of_fraction_digits_are_read():
    assert mb._at("2026-12-09T10:00:00.12345+00:00") == datetime(2026, 12, 9, 10, 0, 0, 123450, tzinfo=timezone.utc)
    assert mb._at("2026-12-09T10:00:00Z") < mb._at("2026-12-09T10:00:00.5+00:00")
    assert mb._at(None) is None


# ---------------------------------------------------------------- supervisor view
def test_bulk_assign_gives_what_it_can_and_reports_the_rest(env, staff_and_stock):
    db, prop, std, suite, units = env
    a, b = dirty_room(env, "101"), dirty_room(env, "102")
    out = hk.assign_many(db, ORG, USER, [{"unit_id": a["id"], "user_id": ANNA}, {"unit_id": b["id"], "user_id": ANNA},
                                         {"unit_id": units["103"]["id"], "user_id": ANNA}])
    assert out["assigned"] == 2 and [s["unit_id"] for s in out["skipped"]] == [str(units["103"]["id"])]
    assert hk.assign_many(db, ORG, USER, [{"unit_id": a["id"], "user_id": None}])["assigned"] == 1
    assert not live(db, units["101"])[0]["assigned_to"]


def test_the_board_counts_each_cleaners_rooms_done_today_and_left(env, staff_and_stock):
    db, prop, std, suite, units = env
    a, b = dirty_room(env, "101"), dirty_room(env, "102")
    hk.assign_many(db, ORG, USER, [{"unit_id": a["id"], "user_id": ANNA}, {"unit_id": b["id"], "user_id": ANNA}])
    ready_to_finish(db, a, ANNA)
    hk.finish(db, ORG, ANNA, a["id"])
    live(db, units["101"])[0]["finished_at"] = f"{d(0)}T10:00:00+00:00"        # the tests live in a fixed year
    board = hk.board(db, ORG, prop["id"])
    assert board["cleaners"] == [{"id": ANNA, "done": 1, "left": 1}]
    assert "floors" in board


def test_assign_many_route_is_for_supervisors_only(env):
    from app.routers.hospitality_housekeeping import can_sign_off
    assert not can_sign_off({"roles": {"permissions": {"housekeeping": True, "front_desk": True}}})
    assert can_sign_off({"roles": {"permissions": {"hk_supervisor": True}}})
