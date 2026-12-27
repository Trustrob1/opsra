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
