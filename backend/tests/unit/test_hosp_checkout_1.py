"""CHECKOUT-1: money owed needs a manager to check out; guests past their departure date stay on the screens."""
from datetime import date

import pytest

from app.services import folio_service as folio
from app.services import hospitality_board_service as board
from app.services import hospitality_dashboard_service as dash
from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hk_fix_1 import ORG, USER, env, fixed_today, stay  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401


def pay_all(db, r):
    owed = folio.get_folio(db, ORG, r["id"])["balance_kobo"]
    folio.record_payment(db, ORG, USER, r["id"], owed, "cash")


def test_owing_guest_cannot_be_checked_out_without_a_manager_and_reason(env):  # noqa: F811
    db, prop, std, suite, units = env
    r = stay(env)
    for kw in ({}, {"is_manager": True}, {"override_reason": "company pays"}, {"is_manager": True, "override_reason": " "}):
        with pytest.raises(HospError) as e:
            rs.check_out(db, ORG, USER, r["id"], **kw)
        assert e.value.code == "BALANCE_DUE"
    assert rs._reservation(db, ORG, r["id"])["status"] == "checked_in"


def test_manager_override_is_recorded_and_listed_until_paid(env):  # noqa: F811
    db, prop, std, suite, units = env
    r = stay(env)
    rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="company pays later")
    rows = dash._left_owing(db, ORG, str(prop["id"]), True)
    assert len(rows) == 1 and rows[0]["balance_kobo"] > 0 and rows[0]["reason"] == "company pays later"
    pay_all(db, r)
    assert dash._left_owing(db, ORG, str(prop["id"]), True) == []


def test_paid_guest_checks_out_with_no_reason(env):  # noqa: F811
    db, prop, std, suite, units = env
    r = stay(env)
    pay_all(db, r)
    assert rs.check_out(db, ORG, USER, r["id"])["status"] == "checked_out"
    assert dash._left_owing(db, ORG, str(prop["id"]), True) == []


def test_a_guest_past_departure_stays_on_today_and_rooms(env):  # noqa: F811
    db, prop, std, suite, units = env
    r = stay(env)
    later = date.fromisoformat(r["check_out"])
    later = later.fromordinal(later.toordinal() + 3)
    t = rs.today_board(db, ORG, prop["id"], today=later)
    assert [x["id"] for x in t["departures"]] == [r["id"]] and t["in_house"] == 1
    room = next(x for x in board.board(db, ORG, prop["id"], later)["rooms"] if x["unit_id"] == units["101"]["id"])
    assert room["status"] == "leaving" and room["guest"]["overdue"] is True
