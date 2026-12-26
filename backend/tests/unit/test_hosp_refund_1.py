"""REFUND-1: the front desk asks for a refund at check-out; only the money on the bill is ever sent back."""
import pytest

from app.services import folio_service as folio
from app.services import refund_request_service as refunds
from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hk_fix_1 import ORG, USER, env, fixed_today, stay  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401
from tests.unit.test_hosp_ledger_1 import advance

BANK = {"method": "transfer", "bank_name": "GTBank", "account_number": "012 345 6789", "account_name": "A Guest"}


def test_details_are_checked_before_anything_changes(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    advance(db, r)
    with pytest.raises(HospError) as e:
        rs.check_out(db, ORG, USER, r["id"], refund={**BANK, "account_number": "abc"})
    assert e.value.field == "account_number"
    assert rs._reservation(db, ORG, r["id"])["status"] == "checked_in"


def test_preview_writes_nothing(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    advance(db, r)
    held = rs.check_out(db, ORG, USER, r["id"], preview=True)["held_kobo"]
    assert held > 0 and rs._reservation(db, ORG, r["id"])["status"] == "checked_in"


def test_front_desk_asks_and_the_manager_marks_it_sent(env):  # noqa: F811
    db, prop = env[0], env[1]
    r = stay(env)
    advance(db, r)
    rs.check_out(db, ORG, USER, r["id"], refund=BANK)                    # no manager, no reason
    held = folio.get_folio(db, ORG, r["id"])["held_kobo"]
    q = db.t["hotel_refund_requests"][0]
    assert q["account_number"] == "0123456789" and q["amount_kobo"] == held and q["status"] == "open"
    assert refunds.overview(db, ORG, prop["id"])["totals"]["to_refund_kobo"] == held
    with pytest.raises(HospError) as e:
        refunds.done(db, ORG, USER, r["id"], {"amount_kobo": held - 1, "method": "cash"})
    assert e.value.code == "AMOUNT_CHANGED"
    refunds.done(db, ORG, USER, r["id"], {"amount_kobo": held, "method": "cash"})
    assert folio.get_folio(db, ORG, r["id"])["held_kobo"] == 0
    assert db.t["hotel_refund_requests"][0]["status"] == "done"
    after = refunds.overview(db, ORG, prop["id"])
    assert after["to_refund"] == [] and after["refunded"][0]["amount_kobo"] == held
    with pytest.raises(HospError):                                       # never twice
        refunds.done(db, ORG, USER, r["id"], {"amount_kobo": held, "method": "cash"})


def test_money_of_a_guest_still_staying_is_listed_apart_and_cannot_be_sent(env):  # noqa: F811
    db, prop = env[0], env[1]
    r = stay(env)
    advance(db, r)
    o = refunds.overview(db, ORG, prop["id"])
    assert o["to_refund"] == [] and o["staying"][0]["amount_kobo"] > 0
    with pytest.raises(HospError):
        refunds.add_details(db, ORG, USER, r["id"], BANK)
    with pytest.raises(HospError):
        refunds.done(db, ORG, USER, r["id"], {"amount_kobo": 1, "method": "cash"})
