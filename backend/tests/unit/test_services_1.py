"""SERVICES-1: the front desk enters laundry for a checked-in guest; money is taken when it is done."""
import pytest

from app.services import hospitality_guest_services as gs
from app.services import hospitality_service as hosp
from app.services import hotel_plan_service as hp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts  # noqa: F401
from tests.unit.test_hosp_9b import LAUNDRY, stay  # noqa: F401


def _laundry(db, prop, **extra):
    return gs.create_service(db, ORG, prop["id"], {**LAUNDRY, "options": [], **extra})


def test_desk_takes_laundry_and_it_goes_on_the_bill_when_done(stay):
    db, prop, guest, _ = stay
    svc = _laundry(db, prop, pay_methods=["cash"])          # how QR guests pay does not limit the desk
    form = gs.desk_form(db, ORG, prop["id"])
    assert [g["reservation_id"] for g in form["guests"]] == [guest["id"]] and [s["id"] for s in form["services"]] == [svc["id"]]
    made = gs.place_at_desk(db, ORG, USER, prop["id"], {"reservation_id": guest["id"], "service_id": svc["id"], "lines": [{"name": "Shirt", "quantity": 3}], "pickup": "tomorrow"})
    assert made["total_kobo"] == 150000
    row = next(r for r in db.t["hotel_guest_requests"] if r["id"] == made["id"])
    assert row["pickup"] == "tomorrow" and row["status"] == "confirmed" and row["pay_method"] == "room_bill" and not row.get("folio_entry_id")
    done = gs.finish(db, ORG, USER, made["id"])
    assert done["charged_kobo"] == 150000


def test_only_checked_in_guests(stay):
    db, prop, guest, _ = stay
    svc = _laundry(db, prop)
    next(r for r in db.t["reservations"] if r["id"] == guest["id"])["status"] = "checked_out"
    with pytest.raises(hosp.HospError):
        gs.place_at_desk(db, ORG, USER, prop["id"], {"reservation_id": guest["id"], "service_id": svc["id"], "lines": [{"name": "Shirt", "quantity": 1}]})


def test_services_need_no_qr_plan_but_qr_screens_still_do():
    base = "/api/v1/hospitality/properties/p1"
    assert hp.required_key(f"{base}/guest-requests") is None
    assert hp.required_key(f"{base}/services") is None
    assert hp.required_key("/api/v1/hospitality/guest-requests/r1/done") is None
    assert hp.required_key(f"{base}/room-codes") == "hotel_guest_qr"
