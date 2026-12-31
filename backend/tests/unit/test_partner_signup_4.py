"""PARTNER-SIGNUP-4: anyone can ask for a consultant, with or without a partner code."""
import pytest

from app.services import hotel_signup_service as svc
from tests.unit.test_partner_signup_1 import _db

ASK = {"setup_choice": "consultant", "area": "Lekki", "setup_mode": "remote", "share_consent": True}


def test_a_consultant_can_be_asked_for_without_a_partner_code():
    out = svc._partner_fields(_db(), ASK)
    assert out == {"setup_choice": "consultant", "setup_mode": "remote", "area": "Lekki", "share_consent": True}
    assert svc._partner_fields(_db(), {"setup_choice": "self"}) == {}


def test_the_consultant_details_are_still_checked_without_a_code():
    for change in ({"area": ""}, {"setup_mode": ""}, {"share_consent": False}):
        with pytest.raises(svc.SignupError):
            svc._partner_fields(_db(), {**ASK, **change})


def test_the_form_is_told_how_many_months_a_year_costs():
    assert svc.info(_db())["annual_months"] == 10
