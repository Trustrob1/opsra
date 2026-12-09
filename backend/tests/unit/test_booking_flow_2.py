"""BOOKING-FLOW-2: each guest pays their own room, held until a deadline; payment details, extend the hold, release unpaid rooms."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import booking_flow_service as bf
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, client, d, env, fixed_today, _payload,
)
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401


def room(ut, **kw):
    return {"unit_type_id": ut["id"], "adults": 1, **kw}


def body(env, rooms, **kw):
    prop = env[1]
    return {"property_id": prop["id"], "check_in": d(1), "check_out": d(3), "guest_name": "Chioma Eze", "guest_phone": "0803 000 0000",
            "company": "Acme Ltd", "rooms": rooms, **kw}


def add_bank(env):
    db, prop = env[0], env[1]
    db.t.setdefault("payment_accounts", []).append({"id": "a1", "org_id": ORG, "property_id": prop["id"], "kind": "bank", "label": "GTB 6789",
                                                    "bank_name": "GTB", "account_name": "Palm Hotel Ltd", "account_number": "0123456789", "active": True})


def guests_pay(env, **pay):
    db, _, std, suite, _u = env
    rooms = [room(std, guest_contact="0803 000 0000"), room(std, guest_name="Tunde Bello", guest_contact="0805 111 2222"), room(suite, guest_contact="a@b.com")]
    return bf.create_booking(db, ORG, USER, body(env, rooms, payment={"kind": "guests", "hold_hours": 24, "send_via": "whatsapp", **pay}))


# ------------------------------------------------------------------ saving the hold
def test_guests_pay_saves_a_group_with_a_hold_and_takes_no_money(env):
    out = guests_pay(env)
    g = out["group"]
    assert g["payment_mode"] == "guests" and g["send_via"] == "whatsapp"
    left = datetime.fromisoformat(g["hold_until"]) - datetime.now(timezone.utc)
    assert timedelta(hours=23) < left <= timedelta(hours=24)
    assert out["payment"]["status"] == "hold" and out["payment"]["error"] is None
    assert out["totals"]["paid_kobo"] == 0 and out["totals"]["balance_kobo"] == 2_000_000 * 2 + 6_000_000


def test_each_room_keeps_its_own_contact_and_falls_back_to_the_booker(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std, guest_contact="0805 111 2222"), room(std), room(std, guest_contact="x@y.com")]))
    by_phone = {r["guest_phone"] for r in out["reservations"]}
    assert "0805 111 2222" in by_phone and "0803 000 0000" in by_phone
    assert any(r["guest_email"] == "x@y.com" for r in out["reservations"])


def test_the_booker_can_pay_for_their_own_room_now(env):
    out = guests_pay(env, pay_now_room=0, method="cash")
    assert out["payment"]["paid_room"] == out["reservations"][0]["id"] and out["payment"]["amount_kobo"] == 2_000_000
    assert out["totals"]["paid_kobo"] == 2_000_000 and out["totals"]["balance_kobo"] == 2_000_000 + 6_000_000


def test_booker_payment_problem_never_takes_the_booking_back(env):
    out = guests_pay(env, pay_now_room=0)                       # no method
    assert out["payment"]["status"] == "hold" and out["payment"]["error"]["field"] == "method"
    assert len(out["reservations"]) == 3


def test_guests_pay_rules(env):
    db, _, std, *_ = env
    with pytest.raises(hosp.HospError) as e:                                                          # needs two rooms or more
        bf.create_booking(db, ORG, USER, body(env, [room(std)], payment={"kind": "guests"}))
    assert e.value.field == "payment"
    for bad in ({"hold_hours": 0}, {"hold_until": "not a time"}, {"hold_until": (datetime.now(timezone.utc) + timedelta(days=45)).isoformat()},
                {"hold_until": (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()}):
        with pytest.raises(hosp.HospError):
            bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)], payment={"kind": "guests", **bad}))
    assert db.t.get("reservations", []) == [] and db.t.get("booking_groups", []) == []              # nothing left behind


def test_an_exact_hold_time_is_accepted(env):
    until = (datetime.now(timezone.utc) + timedelta(hours=5)).isoformat()
    out = guests_pay(env, hold_hours=None, hold_until=until)
    assert datetime.fromisoformat(out["group"]["hold_until"]) == datetime.fromisoformat(until)


# ------------------------------------------------------------------ what each guest is sent
def test_payment_requests_show_each_room_with_its_amount_and_message(env):
    add_bank(env)
    out = guests_pay(env, pay_now_room=0, method="cash")
    pr = bf.payment_requests(env[0], ORG, out["group"]["id"])
    assert [r["state"] for r in pr["rooms"]] == ["paid", "unpaid", "unpaid"]
    assert pr["hold"]["expired"] is False and pr["totals"]["rooms_paid"] == 1 and pr["totals"]["owed_kobo"] == 2_000_000 + 6_000_000
    tunde = pr["rooms"][1]
    assert tunde["owed_kobo"] == 2_000_000 and tunde["message"] is None or "Tunde" in tunde["message"]
    assert "Hello Tunde" in tunde["message"] and "₦20,000" in tunde["message"] and "0123456789" in tunde["message"] and "GTB" in tunde["message"]
    assert "Please pay by" in tunde["message"] and "Palm Hotel" in tunde["message"]
    assert pr["rooms"][0]["message"] is None                                                         # paid: nothing to send
    assert pr["account"]["account_number"] == "0123456789"


def test_message_without_a_bank_account_says_pay_at_the_desk(env):
    pr = bf.payment_requests(env[0], ORG, guests_pay(env)["group"]["id"])
    assert "Pay at the front desk" in pr["rooms"][0]["message"]


def test_marking_details_sent_records_when_and_how(env):
    out = guests_pay(env)
    rid = out["reservations"][1]["id"]
    res = bf.mark_sent(env[0], ORG, USER, rid, "sms")
    assert res["payment_details_via"] == "sms"
    row = next(r for r in bf.payment_requests(env[0], ORG, out["group"]["id"])["rooms"] if r["reservation_id"] == rid)
    assert row["sent_via"] == "sms" and row["sent_at"]
    with pytest.raises(hosp.HospError):
        bf.mark_sent(env[0], ORG, USER, rid, "pigeon")


# ------------------------------------------------------------------ extending and releasing
def test_extending_adds_time_to_the_later_of_now_and_the_deadline(env):
    db = env[0]
    gid = guests_pay(env)["group"]["id"]
    before = datetime.fromisoformat(bf._group(db, ORG, gid)["hold_until"])
    after = bf.extend_hold(db, ORG, USER, gid, {"hours": 24})["hold"]["until"]
    assert datetime.fromisoformat(after) - before == timedelta(hours=24)
    db.t["booking_groups"][0]["hold_until"] = (datetime.now(timezone.utc) - timedelta(hours=5)).isoformat()    # the deadline has passed
    assert bf.payment_requests(db, ORG, gid)["hold"]["expired"] is True
    fresh = bf.extend_hold(db, ORG, USER, gid, {"hours": 24})["hold"]
    assert fresh["expired"] is False and timedelta(hours=23) < datetime.fromisoformat(fresh["until"]) - datetime.now(timezone.utc) <= timedelta(hours=24)


def test_a_booking_with_one_payer_has_no_hold_to_extend(env):
    db, _, std, *_ = env
    gid = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)]))["group"]["id"]
    with pytest.raises(hosp.HospError) as e:
        bf.extend_hold(db, ORG, USER, gid, {"hours": 24})
    assert e.value.status == 409
    with pytest.raises(hosp.HospError):
        bf.extend_hold(db, ORG, USER, guests_pay(env)["group"]["id"], {"hours": 0})


def test_release_cancels_only_rooms_with_nothing_paid(env):
    db = env[0]
    out = guests_pay(env, pay_now_room=0, method="cash")
    gid = out["group"]["id"]
    # a part payment on room 2 also keeps it
    bf.pay_reservations(db, ORG, USER, [out["reservations"][1]], 500_000, "cash")
    res = bf.release_unpaid(db, ORG, USER, gid, "Not paid")
    assert res["released"] == [out["reservations"][2]["id"]] and len(res["kept"]) == 2 and res["errors"] == []
    states = {r["reservation_id"]: r["state"] for r in res["rooms"]}
    assert states[out["reservations"][2]["id"]] == "released" and states[out["reservations"][0]["id"]] == "paid"
    assert states[out["reservations"][1]["id"]] == "part"
    again = bf.release_unpaid(db, ORG, USER, gid, "Not paid")
    assert again["released"] == []


# ------------------------------------------------------------------ over HTTP
def test_hold_routes_over_http_and_permissions(client):
    env = client.env
    pid, std = env[1]["id"], env[2]
    payload = {"check_in": d(1), "check_out": d(3), "guest_name": "Ada", "company": "Acme",
               "rooms": [{"unit_type_id": std["id"], "guest_contact": "0803 111 1111"}, {"unit_type_id": std["id"], "guest_contact": "b@c.com"}],
               "payment": {"kind": "guests", "hold_hours": 24, "send_via": "email"}}
    url = f"/api/v1/hospitality/properties/{pid}/bookings"
    client.state["org"] = _payload("viewer")
    assert client.post(url, json=payload).status_code == 403
    client.state["org"] = _payload("front_desk", {"front_desk": True})
    res = client.post(url, json=payload)
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    gid, rid = data["group"]["id"], data["reservations"][0]["id"]
    assert data["payment"]["status"] == "hold"
    assert client.post(url, json={**payload, "payment": {"kind": "guests", "send_via": "pigeon"}}).status_code == 422
    assert client.post(url, json={**payload, "payment": {"kind": "guests", "bogus": 1}}).status_code == 422
    got = client.get(f"/api/v1/hospitality/booking-groups/{gid}/payment-requests")
    assert got.status_code == 200 and len(got.json()["data"]["rooms"]) == 2
    assert client.get(f"/api/v1/hospitality/booking-groups/{gid}").json()["data"]["hold"]["mode"] == "guests"
    assert client.post(f"/api/v1/hospitality/reservations/{rid}/payment-details-sent", json={"via": "email"}).status_code == 200
    assert client.post(f"/api/v1/hospitality/reservations/{rid}/payment-details-sent", json={"via": "fax"}).status_code == 422
    assert client.post(f"/api/v1/hospitality/booking-groups/{gid}/hold", json={"hours": 12}).status_code == 200
    assert client.post(f"/api/v1/hospitality/booking-groups/{gid}/release-unpaid", json={}).status_code == 422      # a reason is always needed
    rel = client.post(f"/api/v1/hospitality/booking-groups/{gid}/release-unpaid", json={"reason": "Not paid"})
    assert rel.status_code == 200 and len(rel.json()["data"]["released"]) == 2
    client.state["org"] = _payload("viewer")
    for path, js in ((f"/booking-groups/{gid}/hold", {}), (f"/booking-groups/{gid}/release-unpaid", {"reason": "abc"})):
        assert client.post(f"/api/v1/hospitality{path}", json=js).status_code == 403
    assert client.get(f"/api/v1/hospitality/booking-groups/{gid}/payment-requests").status_code == 403
