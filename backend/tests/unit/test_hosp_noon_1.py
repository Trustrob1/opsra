"""NOON-1: a stay ends at check-out time, not at midnight. ROOM-CLEAN-1b: no housekeeping, no hidden "check in now"."""
from datetime import date, datetime, timezone

from app.services import hospitality_service as hosp
from app.services import reservation_service as rs


def test_the_last_day_lasts_until_check_out_time(monkeypatch):
    monkeypatch.setattr(hosp, "ensure_settings", lambda *a: {"check_out_time": "12:00"})
    prop = {"timezone": "Africa/Lagos"}
    at = lambda h, m: datetime(2026, 12, 27, h, m, tzinfo=timezone.utc)       # Lagos is one hour ahead
    assert not rs.past_check_out(None, "o", "p", prop, at(10, 59))
    assert rs.past_check_out(None, "o", "p", prop, at(11, 0))


def test_a_dirty_room_is_ready_only_where_housekeeping_is_not_used():
    now = datetime.now(timezone.utc)
    unit = {"id": "u", "hk_status": "dirty"}
    assert rs._readiness(unit, {}, date.today(), {"hk_block_checkin": False}, now)["state"] == "ready"
    assert rs._readiness(unit, {}, date.today(), {"hk_block_checkin": True}, now)["state"] == "soon"
