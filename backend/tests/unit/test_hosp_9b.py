"""HOSP-9b: the hotel's own services (laundry, car wash), housekeeping requests and problem reports guests make from the room QR code."""
import pytest

from app.services import hospitality_guest_services as gs
from app.services import hospitality_online_service as online
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from tests.unit.test_hosp_2a import ORG, USER, DB, client, _payload, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401

LAUNDRY = {"kind": "laundry", "name": "Laundry and ironing", "price_mode": "per_item", "options": ["Wash + iron", "Iron only"],
           "items": [{"name": "Shirt", "price_kobo": 50000}, {"name": "Suit", "price_kobo": 250000}]}
WASH = {"kind": "car_wash", "name": "Car wash", "price_mode": "flat", "flat_price_kobo": 300000, "asks_plate": True}
AIRPORT = {"kind": "other", "name": "Airport pick-up", "price_mode": "on_request"}


@pytest.fixture
def stay(env, taken, receipts, monkeypatch):
    db, prop, std, suite, units = env
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "public_base", lambda: "https://app.test")
    monkeypatch.setattr(online, "_secret", lambda db_, org: None)
    monkeypatch.setattr(gs, "_tell", lambda *a, **k: None)
    guest = checked_in(db, prop, std, units, "Chidi Eze")
    code = next(c for c in ro.room_codes(db, ORG, prop["id"]) if str(c["unit_id"]) == str(guest["unit_id"]))
    return db, prop, guest, code["url"].rsplit("/", 1)[1]


def ask(db, tok, **kw):
    return gs.place(db, tok, {"surname": "Eze", "phone": "08031234567", **kw})


# ---------------------------------------------------------------- the manager's list
def test_a_service_needs_a_sensible_price(stay):
    db, prop, *_ = stay
    for bad in ({**LAUNDRY, "items": []}, {**WASH, "flat_price_kobo": 0}, {**WASH, "kind": "spa"}, {**WASH, "name": ""}, {**LAUNDRY, "items": [{"name": "Shirt", "price_kobo": 1}, {"name": "shirt", "price_kobo": 2}]}):
        with pytest.raises(hosp.HospError):
            gs.create_service(db, ORG, prop["id"], bad)
    assert gs.create_service(db, ORG, prop["id"], AIRPORT)["price_mode"] == "on_request"
    assert len(gs.list_services(db, ORG, prop["id"])) == 1


def test_switching_a_service_off_hides_it_from_guests(stay):
    db, prop, guest, tok = stay
    wash = gs.create_service(db, ORG, prop["id"], WASH)
    gs.create_service(db, ORG, prop["id"], LAUNDRY)
    m = gs.menu(db, tok)
    assert sorted(s["name"] for s in m["services"]) == ["Car wash", "Laundry and ironing"]
    assert {h["key"] for h in m["housekeeping"]} >= {"towels", "clean_room"} and {p["key"] for p in m["problems"]} >= {"ac", "other"}
    assert "101" not in str(m)                                                         # the room number is never shown
    gs.update_service(db, ORG, wash["id"], {"is_active": False})
    assert [s["name"] for s in gs.menu(db, tok)["services"]] == ["Laundry and ironing"]
    with pytest.raises(hosp.HospError):
        ask(db, tok, kind="service", service_id=wash["id"], plate="ABC123")           # and it cannot be asked for either


# ---------------------------------------------------------------- the guest asks
def test_laundry_is_priced_by_the_server_and_the_guest_must_be_the_guest(stay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], LAUNDRY)
    lines = [{"name": "Shirt", "quantity": 3}, {"name": "Suit", "quantity": 1}]
    for bad in ({"surname": "Obi"}, {"surname": ""}):
        with pytest.raises(hosp.HospError) as e:
            gs.place(db, tok, {"kind": "service", "service_id": svc["id"], "lines": lines, "option": "Iron only", **bad})
        assert e.value.status == 403
    for bad in ({"lines": [{"name": "Gold bar", "quantity": 1}]}, {"lines": []}, {"lines": lines, "option": "Dry clean"}, {"lines": lines, "pickup": "midnight"}):
        with pytest.raises(hosp.HospError):
            ask(db, tok, kind="service", service_id=svc["id"], **{"option": "Iron only", **bad})
    out = ask(db, tok, kind="service", service_id=svc["id"], lines=lines, option="Iron only", pickup="this_evening", note="Starch the shirts")
    assert out["total_kobo"] == 400000 and out["status"] == "waiting"                  # 3 x 500 + 1 x 2,500, whatever the page said
    st = gs.status(db, out["token"])
    assert st["title"] == "Laundry and ironing" and st["option"] == "Iron only" and st["pickup"] == "This evening" and st["can_cancel"] is True


def test_car_wash_needs_a_plate_and_costs_the_flat_price(stay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], WASH)
    with pytest.raises(hosp.HospError):
        ask(db, tok, kind="service", service_id=svc["id"])
    out = ask(db, tok, kind="service", service_id=svc["id"], plate="abc-123 <script>")
    assert out["total_kobo"] == 300000
    w = gs.list_requests(db, ORG, prop["id"], "desk")
    assert len(w) == 1 and w[0]["plate"] == "ABC-123 SCRIPT" and w[0]["room"] is not None and w[0]["guest_name"] == "Chidi Eze"
    assert gs.list_requests(db, ORG, prop["id"], "housekeeping") == []                 # it is a front-desk job


def test_done_puts_the_service_on_the_room_bill_once_and_an_on_request_price_needs_an_amount(stay):
    db, prop, guest, tok = stay
    wash = gs.create_service(db, ORG, prop["id"], WASH)
    air = gs.create_service(db, ORG, prop["id"], AIRPORT)
    ask(db, tok, kind="service", service_id=wash["id"], plate="ABC123")
    rid = gs.list_requests(db, ORG, prop["id"], "desk")[0]["id"]
    gs.confirm(db, ORG, USER, rid)
    with pytest.raises(hosp.HospError) as e:
        gs.confirm(db, ORG, USER, rid)                                                 # twice is refused
    assert e.value.status == 409
    assert gs.finish(db, ORG, USER, rid)["charged_kobo"] == 300000
    entries = db.t["folio_entries"]
    assert len(entries) == 1 and entries[0]["amount_kobo"] == 300000 and "Car wash" in entries[0]["description"]
    with pytest.raises(hosp.HospError):
        gs.finish(db, ORG, USER, rid)                                                  # and cannot be charged twice
    assert len(db.t["folio_entries"]) == 1
    ask(db, tok, kind="service", service_id=air["id"])
    rid2 = gs.list_requests(db, ORG, prop["id"], "desk")[0]["id"]
    assert gs.list_requests(db, ORG, prop["id"], "desk")[0]["on_request"] is True
    assert gs.finish(db, ORG, USER, rid2, 1500000)["charged_kobo"] == 1500000
    assert db.t["folio_entries"][-1]["amount_kobo"] == 1500000


def test_a_booking_that_cannot_be_billed_refuses_the_charge_and_the_request_stays_open(stay):
    db, prop, guest, tok = stay
    wash = gs.create_service(db, ORG, prop["id"], WASH)
    ask(db, tok, kind="service", service_id=wash["id"], plate="ABC123")
    rid = gs.list_requests(db, ORG, prop["id"], "desk")[0]["id"]
    guest["status"] = "cancelled"
    with pytest.raises(hosp.HospError):
        gs.finish(db, ORG, USER, rid)
    assert not db.t.get("folio_entries") and gs.list_requests(db, ORG, prop["id"], "desk")[0]["status"] == "waiting"


def test_decline_gives_a_reason_and_the_guest_can_cancel_only_while_waiting(stay):
    db, prop, guest, tok = stay
    wash = gs.create_service(db, ORG, prop["id"], WASH)
    first = ask(db, tok, kind="service", service_id=wash["id"], plate="AAA111")
    assert gs.cancel_by_guest(db, first["token"])["cancelled"] is True
    assert gs.status(db, first["token"])["status"] == "cancelled" and gs.list_requests(db, ORG, prop["id"], "desk") == []
    second = ask(db, tok, kind="service", service_id=wash["id"], plate="BBB222")
    rid = gs.list_requests(db, ORG, prop["id"], "desk")[0]["id"]
    gs.decline(db, ORG, USER, rid, "No water today")
    st = gs.status(db, second["token"])
    assert st["status"] == "declined" and st["reason"] == "No water today"
    third = ask(db, tok, kind="service", service_id=wash["id"], plate="CCC333")
    gs.confirm(db, ORG, USER, gs.list_requests(db, ORG, prop["id"], "desk")[0]["id"])
    with pytest.raises(hosp.HospError) as e:
        gs.cancel_by_guest(db, third["token"])
    assert e.value.status == 409


def test_housekeeping_requests_go_to_housekeeping_and_cost_nothing(stay):
    db, prop, guest, tok = stay
    with pytest.raises(hosp.HospError):
        ask(db, tok, kind="housekeeping", hk_type="champagne")
    ask(db, tok, kind="housekeeping", hk_type="towels", quantity=2)
    ask(db, tok, kind="housekeeping", hk_type="clean_room")
    hkq = gs.list_requests(db, ORG, prop["id"], "housekeeping")
    assert [r["title"] for r in hkq] == ["Extra towels", "Please clean my room"] and hkq[0]["lines"][0]["quantity"] == 2
    assert gs.list_requests(db, ORG, prop["id"], "desk") == []
    assert gs.finish(db, ORG, USER, hkq[0]["id"])["charged_kobo"] == 0 and not db.t.get("folio_entries")


def test_a_problem_report_lands_on_the_housekeeping_problems_list_and_cannot_flood_it(stay):
    db, prop, guest, tok = stay
    with pytest.raises(hosp.HospError):
        ask(db, tok, kind="problem", category="ghosts")
    with pytest.raises(hosp.HospError) as e:
        gs.place(db, tok, {"surname": "Obi", "kind": "problem", "category": "ac"})
    assert e.value.status == 403
    assert ask(db, tok, kind="problem", category="ac", note="It drips")["reported"] is True
    issues = db.t["hk_issues"]
    assert len(issues) == 1 and issues[0]["title"] == "Guest: Air conditioner" and issues[0]["status"] == "open" and issues[0]["details"] == "It drips" and issues[0]["reported_by"] is None
    assert issues[0]["blocks_room"] is False                                           # a guest can never take a room out of sale
    ask(db, tok, kind="problem", category="tv")
    ask(db, tok, kind="problem", category="wifi")
    with pytest.raises(hosp.HospError) as e:
        ask(db, tok, kind="problem", category="noise")
    assert e.value.status == 429


def test_too_many_waiting_requests_are_refused(stay):
    db, prop, guest, tok = stay
    for _ in range(5):
        ask(db, tok, kind="housekeeping", hk_type="towels")
    with pytest.raises(hosp.HospError) as e:
        ask(db, tok, kind="housekeeping", hk_type="towels")
    assert e.value.status == 429


# ---------------------------------------------------------------- who may do what
def test_only_the_right_staff_handle_requests_and_only_managers_set_up_services(client):
    db, prop, std, suite, units = client.env
    base = "/api/v1/hospitality"
    body = {"kind": "car_wash", "name": "Car wash", "price_mode": "flat", "flat_price_kobo": 300000}
    client.state["org"] = _payload("sales_agent", {"front_desk": True})
    assert client.post(f"{base}/properties/{prop['id']}/services", json=body).status_code == 403
    assert client.get(f"{base}/properties/{prop['id']}/services").status_code == 403
    assert client.get(f"{base}/properties/{prop['id']}/guest-requests?scope=desk").status_code == 200
    assert client.get(f"{base}/properties/{prop['id']}/guest-requests?scope=housekeeping").status_code == 200
    client.state["org"] = _payload("sales_agent", {"housekeeping": True})
    assert client.get(f"{base}/properties/{prop['id']}/guest-requests?scope=housekeeping").status_code == 200
    assert client.get(f"{base}/properties/{prop['id']}/guest-requests?scope=desk").status_code == 403
    client.state["org"] = _payload("sales_agent", {"kitchen": True})
    assert client.get(f"{base}/properties/{prop['id']}/guest-requests?scope=housekeeping").status_code == 403
    client.state["org"] = _payload("sales_agent")
    assert client.get(f"{base}/properties/{prop['id']}/guest-requests?scope=desk").status_code == 403
    client.state["org"] = _payload("owner")
    made = client.post(f"{base}/properties/{prop['id']}/services", json=body)
    assert made.status_code == 200
    sid = made.json()["data"]["id"]
    assert client.patch(f"{base}/services/{sid}", json={"is_active": False}).json()["data"]["is_active"] is False
    assert client.post(f"{base}/properties/{prop['id']}/services", json={**body, "price_mode": "per_item"}).status_code == 422
