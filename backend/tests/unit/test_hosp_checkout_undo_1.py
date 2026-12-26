"""CHECKOUT-UNDO: a manager puts back a guest who was checked out by mistake."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hk_fix_1 import ORG, USER, env, fixed_today, stay  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401
from tests.unit.test_hosp_ledger_1 import advance

BANK = {"method": "transfer", "bank_name": "GTBank", "account_number": "0123456789", "account_name": "A Guest"}


def test_undo_puts_the_guest_back_and_clears_what_the_check_out_made(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    advance(db, r)
    before = dict(rs._reservation(db, ORG, r["id"]))
    rs.check_out(db, ORG, USER, r["id"], refund=BANK)
    rs.undo_check_out(db, ORG, USER, r["id"])
    now = rs._reservation(db, ORG, r["id"])
    assert now["status"] == "checked_in" and now["checked_out_at"] is None
    assert (now["check_out"], now["total_kobo"]) == (before["check_out"], before["total_kobo"])   # nights dropped come back
    assert db.t["hotel_refund_requests"] == []
    assert [t for t in db.t.get("hk_tasks", []) if t.get("source") == "checkout"] == []
    with pytest.raises(HospError):                                                                 # only a checked-out booking
        rs.undo_check_out(db, ORG, USER, r["id"])


def test_not_after_a_day(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="pays later")
    with pytest.raises(HospError) as e:
        rs.undo_check_out(db, ORG, USER, r["id"], now=datetime.now(timezone.utc) + timedelta(hours=25))
    assert e.value.code == "TOO_LATE"
