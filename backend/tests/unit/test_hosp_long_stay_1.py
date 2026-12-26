"""LONG-STAY-1: no end date; a night a day; free nights earned after paid ones; the room kept for the guest."""
from datetime import timedelta

import pytest

from app.services import folio_service as folio
from app.services import long_stay_service as ls
from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hosp_2a import ORG, USER, TODAY, book, env, fixed_today, d  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401
from tests.unit.test_hosp_ledger_1 import advance


def start(env, manager=True, number="101", **extra):
    db, prop, std, suite, units = env
    return ls.create(db, ORG, USER, {"property_id": prop["id"], "unit_type_id": std["id"], "unit_id": units[number]["id"],
                                     "guest_name": "Long Guest", "guest_phone": "0800", **extra}, is_manager=manager)


def now_of(db, r):
    return rs._reservation(db, ORG, r["id"])


def test_front_desk_needs_a_manager_before_check_in(env):  # noqa: F811
    db = env[0]
    r = start(env, manager=False)
    assert now_of(db, r)["status"] == "confirmed" and now_of(db, r)["long_stay"]["approval"] == "waiting"
    with pytest.raises(HospError) as e:
        rs.check_in(db, ORG, USER, r["id"], {})
    assert e.value.code == "NEEDS_APPROVAL"
    ls.approve(db, ORG, USER, r["id"])
    assert now_of(db, r)["status"] == "checked_in"


def test_a_night_is_added_each_day_and_free_nights_follow_paid_ones(env):  # noqa: F811
    db, prop = env[0], env[1]
    ls.save_rules(db, ORG, prop["id"], {"free_every": 3, "free_nights": 1, "leave_rule": "regular", "warn_days": 2})
    r = start(env)
    rate = now_of(db, r)["total_kobo"]
    advance(db, r, rate * 3)
    c = ls.cover(db, ORG, now_of(db, r), TODAY)
    assert c["paid_up_to"] == (TODAY + timedelta(days=4)).isoformat()       # 3 paid + 1 free
    ls.roll(db, ORG, now_of(db, r), TODAY + timedelta(days=4))
    x = now_of(db, r)
    assert [n["rate_kobo"] for n in x["nightly_rates"]] == [rate, rate, rate, 0, rate]
    assert x["check_out"] == (TODAY + timedelta(days=5)).isoformat() and x["total_kobo"] == rate * 4
    assert ls.cover(db, ORG, x, TODAY + timedelta(days=4))["owed_kobo"] == rate


def test_no_free_night_for_nights_not_paid(env):  # noqa: F811
    db, prop = env[0], env[1]
    ls.save_rules(db, ORG, prop["id"], {"free_every": 2, "free_nights": 1, "leave_rule": "regular", "warn_days": 2})
    r = start(env)
    rate = now_of(db, r)["total_kobo"]
    ls.roll(db, ORG, now_of(db, r), TODAY + timedelta(days=2))
    assert now_of(db, r)["total_kobo"] == rate * 3


def test_nobody_else_gets_the_room_on_a_later_date(env):  # noqa: F811
    db, prop, std, suite, units = env
    start(env)
    with pytest.raises(HospError):
        book(db, prop, std, d(30), d(31), unit_id=units["101"]["id"])


def test_cannot_start_over_a_later_booking(env):  # noqa: F811
    db, prop, std, suite, units = env
    book(db, prop, std, d(30), d(31), unit_id=units["101"]["id"])
    with pytest.raises(HospError) as e:
        start(env)
    assert e.value.code == "ROOM_TAKEN"


def test_leaving_date_makes_it_an_ordinary_stay(env):  # noqa: F811
    db = env[0]
    r = start(env)
    rate = now_of(db, r)["total_kobo"]
    ls.set_leaving(db, ORG, USER, r["id"], (TODAY + timedelta(days=3)).isoformat())
    x = now_of(db, r)
    assert not x["open_ended"] and x["nights"] == 3 and x["total_kobo"] == rate * 3


@pytest.mark.parametrize("rule", ["regular", "no_refund", "manager"])
def test_leaving_early_follows_the_hotel_rule(env, rule):  # noqa: F811
    db, prop = env[0], env[1]
    ls.save_rules(db, ORG, prop["id"], {"free_every": 30, "free_nights": 0, "leave_rule": rule, "warn_days": 5})
    r = start(env)
    rate = now_of(db, r)["total_kobo"]
    advance(db, r, rate * 10)
    later = TODAY + timedelta(days=2)
    bank = {"method": "transfer", "bank_name": "GTBank", "account_number": "0123456789", "account_name": "Long Guest"}
    if rule == "manager":
        with pytest.raises(HospError) as e:
            rs.check_out(db, ORG, USER, r["id"], today=later, refund=bank)
        assert e.value.code == "MANAGER_DECIDES" and now_of(db, r)["status"] == "checked_in"
        rs.check_out(db, ORG, USER, r["id"], today=later, refund=bank, is_manager=True, keep_kobo=rate, keep_reason="notice period")
    else:
        rs.check_out(db, ORG, USER, r["id"], today=later, refund=bank)
    f = folio._view(db, ORG, now_of(db, r))
    assert now_of(db, r)["total_kobo"] == rate * 2
    assert f["held_kobo"] == {"regular": rate * 8, "no_refund": 0, "manager": rate * 7}[rule]
    if rule != "regular":
        rs.undo_check_out(db, ORG, USER, r["id"])
        assert folio._view(db, ORG, now_of(db, r))["extras_kobo"] == 0


def test_leaving_date_gives_free_nights_still_to_come_and_undo_reopens(env):  # noqa: F811
    db, prop = env[0], env[1]
    ls.save_rules(db, ORG, prop["id"], {"free_every": 3, "free_nights": 1, "leave_rule": "regular", "warn_days": 2})
    r = start(env)
    rate = now_of(db, r)["total_kobo"]
    advance(db, r, rate)
    rs.check_out(db, ORG, USER, r["id"], today=TODAY)
    assert now_of(db, r)["open_ended"] is False
    rs.undo_check_out(db, ORG, USER, r["id"])
    assert now_of(db, r)["open_ended"] is True
    ls.set_leaving(db, ORG, USER, r["id"], (TODAY + timedelta(days=5)).isoformat())
    assert [n["rate_kobo"] for n in now_of(db, r)["nightly_rates"]] == [rate, rate, rate, 0, rate]


def test_manager_adds_a_guest_already_staying(env):  # noqa: F811
    db = env[0]
    since = (TODAY - timedelta(days=4)).isoformat()
    with pytest.raises(Exception):
        start(env, manager=False, check_in=since)
    r = start(env, check_in=since)
    x = now_of(db, r)
    rate = x["nightly_rates"][0]["rate_kobo"]
    assert x["status"] == "checked_in" and x["check_in"] == since
    assert x["nights"] == 5 and x["total_kobo"] == rate * 5


def test_rules_routes_answer_for_owner_and_front_desk(env):  # noqa: F811
    from app.routers import hospitality_long_stay as route
    db, prop = env[0], env[1]
    owner = {"org_id": ORG, "id": USER, "roles": {"template": "owner", "permissions": {}}}
    desk = {"org_id": ORG, "id": USER, "roles": {"template": "front_desk", "permissions": {"front_desk": True}}}
    assert route.get_rules(prop["id"], db=db, org=owner).data["can_edit"] is True
    assert route.get_rules(prop["id"], db=db, org=desk).data["can_edit"] is False
    body = route.RulesIn(free_every=30, free_nights=2, leave_rule="regular", warn_days=3)
    assert route.put_rules(prop["id"], body, db=db, org=owner).success is True
