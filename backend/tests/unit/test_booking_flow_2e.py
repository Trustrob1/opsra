"""BOOKING-FLOW-2e: the Reserved rooms list (every room blocked for a guest who is not in yet) and releasing them with a reason."""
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


def test_every_reserved_room_is_listed_with_where_it_stands(env):
    db, prop = env[0], env[1]
    a = one(env, d(0), d(2))                                             # booked, money owed
    b = one(env, d(3), d(5))
    c = one(env, d(1), d(2))
    set_row(env, c["id"], status="held", hold_expires_at=(datetime.now(timezone.utc) + timedelta(minutes=20)).isoformat())
    out = bf.reserved_rooms(db, ORG, prop["id"])
    by = {x["id"]: x for x in out["rows"]}
    assert set(by) == {a["id"], b["id"], c["id"]} and out["counts"]["all"] == 3 and out["truncated"] is False
    assert by[a["id"]]["state"] == "unpaid" and by[c["id"]]["state"] == "waiting" and by[c["id"]]["hold_until"]
    assert out["counts"]["unpaid"] == 2 and out["counts"]["waiting"] == 1
    assert [x["id"] for x in out["rows"]] == [a["id"], c["id"], b["id"]]   # nearest arrival first


def test_checked_in_and_finished_rooms_are_not_listed(env):
    a = one(env, d(0), d(2))
    set_row(env, a["id"], status="checked_in")
    b = one(env, d(0), d(1))
    set_row(env, b["id"], status="cancelled")
    assert bf.reserved_rooms(env[0], ORG, env[1]["id"])["rows"] == []


def test_an_overdue_room_says_so(env, monkeypatch):
    a = one(env, d(0), d(2))
    monkeypatch.setattr(rs, "today_for", lambda p: TODAY + timedelta(days=1))
    out = bf.reserved_rooms(env[0], ORG, env[1]["id"])
    assert out["rows"][0]["state"] == "overdue" and out["rows"][0]["days_late"] == 1 and out["counts"]["overdue"] == 1


def test_releasing_needs_a_reason_cancels_future_rooms_and_marks_due_ones_no_show(env):
    db, pid = env[0], env[1]["id"]
    due, future = one(env, d(0), d(2)), one(env, d(3), d(5))
    for bad in (None, "", "ab"):
        with pytest.raises(hosp.HospError) as e:
            bf.release_reserved(db, ORG, USER, pid, [future["id"]], bad)
        assert e.value.field == "reason"
    res = bf.release_reserved(db, ORG, USER, pid, [due["id"], future["id"], future["id"]], "Guests asked to free the rooms")
    assert sorted(res["released"]) == sorted([due["id"], future["id"]]) and res["errors"] == [] and res["rows"] == []
    st = {r["id"]: r for r in db.t["reservations"]}
    assert st[due["id"]]["status"] == "no_show" and st[future["id"]]["status"] == "cancelled"
    assert st[future["id"]]["cancel_reason"] == "Guests asked to free the rooms"
    again = bf.release_reserved(db, ORG, USER, pid, [future["id"]], "Again")
    assert again["released"] == [] and again["errors"][0]["reservation_id"] == future["id"]


def test_another_hotels_room_cannot_be_released(env):
    a = one(env, d(2), d(3))
    other = hosp.create_property(env[0], ORG, {"name": "Second Hotel"})
    res = bf.release_reserved(env[0], ORG, USER, other["id"], [a["id"]], "Not mine")
    assert res["released"] == [] and len(res["errors"]) == 1


def test_routes_and_permissions(client, env):
    c, (db, prop, *_r) = client, env
    base = f"/api/v1/hospitality/properties/{prop['id']}/reserved-rooms"
    a = one(env, d(2), d(3))
    assert c.get(base).json()["data"]["counts"]["all"] == 1
    assert c.post(base + "/release", json={"reservation_ids": [a["id"]]}).status_code == 422
    assert c.post(base + "/release", json={"reservation_ids": [a["id"]], "reason": "Guest cancelled"}).json()["data"]["released"] == [a["id"]]
    c.state["org"] = _payload("viewer")
    assert c.get(base).status_code == 403
    assert c.post(base + "/release", json={"reservation_ids": [a["id"]], "reason": "abc"}).status_code == 403
