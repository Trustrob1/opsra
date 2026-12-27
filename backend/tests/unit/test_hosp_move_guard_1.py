"""MOVE-GUARD-1: a guest due to leave is not moved without adding tonight, so the new room is always priced."""
from datetime import date

import pytest

from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hk_fix_1 import ORG, USER, env, fixed_today, stay  # noqa: F401


def test_a_move_on_the_departure_day_is_refused(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    row = db.t["reservations"][0]
    row["status"] = "checked_in"
    other = next(u for u in db.t["units"] if str(u["id"]) != str(row["unit_id"]))
    with pytest.raises(HospError) as e:
        rs.move_unit(db, ORG, USER, r["id"], other["id"], today=date.fromisoformat(row["check_out"]))
    assert "Add tonight" in e.value.message


def test_past_nights_never_billed_stay_at_the_old_rate():
    r = {"status": "checked_in", "nightly_rates": [{"date": "2026-12-04", "rate_kobo": 180}]}
    nights = [date(2026, 12, d) for d in (4, 5, 6)]
    new = {d.isoformat(): 150 for d in nights}
    old = {d.isoformat(): 180 for d in nights}
    out = rs._stay_rates(r, new, nights, date(2026, 12, 6), True, old)
    assert [x["rate_kobo"] for x in out] == [180, 180, 150]
    added = rs._added_nights(r, out, date(2026, 12, 6))
    assert (added["past_nights"], added["past_kobo"], added["ahead_kobo"]) == (1, 180, 150)
