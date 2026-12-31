"""PARTNER-SIGNUP-3: what partners are owed, marking it paid, and the QR code."""
import pytest

from app.services import catalog_share_service as share
from app.services import hotel_partner_service as partners
from app.services import hotel_signup_service as svc
from tests.unit.test_hotel_signup_1 import Db


def _db():
    order = lambda i, org, kobo, when, status="paid": {"id": i, "org_id": org, "paid_kobo": kobo, "paid_at": when, "status": status}
    return Db(hotel_partners=[{"id": "pt1", "code": "ABC123", "name": "Ade Laptops", "active": True}],
              hotel_signup_settings=[{"id": 1}], hotel_partner_payouts=[],
              organisations=[{"id": "o1", "partner_id": "pt1", "name": "Palm"}, {"id": "o2", "partner_id": None, "name": "Other"}],
              org_plan_orders=[order("a", "o1", 3800000, "2027-01-03T10:00:00Z"), order("b", "o1", 4000000, "2027-02-03T10:00:00Z"),
                               order("c", "o2", 4000000, "2027-02-03T10:00:00Z"), order("d", "o1", 4000000, "2027-03-03", "pending")])


def _one(db):
    return partners.listing(db)["partners"][0]


def test_first_payment_earns_ten_percent_and_later_ones_five():
    p = _one(_db())
    assert [(r["order_id"], r["rate_pct"], r["earned_kobo"]) for r in p["earnings"]] == [("b", 5, 200000), ("a", 10, 380000)]
    assert p["owed_kobo"] == 580000 and p["paid_kobo"] == 0


def test_marking_paid_is_recorded_once_and_keeps_its_amount():
    db = _db()
    data = {"order_ids": ["a"], "paid_on": "2026-01-05", "method": "Bank transfer"}
    assert partners.mark_paid(db, "pt1", data) == {"count": 1, "amount_kobo": 380000}
    with pytest.raises(svc.SignupError):
        partners.mark_paid(db, "pt1", data)
    partners.save_terms(db, {"partner_first_pct": 20})
    p = _one(db)
    assert p["paid_kobo"] == 380000 and p["owed_kobo"] == 200000


def test_marking_paid_refuses_bad_input_and_other_hotels():
    db = _db()
    good = {"order_ids": ["a"], "paid_on": "2026-01-05", "method": "Cash"}
    for change in ({"order_ids": []}, {"order_ids": ["c"]}, {"order_ids": ["d"]}, {"paid_on": "2099-01-01"}, {"paid_on": "x"}, {"method": ""}):
        with pytest.raises(svc.SignupError):
            partners.mark_paid(db, "pt1", {**good, **change})
    assert _one(db)["paid_kobo"] == 0


def test_the_qr_opens_the_partners_page(monkeypatch):
    monkeypatch.setattr(share, "base_url", lambda: "https://opsra.test")
    out = partners.qr(_db(), "pt1")
    assert out["link"] == "https://opsra.test/go/ABC123" and out["svg"].startswith("<svg")
    with pytest.raises(svc.SignupError):
        partners.qr(_db(), "nope")
