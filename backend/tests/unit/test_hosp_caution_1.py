"""CAUTION-1: a refundable damage deposit, kept apart from the bill until part of it is used."""
import pytest

from app.services import folio_service as folio
from app.services import hospitality_caution_service as cs
from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hosp_2a import ORG, USER, TODAY, book, env, fixed_today, d  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401
from tests.unit.test_hosp_ledger_1 import advance

DEP = 2_000_000


def on(env, **extra):
    db, prop = env[0], env[1]
    cs.save_rules(db, ORG, prop["id"], {"enabled": True, "mode": "flat", "night_kobo": DEP, "hours_kobo": DEP // 2, **extra})


def stay(env, paid=True):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(0), d(2), unit_id=units["101"]["id"])
    if paid:
        cs.receive(db, ORG, USER, r["id"], {"method": "cash"})
    rs.check_in(db, ORG, USER, r["id"], {})
    advance(db, r, rs._reservation(db, ORG, r["id"])["total_kobo"])
    return r


def leave(db, r, **caution):
    return rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test reason", caution=caution or None)


def code(fn):
    with pytest.raises(HospError) as e:
        fn()
    return e.value.code


def test_off_by_default_changes_nothing(env):  # noqa: F811
    r = stay(env, paid=False)
    assert rs._reservation(env[0], ORG, r["id"])["status"] == "checked_in"


def test_no_deposit_no_check_in_and_it_never_pays_the_bill(env):  # noqa: F811
    db, prop, std, suite, units = env
    on(env)
    r = book(db, prop, std, d(0), d(2), unit_id=units["101"]["id"])
    assert code(lambda: rs.check_in(db, ORG, USER, r["id"], {}, is_manager=True)) == "CAUTION_DUE"
    before = folio._view(db, ORG, rs._reservation(db, ORG, r["id"]))["balance_kobo"]
    cs.receive(db, ORG, USER, r["id"], {"method": "cash"})
    assert folio._view(db, ORG, rs._reservation(db, ORG, r["id"]))["balance_kobo"] == before
    assert code(lambda: cs.receive(db, ORG, USER, r["id"], {"method": "cash"})) == "INVALID_STATE"
    rs.check_in(db, ORG, USER, r["id"], {})


def test_room_must_be_checked_then_cash_goes_back(env):  # noqa: F811
    on(env)
    db = env[0]
    r = stay(env)
    assert code(lambda: leave(db, r)) == "ROOM_CHECK_NEEDED"
    cs.ask_check(db, ORG, USER, r["id"])
    cs.answer(db, ORG, USER, r["id"], [])
    assert code(lambda: leave(db, r)) == "CAUTION_CHOICE"
    leave(db, r, return_method="cash")
    x = cs.state(db, ORG, r["id"])["deposit"]
    assert x["status"] == "settled" and x["returned_kobo"] == DEP and x["left_kobo"] == 0


def test_damage_needs_a_manager_and_is_paid_from_the_deposit(env):  # noqa: F811
    on(env)
    db = env[0]
    r = stay(env)
    cs.answer(db, ORG, USER, r["id"], [{"item": "Glass", "amount_kobo": 500_000}])
    assert code(lambda: leave(db, r, return_method="cash")) == "ROOM_CHECK_NEEDED"
    cs.approve(db, ORG, USER, r["id"], [{"item": "Glass", "amount_kobo": 300_000}])
    assert code(lambda: cs.approve(db, ORG, USER, r["id"], [{"item": "Glass", "amount_kobo": 1}])) == "INVALID_STATE"
    f = folio._view(db, ORG, rs._reservation(db, ORG, r["id"]))
    assert f["balance_kobo"] == 0 and f["extras_kobo"] == 300_000
    leave(db, r, return_method="cash")
    assert cs.state(db, ORG, r["id"])["deposit"]["returned_kobo"] == DEP - 300_000


def test_damage_above_the_deposit_is_owed_on_the_bill(env):  # noqa: F811
    on(env)
    db = env[0]
    r = stay(env)
    cs.answer(db, ORG, USER, r["id"], [{"item": "TV", "amount_kobo": DEP + 700_000}])
    cs.approve(db, ORG, USER, r["id"], [{"item": "TV", "amount_kobo": DEP + 700_000}])
    assert folio._view(db, ORG, rs._reservation(db, ORG, r["id"]))["balance_kobo"] == 700_000


def test_unpaid_bill_only_comes_out_if_the_guest_agrees(env):  # noqa: F811
    on(env)
    db = env[0]
    r = stay(env)
    db.table("folio_entries").insert({"org_id": ORG, "reservation_id": r["id"], "kind": "extra", "amount_kobo": 350_000,
                                      "description": "Drinks", "created_at": rs._now()}).execute()
    cs.answer(db, ORG, USER, r["id"], [])
    with pytest.raises(HospError) as e:
        rs.check_out(db, ORG, USER, r["id"], caution={"return_method": "cash"})
    assert e.value.code == "BALANCE_DUE"
    rs.check_out(db, ORG, USER, r["id"], caution={"use_for_bill": True, "return_method": "cash"})
    x = cs.state(db, ORG, r["id"])["deposit"]
    assert x["bill_kobo"] == 350_000 and x["returned_kobo"] == DEP - 350_000
    assert folio._view(db, ORG, rs._reservation(db, ORG, r["id"]))["balance_kobo"] == 0


def test_refund_request_waits_for_the_manager(env):  # noqa: F811
    on(env)
    db, prop = env[0], env[1]
    r = stay(env)
    cs.answer(db, ORG, USER, r["id"], [])
    leave(db, r, return_method="refund", refund={"method": "transfer", "bank_name": "GTB", "account_number": "0123456789", "account_name": "Ada"})
    owed = cs.returns(db, ORG, prop["id"])["to_return"]
    assert [x["amount_kobo"] for x in owed] == [DEP]
    cs.mark_returned(db, ORG, USER, r["id"], {"amount_kobo": DEP, "method": "bank_transfer"})
    assert cs.returns(db, ORG, prop["id"])["to_return"] == []


def test_a_cancelled_booking_gives_the_deposit_back(env):  # noqa: F811
    on(env)
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(3), d(4))
    cs.receive(db, ORG, USER, r["id"], {"method": "cash"})
    assert cs.returns(db, ORG, prop["id"])["to_return"] == []
    rs.cancel(db, ORG, USER, r["id"], "guest changed plans")
    assert cs.returns(db, ORG, prop["id"])["to_return"][0]["amount_kobo"] == DEP


def test_amount_by_room_type(env):  # noqa: F811
    db, prop, std, suite, units = env
    cs.save_rules(db, ORG, prop["id"], {"enabled": True, "mode": "by_type", "by_type": {suite["id"]: {"night_kobo": 5_000_000}}})
    found = cs.rules(db, ORG, prop["id"])
    assert cs.due_for(found, {"unit_type_id": suite["id"]}) == 5_000_000
    assert cs.due_for(found, {"unit_type_id": std["id"]}) == 0


def test_booking_takes_the_deposit_and_checks_in_together(env):  # noqa: F811
    db, prop, std, suite, units = env
    on(env)
    r = rs.create_reservation(db, ORG, USER, {"property_id": prop["id"], "unit_type_id": std["id"], "unit_id": units["101"]["id"],
                                              "check_in": d(0), "check_out": d(1), "guest_name": "Walk In", "check_in_now": True,
                                              "caution": {"method": "cash"}}, today=TODAY)
    assert r["status"] == "checked_in" and cs.state(db, ORG, r["id"])["deposit"]["received_kobo"] == DEP
    moved = cs.movements(db, ORG, "2000-01-01", "2100-01-01", prop["id"])
    assert [(m["kind"], m["kobo"]) for m in moved] == [("received", DEP)]


def test_the_ledger_shows_the_deposit_apart_from_the_balance(env):  # noqa: F811
    from app.services import hosp_slip_service as slips
    from app.services import hosp_statement_service as statements
    assert statements.room_name("Room 3") == "Room 3" and statements.room_name("101") == "Room 101"
    on(env)
    r = stay(env)
    note = statements.build(env[0], ORG, r["id"])["caution"]
    assert note["title"] == "Caution deposit held" and note["kobo"] == DEP
    assert "CAUTION DEPOSIT HELD" in slips.ledger_slip(env[0], ORG, r["id"])


def test_a_branch_without_housekeeping_takes_a_guest_into_a_dirty_room(env):  # noqa: F811
    from app.services import reservation_service as rsv
    assert "dirty" not in rsv.ready_states({}) and "dirty" not in rsv.ready_states({"hk_block_checkin": True})
    off = rsv.ready_states({"hk_block_checkin": False})
    assert "dirty" in off and "out_of_service" not in off
