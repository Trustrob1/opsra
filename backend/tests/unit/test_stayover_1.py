"""STAYOVER-1: rooms with a guest staying turn dirty by themselves, every N days, at the hotel's chosen time."""
from datetime import date, datetime, timedelta, timezone

import pytest

from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from app.services import housekeeping_stayover_service as so
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, USER, book, client, d, env, fixed_today, _payload  # noqa: F401  (fixtures are reused)

DAY = date(2030, 1, 10)


def stay(env, number, ci, co):
    """A guest checked in to the room, with the dates we want."""
    db, prop, std, suite, units = env
    r = book(db, prop, suite if number.startswith("S") else std, d(1), d(3), unit_id=units[number]["id"])
    row = next(x for x in db.t["reservations"] if x["id"] == r["id"])
    row.update(check_in=ci, check_out=co, status="checked_in")
    return row


def on(env, every=1, enabled=True, time="07:00"):
    db, prop, *_ = env
    hosp.update_settings(db, ORG, prop["id"], {"stayover_enabled": enabled, "stayover_every_days": every, "stayover_time": time})


def status(db, unit):
    return next(u for u in db.t["units"] if u["id"] == unit["id"])["hk_status"]


def jobs(db, unit, source="stayover"):
    return [t for t in db.t.get("hk_tasks", []) if t["unit_id"] == unit["id"] and t["source"] == source]


def run(env, day=DAY):
    return so.run_property(env[0], ORG, env[1]["id"], day)


def test_it_is_off_until_the_hotel_switches_it_on(env):
    db, prop, std, suite, units = env
    stay(env, "101", "2030-01-07", "2030-01-13")
    assert hosp.get_settings(db, ORG, prop["id"])["stayover_enabled"] is False
    assert run(env)["made"] == 0 and status(db, units["101"]) == "clean"


def test_every_day_a_staying_guests_room_turns_dirty_with_a_stayover_job(env):
    db, prop, std, suite, units = env
    on(env, 1)
    r = stay(env, "101", "2030-01-07", "2030-01-13")
    assert run(env)["made"] == 1
    j = jobs(db, units["101"])
    assert status(db, units["101"]) == "dirty" and len(j) == 1 and j[0]["status"] == "open" and j[0]["reservation_id"] == r["id"] and len(j[0]["checklist"]) == 7


def test_every_second_day_counts_from_arrival(env):
    db, prop, std, suite, units = env
    on(env, 2)
    stay(env, "101", "2030-01-08", "2030-01-14")
    assert run(env, date(2030, 1, 9))["made"] == 0           # one day after arrival: not yet
    assert run(env, date(2030, 1, 10))["made"] == 1          # two days after: due


def test_arriving_today_leaving_today_and_busy_rooms_are_skipped(env):
    db, prop, std, suite, units = env
    on(env, 1)
    stay(env, "101", "2030-01-10", "2030-01-13")             # arrives today
    stay(env, "102", "2030-01-07", "2030-01-10")             # leaves today
    stay(env, "103", "2030-01-07", "2030-01-13")
    stay(env, "S1", "2030-01-07", "2030-01-13")
    next(u for u in db.t["units"] if u["id"] == units["103"]["id"])["hk_status"] = "dirty"
    next(u for u in db.t["units"] if u["id"] == units["S1"]["id"])["hk_status"] = "out_of_service"
    assert run(env)["made"] == 0
    for n in ("101", "102", "103", "S1"):
        assert jobs(db, units[n]) == []


def test_a_room_already_being_cleaned_or_waiting_for_inspection_is_left_alone(env):
    db, prop, std, suite, units = env
    on(env, 1)
    stay(env, "101", "2030-01-07", "2030-01-13")
    next(u for u in db.t["units"] if u["id"] == units["101"]["id"])["hk_status"] = "inspect"
    assert run(env)["made"] == 0


def test_after_a_stayover_clean_the_next_one_waits_the_chosen_days(env):
    db, prop, std, suite, units = env
    on(env, 2)
    stay(env, "101", "2030-01-08", "2030-01-20")
    assert run(env, date(2030, 1, 10))["made"] == 1
    j = jobs(db, units["101"])[0]
    j["created_at"] = "2030-01-10T06:00:00+00:00"            # made at 07:00 hotel time that day
    next(u for u in db.t["units"] if u["id"] == units["101"]["id"])["hk_status"] = "clean"
    j["status"] = "done"
    assert run(env, date(2030, 1, 11))["made"] == 0
    assert run(env, date(2030, 1, 12))["made"] == 1


def test_a_guest_who_declines_gets_no_job_and_the_day_still_counts(env):
    db, prop, std, suite, units = env
    on(env, 2)
    stay(env, "101", "2030-01-08", "2030-01-20")
    run(env, date(2030, 1, 10))
    out = so.declined(db, ORG, USER, units["101"]["id"], "Do not disturb")
    j = jobs(db, units["101"])[0]
    j["created_at"] = "2030-01-10T06:00:00+00:00"
    assert out["hk_status"] == "clean" and status(db, units["101"]) == "clean" and j["status"] == "cancelled" and j["note"] == "Do not disturb"
    assert run(env, date(2030, 1, 11))["made"] == 0 and run(env, date(2030, 1, 12))["made"] == 1


def test_only_an_open_stayover_job_can_be_declined(env):
    db, prop, std, suite, units = env
    on(env, 1)
    stay(env, "101", "2030-01-07", "2030-01-13")
    with pytest.raises(hosp.HospError):
        so.declined(db, ORG, USER, units["101"]["id"])      # nothing waiting
    hk.mark_dirty(db, ORG, USER, units["102"]["id"])
    with pytest.raises(hosp.HospError):
        so.declined(db, ORG, USER, units["102"]["id"])      # a manual job
    run(env)
    hk._patch_task(db, ORG, jobs(db, units["101"])[0]["id"], {"status": "cleaning"})
    with pytest.raises(hosp.HospError):
        so.declined(db, ORG, USER, units["101"]["id"])      # already started


def test_a_guest_who_leaves_before_the_clean_makes_it_the_checkout_clean(env):
    db, prop, std, suite, units = env
    on(env, 1)
    stay(env, "101", "2030-01-07", "2030-01-13")
    run(env)
    hk.on_check_out(db, ORG, units["101"]["id"], None)
    assert jobs(db, units["101"]) == [] and len(jobs(db, units["101"], "checkout")) == 1


def test_the_morning_sweep_runs_once_a_day_after_the_chosen_time(env):
    db, prop, std, suite, units = env
    on(env, 1, time="07:00")                                 # hotel time is Lagos, one hour ahead of UTC
    stay(env, "101", "2030-01-07", "2030-01-13")
    assert so.sweep(db, datetime(2030, 1, 10, 5, 0, tzinfo=timezone.utc)) == {"hotels": 0, "rooms": 0}     # 06:00 in Lagos: too early
    assert so.sweep(db, datetime(2030, 1, 10, 6, 30, tzinfo=timezone.utc)) == {"hotels": 1, "rooms": 1}    # 07:30 in Lagos
    assert so.sweep(db, datetime(2030, 1, 10, 9, 0, tzinfo=timezone.utc)) == {"hotels": 0, "rooms": 0}     # already done today
    assert len(jobs(db, units["101"])) == 1


def test_a_hotel_that_switched_it_off_is_not_touched(env):
    db, prop, std, suite, units = env
    on(env, 1, enabled=False)
    stay(env, "101", "2030-01-07", "2030-01-13")
    assert so.sweep(db, datetime(2030, 1, 10, 9, 0, tzinfo=timezone.utc)) == {"hotels": 0, "rooms": 0}


def test_the_settings_have_limits(env):
    db, prop, *_ = env
    for bad in ({"stayover_every_days": 0}, {"stayover_every_days": 8}, {"stayover_time": "7am"}):
        with pytest.raises(hosp.HospError):
            hosp.update_settings(db, ORG, prop["id"], bad)
    s = hosp.update_settings(db, ORG, prop["id"], {"stayover_enabled": True, "stayover_every_days": 3, "stayover_time": "06:30"})
    assert (s["stayover_enabled"], s["stayover_every_days"], s["stayover_time"]) == (True, 3, "06:30")


def test_the_board_shows_who_is_staying_and_who_declined(env):
    db, prop, std, suite, units = env
    on(env, 1)
    today = rs.today_for(prop)
    ci, co = (today - timedelta(days=2)).isoformat(), (today + timedelta(days=3)).isoformat()
    stay(env, "101", ci, co)
    stay(env, "102", ci, co)
    run(env, today)
    so.declined(db, ORG, USER, units["102"]["id"])
    jobs(db, units["102"])[0]["finished_at"] = f"{today.isoformat()}T10:00:00+00:00"      # the test clock is fixed, the job's stamp is real
    b = {u["number"]: u for u in hk.board(db, ORG, prop["id"])["units"]}
    assert b["102"]["declined_today"] is True and b["101"]["declined_today"] is False
    assert b["101"]["stay"] == {"guest_name": "Ada Obi", "night": 3} and b["S1"]["stay"] is None
    assert b["101"]["task"]["source"] == "stayover"


def test_declined_over_http_and_who_may_use_it(client):
    db, prop, std, suite, units = client.env
    on(client.env, 1)
    stay(client.env, "101", "2030-01-07", "2030-01-13")
    run(client.env)
    url = f"/api/v1/hospitality/units/{units['101']['id']}/declined"
    client.state["org"] = _payload("sales_agent", {})
    assert client.post(url, json={}).status_code == 403
    client.state["org"] = _payload("sales_agent", {"housekeeping": True})
    assert client.post(url, json={"note": "x" * 201}).status_code == 422
    assert client.post(url, json={"note": "Sign on the door"}).status_code == 200
    assert client.post(url, json={}).status_code == 409
