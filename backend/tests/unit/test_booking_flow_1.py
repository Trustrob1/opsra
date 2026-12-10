"""BOOKING-FLOW-1: several rooms in one booking, one payment for all rooms, staff discount limit and manager approval."""
import pytest

from app.services import booking_flow_service as bf
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, OTHER_ORG, USER, DB, client, d, env, fixed_today, _payload,
)
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401

MANAGER = "00000000-0000-0000-0000-0000000000d4"


def room(ut, **kw):
    return {"unit_type_id": ut["id"], "adults": 1, **kw}


def body(env, rooms, **kw):
    db, prop, std, *_ = env
    return {"property_id": prop["id"], "check_in": d(1), "check_out": d(3), "guest_name": "Acme Ltd rep", "rooms": rooms, **kw}


def set_limit(env, pct):
    db, prop = env[0], env[1]
    hosp.update_settings(db, ORG, prop["id"], {"staff_discount_limit_pct": pct})


# ------------------------------------------------------------------ splitting
def test_split_amount_adds_up_exactly():
    assert sum(bf.split_amount(100, [1, 1, 1])) == 100
    assert bf.split_amount(100, [1, 1, 1]) == [34, 33, 33]
    assert bf.split_amount(0, [5, 5]) == [0, 0]
    assert bf.split_amount(7, [3_000_000, 1_000_000]) == [6, 1]
    assert bf.split_amount(10, [0, 0]) == [0, 0]


# ------------------------------------------------------------------ one booking, several rooms
def test_one_room_booking_has_no_group(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std)]))
    assert out["group"] is None and len(out["reservations"]) == 1
    assert out["payment"]["status"] == "later" and out["discount"]["status"] == "none"


def test_several_rooms_are_linked_in_a_group_each_with_its_own_guest(env):
    db, _, std, suite, _u = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std, guest_name="Chidi"), room(std, adults=2), room(suite, children=1)],
                                                company="Acme Ltd"))
    assert out["group"]["name"] == "Acme Ltd" and len(out["reservations"]) == 3
    assert {r["group_id"] for r in out["reservations"]} == {out["group"]["id"]}
    assert sorted(r["guest_name"] for r in out["reservations"]) == ["Acme Ltd rep", "Acme Ltd rep", "Chidi"]
    assert len({r["unit_id"] for r in out["reservations"]}) == 3                      # three different rooms
    assert out["totals"]["charges_kobo"] == 2_000_000 * 2 + 6_000_000


def test_group_name_falls_back_to_the_lead_guest(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)]))
    assert out["group"]["name"] == "Acme Ltd rep"


def test_when_one_room_is_unavailable_nothing_is_left_behind(env):
    db, prop, std, suite, _u = env
    with pytest.raises(hosp.HospError) as e:
        bf.create_booking(db, ORG, USER, body(env, [room(std), room(suite), room(suite)]))      # only one Suite exists
    assert "Room 3" in e.value.message
    assert db.t.get("reservations", []) == [] and db.t.get("booking_groups", []) == []
    assert db.t.get("reservation_events", []) == []


def test_rule_checks_on_rooms(env):
    db, _, std, *_ = env
    with pytest.raises(hosp.HospError):
        bf.create_booking(db, ORG, USER, body(env, []))
    with pytest.raises(hosp.HospError):
        bf.create_booking(db, ORG, USER, body(env, [room(std)] * 11))
    with pytest.raises(hosp.HospError):
        bf.create_booking(db, ORG, USER, body(env, [room(std)], guest_name="  "))


def test_a_room_must_sleep_everyone_and_the_message_names_the_room(env):
    db, _, std, *_ = env
    with pytest.raises(hosp.HospError) as e:
        bf.create_booking(db, ORG, USER, body(env, [room(std), room(std, adults=3)]))
    assert e.value.message.startswith("Room 2:")
    assert db.t.get("reservations", []) == []


# ------------------------------------------------------------------ payment
def test_deposit_is_taken_for_all_rooms_and_shared_by_what_each_owes(env):
    db, prop, std, suite, _u = env
    hosp.update_settings(db, ORG, prop["id"], {"deposit_required": True, "deposit_type": "percent", "deposit_value": 50})
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(suite)], payment={"kind": "deposit", "method": "cash"}))
    assert out["payment"]["status"] == "paid" and out["payment"]["amount_kobo"] == 4_000_000      # 50% of N20k + N60k
    assert out["totals"]["paid_kobo"] == 4_000_000 and out["totals"]["balance_kobo"] == 4_000_000
    paid = sorted(r["amount"] for r in db.t["receipts"])
    assert paid == [10000.0, 30000.0]                                                                 # in proportion to room price


def test_full_payment_clears_every_room(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)], payment={"kind": "full", "method": "cash"}))
    assert out["totals"]["balance_kobo"] == 0 and out["payment"]["amount_kobo"] == 4_000_000


def test_group_can_pay_more_than_all_rooms_and_the_extra_sits_on_the_bookers_room(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std, guest_name="Someone Else"), room(std)], payment={"kind": "other", "amount_kobo": 5_000_000, "method": "cash"}))
    pay = out["payment"]
    assert pay["status"] == "paid" and pay["amount_kobo"] == 5_000_000 and pay["advance_kobo"] == 1_000_000 and pay["rooms"] == 2
    assert out["totals"]["paid_kobo"] == 5_000_000 and out["totals"]["balance_kobo"] == 0
    booker = next(r for r in out["reservations"] if r["guest_name"] != "Someone Else")
    assert pay["advance_reservation_id"] == booker["id"]
    assert db.t["receipts"][-1]["description"].startswith("Advance")


def test_other_amount_and_pay_later(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)], payment={"kind": "other", "amount_kobo": 1_000_001, "method": "cash"}))
    assert out["totals"]["paid_kobo"] == 1_000_001                                                    # to the kobo
    later = bf.create_booking(db, ORG, USER, body(env, [room(std)], payment={"kind": "later"}))
    assert later["payment"]["status"] == "later" and later["totals"]["paid_kobo"] == 0


def test_no_deposit_due_says_so_and_keeps_the_booking(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std)], payment={"kind": "deposit", "method": "cash"}))
    assert out["payment"]["status"] == "none" and "No deposit" in out["payment"]["message"] and len(out["reservations"]) == 1


def test_a_payment_that_fails_never_takes_the_booking_back(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std)], payment={"kind": "full"}))              # no method
    assert out["payment"]["status"] == "failed" and out["payment"]["error"]["field"] == "method"
    assert len(db.t["reservations"]) == 1


def test_one_room_can_take_more_than_its_price_as_an_advance(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std)], payment={"kind": "other", "amount_kobo": 5_000_000, "method": "cash"}))
    assert out["payment"]["status"] == "paid" and out["totals"]["paid_kobo"] == 5_000_000
    assert out["totals"]["balance_kobo"] == 0 and db.t["receipts"][-1]["description"].startswith("Advance")
    assert "advance_taken" in [e["kind"] for e in db.t["reservation_events"]]
    part = bf.create_booking(db, ORG, USER, body(env, [room(std)], payment={"kind": "other", "amount_kobo": 500_000, "method": "cash"}))
    assert not db.t["receipts"][-1]["description"].startswith("Advance") and part["totals"]["balance_kobo"] > 0


def test_pay_the_group_later_in_one_go(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std), room(std)]))
    gid = out["group"]["id"]
    res = bf.pay_group(db, ORG, USER, gid, 3_000_001, "cash")
    assert res["amount_kobo"] == 3_000_001 and res["rooms"] == 3
    assert res["group"]["totals"]["paid_kobo"] == 3_000_001 and res["group"]["totals"]["balance_kobo"] == 6_000_000 - 3_000_001
    with pytest.raises(hosp.HospError):
        bf.pay_group(db, ORG, USER, gid, 9_000_000, "cash")                                              # more than owed
    with pytest.raises(hosp.HospError):
        bf.pay_group(db, ORG, USER, gid, 100, "paystack")


def test_a_group_payment_only_goes_to_rooms_that_still_owe(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)]))
    first = out["reservations"][0]
    folio.record_payment(db, ORG, USER, first["id"], 2_000_000, "cash")                                   # room 1 already settled
    res = bf.pay_group(db, ORG, USER, out["group"]["id"], 500_000, "cash")
    assert res["rooms"] == 1 and res["receipts"][0]["reservation_id"] != first["id"]


def test_group_view_shows_each_room_bill_and_totals(env):
    db, _, std, suite, _u = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(suite)], payment={"kind": "other", "amount_kobo": 800_000, "method": "cash"}))
    g = bf.get_group(db, ORG, out["group"]["id"])
    assert len(g["reservations"]) == 2 and g["totals"] == {"charges_kobo": 8_000_000, "paid_kobo": 800_000, "balance_kobo": 7_200_000,
                                                            "deposit_outstanding_kobo": 0}
    assert all(r["folio"] for r in g["reservations"]) and g["reservations"][0]["unit_number"]
    with pytest.raises(hosp.HospError):
        bf.get_group(db, OTHER_ORG, out["group"]["id"])                                                  # another business cannot see it


# ------------------------------------------------------------------ discounts
def test_default_limit_is_zero_so_front_desk_cannot_discount(env):
    db, _, std, *_ = env
    r = bf.create_booking(db, ORG, USER, body(env, [room(std)]))["reservations"][0]
    with pytest.raises(hosp.HospError) as e:
        folio.add_entry(db, ORG, USER, r["id"], "discount", "Regular", 1000, enforce_limit=True, is_manager=False)
    assert e.value.code == "NEEDS_APPROVAL" and "Only a manager" in e.value.message
    folio.add_entry(db, ORG, USER, r["id"], "discount", "Regular", 1000, enforce_limit=True, is_manager=True)        # a manager may


def test_front_desk_can_discount_up_to_the_managers_percentage_in_total(env):
    db, _, std, *_ = env
    set_limit(env, 10)
    r = bf.create_booking(db, ORG, USER, body(env, [room(std)]))["reservations"][0]                              # room N20,000 -> N2,000 allowed
    folio.add_entry(db, ORG, USER, r["id"], "discount", "Regular", 150_000, enforce_limit=True, is_manager=False)
    with pytest.raises(hosp.HospError) as e:
        folio.add_entry(db, ORG, USER, r["id"], "discount", "More", 60_000, enforce_limit=True, is_manager=False)    # 2,100 > 2,000 together
    assert e.value.code == "NEEDS_APPROVAL" and "10%" in e.value.message
    folio.add_entry(db, ORG, USER, r["id"], "discount", "Exactly the rest", 50_000, enforce_limit=True, is_manager=False)


def test_the_limit_is_checked_in_the_route_not_only_in_the_service(client):
    env = client.env
    set_limit(env, 5)
    client.state["org"] = _payload("front_desk", {"front_desk": True})
    pid = env[1]["id"]
    made = client.post(f"/api/v1/hospitality/properties/{pid}/bookings", json={
        "check_in": d(1), "check_out": d(3), "guest_name": "Ada", "rooms": [{"unit_type_id": env[2]["id"]}]}).json()["data"]
    rid = made["reservations"][0]["id"]
    ok = client.post(f"/api/v1/hospitality/reservations/{rid}/charges", json={"kind": "discount", "description": "Regular", "amount_kobo": 100_000})
    assert ok.status_code == 200
    bad = client.post(f"/api/v1/hospitality/reservations/{rid}/charges", json={"kind": "discount", "description": "Big", "amount_kobo": 100_000})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "NEEDS_APPROVAL"
    client.state["org"] = _payload("owner")
    assert client.post(f"/api/v1/hospitality/reservations/{rid}/charges", json={"kind": "discount", "description": "Boss", "amount_kobo": 300_000}).status_code == 200


def test_discount_inside_the_limit_in_the_new_booking_goes_straight_on_the_bill(env):
    db, _, std, *_ = env
    set_limit(env, 10)
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)], discount={"percent": 5, "reason": "Corporate rate"}))
    assert out["discount"] == {"status": "applied", "amount_kobo": 200_000}
    assert out["totals"]["charges_kobo"] == 4_000_000 - 200_000
    assert [r["amount_kobo"] for r in db.t["folio_entries"]] == [100_000, 100_000]                     # shared across the rooms


def test_discount_above_the_limit_waits_for_a_manager_and_the_booking_is_saved(env):
    db, _, std, *_ = env
    set_limit(env, 5)
    out = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)], discount={"percent": 15, "reason": "Big client"}))
    assert out["discount"]["status"] == "requested" and out["discount"]["limit_pct"] == 5
    assert out["totals"]["charges_kobo"] == 4_000_000 and db.t.get("folio_entries", []) == []             # nothing on the bill yet
    req = db.t["discount_requests"][0]
    assert req["status"] == "pending" and req["amount_kobo"] == 600_000 and req["group_id"] == out["group"]["id"] and req["reservation_id"] is None


def test_a_manager_booking_a_big_discount_needs_no_approval(env):
    db, _, std, *_ = env
    out = bf.create_booking(db, ORG, USER, body(env, [room(std)], discount={"percent": 30, "reason": "Owner's friend"}), is_manager=True)
    assert out["discount"]["status"] == "applied" and out["totals"]["charges_kobo"] == 1_400_000


def test_discount_input_rules_never_take_the_booking_back(env):
    db, _, std, *_ = env
    for i, dsc in enumerate(({"reason": "x"}, {"percent": 10, "reason": ""}, {"percent": 150, "reason": "Too much"},
                             {"amount_kobo": 99_000_000, "reason": "Huge"}, {"percent": 0, "reason": "Zero"})):
        out = bf.create_booking(db, ORG, USER, body(env, [room(std)], discount=dsc, check_in=d(10 + 3 * i), check_out=d(12 + 3 * i)), is_manager=True)
        assert out["discount"]["status"] == "failed" and len(out["reservations"]) == 1


def test_manager_approves_and_the_discount_lands_on_the_bill_with_who_and_why(env):
    db, _, std, *_ = env
    set_limit(env, 5)
    made = bf.create_booking(db, ORG, USER, body(env, [room(std), room(std)], discount={"percent": 15, "reason": "Big client"}))
    req = db.t["discount_requests"][0]
    pending = bf.list_requests(db, ORG, env[1]["id"])
    assert len(pending) == 1 and pending[0]["rooms"] == 2 and pending[0]["room_total_kobo"] == 4_000_000 and pending[0]["limit_pct"] == 5
    done = bf.decide(db, ORG, MANAGER, req["id"], True, None)
    assert done["status"] == "approved" and done["decided_by"] == MANAGER
    entries = db.t["folio_entries"]
    assert len(entries) == 2 and sum(e["amount_kobo"] for e in entries) == 600_000 and all("Big client" in e["description"] for e in entries)
    assert all(e["created_by"] == MANAGER for e in entries)
    assert bf.get_group(db, ORG, made["group"]["id"])["totals"]["charges_kobo"] == 3_400_000
    kinds = [e["kind"] for e in db.t["reservation_events"]]
    assert kinds.count("discount_approved") == 2
    with pytest.raises(hosp.HospError):
        bf.decide(db, ORG, MANAGER, req["id"], True, None)                                                 # cannot be answered twice
    assert bf.list_requests(db, ORG, env[1]["id"]) == []


def test_manager_declines_and_nothing_goes_on_the_bill(env):
    db, _, std, *_ = env
    made = bf.create_booking(db, ORG, USER, body(env, [room(std)]))
    r = made["reservations"][0]
    req = bf.request_discount(db, ORG, USER, {"percent": 20, "reason": "Asked nicely"}, reservation_id=r["id"])
    done = bf.decide(db, ORG, MANAGER, req["id"], False, "Not this week")
    assert done["status"] == "declined" and done["decision_note"] == "Not this week" and db.t.get("folio_entries", []) == []
    assert [x["status"] for x in bf.requests_for(db, ORG, r["id"])] == ["declined"]


def test_asking_from_the_bill_and_the_rules(env):
    db, _, std, *_ = env
    r = bf.create_booking(db, ORG, USER, body(env, [room(std)]))["reservations"][0]
    req = bf.request_discount(db, ORG, USER, {"amount_kobo": 300_000, "reason": "Loyal guest"}, reservation_id=r["id"])
    assert req["status"] == "pending" and req["amount_kobo"] == 300_000 and req["percent"] == 15.0
    with pytest.raises(hosp.HospError) as e:
        bf.request_discount(db, ORG, USER, {"amount_kobo": 100_000, "reason": "Again"}, reservation_id=r["id"])      # one open request at a time
    assert e.value.code == "ALREADY_ASKED"
    r2 = bf.create_booking(db, ORG, USER, body(env, [room(std)]))["reservations"][0]
    for bad in ({"amount_kobo": 100, "reason": ""}, {"reason": "No amount"}, {"amount_kobo": 5_000_000, "reason": "More than room"}):
        with pytest.raises(hosp.HospError):
            bf.request_discount(db, ORG, USER, bad, reservation_id=r2["id"])


def test_approval_fails_cleanly_when_the_booking_has_been_cancelled(env):
    db, _, std, *_ = env
    r = bf.create_booking(db, ORG, USER, body(env, [room(std)]))["reservations"][0]
    req = bf.request_discount(db, ORG, USER, {"percent": 20, "reason": "x y z"}, reservation_id=r["id"])
    rs.cancel(db, ORG, USER, r["id"], {"reason": "changed mind"}) if hasattr(rs, "cancel") else None
    if not hasattr(rs, "cancel"):
        pytest.skip("cancel not available under this name")
    with pytest.raises(hosp.HospError):
        bf.decide(db, ORG, MANAGER, req["id"], True, None)
    assert db.t["discount_requests"][0]["status"] == "pending"                                             # still waiting; nothing half-done


def test_another_business_cannot_answer_a_request(env):
    db, _, std, *_ = env
    r = bf.create_booking(db, ORG, USER, body(env, [room(std)]))["reservations"][0]
    req = bf.request_discount(db, ORG, USER, {"percent": 20, "reason": "abc"}, reservation_id=r["id"])
    with pytest.raises(hosp.HospError):
        bf.decide(db, OTHER_ORG, MANAGER, req["id"], True, None)


def test_settings_limit_is_validated(env):
    db, prop = env[0], env[1]
    assert hosp.update_settings(db, ORG, prop["id"], {"staff_discount_limit_pct": 7.5})["staff_discount_limit_pct"] == 7.5
    assert hosp.get_settings(db, ORG, prop["id"])["staff_discount_limit_pct"] == 7.5
    for bad in (-1, 101, "abc"):
        with pytest.raises(hosp.HospError):
            hosp.update_settings(db, ORG, prop["id"], {"staff_discount_limit_pct": bad})


# ------------------------------------------------------------------ over HTTP
def test_booking_over_http_and_permissions(client):
    env = client.env
    pid, std = env[1]["id"], env[2]
    url = f"/api/v1/hospitality/properties/{pid}/bookings"
    payload = {"check_in": d(1), "check_out": d(3), "guest_name": "Ada", "company": "Acme",
               "rooms": [{"unit_type_id": std["id"]}, {"unit_type_id": std["id"], "guest_name": "Bola", "adults": 2}],
               "payment": {"kind": "full", "method": "cash"}}
    client.state["org"] = _payload("viewer")
    assert client.post(url, json=payload).status_code == 403
    client.state["org"] = _payload("front_desk", {"front_desk": True})
    res = client.post(url, json=payload)
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["group"]["name"] == "Acme" and len(data["reservations"]) == 2 and data["totals"]["balance_kobo"] == 0
    gid = data["group"]["id"]
    assert client.get(f"/api/v1/hospitality/booking-groups/{gid}").status_code == 200
    assert client.post(url, json={**payload, "org_id": ORG}).status_code == 422                              # org_id cannot ride in the body
    assert client.post(url, json={**payload, "rooms": []}).status_code == 422
    # only managers see and answer requests
    assert client.get(f"/api/v1/hospitality/properties/{pid}/discount-requests").status_code == 403
    rid = data["reservations"][0]["id"]
    asked = client.post(f"/api/v1/hospitality/reservations/{rid}/discount-requests", json={"percent": 10, "reason": "Regular guest"})
    assert asked.status_code == 200
    qid = asked.json()["data"]["id"]
    assert client.post(f"/api/v1/hospitality/discount-requests/{qid}/decide", json={"approve": True}).status_code == 403
    client.state["org"] = _payload("owner")
    listed = client.get(f"/api/v1/hospitality/properties/{pid}/discount-requests").json()["data"]
    assert [x["id"] for x in listed] == [qid]
    ok = client.post(f"/api/v1/hospitality/discount-requests/{qid}/decide", json={"approve": True})
    assert ok.status_code == 200 and ok.json()["data"]["status"] == "approved"
    paid = client.post(f"/api/v1/hospitality/booking-groups/{gid}/payments", json={"amount_kobo": 100, "method": "cash"})
    assert paid.status_code in (200, 422)


def test_pending_counts_include_waiting_discounts(env):
    db, prop, std, *_ = env
    from app.services import hospitality_activity_service as act
    act._CACHE.clear()
    r = bf.create_booking(db, ORG, USER, body(env, [room(std)]))["reservations"][0]
    bf.request_discount(db, ORG, USER, {"percent": 10, "reason": "abc"}, reservation_id=r["id"])
    out = act.pending(db, ORG, prop["id"], orders_on=False, kitchen_on=False, desk_on=False, hk_on=False)
    assert out["discount_approvals"] == 1


def test_booking_options_tell_each_user_their_discount_limit(client):
    env = client.env
    set_limit(env, 8)
    pid = env[1]["id"]
    client.state["org"] = _payload("front_desk", {"front_desk": True})
    assert client.get(f"/api/v1/hospitality/properties/{pid}/booking-options").json()["data"] == {"discount_limit_pct": 8.0, "is_manager": False}
    client.state["org"] = _payload("owner")
    assert client.get(f"/api/v1/hospitality/properties/{pid}/booking-options").json()["data"]["is_manager"] is True
