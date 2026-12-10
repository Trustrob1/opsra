"""BOOKINGS-FILTER-1: the bookings list can show what each booking owes, and can be filtered by the day it was made."""
import pytest

from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, USER, TODAY, book, env, fixed_today, d  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts, stay  # noqa: F401


def _list(db, prop, start=d(-30), end=d(60), **kw):
    return rs.list_reservations(db, ORG, prop["id"], start, end, **kw)


def test_balances_come_only_when_asked_for(env):
    db = env[0]
    r = stay(env)
    folio.record_payment(db, ORG, USER, r["id"], 500_000, "cash")
    assert "balance_kobo" not in _list(db, env[1])[0]
    row = _list(db, env[1], with_bill=True)[0]
    assert row["paid_kobo"] == 500_000
    assert row["balance_kobo"] == folio.get_folio(db, ORG, r["id"])["balance_kobo"]


def test_a_bill_that_cannot_be_read_is_unknown_not_paid(env, monkeypatch):
    db = env[0]
    stay(env)
    monkeypatch.setattr(folio, "views", lambda *a: {})
    assert _list(db, env[1], with_bill=True)[0]["balance_kobo"] is None


def test_date_booked_uses_the_hotel_day(env):
    db = env[0]
    book(db, env[1], env[2], d(5), d(6), name="Late Night")
    book(db, env[1], env[2], d(5), d(6), name="Earlier")
    db.t["reservations"][0]["created_at"] = "2030-01-09T23:30:00+00:00"     # 00:30 on the 10th in Lagos
    db.t["reservations"][1]["created_at"] = "2030-01-09T22:30:00+00:00"     # 23:30 on the 9th in Lagos
    names = lambda start, end: [x["guest_name"] for x in _list(db, env[1], start, end, by="booked")]
    assert names(d(0), d(1)) == ["Late Night"]
    assert names(d(-1), d(0)) == ["Earlier"]


def test_unknown_date_basis_is_refused(env):
    db = env[0]
    with pytest.raises(hosp.HospError):
        _list(db, env[1], by="whenever")
