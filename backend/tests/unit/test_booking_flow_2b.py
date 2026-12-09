"""BOOKING-FLOW-2b: the Groups list, hold-ended count, release and cancel need a reason, contact checks, reminders, own wording,
change the dates of a whole group, add a room to a group."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import booking_flow_service as bf
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, USER, client, d, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401
from tests.unit.test_booking_flow_2 import add_bank, body, guests_pay, room  # noqa: F401


def end_hold(env, gid):
    for g in env[0].t["booking_groups"]:
        if g["id"] == gid:
            g["hold_until"] = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()


# ------------------------------------------------------------------ contacts
def test_a_contact_that_cannot_work_is_refused_before_anything_is_saved(env):
    db, _, std, *_ = env
    for bad in ("0803", "abc", "a@b", "12345678901234567890"):
        with pytest.raises(hosp.HospError) as e:
            bf.create_booking(db, ORG, USER, body(env, [room(std, guest_contact=bad), room(std)]))
        assert e.value.field == "guest_contact" and "Room 1" in e.value.message
    assert not db.t.get("booking_groups") and not db.t.get("reservations")
    bf.create_booking(db, ORG, USER, body(env, [room(std, guest_contact="+234 805 111 2222"), room(std, guest_contact="ok@hotel.com")]))


# ------------------------------------------------------------------ release / cancel need a reason
def test_release_and_cancel_always_need_a_reason(env):
    out = guests_pay(env)
    gid = out["group"]["id"]
    for reason in (None, "", "  ", "ab"):
        with pytest.raises(hosp.HospError) as e:
            bf.release_unpaid(env[0], ORG, USER, gid, reason)
        assert e.value.field == "reason"
        with pytest.raises(hosp.HospError):
            bf.cancel_group(env[0], ORG, USER, gid, reason)
    assert all(r["status"] != "cancelled" for r in env[0].t["reservations"])
    res = bf.release_unpaid(env[0], ORG, USER, gid, "Guests did not pay in time")
    assert len(res["released"]) == 3
    assert {r["cancel_reason"] for r in env[0].t["reservations"]} == {"Guests did not pay in time"}


def test_cancel_group_cancels_all_and_lists_rooms_that_had_money(env):
    out = guests_pay(env, pay_now_room=0, method="cash")
    gid = out["group"]["id"]
    res = bf.cancel_group(env[0], ORG, USER, gid, "Event called off")
    assert len(res["cancelled"]) == 3 and res["paid_rooms"] == [out["reservations"][0]["id"]]
    assert all(r["status"] == "cancelled" for r in env[0].t["reservations"])


# ------------------------------------------------------------------ the list and the alert
def test_groups_list_and_the_hold_ended_count(env):
    db = env[0]
    out = guests_pay(env)
    gid, pid = out["group"]["id"], env[1]["id"]
    lst = bf.list_groups(db, ORG, pid, "open")
    assert [g["id"] for g in lst["groups"]] == [gid] and lst["groups"][0]["status"] == "holding" and lst["groups"][0]["rooms"] == 3
    assert lst["counts"]["holding"] == 1 and lst["counts"]["ended"] == 0 and bf.holds_ended_count(db, ORG, pid) == 0
    end_hold(env, gid)
    lst = bf.list_groups(db, ORG, pid, "ended")
    assert lst["groups"][0]["status"] == "ended" and lst["counts"]["ended"] == 1 and bf.holds_ended_count(db, ORG, pid) == 1
    assert bf.list_groups(db, ORG, pid, "holding")["groups"] == []
    bf.release_unpaid(db, ORG, USER, gid, "No payment")
    assert bf.holds_ended_count(db, ORG, pid) == 0
    assert bf.list_groups(db, ORG, pid, "open")["groups"] == [] and bf.list_groups(db, ORG, pid, "all")["groups"][0]["status"] == "closed"
    with pytest.raises(hosp.HospError):
        bf.list_groups(db, ORG, pid, "everything")


# ------------------------------------------------------------------ message: reminder and own wording
def test_second_message_is_a_reminder_and_the_hotel_can_use_its_own_wording(env):
    db = env[0]
    add_bank(env)
    out = guests_pay(env)
    gid, rid = out["group"]["id"], out["reservations"][1]["id"]
    first = bf.payment_requests(db, ORG, gid)["rooms"][1]["message"]
    assert "reminder" not in first.lower() and "GTB" in first
    bf.mark_sent(db, ORG, USER, rid, "whatsapp")
    assert "this is a reminder" in bf.payment_requests(db, ORG, gid)["rooms"][1]["message"]
    for s in db.t.get("hospitality_settings", []):
        s["payment_message_template"] = "Dear {first_name}, pay {amount} for {room} ({dates}). {pay_to} {deadline} {nonsense}"
    msg = bf.payment_requests(db, ORG, gid)["rooms"][1]["message"]
    assert msg.startswith("Dear Tunde, pay ₦20,000 for Standard") and "Pay to GTB" in msg and "Please pay by" in msg and "{nonsense}" in msg


# ------------------------------------------------------------------ whole-group actions
def test_changing_the_dates_moves_every_room_or_none(env):
    db = env[0]
    out = guests_pay(env)
    gid = out["group"]["id"]
    res = bf.change_group_dates(db, ORG, USER, gid, d(5), d(7))
    assert {(r["check_in"], r["check_out"]) for r in res["reservations"]} == {(d(5), d(7))}
    with pytest.raises(hosp.HospError):
        bf.change_group_dates(db, ORG, USER, gid, d(7), d(7))               # no nights
    assert {(r["check_in"], r["check_out"]) for r in db.t["reservations"]} == {(d(5), d(7))}


def test_a_blocked_room_puts_the_others_back(env):
    db, prop, std, *_ = env
    out = guests_pay(env)
    gid = out["group"]["id"]
    units = [r["unit_id"] for r in out["reservations"]]
    other = bf.create_booking(db, ORG, USER, body(env, [room(std, unit_id=None)], check_in=d(5), check_out=d(7)))   # takes one standard room on the new dates
    taken = other["reservations"][0]["unit_id"]
    clash = taken in units
    if not clash:                                                          # make the clash certain: put it on one of the group's rooms
        for r in db.t["reservations"]:
            if r["id"] == other["reservations"][0]["id"]:
                r["unit_id"] = units[0]
    before = {r["id"]: (r["check_in"], r["check_out"]) for r in db.t["reservations"] if r.get("group_id") == gid}
    with pytest.raises(hosp.HospError) as e:
        bf.change_group_dates(db, ORG, USER, gid, d(5), d(7))
    assert e.value.message.startswith("Room ")
    assert {r["id"]: (r["check_in"], r["check_out"]) for r in db.t["reservations"] if r.get("group_id") == gid} == before


def test_add_a_room_to_a_group(env):
    db, _, std, suite, _u = env
    out = guests_pay(env)
    gid = out["group"]["id"]
    res = bf.add_room(db, ORG, USER, gid, {"unit_type_id": std["id"], "guest_name": "Ngozi", "guest_contact": "0807 222 3333"})
    assert len(res["reservations"]) == 4 and res["added"]
    new = next(r for r in res["reservations"] if r["id"] == res["added"])
    assert new["guest_name"] == "Ngozi" and new["check_in"] == d(1) and new["group_id"] == gid
    with pytest.raises(hosp.HospError) as e:
        bf.add_room(db, ORG, USER, gid, {"unit_type_id": std["id"], "guest_contact": "12"})
    assert e.value.field == "guest_contact"
    bf.release_unpaid(db, ORG, USER, gid, "Nobody paid")
    with pytest.raises(hosp.HospError):
        bf.add_room(db, ORG, USER, gid, {"unit_type_id": std["id"]})


# ------------------------------------------------------------------ routes and permissions
def test_routes(client, env):
    c, (db, prop, std, *_r) = client, env
    base = "/api/v1/hospitality"
    payload = {"check_in": d(1), "check_out": d(3), "guest_name": "Chioma", "guest_phone": "0803 000 0000",
               "rooms": [{"unit_type_id": std["id"], "adults": 1}, {"unit_type_id": std["id"], "adults": 1}], "payment": {"kind": "guests", "hold_hours": 24}}
    res = c.post(f"{base}/properties/{prop['id']}/bookings", json=payload)
    assert res.status_code == 200, res.text
    gid = res.json()["data"]["group"]["id"]
    assert c.get(f"{base}/properties/{prop['id']}/booking-groups").json()["data"]["groups"][0]["id"] == gid
    assert c.get(f"{base}/properties/{prop['id']}/booking-groups?view=zzz").status_code == 422 or c.get(f"{base}/properties/{prop['id']}/booking-groups?view=zzz").status_code == 400
    assert c.post(f"{base}/booking-groups/{gid}/cancel", json={}).status_code == 422
    assert c.post(f"{base}/booking-groups/{gid}/dates", json={"check_in": d(4)}).status_code == 422
    assert c.post(f"{base}/booking-groups/{gid}/dates", json={"check_in": d(4), "check_out": d(6)}).status_code == 200
    assert c.post(f"{base}/booking-groups/{gid}/rooms", json={"unit_type_id": std["id"], "bogus": 1}).status_code == 422
    assert c.post(f"{base}/booking-groups/{gid}/rooms", json={"unit_type_id": std["id"], "guest_name": "Kate"}).status_code == 200
    assert c.post(f"{base}/booking-groups/{gid}/cancel", json={"reason": "Changed plans"}).status_code == 200
    c.state["org"] = _payload("viewer")
    assert c.get(f"{base}/properties/{prop['id']}/booking-groups").status_code == 403
    for path, js in ((f"/booking-groups/{gid}/cancel", {"reason": "abc"}), (f"/booking-groups/{gid}/dates", {"check_in": d(4), "check_out": d(6)}),
                     (f"/booking-groups/{gid}/rooms", {"unit_type_id": std["id"]})):
        assert c.post(f"{base}{path}", json=js).status_code == 403


def test_the_pending_counts_include_ended_holds_for_front_desk_only(env):
    from app.services import hospitality_activity_service as act
    db, pid = env[0], env[1]["id"]
    out = guests_pay(env)
    end_hold(env, out["group"]["id"])
    assert act._compute(db, ORG, pid, False, False, True, False)["group_holds_ended"] == 1
    assert act._compute(db, ORG, pid, False, False, False, False)["group_holds_ended"] == 0
