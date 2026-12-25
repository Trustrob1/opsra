"""SERVICE-BILL-1: paying a service that is on the room bill, and the till slips."""
import pytest

from app.services import hosp_slip_service as slips
from app.services import hospitality_guest_services as gs
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts  # noqa: F401
from tests.unit.test_hosp_9b import LAUNDRY, stay  # noqa: F401


def _done(db, prop, guest):
    svc = gs.create_service(db, ORG, prop["id"], {**LAUNDRY, "options": []})
    made = gs.place_at_desk(db, ORG, USER, prop["id"], {"reservation_id": guest["id"], "service_id": svc["id"], "lines": [{"name": "Shirt", "quantity": 3}]})
    gs.finish(db, ORG, USER, made["id"])
    return made["id"]


def test_pays_only_what_is_owed_and_never_twice(stay):
    db, prop, guest, _ = stay
    rid = _done(db, prop, guest)
    b = slips.bill(db, ORG, rid)
    assert b["has_bill"] and b["total_kobo"] == 150000 and b["due_kobo"] == 150000
    with pytest.raises(hosp.HospError):
        slips.pay(db, ORG, USER, rid, "cash", 150001)
    out = slips.pay(db, ORG, USER, rid, "cash", 100000)
    assert out["received_kobo"] == 100000 and out["receipt_id"]
    assert slips.bill(db, ORG, rid)["due_kobo"] == 50000
    slips.pay(db, ORG, USER, rid, "cash")
    assert slips.bill(db, ORG, rid)["due_kobo"] == 0
    with pytest.raises(hosp.HospError):
        slips.pay(db, ORG, USER, rid, "cash")


def test_an_advance_covers_it(stay):
    db, prop, guest, _ = stay
    rid = _done(db, prop, guest)
    owed = slips.folio.get_folio(db, ORG, guest["id"])["balance_kobo"]
    slips.folio.record_payment(db, ORG, USER, guest["id"], owed, "cash", advance=True)
    assert slips.bill(db, ORG, rid)["due_kobo"] == 0
    with pytest.raises(hosp.HospError):
        slips.pay(db, ORG, USER, rid, "cash")


def test_a_voided_payment_can_be_taken_again(stay):
    db, prop, guest, _ = stay
    rid = _done(db, prop, guest)
    slips.pay(db, ORG, USER, rid, "cash")
    db.t["receipts"][-1]["voided_at"] = "2026-01-01T00:00:00Z"
    assert slips.bill(db, ORG, rid)["due_kobo"] == 150000


def test_slips_are_escaped_and_follow_the_paper(stay):
    db, prop, guest, _ = stay
    rid = _done(db, prop, guest)
    next(r for r in db.t["hotel_guest_requests"] if r["id"] == rid)["guest_name"] = "<script>x</script>"
    bill = slips.bill_slip(db, ORG, rid, 58)
    assert "SERVICE BILL" in bill and "58mm" in bill and "<script>x" not in bill and "Still to pay" in bill
    ledger = slips.ledger_slip(db, ORG, guest["id"])
    assert "GUEST LEDGER" in ledger and "80mm" in ledger and "Total charges" in ledger and "STILL TO PAY" in ledger


def test_the_slip_routes_take_the_paper_width_from_the_address():
    """A query string is text: Literal[58, 80] refused "80" with 422, so nothing printed."""
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.routers import hospitality_folio, hospitality_guest_services
    for router in (hospitality_folio.router, hospitality_guest_services.router):
        app = FastAPI()
        app.include_router(router)
        slips_routes = [r for r in app.routes if str(getattr(r, "path", "")).endswith("-slip")]
        assert slips_routes
        for route in slips_routes:
            field = next(f for f in route.dependant.query_params if f.name == "paper")
            for raw in ("80", "58"):
                assert not field.validate(raw, {}, loc=("query", "paper"))[1]
