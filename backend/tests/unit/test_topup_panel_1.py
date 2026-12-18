"""TOPUP-PANEL-1: the Top-ups tab and the spending-money part of the hotel report."""
from datetime import timedelta

import pytest

from app.services import hospitality_online_service as online
from app.services import hospitality_online_topup_service as tu
from app.services import hospitality_report_service as hreport
from app.services import hospitality_service as hosp
from app.services import hospitality_topup_panel_service as pan
from tests.unit.test_hosp_2a import ORG, USER, d  # noqa: F401
from tests.unit.test_online_group_1 import grp, gbody, og  # noqa: F401
from tests.unit.test_hosp_2a import env, fixed_today, DB  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts, guest  # noqa: F401
from tests.unit.test_online_topup_1 import stay, topups  # noqa: F401


def _ask(db, tok, kobo=5000000, claim=False):
    got = tu.add_money(db, tok, {"amount_kobo": kobo, "method": "bank_transfer"})
    if claim:
        tu.claim_topup(db, tok, got["reference"], None, None)
    return got


def test_waiting_tab_shows_transfers_and_the_ones_the_guest_says_are_paid_come_first(stay):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 5000000)
    _ask(db, tok, 7000000, claim=True)
    got = pan.panel(db, ORG, prop["id"], "waiting")
    assert [x["amount_kobo"] for x in got["rows"]] == [7000000, 5000000]
    assert got["rows"][0]["claimed"] and not got["rows"][1]["claimed"]
    assert got["rows"][0]["guest_name"] == r["guest_name"] and got["rows"][0]["how"].startswith("Bank transfer")
    s = got["summary"]
    assert s["waiting_kobo"] == 12000000 and s["waiting_count"] == 2 and s["claimed_count"] == 1 and s["today_kobo"] == 0
    assert got["counts"]["waiting"] == 2


def test_a_card_checkout_nobody_finished_is_not_listed(stay, monkeypatch):
    db, prop, r, tok, *_ = stay
    monkeypatch.setattr(online, "_secret", lambda db_, org: "sk_test")
    monkeypatch.setattr(online, "_init_paystack", lambda db_, org, rr, kind, amt, ref, url: f"https://pay.test/{ref}")
    tu.add_money(db, tok, {"amount_kobo": 7000000, "method": "paystack"})
    got = pan.panel(db, ORG, prop["id"], "waiting")
    assert got["rows"] == [] and got["counts"]["waiting"] == 0


def test_confirmed_goes_to_received_with_its_receipt_and_today_totals(stay):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 5000000, claim=True)
    online.confirm_transfer(db, ORG, USER, topups(db)[0]["id"])
    assert pan.panel(db, ORG, prop["id"], "waiting")["rows"] == []
    got = pan.panel(db, ORG, prop["id"], "received")
    assert len(got["rows"]) == 1 and got["rows"][0]["stage"] == "received" and got["rows"][0]["amount_kobo"] == 5000000
    assert got["rows"][0]["receipt"], "the receipt number is shown"
    s = got["summary"]
    assert s["today_kobo"] == 5000000 and s["today_transfer_kobo"] == 5000000 and s["today_card_kobo"] == 0 and s["week_kobo"] == 5000000 and s["waiting_kobo"] == 0


def test_rejected_goes_to_not_received_with_the_reason(stay):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 5000000, claim=True)
    online.reject_transfer(db, ORG, USER, topups(db)[0]["id"], "Not in our bank")
    got = pan.panel(db, ORG, prop["id"], "not_received")
    assert len(got["rows"]) == 1 and got["rows"][0]["reason"] == "Not in our bank"
    assert pan.panel(db, ORG, prop["id"], "waiting")["rows"] == []


def test_an_unclaimed_transfer_that_lapses_is_not_listed_but_a_claimed_one_is(stay):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 5000000)
    _ask(db, tok, 7000000, claim=True)
    for p in topups(db):
        p["status"] = "expired"
    got = pan.panel(db, ORG, prop["id"], "not_received")
    assert [x["amount_kobo"] for x in got["rows"]] == [7000000]


def test_a_cancelled_stay_puts_the_transfer_top_up_under_returned_and_to_return(stay):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 5000000)
    online.confirm_transfer(db, ORG, USER, topups(db)[0]["id"])
    online.cancel(db, tok)
    got = pan.panel(db, ORG, prop["id"], "returned")
    assert len(got["rows"]) == 1 and got["rows"][0]["to_return_kobo"] == 5000000
    rep = pan.report_block(db, ORG, prop["id"], pan._today(), pan._today())
    assert rep["to_return_kobo"] >= 5000000


def test_held_for_guests_counts_only_what_is_left_for_guests_in_the_house(stay):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 50000000)
    online.confirm_transfer(db, ORG, USER, topups(db)[0]["id"])
    assert pan.panel(db, ORG, prop["id"])["summary"]["held_kobo"] == 0                  # not in the house yet
    next(x for x in db.t["reservations"] if x["id"] == r["id"])["status"] = "checked_in"
    s = pan.panel(db, ORG, prop["id"])["summary"]
    assert 0 < s["held_kobo"] <= 50000000
    block = pan.report_block(db, ORG, prop["id"], pan._today(), pan._today())
    assert block["held_kobo"] == s["held_kobo"] and block["held"][0]["added_kobo"] == 50000000
    assert block["held"][0]["spent_kobo"] + block["held"][0]["held_kobo"] == 50000000


def test_report_block_money_in_by_day_and_account_and_says_it_is_not_revenue(stay):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 5000000)
    _ask(db, tok, 7000000)
    for p in topups(db):
        online.confirm_transfer(db, ORG, USER, p["id"])
    today = pan._today()
    b = pan.report_block(db, ORG, prop["id"], today - timedelta(days=2), today)
    assert b["in_kobo"] == 12000000 and b["in_transfer_kobo"] == 12000000 and b["in_card_kobo"] == 0 and b["count"] == 2
    assert [x["date"] for x in b["by_day"]][-1] == today.isoformat() and b["by_day"][-1]["transfer_kobo"] == 12000000 and len(b["by_day"]) == 3
    assert b["by_account"] and sum(a["kobo"] for a in b["by_account"]) == 12000000
    assert "not hotel revenue" in b["note"]
    assert pan.report_block(db, ORG, prop["id"], today - timedelta(days=9), today - timedelta(days=5))["in_kobo"] == 0


def test_hotel_report_carries_the_section_and_revenue_is_unchanged(stay):
    db, prop, r, tok, *_ = stay
    today = pan._today()
    before = hreport.report(db, ORG, prop["id"], today, today)
    _ask(db, tok, 5000000)
    online.confirm_transfer(db, ORG, USER, topups(db)[0]["id"])
    after = hreport.report(db, ORG, prop["id"], today, today)
    assert after["spending"]["in_kobo"] == 5000000
    assert after["revenue"]["total_kobo"] == before["revenue"]["total_kobo"]
    assert any("Spending money" in x and "not counted as revenue" in x for x in hreport.summary_lines(after))
    assert "Spending money" in hreport.hotel_html(after, {})


def test_an_unknown_tab_is_refused(stay):
    db, prop, *_ = stay
    with pytest.raises(hosp.HospError):
        pan.panel(db, ORG, prop["id"], "everything")
