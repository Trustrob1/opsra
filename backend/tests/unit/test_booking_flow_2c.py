"""BOOKING-FLOW-2c: bookings that are overdue and still holding a room, an arrive-by time, and a reason whenever a room is released."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import booking_flow_service as bf
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, USER, TODAY, client, d, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401
from tests.unit.test_booking_flow_2 import body, guests_pay, room  # noqa: F401


def one(env, ci, co, **kw):
    db, _, std, *_ = env
    return bf.create_booking(db, ORG, USER, body(env, [room(std)], check_in=ci, check_out=co, **kw))["reservations"][0]


def set_row(env, rid, **patch):
    for r in env[0].t["reservations"]:
        if r["id"] == rid:
            r.update(patch)


@pytest.fixture
def advance(monkeypatch):
    """Call it after making the bookings: it moves the clock one day on, so bookings that were due today are a day overdue."""
    return lambda: monkeypatch.setattr(rs, "today_for", lambda p: TODAY + timedelta(days=1))


def test_overdue_bookings_are_listed_and_counted(env, advance):
    a = one(env, d(0), d(2))                                   # due today
    b = one(env, d(1), d(3))                                   # due tomorrow
    c = one(env, d(1), d(4))
    far = one(env, d(3), d(5))
    set_row(env, b["id"], arrive_by=(datetime.now(timezone.utc) - timedelta(hours=1)).isoformat())     # promised to arrive by a time that has passed
    pid = env[1]["id"]
    assert bf.late_count(env[0], ORG, pid) == 0                # nothing is overdue yet
    advance()
    got = bf.late_arrivals(env[0], ORG, pid)
    by = {x["id"]: x for x in got["rows"]}
    assert set(by) == {a["id"], b["id"]} and got["count"] == 2 and bf.late_count(env[0], ORG, pid) == 2
    assert by[a["id"]]["why"] == "late" and by[a["id"]]["days_late"] == 1
    assert by[b["id"]]["why"] == "arrive_by" and by[b["id"]]["arrive_by"]
    assert c["id"] not in by and far["id"] not in by
    assert got["rows"][0]["id"] == b["id"]                      # a promised time that passed comes first


def test_online_holds_and_checked_in_guests_are_not_listed(env, advance):
    a = one(env, d(0), d(2))
    set_row(env, a["id"], status="held", hold_expires_at=(datetime.now(timezone.utc) + timedelta(minutes=20)).isoformat())
    b = one(env, d(0), d(2))
    set_row(env, b["id"], status="checked_in")
    advance()
    assert bf.late_arrivals(env[0], ORG, env[1]["id"])["count"] == 0


def test_releasing_needs_a_reason_and_frees_the_rooms(env, advance):
    a, b = one(env, d(0), d(2)), one(env, d(0), d(2))
    advance()
    pid, db = env[1]["id"], env[0]
    for bad in (None, "", "  ", "ab"):
        with pytest.raises(hosp.HospError) as e:
            bf.release_late(db, ORG, USER, pid, [a["id"]], bad)
        assert e.value.field == "reason"
    assert bf.late_arrivals(db, ORG, pid)["count"] == 2
    res = bf.release_late(db, ORG, USER, pid, [a["id"], b["id"], a["id"]], "Guests did not come")
    assert sorted(res["released"]) == sorted([a["id"], b["id"]]) and res["errors"] == [] and res["count"] == 0
    rows = {r["id"]: r for r in db.t["reservations"]}
    assert rows[a["id"]]["status"] == "no_show" and rows[a["id"]]["cancel_reason"] == "Guests did not come"
    again = bf.release_late(db, ORG, USER, pid, [a["id"]], "Again")
    assert again["released"] == [] and again["errors"][0]["reservation_id"] == a["id"]


def test_another_hotels_booking_cannot_be_released(env, advance):
    a = one(env, d(0), d(2))
    advance()
    other = hosp.create_property(env[0], ORG, {"name": "Second Hotel"})
    res = bf.release_late(env[0], ORG, USER, other["id"], [a["id"]], "Not mine")
    assert res["released"] == [] and len(res["errors"]) == 1
    assert {r["id"]: r["status"] for r in env[0].t["reservations"]}[a["id"]] == "confirmed"


def test_arrive_by_is_checked_and_saved(env):
    db, _, std, *_ = env
    soon = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
    for bad in ("nonsense", (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(), (datetime.now(timezone.utc) + timedelta(minutes=3)).isoformat(),
                (datetime.now(timezone.utc) + timedelta(days=60)).isoformat()):
        with pytest.raises(hosp.HospError) as e:
            bf.create_booking(db, ORG, USER, body(env, [room(std)], arrive_by=bad))
        assert e.value.field == "arrive_by"
    with pytest.raises(hosp.HospError):                                                    # a group held for guests to pay has its own hold time
        bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)], arrive_by=soon, payment={"kind": "guests", "hold_hours": 24}))
    assert not db.t.get("reservations")
    out = bf.create_booking(db, ORG, USER, body(env, [room(std)], arrive_by=soon))
    assert out["reservations"][0]["arrive_by"] and db.t["reservations"][0]["arrive_by"] == out["reservations"][0]["arrive_by"]


def test_the_pending_counts_include_overdue_bookings(env, advance):
    from app.services import hospitality_activity_service as act
    one(env, d(0), d(2))
    advance()
    assert act._compute(env[0], ORG, env[1]["id"], False, False, True, False)["late_arrivals"] == 1
    assert act._compute(env[0], ORG, env[1]["id"], False, False, False, False)["late_arrivals"] == 0


def test_routes_and_reasons(client, env, monkeypatch):
    c, (db, prop, std, *_r) = client, env
    base = "/api/v1/hospitality"
    a = one(env, d(0), d(2))
    monkeypatch.setattr(rs, "today_for", lambda p: TODAY + timedelta(days=1))
    assert c.get(f"{base}/properties/{prop['id']}/late-arrivals").json()["data"]["count"] == 1
    url = f"{base}/properties/{prop['id']}/late-arrivals/release"
    assert c.post(url, json={"reservation_ids": [a["id"]]}).status_code == 422
    assert c.post(url, json={"reservation_ids": [], "reason": "abc"}).status_code == 422
    assert c.post(f"{base}/reservations/{a['id']}/cancel", json={}).status_code == 422          # single cancel and no-show need a reason too
    assert c.post(f"{base}/reservations/{a['id']}/no-show", json={}).status_code == 422
    assert c.post(f"{base}/reservations/{a['id']}/no-show", json={"reason": "Phone off"}).status_code == 200
    b = one(env, d(1), d(3))
    set_row(env, b["id"], check_in=d(0))
    assert c.post(url, json={"reservation_ids": [b["id"]], "reason": "No answer"}).json()["data"]["released"] == [b["id"]]
    c.state["org"] = _payload("viewer")
    assert c.get(f"{base}/properties/{prop['id']}/late-arrivals").status_code == 403
    assert c.post(url, json={"reservation_ids": [a["id"]], "reason": "abc"}).status_code == 403
