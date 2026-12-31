"""PARTNER-SIGNUP-1: partner codes on hotel sign-up and the discount on the first payment."""
from datetime import timedelta

import pytest

from app.services import account_plan_billing_service as bill
from app.services import hotel_consultant_service as consultants
from app.services import hotel_partner_service as partners
from app.services import hotel_signup_service as svc
from tests.unit.test_hotel_signup_1 import NOW, Db


def _db(**more):
    return Db(hotel_partners=[{"id": "pt1", "code": "ABC123", "name": "Ade Laptops", "active": True},
                              {"id": "pt2", "code": "OFF999", "name": "Gone", "active": False}],
              hotel_signup_settings=[{"id": 1, "is_open": True}], **more)


def test_a_code_is_found_whatever_its_case_and_inactive_ones_are_not():
    db = _db()
    assert partners.public(db, " abc-123 ") == {"code": "ABC123", "name": "Ade Laptops", "discount_pct": 5}
    for bad in ("OFF999", "NOPE1", "", "a'; drop"):
        with pytest.raises(svc.SignupError):
            partners.public(db, bad)


def test_the_code_and_setup_choice_are_checked():
    db = _db()
    assert svc._partner_fields(db, {}) == {}
    assert svc._partner_fields(db, {"partner_code": "abc123"}) == {"partner_id": "pt1", "setup_choice": "self"}
    ask = {"partner_code": "ABC123", "setup_choice": "consultant", "area": "Lekki", "setup_mode": "onsite", "share_consent": True}
    assert svc._partner_fields(db, ask)["setup_choice"] == "consultant"
    for change in ({"partner_code": "OFF999"}, {"area": ""}, {"setup_mode": "x"}, {"share_consent": False}):
        with pytest.raises(svc.SignupError):
            svc._partner_fields(db, {**ask, **change})


def test_adding_a_partner_refuses_a_used_or_bad_code():
    db = _db()
    assert partners.add(db, {"name": "Sam POS", "code": "pos-77"})["code"] == "POS77"
    for data in ({"name": "X Y", "code": "ABC123"}, {"name": "", "code": "ZZZ111"}, {"name": "Sam", "code": "a!"}):
        with pytest.raises(svc.SignupError):
            partners.add(db, data)


def test_the_discount_applies_to_the_first_payment_only():
    qt = {"kind": "switch", "total": 85000}
    db = _db(organisations=[{"id": "o1", "partner_discount_pct": 5}, {"id": "o2"}], org_plan_orders=[])
    off = bill._partner_discount(db, "o1", qt)
    assert off["discount"] == 4250 and off["amount_due"] == 80750
    assert bill._partner_discount(db, "o2", qt) is None
    db.rows["org_plan_orders"].append({"id": "x", "org_id": "o1", "status": "paid"})
    assert bill._partner_discount(db, "o1", qt) is None


def test_a_consultant_hotels_trial_starts_at_setup_done_or_30_days_after_approval(monkeypatch):
    monkeypatch.setattr(svc, "_tell_owner", lambda *a, **k: None)
    db = _db(organisations=[{"id": "o1", "name": "Palm", "approval_status": "pending"}],
             org_plans=[{"id": "p1", "org_id": "o1", "kind": "tier", "key": "hotel_starter", "status": "active", "source": "free"}],
             hotel_signup_requests=[{"id": "r1", "org_id": "o1", "setup_choice": "consultant", "full_name": "Ada Obi", "email": "a@x.ng"}],
             hotel_consultants=[{"id": "c1", "name": "Sam", "phone": "08031234567", "active": True}])
    svc.approve(db, "o1", now=NOW)
    plan = db.rows["org_plans"][0]
    assert plan["paid_until"].startswith((NOW + timedelta(days=44)).date().isoformat())
    banner = svc.status(db, "o1", now=NOW)["trial"]
    assert banner["waiting_setup"] and banner["days_left"] == 14 and banner["starts_in"] == 30
    with pytest.raises(svc.SignupError):                       # no consultant yet
        consultants.set_status(db, "o1", "done", 14, now=NOW)
    out = consultants.introduce(db, "o1", "c1", lambda *a: True)
    assert out["whatsapp_link"].startswith("https://wa.me/2348031234567?text=") and out["setup_status"] == "connected"
    day = NOW + timedelta(days=5)
    consultants.set_status(db, "o1", "done", 14, now=day)
    assert plan["paid_until"].startswith((day + timedelta(days=14)).date().isoformat())
    assert "waiting_setup" not in svc.status(db, "o1", now=day)["trial"]


def test_setup_done_after_the_30_days_does_not_extend_the_trial():
    db = _db(org_plans=[{"id": "p1", "org_id": "o1", "kind": "tier", "status": "active", "source": "trial",
                         "paid_until": (NOW + timedelta(days=4)).isoformat()}],
             hotel_signup_requests=[{"id": "r1", "org_id": "o1", "setup_choice": "consultant", "consultant_id": "c1"}])
    consultants.set_status(db, "o1", "done", 14, now=NOW)
    assert db.rows["org_plans"][0]["paid_until"] == (NOW + timedelta(days=4)).isoformat()
