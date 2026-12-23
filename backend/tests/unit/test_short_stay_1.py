"""SHORT-STAY-1: rooms sold by the hour - vacancy, pricing, over time, added time, night bookings beside them."""
from datetime import date, datetime, timedelta, timezone

import pytest

from app.services import folio_service as folio
from app.services import hospitality_report_service as report
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from app.services import short_stay_rules as rules
from app.services import short_stay_service as ss
from tests.unit.test_hosp_2a import ORG, USER, DB as BaseDB, Q as BaseQ

TODAY = date(2030, 1, 10)


def when(hour, minute=0, day=0):
    """A moment in Lagos (UTC+1) on TODAY + day."""
    local = datetime.combine(TODAY + timedelta(days=day), datetime.min.time()).replace(hour=hour, minute=minute, tzinfo=timezone(timedelta(hours=1)))
    return local.astimezone(timezone.utc)


def d(n):
    return (TODAY + timedelta(days=n)).isoformat()


class Q(BaseQ):
    """The database's two guards for short stays are tested on a real Postgres; here only night against night."""
    def _clash(self, rows, row):
        if self.name != "reservations" or row.get("status") not in rs.ACTIVE or row.get("kind") == "hours":
            return False
        return super()._clash([o for o in rows if o.get("kind") != "hours"] + [row], row)


class DB(BaseDB):
    def table(self, name): return Q(self, name)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(rs, "today_for", lambda prop: TODAY)


@pytest.fixture
def env():
    db = DB()
    prop = hosp.create_property(db, ORG, {"name": "Feel Good"})
    std = hosp.create_unit_type(db, ORG, prop["id"], {"name": "Standard", "base_rate_kobo": 3_000_000, "max_guests": 2})
    hosp.create_units(db, ORG, prop["id"], std["id"], {"floors": 1, "per_floor": 2})
    units = {u["number"]: u for u in hosp.list_units(db, ORG, prop["id"])}
    ss.save_settings(db, ORG, prop["id"], {"short_stay_enabled": True, "ss_extra_hour_kobo": 500_000})
    plan = ss.create_plan(db, ORG, prop["id"], {"name": "3 hours", "mode": "fixed", "hours": 3})
    ss.set_prices(db, ORG, plan["id"], [{"unit_type_id": std["id"], "price_kobo": 2_000_000}])
    return db, prop, std, units, plan


def sell(env, at, **kw):
    db, prop, std, units, plan = env
    return ss.create(db, ORG, USER, prop["id"], {"plan_id": plan["id"], **kw}, now=at)


def vacant(env, at, **kw):
    db, prop, std, units, plan = env
    return [r["number"] for r in ss.availability(db, ORG, prop["id"], plan["id"], now=at, **kw)["rooms"]]


# ------------------------------------------------------------------ pure sums
def test_over_time_has_grace_then_counts_started_hours_or_halves():
    sold = {"mode": "fixed", "extra_hour_kobo": 500_000, "grace_minutes": 15, "rounding": "hour"}
    t = when(12)
    assert rules.over_time(t + timedelta(minutes=15), t, sold) == (0, 0)
    assert rules.over_time(t + timedelta(minutes=16), t, sold) == (60, 500_000)
    assert rules.over_time(t + timedelta(minutes=61), t, sold) == (120, 1_000_000)
    assert rules.over_time(t + timedelta(minutes=40), t, {**sold, "rounding": "half"}) == (60, 500_000)
    assert rules.over_time(t + timedelta(minutes=30), t, {**sold, "rounding": "half"}) == (30, 250_000)


def test_sale_hours_past_midnight_belong_to_the_day_they_opened():
    tz = rules.zone({})
    s = {"ss_open_time": "10:00", "ss_close_time": "02:00", "ss_days": [TODAY.weekday()]}
    assert rules.within_sale_hours(when(23), s, tz) and rules.within_sale_hours(when(1, day=1), s, tz)
    assert not rules.within_sale_hours(when(9), s, tz) and not rules.within_sale_hours(when(23, day=1), s, tz)


# ------------------------------------------------------------------ selling and vacancy
def test_off_by_default():
    db = DB()
    prop = hosp.create_property(db, ORG, {"name": "Quiet"})
    plan = ss.create_plan(db, ORG, prop["id"], {"name": "3 hours", "mode": "fixed", "hours": 3})
    with pytest.raises(hosp.HospError) as e:
        ss.availability(db, ORG, prop["id"], plan["id"], now=when(9))
    assert e.value.code == "SHORT_STAY_OFF"


def test_a_short_stay_is_not_a_night_and_blocks_the_room_for_its_time_and_the_gap(env):
    r = sell(env, when(9), check_in_now=True)
    assert r["status"] == "checked_in" and r["kind"] == "hours" and r["nights"] == 0 and r["nightly_rates"] == []
    assert r["total_kobo"] == 2_000_000 and r["check_in"] == r["check_out"] == d(0)
    number = next(n for n, u in env[3].items() if u["id"] == r["unit_id"])
    assert number not in vacant(env, when(10))
    assert number not in vacant(env, when(10), day=d(0), start_time="12:15")   # still inside the 30 minute cleaning gap
    second = sell(env, when(9), check_in_now=True)
    assert second["unit_id"] != r["unit_id"]
    with pytest.raises(hosp.HospError) as e:
        sell(env, when(9))
    assert e.value.code == "ROOM_TAKEN"


def test_night_guest_arriving_later_allows_a_short_stay_that_ends_in_time(env):
    db, prop, std, units, plan = env
    for u in units.values():
        rs.create_reservation(db, ORG, USER, {"property_id": prop["id"], "unit_type_id": std["id"], "unit_id": u["id"],
                                              "check_in": d(0), "check_out": d(1), "guest_name": "Night"}, today=TODAY)
    assert len(vacant(env, when(9))) == 2                       # 09:00-12:00 plus gap ends before 14:00
    assert vacant(env, when(11, 0)) == []                       # would run into the arrival
    assert len(vacant(env, when(9), day=d(1), start_time="12:00")) == 2    # after they leave tomorrow


def test_night_booking_is_refused_a_room_a_short_stay_will_still_be_in(env):
    db, prop, std, units, plan = env
    a = sell(env, when(13), check_in_now=True)                  # 13:00-16:00, past the 14:00 check-in time
    out = rs.availability(db, ORG, prop["id"], d(0), d(1), today=TODAY)
    ids = [u["id"] for t in out["types"] for u in t["units"]]
    assert a["unit_id"] not in ids and len(ids) == 1
    # another day is not affected, and a stay covering the morning of a later short stay is
    out = rs.availability(db, ORG, prop["id"], d(1), d(2), today=TODAY)
    assert sum(len(t["units"]) for t in out["types"]) == 2


def test_short_stay_between_two_nights_blocks_only_stays_that_run_through_it(env):
    db, prop, std, units, plan = env
    one = ss.create_plan(db, ORG, prop["id"], {"name": "1 hour", "mode": "fixed", "hours": 1})
    ss.set_prices(db, ORG, one["id"], [{"unit_type_id": std["id"], "price_kobo": 500_000}])
    ss.save_settings(db, ORG, prop["id"], {"ss_gap_minutes": 0})
    u = units["101"]
    ss.create(db, ORG, USER, prop["id"], {"plan_id": one["id"], "unit_id": u["id"], "date": d(3), "start_time": "12:30"}, now=when(9))
    free = lambda ci, co: u["id"] in [x["id"] for t in rs.availability(db, ORG, prop["id"], d(ci), d(co), today=TODAY)["types"] for x in t["units"]]
    assert free(1, 3) and free(3, 4) and not free(2, 4)


def test_per_hour_plan_room_price_and_sale_hours(env):
    db, prop, std, units, plan = env
    hourly = ss.create_plan(db, ORG, prop["id"], {"name": "Hourly", "mode": "per_hour", "min_hours": 2, "max_hours": 6})
    ss.set_prices(db, ORG, hourly["id"], [{"unit_type_id": std["id"], "price_kobo": 700_000},
                                          {"unit_id": units["102"]["id"], "price_kobo": 900_000}])
    out = ss.availability(db, ORG, prop["id"], hourly["id"], hours=4, now=when(9))
    assert {r["number"]: r["total_kobo"] for r in out["rooms"]} == {"101": 2_800_000, "102": 3_600_000}
    with pytest.raises(hosp.HospError):
        ss.availability(db, ORG, prop["id"], hourly["id"], hours=1, now=when(9))
    ss.save_settings(db, ORG, prop["id"], {"ss_open_time": "10:00", "ss_close_time": "20:00"})
    with pytest.raises(hosp.HospError):
        ss.availability(db, ORG, prop["id"], hourly["id"], hours=2, now=when(9))


# ------------------------------------------------------------------ during and after
def test_over_time_goes_on_the_bill_once_and_the_room_is_sent_to_cleaning(env):
    db, prop, std, units, plan = env
    r = sell(env, when(9), check_in_now=True)
    with pytest.raises(hosp.HospError) as e:
        rs.check_out(db, ORG, USER, r["id"], now=when(13, 10))             # 70 minutes over: 2 hours
    assert e.value.code == "BALANCE_DUE" and "30,000" in e.value.message   # 20,000 + 2 x 5,000
    with pytest.raises(hosp.HospError):
        rs.check_out(db, ORG, USER, r["id"], now=when(13, 12))
    assert rs._reservation(db, ORG, r["id"])["total_kobo"] == 3_000_000    # not charged twice
    out = rs.check_out(db, ORG, USER, r["id"], now=when(13, 12), is_manager=True, override_reason="pays later")
    assert out["status"] == "checked_out" and out["check_out"] == d(0)
    assert next(u for u in hosp.list_units(db, ORG, prop["id"]) if u["id"] == r["unit_id"])["hk_status"] == "dirty"


def test_add_time_charges_extra_hours_and_refuses_when_the_room_is_wanted(env):
    db, prop, std, units, plan = env
    r = sell(env, when(9), unit_id=units["101"]["id"], check_in_now=True)
    more = ss.add_time(db, ORG, USER, r["id"], 1, now=when(10))
    assert more["total_kobo"] == 2_500_000 and rules.moment(more["end_at"]) == when(13)
    ss.create(db, ORG, USER, prop["id"], {"plan_id": plan["id"], "unit_id": units["101"]["id"], "date": d(0), "start_time": "15:00"}, now=when(10))
    with pytest.raises(hosp.HospError) as e:
        ss.add_time(db, ORG, USER, r["id"], 2, now=when(10))
    assert e.value.code == "ROOM_TAKEN"


def test_past_midnight_counts_on_the_day_it_started_and_stays_out_of_room_nights(env):
    db, prop, std, units, plan = env
    r = sell(env, when(23), check_in_now=True)
    assert r["check_in"] == d(0) and r["check_out"] == d(1)
    rs.check_out(db, ORG, USER, r["id"], now=when(1, 30, day=1), is_manager=True, override_reason="paid cash")
    rep = report._rooms(db, ORG, prop["id"], TODAY, TODAY + timedelta(days=1))
    assert rep["short_stays"] == 1 and rep["sold_nights"] == 0 and rep["short_stay_revenue_kobo"] == 2_000_000


def test_bill_move_and_date_changes(env):
    db, prop, std, units, plan = env
    r = sell(env, when(9), unit_id=units["101"]["id"], date=d(0), start_time="16:00")
    f = folio._view(db, ORG, r)
    assert f["used_kobo"] == 0 and f["set_aside_kobo"] == 2_000_000
    assert folio.confirmation_text(db, ORG, r["id"])
    with pytest.raises(hosp.HospError):
        rs.change_dates(db, ORG, USER, r["id"], check_out=d(1), today=TODAY)
    with pytest.raises(hosp.HospError):
        rs.check_in(db, ORG, USER, r["id"], now=when(9))              # too early
    moved = rs.move_unit(db, ORG, USER, r["id"], units["102"]["id"])
    assert moved["unit_id"] == units["102"]["id"] and moved["total_kobo"] == 2_000_000


def test_cannot_check_a_night_guest_into_a_room_a_short_guest_is_in(env):
    db, prop, std, units, plan = env
    night = rs.create_reservation(db, ORG, USER, {"property_id": prop["id"], "unit_type_id": std["id"], "unit_id": units["101"]["id"],
                                                  "check_in": d(0), "check_out": d(1), "guest_name": "Night"}, today=TODAY)
    sell(env, when(9), unit_id=units["101"]["id"], check_in_now=True)
    with pytest.raises(hosp.HospError) as e:
        rs.check_in(db, ORG, USER, night["id"], today=TODAY)
    assert e.value.code == "ROOM_OCCUPIED"


def test_lists_calendar_and_blocks_see_a_short_stay_on_its_own_day(env):
    db, prop, std, units, plan = env
    r = sell(env, when(9), unit_id=units["101"]["id"])
    assert [x["id"] for x in rs.list_reservations(db, ORG, prop["id"], d(0), d(1))] == [r["id"]]
    cal = rs.calendar(db, ORG, prop["id"], d(0), 7)
    assert cal["reservations"][0]["kind"] == "hours" and cal["reservations"][0]["check_in"] == d(0)
    with pytest.raises(hosp.HospError):
        rs.create_block(db, ORG, USER, units["101"]["id"], d(0), d(1))
    assert len(rs.today_board(db, ORG, prop["id"], today=TODAY)["arrivals"]) == 1


# ------------------------------------------------------------------ routes
def test_routes_guard_who_may_set_up_and_sell(env):
    from fastapi.testclient import TestClient
    from app.database import get_supabase
    from app.dependencies import get_current_org
    from app.main import app
    from app.services import plan_gate_service as plan_gate
    db, prop, std, units, plan = env
    who = {"org_id": ORG, "id": USER, "roles": {"template": "staff", "permissions": {"front_desk": True}}}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: who
    real = plan_gate.require
    try:
        c = TestClient(app)
        base = f"/api/v1/hospitality/properties/{prop['id']}/short-stay"
        got = c.get(base)
        if got.status_code in (402, 403) and "plan" in got.text.lower():
            pytest.skip("plan gate is on in this environment")
        assert got.status_code == 200 and got.json()["data"]["plans"][0]["name"] == "3 hours"
        assert c.put(base + "/settings", json={"ss_gap_minutes": 10}).status_code == 403
        assert c.post(base + "/plans", json={"name": "x", "hours": 2}).status_code == 403
        assert c.get(base + "/availability", params={"plan_id": plan["id"]}).status_code == 200
        assert c.post(base + "/bookings", json={"plan_id": plan["id"], "org_id": "x"}).status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_a_short_stay_today_shows_as_reserved_and_then_late(env, monkeypatch):
    from app.services import booking_flow_service as bf
    db, prop, std, units, plan = env
    r = sell(env, when(9), unit_id=units["101"]["id"])
    monkeypatch.setattr(bf, "_now_utc", lambda: when(9, 10))
    got = bf.reserved_rooms(db, ORG, prop["id"])["rows"]
    assert [(x["id"], x["kind"], x["state"]) for x in got] == [(r["id"], "hours", "unpaid")]
    assert bf.late_arrivals(db, ORG, prop["id"])["count"] == 0
    monkeypatch.setattr(bf, "_now_utc", lambda: when(9, 45))
    assert bf.late_arrivals(db, ORG, prop["id"])["rows"][0]["id"] == r["id"]
    assert bf.reserved_rooms(db, ORG, prop["id"])["rows"][0]["state"] == "overdue"


def test_rooms_not_offered_say_why_and_plans_copy_to_another_property(env):
    db, prop, std, units, plan = env
    sell(env, when(9), unit_id=units["101"]["id"], check_in_now=True)
    out = ss.availability(db, ORG, prop["id"], plan["id"], now=when(9, 30))
    assert [(x["number"], x["why"]) for x in out["unavailable"]] == [("101", "Someone is in the room")]
    assert rules.moment(out["unavailable"][0]["until"]) == when(12)
    other = hosp.create_property(db, ORG, {"name": "Second"})
    hosp.create_unit_type(db, ORG, other["id"], {"name": "standard", "base_rate_kobo": 1, "max_guests": 2})
    got = ss.copy_to(db, ORG, prop["id"], other["id"])
    assert got == {"copied": 1, "already_there": [], "types_missing": []}
    there = ss.overview(db, ORG, other["id"])
    assert there["plans"][0]["prices"][0]["price_kobo"] == 2_000_000 and there["settings"]["short_stay_enabled"] is False
    assert there["settings"]["ss_extra_hour_kobo"] == 500_000
    assert ss.copy_to(db, ORG, prop["id"], other["id"])["already_there"] == ["3 hours"]


def test_board_marks_a_short_stay_over_time_by_the_clock():
    from app.services import hospitality_board_service as board
    today = date.today()
    r = {"status": "checked_in", "kind": "hours", "end_at": "2000-01-01T10:00:00+00:00"}
    assert board._overdue(r, today, today) is True
    assert board._overdue({**r, "end_at": "2999-01-01T10:00:00+00:00"}, today, today) is False
    assert board._overdue({**r, "status": "confirmed"}, today, today) is False


def test_front_desk_view_shows_time_over_cleaning_and_room_counts(env):
    db, prop, std, units, plan = env
    a = sell(env, when(12), unit_id=units["101"]["id"], check_in_now=True)
    view = ss.today_view(db, ORG, prop["id"], now=when(15, 30))
    assert view["on"] is True
    assert view["counts"] == {"vacant": 1, "short": 1, "night": 0, "cleaning": 0}
    stay = view["stays"][0]
    assert (stay["id"], stay["over_minutes"], stay["over_kobo"]) == (a["id"], 30, 500_000)
    bars = next(r for r in view["rooms"] if r["number"] == "101")["bars"]
    assert [b["kind"] for b in bars] == ["short", "over"]

    db.table("reservations").update({"status": "checked_out", "checked_out_at": when(15, 30).isoformat()}).eq("id", a["id"]).execute()
    db.table("units").update({"hk_status": "dirty"}).eq("id", units["101"]["id"]).execute()
    view = ss.today_view(db, ORG, prop["id"], now=when(15, 40))
    assert view["counts"]["cleaning"] == 1 and view["stays"] == []
    assert view["cleaning"][0]["number"] == "101"
