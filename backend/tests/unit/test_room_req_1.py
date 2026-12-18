"""ROOM-REQ-1: how guests pay for room-page services (when and how), outside providers (drivers, taxis, no login), who handles a service, and the request log."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import folio_service as folio
from app.services import hospitality_guest_services as gs
from app.services import hospitality_online_topup_service as tu
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, _payload, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401
from tests.unit.test_hosp_9b import stay, ask, LAUNDRY, WASH  # noqa: F401

OPEN = {"pay_timings": ["before", "after", "deposit"], "pay_methods": ["room_bill", "cash", "card", "bank_transfer", "pos"]}
TAXI = {"kind": "taxi", "name": "Taxi", "price_mode": "on_request", "provider": "outside", "provider_name": "Mr Bola", "provider_phone": "08035550101", "provider_accepts": ["cash", "bank_transfer"]}


def desk(db, prop, scope="desk"):
    return gs.list_requests(db, ORG, prop["id"], scope)


def view(db, guest):
    return folio._view(db, ORG, guest)


@pytest.fixture
def online_pay(monkeypatch):
    """Card and transfer payments: record what the server asks for, as a pending online payment on the stay."""
    made = []

    def fake(db, r, org_id, st, return_url, body, for_service=False):
        assert for_service is True
        ref = f"hotel_{len(made) + 1}"
        db.t.setdefault("hotel_online_payments", []).append({"id": f"p{len(made) + 1}", "org_id": org_id, "reference": ref, "kind": "topup", "status": "pending", "method": body["method"],
                                                            "amount_kobo": body["amount_kobo"], "reservation_id": r["id"], "created_at": "2026-12-18T10:00:00+00:00"})
        made.append(ref)
        return {"reference": ref, "amount_kobo": body["amount_kobo"], "method": body["method"], "pay_url": "https://pay.test/x"}
    monkeypatch.setattr(tu, "add_money_for", fake)
    return made


def settle(db, ref, status="paid"):
    p = next(x for x in db.t["hotel_online_payments"] if x["reference"] == ref)
    p["status"] = status
    return p


# ------------------------------------------------------------------ the hotel's setup
def test_new_kinds_and_an_outside_provider_has_no_hotel_price(stay):
    db, prop, *_ = stay
    t = gs.create_service(db, ORG, prop["id"], {**TAXI, "flat_price_kobo": 900000, "price_mode": "flat"})
    assert t["kind"] == "taxi" and t["pay_to"] == "provider" and t["price_mode"] == "on_request" and t["flat_price_kobo"] == 0
    own = gs.create_service(db, ORG, prop["id"], {"kind": "shuttle", "name": "Shuttle", "price_mode": "flat", "flat_price_kobo": 500000, "handled_by": "guest_services"})
    assert own["pay_to"] == "hotel" and own["handled_by"] == "guest_services" and own["pay_timings"] == ["after"] and own["pay_methods"] == ["room_bill"]
    back = gs.update_service(db, ORG, t["id"], {"provider": "hotel", "price_mode": "flat", "flat_price_kobo": 700000})
    assert back["pay_to"] == "hotel" and back["flat_price_kobo"] == 700000
    for bad in ({"handled_by": "cook"}, {"pay_timings": []}, {"pay_methods": ["bitcoin"]}, {"deposit_min_pct": 100}, {"provider_accepts": ["card"]}):
        with pytest.raises(hosp.HospError):
            gs.update_service(db, ORG, own["id"], bad)


def test_the_page_gets_the_pay_rules_and_what_is_online(stay):
    db, prop, guest, tok = stay
    gs.create_service(db, ORG, prop["id"], {**LAUNDRY, **OPEN})
    m = gs.menu(db, tok)
    s = m["services"][0]
    assert s["pay_timings"] == ["before", "after", "deposit"] and "cash" in s["pay_methods"] and s["deposit_min_pct"] == 50 and s["pay_to"] == "hotel"
    assert m["pay_online"] == {"card": False, "bank_transfer": False}                       # no Paystack key and no bank account in this test hotel


# ------------------------------------------------------------------ how the guest pays
def test_the_old_way_still_works_room_bill_after(stay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], WASH)
    ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123")
    r = desk(db, prop)[0]
    assert r["pay_label"] == "To room bill N3,000" and r["pay_tone"] == "bill"
    before = view(db, guest)["charges_kobo"]
    out = gs.finish(db, ORG, USER, r["id"])
    assert out["charged_kobo"] == 300000 and out["received_kobo"] == 0
    assert view(db, guest)["charges_kobo"] - before == 300000


def test_only_the_ways_the_hotel_offers_are_accepted(stay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], WASH)                                     # default: room bill, after
    for bad in ({"pay_method": "cash"}, {"pay_when": "before", "pay_method": "card"}, {"pay_when": "deposit", "pay_method": "card", "deposit_kobo": 100000}):
        with pytest.raises(hosp.HospError):
            ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", **bad)
    gs.update_service(db, ORG, svc["id"], OPEN)
    for bad in ({"pay_when": "after", "pay_method": "card"}, {"pay_when": "before", "pay_method": "room_bill"}, {"pay_when": "deposit", "pay_method": "cash", "deposit_kobo": 200000},
                {"pay_when": "deposit", "pay_method": "card", "deposit_kobo": 100000}, {"pay_when": "deposit", "pay_method": "card", "deposit_kobo": 300000}, {"pay_when": "soon"}):
        with pytest.raises(hosp.HospError):
            ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", **bad)


def test_cash_after_the_service_shows_on_the_statement_as_a_charge_and_a_payment(stay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], {**WASH, **OPEN})
    ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", pay_when="after", pay_method="cash")
    r = desk(db, prop)[0]
    assert r["pay_label"] == "Guest pays cash N3,000"
    before = view(db, guest)
    out = gs.finish(db, ORG, USER, r["id"], pay_method="cash")
    assert out["charged_kobo"] == 300000 and out["received_kobo"] == 300000
    after = view(db, guest)
    assert after["charges_kobo"] - before["charges_kobo"] == 300000 and after["net_paid_kobo"] - before["net_paid_kobo"] == 300000
    assert after["balance_kobo"] == before["balance_kobo"]                                   # the guest owes nothing more
    log = gs.all_requests(db, ORG, prop["id"], "done")["rows"][0]
    assert log["pay_label"] == "Cash N3,000" and log["paid_how"] == "cash"


def test_the_desk_can_take_part_of_it_and_leave_the_rest_on_the_bill(stay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], {**WASH, **OPEN})
    ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", pay_when="after", pay_method="pos")
    rid = desk(db, prop)[0]["id"]
    before = view(db, guest)
    out = gs.finish(db, ORG, USER, rid, pay_method="pos", received_kobo=100000)
    assert out["received_kobo"] == 100000
    assert view(db, guest)["balance_kobo"] - before["balance_kobo"] == 200000
    with pytest.raises(hosp.HospError):
        ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", pay_when="after", pay_method="room_bill")   # fine
        rid2 = desk(db, prop)[0]["id"]
        gs.finish(db, ORG, USER, rid2, pay_method="gold")


def test_a_card_paid_up_front_waits_for_the_money_then_only_charges_the_bill(stay, online_pay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], {**WASH, **OPEN})
    out = ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", pay_when="before", pay_method="card")
    assert out["payment"]["pay_url"] == "https://pay.test/x" and out["payment"]["amount_kobo"] == 300000
    r = desk(db, prop)[0]
    assert r["pay_label"] == "Waiting for card payment N3,000" and r["pay_tone"] == "late"
    with pytest.raises(hosp.HospError) as e:
        gs.finish(db, ORG, USER, r["id"])
    assert e.value.status == 409 and not db.t.get("folio_entries")
    settle(db, online_pay[0])
    r = desk(db, prop)[0]
    assert r["pay_label"] == "Paid by card N3,000" and r["pay_tone"] == "paid"
    before = view(db, guest)
    out = gs.finish(db, ORG, USER, r["id"])
    assert out["charged_kobo"] == 300000 and out["received_kobo"] == 0 and out["paid_online_kobo"] == 300000
    assert view(db, guest)["charges_kobo"] - before["charges_kobo"] == 300000 and view(db, guest)["net_paid_kobo"] == before["net_paid_kobo"]   # the online payment is already on the stay
    assert gs.all_requests(db, ORG, prop["id"], "done")["rows"][0]["pay_label"] == "Card N3,000"


def test_a_transfer_waiting_for_the_desk_shows_as_such(stay, online_pay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], {**WASH, **OPEN})
    ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", pay_when="before", pay_method="bank_transfer")
    db.t["hotel_online_payments"][0]["guest_paid_at"] = "2026-12-18T10:05:00+00:00"
    assert desk(db, prop)[0]["pay_label"] == "Guest says paid N3,000 by transfer"
    settle(db, online_pay[0], "cancelled")
    assert "not received" in desk(db, prop)[0]["pay_label"]


def test_a_deposit_is_paid_online_and_the_rest_at_the_desk(stay, online_pay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], {**WASH, **OPEN})
    out = ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", pay_when="deposit", pay_method="card", deposit_kobo=150000)
    assert out["payment"]["amount_kobo"] == 150000
    settle(db, online_pay[0])
    r = desk(db, prop)[0]
    assert r["pay_label"] == "Deposit N1,500 paid · N1,500 after"
    before = view(db, guest)
    out = gs.finish(db, ORG, USER, r["id"], pay_method="cash")
    assert out["paid_online_kobo"] == 150000 and out["received_kobo"] == 150000
    after = view(db, guest)
    assert after["charges_kobo"] - before["charges_kobo"] == 300000 and after["net_paid_kobo"] - before["net_paid_kobo"] == 150000


def test_a_declined_request_keeps_the_online_money_as_spending_money(stay, online_pay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], {**WASH, **OPEN})
    ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", pay_when="before", pay_method="card")
    settle(db, online_pay[0])
    out = gs.decline(db, ORG, USER, desk(db, prop)[0]["id"], "Sorry")
    assert out["kept_as_spending_kobo"] == 300000


def test_a_price_on_request_service_cannot_be_paid_first(stay, online_pay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], {"kind": "other", "name": "Spa", "price_mode": "on_request", **OPEN})
    with pytest.raises(hosp.HospError):
        ask(db, tok, kind="service", service_id=svc["id"], pay_when="before", pay_method="cash")
    ask(db, tok, kind="service", service_id=svc["id"], pay_when="after", pay_method="cash")
    r = desk(db, prop)[0]
    assert r["pay_label"] == "Price on request" and r["on_request"] is True
    assert gs.finish(db, ORG, USER, r["id"], 1200000, "cash")["received_kobo"] == 1200000


# ------------------------------------------------------------------ outside providers
def test_an_outside_provider_trip_has_no_price_and_the_hotel_records_no_money(stay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], TAXI)
    ask(db, tok, kind="service", service_id=svc["id"], pickup="this_evening", note="Airport, 2 bags", pay_when="before", pay_method="card")   # ignored: paid to the driver
    r = desk(db, prop)[0]
    assert r["pay_to"] == "provider" and r["total_kobo"] == 0 and r["pay_label"] == "Paid direct to driver" and r["provider"]["name"] == "Mr Bola"
    assert gs.finish(db, ORG, USER, r["id"]) == {"done": True, "charged_kobo": 0, "received_kobo": 0}
    assert not db.t.get("folio_entries") and not db.t.get("hotel_online_payments")


def test_the_driver_link_has_steps_and_closes_the_trip(stay, monkeypatch):
    db, prop, guest, tok = stay
    told = []
    monkeypatch.setattr(gs, "_tell", lambda *a, **k: told.append(k))
    svc = gs.create_service(db, ORG, prop["id"], TAXI)
    ask(db, tok, kind="service", service_id=svc["id"], note="Airport, 2 bags")
    rid = desk(db, prop)[0]["id"]
    link = gs.provider_link(db, ORG, USER, rid)
    assert "/trip/" in link["url"] and link["phone"] == "08035550101" and "Chidi" in link["text"]
    t = link["url"].rsplit("/", 1)[1]
    v = gs.trip_view(db, t)
    assert v["status"] == "sent" and v["guest"] == "Chidi" and v["note"] == "Airport, 2 bags" and "price" not in v
    with pytest.raises(hosp.HospError):
        gs.trip_act(db, t, {"action": "picked_up"})                                          # cannot skip ahead
    gs.trip_act(db, t, {"action": "accept"})
    assert desk(db, prop)[0]["status"] == "confirmed" and desk(db, prop)[0]["provider"]["status"] == "accepted"
    gs.trip_act(db, t, {"action": "on_way"})
    gs.trip_act(db, t, {"action": "picked_up"})
    gs.trip_act(db, t, {"action": "done", "fare_kobo": 2500000})
    row = gs.all_requests(db, ORG, prop["id"], "done")["rows"][0]
    assert row["provider"]["fare_kobo"] == 2500000 and row["status"] == "done" and not db.t.get("folio_entries")
    with pytest.raises(hosp.HospError) as e:
        gs.trip_view(db, t)                                                                  # the link stops working once the trip is finished
    assert e.value.status == 410


def test_a_driver_who_cannot_do_it_tells_the_desk_and_a_new_link_replaces_the_old(stay, monkeypatch):
    db, prop, guest, tok = stay
    told = []
    monkeypatch.setattr(gs, "_tell", lambda *a, **k: told.append(k))
    svc = gs.create_service(db, ORG, prop["id"], TAXI)
    ask(db, tok, kind="service", service_id=svc["id"])
    rid = desk(db, prop)[0]["id"]
    t1 = gs.provider_link(db, ORG, USER, rid)["url"].rsplit("/", 1)[1]
    assert gs.trip_act(db, t1, {"action": "decline"})["status"] == "declined"
    assert any("cannot do" in str(k.get("text", "")) for k in told)
    with pytest.raises(hosp.HospError):
        gs.trip_view(db, t1)
    t2 = gs.provider_link(db, ORG, USER, rid)["url"].rsplit("/", 1)[1]
    assert t2 != t1 and gs.trip_view(db, t2)["status"] == "sent"
    t3 = gs.provider_link(db, ORG, USER, rid)["url"].rsplit("/", 1)[1]
    with pytest.raises(hosp.HospError):
        gs.trip_view(db, t2)                                                                 # sending again stops the older link
    assert gs.trip_view(db, t3)["status"] == "sent"
    db.t["hotel_guest_requests"][0]["provider_sent_at"] = (datetime.now(timezone.utc) - timedelta(days=4)).isoformat()
    with pytest.raises(hosp.HospError):
        gs.trip_view(db, t3)                                                                 # and a link ends after a few days


def test_a_hotel_service_has_no_provider_link(stay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], WASH)
    ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123")
    with pytest.raises(hosp.HospError):
        gs.provider_link(db, ORG, USER, desk(db, prop)[0]["id"])


# ------------------------------------------------------------------ who sees what, and the log
def test_the_job_a_service_is_handled_by_decides_who_sees_it(stay):
    db, prop, guest, tok = stay
    lau = gs.create_service(db, ORG, prop["id"], {**LAUNDRY, "handled_by": "guest_services"})
    wash = gs.create_service(db, ORG, prop["id"], WASH)
    ask(db, tok, kind="service", service_id=lau["id"], lines=[{"name": "Shirt", "quantity": 2}], option="Wash + iron")
    ask(db, tok, kind="service", service_id=wash["id"], plate="ABC123")
    ask(db, tok, kind="housekeeping", hk_type="towels", quantity=1)
    assert [r["title"] for r in gs.list_requests(db, ORG, prop["id"], "desk", "guest_services")] == ["Laundry and ironing"]
    assert {r["title"] for r in gs.list_requests(db, ORG, prop["id"], "all")} == {"Laundry and ironing", "Car wash", "Extra towels"}
    assert gs.all_requests(db, ORG, prop["id"], job="guest_services")["total"] == 1
    from app.routers import hospitality_guest_services as r
    ops = {"roles": {"permissions": {"guest_services": True}}}
    assert r._can_services(ops) and r._job_of(ops) == "guest_services" and not r._can_handle(ops, "housekeeping")
    desk_user = {"roles": {"permissions": {"front_desk": True}}}
    assert r._can_services(desk_user) and r._job_of(desk_user) is None
    assert not r._can_services({"roles": {"permissions": {"kitchen": True}}})


def test_the_log_pages_filters_and_counts(stay):
    db, prop, guest, tok = stay
    wash = gs.create_service(db, ORG, prop["id"], WASH)
    taxi = gs.create_service(db, ORG, prop["id"], TAXI)
    for i in range(5):
        guest["status"] = "checked_in"
        ask(db, tok, kind="service", service_id=wash["id"], plate=f"AB{i}12C")
        for row in db.t["hotel_guest_requests"]:
            row["status"] = "done"                                                           # keep the 5-waiting limit out of the way
    ask(db, tok, kind="service", service_id=taxi["id"])
    ask(db, tok, kind="housekeeping", hk_type="towels", quantity=1)
    for n, row in enumerate(db.t["hotel_guest_requests"]):
        row["created_at"] = (datetime.now(timezone.utc) - timedelta(minutes=60 - n)).isoformat()
    got = gs.all_requests(db, ORG, prop["id"], per_page=3)
    assert got["total"] == 7 and got["pages"] == 3 and len(got["rows"]) == 3 and got["rows"][0]["title"] == "Extra towels"      # newest first
    assert got["counts"]["open"] == 2 and got["counts"]["done"] == 5 and got["counts"]["all"] == 7
    assert got["types"]["car_wash"] == 5 and got["types"]["transport"] == 1 and got["types"]["housekeeping"] == 1
    assert gs.all_requests(db, ORG, prop["id"], per_page=3, page=3)["rows"][0]["title"] == "Car wash" and len(gs.all_requests(db, ORG, prop["id"], per_page=3, page=3)["rows"]) == 1
    assert gs.all_requests(db, ORG, prop["id"], page=99, per_page=3)["page"] == 3                 # past the end: the last page
    assert gs.all_requests(db, ORG, prop["id"], "open", "transport")["total"] == 1
    assert gs.all_requests(db, ORG, prop["id"], q="chidi")["total"] == 7 and gs.all_requests(db, ORG, prop["id"], q="nobody")["total"] == 0
    assert gs.all_requests(db, ORG, prop["id"], days=1)["total"] == 7
    for row in db.t["hotel_guest_requests"]:
        row["created_at"] = (datetime.now(timezone.utc) - timedelta(days=40)).isoformat()
    assert gs.all_requests(db, ORG, prop["id"], days=30)["total"] == 0 and gs.all_requests(db, ORG, prop["id"], days=60)["total"] == 7


def test_the_request_page_shows_the_waiting_payment_and_a_transfer_can_be_claimed_there(stay, online_pay):
    db, prop, guest, tok = stay
    svc = gs.create_service(db, ORG, prop["id"], {**WASH, **OPEN})
    out = ask(db, tok, kind="service", service_id=svc["id"], plate="ABC123", pay_when="before", pay_method="bank_transfer")
    pay = gs.status(db, out["token"])["payment"]
    assert pay["state"] == "waiting" and pay["method"] == "bank_transfer" and pay["amount_kobo"] == 300000
    pay_row = db.t["hotel_online_payments"][0]
    pay_row["guest_paid_at"] = "2026-12-18T10:05:00+00:00"
    assert gs.status(db, out["token"])["payment"]["state"] == "claimed"
    with pytest.raises(hosp.HospError):
        gs.cancel_by_guest(db, out["token"])                                                # sent the money: the desk sorts it out
    settle(db, online_pay[0])
    assert gs.status(db, out["token"])["payment"]["state"] == "paid"
