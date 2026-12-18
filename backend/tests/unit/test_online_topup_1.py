"""ONLINE-TOPUP-1: a guest adds spending money to their stay online; it lands on the stay as an advance."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import folio_service as folio
from app.services import hospitality_online_service as online
from app.services import hospitality_online_topup_service as tu
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, USER, d  # noqa: F401
from tests.unit.test_online_group_1 import grp, gbody, og  # noqa: F401  (a hotel with transfers and several rooms on)
from tests.unit.test_hosp_2a import env, fixed_today, DB  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts, guest  # noqa: F401


@pytest.fixture
def stay(grp):
    """One confirmed booked room (paid by transfer) with top-ups switched on."""
    db, prop, std, suite, told, mails = grp
    online.update_online(db, ORG, prop["id"], {"topup": True})
    h = og.hold_group(db, "palm-hotel", gbody(std, suite, who_pays="booker"))
    online.confirm_transfer(db, ORG, USER, db.t["hotel_online_payments"][0]["id"])
    r = db.t["reservations"][0]
    return db, prop, r, online.derived_token("r", r["id"]), told, mails


def topups(db):
    return [p for p in db.t["hotel_online_payments"] if p["kind"] == "topup"]


def test_settings_have_no_limit_by_default(env):
    db, prop, *_ = env
    got = online.get_online(db, ORG, prop["id"])
    assert got["topup"] is False and got["topup_min_kobo"] == 500000 and got["topup_max_kobo"] is None and got["topup_quick"] == [2000000, 5000000, 10000000]
    got = online.update_online(db, ORG, prop["id"], {"topup": True, "topup_min_kobo": 1000000, "topup_max_kobo": 50000000, "topup_quick": [3000000]})
    assert got["topup"] and got["topup_min_kobo"] == 1000000 and got["topup_max_kobo"] == 50000000 and got["topup_quick"] == [3000000]
    assert online.update_online(db, ORG, prop["id"], {"topup_max_kobo": None})["topup_max_kobo"] is None      # blank = no limit
    with pytest.raises(hosp.HospError):
        online.update_online(db, ORG, prop["id"], {"topup_min_kobo": 5})


def test_the_page_shows_the_rules(stay):
    db, prop, r, tok, *_ = stay
    t = online.view(db, tok)["topup"]
    assert t["enabled"] and t["can"] and t["min_kobo"] == 500000 and t["max_kobo"] is None and t["paid_kobo"] == 0 and t["items"] == []


def test_off_unless_the_hotel_turns_it_on(stay):
    db, prop, r, tok, *_ = stay
    online.update_online(db, ORG, prop["id"], {"topup": False})
    with pytest.raises(hosp.HospError) as e:
        tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    assert e.value.code == "TOPUP_OFF"


def test_smallest_amount_and_optional_largest(stay):
    db, prop, r, tok, *_ = stay
    with pytest.raises(hosp.HospError):
        tu.add_money(db, tok, {"amount_kobo": 100000, "method": "bank_transfer"})
    got = tu.add_money(db, tok, {"amount_kobo": 900_000_000, "method": "bank_transfer"})            # no limit unless the hotel sets one
    assert got["bank"]["reference"].startswith("BK-")
    online.update_online(db, ORG, prop["id"], {"topup_max_kobo": 20000000})
    with pytest.raises(hosp.HospError):
        tu.add_money(db, tok, {"amount_kobo": 30000000, "method": "bank_transfer"})


def test_a_transfer_top_up_waits_then_lands_as_an_advance(stay):
    db, prop, r, tok, told, mails = stay
    before = folio._view(db, ORG, r)["net_paid_kobo"]
    got = tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    p = topups(db)[0]
    assert p["status"] == "pending" and p["reservation_id"] == r["id"] and r["status"] == "confirmed"
    assert folio._view(db, ORG, r)["net_paid_kobo"] == before                                          # nothing on the bill yet
    tu.claim_topup(db, tok, got["reference"], None, None)
    assert db.t["hotel_online_payments"][-1]["guest_paid_at"] and any("spending money" in t for t in told)
    online.confirm_transfer(db, ORG, USER, p["id"])
    assert topups(db)[0]["status"] == "paid"
    v = folio._view(db, ORG, r)
    assert v["net_paid_kobo"] == before + 5000000
    assert db.t["reservations"][0]["status"] == "confirmed"
    page = online.view(db, tok)["topup"]
    assert page["paid_kobo"] == 5000000 and page["credit_kobo"] == max(0, v["net_paid_kobo"] - v["charges_kobo"]) > 0
    assert any("received your" in m[1] for m in mails)


def test_an_unpaid_top_up_never_touches_the_room(stay):
    db, prop, r, tok, *_ = stay
    tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    topups(db)[0]["hold_expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    online.sweep(db)
    assert topups(db)[0]["status"] == "expired"
    assert db.t["reservations"][0]["status"] == "confirmed"


def test_desk_can_reject_without_losing_the_room(stay):
    db, prop, r, tok, told, mails = stay
    tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    online.reject_transfer(db, ORG, USER, topups(db)[0]["id"], "Not in our bank")
    assert topups(db)[0]["status"] == "cancelled" and db.t["reservations"][0]["status"] == "confirmed"
    assert any("could not confirm your top-up" in m[1] for m in mails)


def test_booking_payment_is_not_mixed_up_with_top_ups(stay):
    db, prop, r, tok, *_ = stay
    tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    p = online._payment_for(db, ORG, r)
    assert p and p["kind"] != "topup"
    assert online.list_transfers(db, ORG, prop["id"])["rows"][0]["topup"] is True


def test_only_three_top_ups_wait_at_once(stay):
    db, prop, r, tok, *_ = stay
    for _ in range(3):
        tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    with pytest.raises(hosp.HospError) as e:
        tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    assert e.value.code == "TOO_MANY_TOPUPS"
    tu.cancel_topup(db, tok, topups(db)[0]["reference"])
    tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})


def test_cancelling_the_stay_returns_top_ups_in_full(stay):
    db, prop, r, tok, told, mails = stay
    tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    online.confirm_transfer(db, ORG, USER, topups(db)[0]["id"])
    online.cancel(db, tok)
    assert topups(db)[0]["status"] == "refund_due"                                                      # a transfer is returned by the hotel
    assert any("Return their top-up" in t for t in told)
    assert db.t["reservations"][0]["status"] == "cancelled"


def test_a_card_top_up_lands_when_the_guest_returns(stay, monkeypatch):
    db, prop, r, tok, told, mails = stay
    monkeypatch.setattr(online, "_secret", lambda db_, org: "sk_test")
    monkeypatch.setattr(online, "_init_paystack", lambda db_, org, rr, kind, amt, ref, url: f"https://pay.test/{ref}")
    got = tu.add_money(db, tok, {"amount_kobo": 7000000, "method": "paystack"})
    assert got["pay_url"].startswith("https://pay.test/") and topups(db)[0]["kind"] == "topup"
    before = folio._view(db, ORG, r)["net_paid_kobo"]
    monkeypatch.setattr(online, "_paystack_paid", lambda db_, org, p: True)
    online.verify(db, tok)
    assert topups(db)[0]["status"] == "paid" and folio._view(db, ORG, r)["net_paid_kobo"] == before + 7000000


def test_an_in_house_guests_transfer_shows_on_the_in_house_list(stay):
    from app.services import booking_flow_service as bf
    db, prop, r, tok, *_ = stay
    got = tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    assert bf.reserved_rooms(db, ORG, prop["id"])["house"] == []                       # still a booked room: it is on the Reserved list instead
    row = next(x for x in db.t["reservations"] if x["id"] == r["id"])
    row["status"] = "checked_in"
    tu.claim_topup(db, tok, got["reference"], None, None)
    house = bf.reserved_rooms(db, ORG, prop["id"])["house"]
    assert len(house) == 1 and house[0]["id"] == r["id"] and house[0]["needs_action"] and house[0]["topup"] and house[0]["payment_kobo"] == 5000000


def test_a_top_up_reads_as_an_advance_on_the_guest_statement(stay):
    db, prop, r, tok, *_ = stay
    tu.add_money(db, tok, {"amount_kobo": 5000000, "method": "bank_transfer"})
    online.confirm_transfer(db, ORG, USER, topups(db)[0]["id"])
    receipts = [x for x in db.t.get("receipts", []) if str(x.get("description", "")).startswith("Advance")]
    assert receipts, "the receipt for a top-up must start with 'Advance' so the statement labels it that way"
