"""ONLINE-ROOMNO-1: the guest sees the number of the room their online booking is in."""
from app.services import folio_service as folio
from app.services import hospitality_online_service as online
from tests.unit.test_hosp_2a import env, fixed_today  # noqa: F401
from tests.unit.test_hosp_3 import ORG, d, fake_receipts, guest, web  # noqa: F401


def test_the_booking_page_shows_the_assigned_room_number(web):
    db, prop, std, *_ = web
    h = online.hold(db, "palm-hotel", guest(std))
    r = db.t["reservations"][0]
    unit = next(u for u in db.t["units"] if str(u["id"]) == str(r["unit_id"]))
    v = online.view(db, h["token"])
    assert v["room_number"] == str(unit["number"]) and v["room_type"] == "Standard"


def test_no_room_number_once_the_booking_is_over(web):
    db, prop, std, *_ = web
    h = online.hold(db, "palm-hotel", guest(std))
    db.t["reservations"][0]["status"] = "cancelled"
    assert online.view(db, h["token"])["room_number"] is None


def test_a_booking_with_no_room_yet_has_no_number(web):
    db, prop, std, *_ = web
    h = online.hold(db, "palm-hotel", guest(std))
    db.t["reservations"][0]["unit_id"] = None
    assert online.view(db, h["token"])["room_number"] is None


def test_the_confirmation_text_and_bank_email_name_the_room(web):
    db, prop, std, *_ = web
    h = online.hold(db, "palm-hotel", guest(std))
    r = db.t["reservations"][0]
    no = online.view(db, h["token"])["room_number"]
    assert f"Room number: {no}" in folio.confirmation_text(db, ORG, r["id"])["text"]
    assert f"(room {no})" in online._stay_line(db, ORG, r)
