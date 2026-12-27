"""HOTEL-CHECKS-1: the checks before approval, practice, and the approval block."""
import pytest
from fastapi import HTTPException

from app.services import hotel_approval_service as approval
from app.services import hotel_checks_service as svc

ORG, P1, P2 = "o1", "p1", "p2"


class _Q:
    def __init__(self, db, name):
        self.db, self.name, self.filters, self.patch = db, name, [], None

    def select(self, *a, **k): return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self

    def eq(self, col, val):
        self.filters.append((col, val))
        return self

    def update(self, patch):
        self.patch = patch
        return self

    def execute(self):
        rows = [r for r in self.db.tables.get(self.name, []) if all(str(r.get(c)) == str(v) for c, v in self.filters)]
        if self.patch is not None:
            for r in rows:
                r.update(self.patch)
        return type("R", (), {"data": rows})()


class _DB:
    def __init__(self, **tables): self.tables = tables
    def table(self, name): return _Q(self, name)


def _row(**kw):
    return {"org_id": ORG, "is_active": True, **kw}


def _db(**over):
    tables = {
        "organisations": [{"id": ORG}],
        "properties": [_row(id=P1, name="Gwarinpa"), _row(id=P2, name="Wuse")],
        "unit_types": [_row(id="t1", property_id=P1, name="Standard", base_rate_kobo=1500000)],
        "units": [_row(id="u1", property_id=P1), _row(id="u2", property_id=P2)],
        "menu_items": [_row(id="m1", property_id=P1, name="Jollof", category="Food", outlet="restaurant", price_kobo=300000),
                       _row(id="m2", property_id=P2, name="Jollof", category="Food", outlet="restaurant", price_kobo=300000)],
        "roles": [_row(id="r0", template="owner", permissions={}), _row(id="r1", template="sales_agent", permissions={})],
        "users": [_row(id="boss", role_id="r0", full_name="Boss"), _row(id="ada", role_id="r1", full_name="Ada")],
        "user_properties": [_row(user_id="ada", property_id=P1)],
        "payment_accounts": [{"org_id": ORG, "property_id": p, "kind": "bank", "active": True} for p in (P1, P2)],
        "hotel_setup_plans": [], "products": [],
    }
    tables.update(over)
    return _DB(**tables)


def _by_key(out):
    return {c["key"]: c for c in out["required"] + out["advice"]}


def test_a_complete_hotel_passes():
    out = svc.checks(_db(), ORG)
    assert out["ok"] and out["must_fix"] == 0
    assert out["practice"] == {"booking": False, "order": False}


def test_a_branch_without_a_bank_account_stops_approval():
    one = [{"org_id": ORG, "property_id": P1, "kind": "bank", "active": True}]
    out = svc.checks(_db(payment_accounts=one), ORG)
    assert not out["ok"] and out["must_fix"] == 1
    assert "bank" in [c["key"] for c in out["required"]]
    assert "Wuse" in _by_key(out)["bank"]["detail"]


def test_nothing_created_cannot_pass():
    out = svc.checks(_db(properties=[], unit_types=[], units=[], menu_items=[]), ORG)
    assert not out["ok"]
    assert _by_key(out)["rooms"]["fix"] == "create" and not _by_key(out)["prices"]["ok"]


def test_fewer_rooms_than_the_plan_fails():
    plan = {"org_id": ORG, "plan": {"branches": [{"property_id": P1, "room_types": [{"count": 3}]}]}}
    rooms = _by_key(svc.checks(_db(hotel_setup_plans=[plan]), ORG))["rooms"]
    assert not rooms["ok"] and "Gwarinpa 1 of 3" in rooms["detail"]


def test_zero_price_and_missing_category_fail():
    db = _db(unit_types=[_row(id="t1", property_id=P1, name="Deluxe", base_rate_kobo=0)],
             menu_items=[_row(id="m1", property_id=P1, name="Pepper soup", category="", outlet="restaurant", price_kobo=100)])
    out = svc.checks(db, ORG)
    k = _by_key(out)
    assert out["must_fix"] == 2
    assert "Deluxe" in k["prices"]["detail"] and k["menu"]["detail"] == "Pepper soup has no category"


def test_staff_need_a_job_and_with_two_branches_a_branch():
    db = _db(user_properties=[], users=[_row(id="ada", role_id="r1", full_name="Ada", email="ada@x.ng"), _row(id="bo", role_id=None, full_name="Bo"),
                                        _row(id="bot", role_id=None, full_name="Bot", is_system_user=True),
                                        _row(id="cy", role_id="r1", full_name="Cy", email="cy@x.ng")],      # chosen for every branch
             hotel_setup_plans=[{"org_id": ORG, "plan": {"staff": [{"email": "ada@x.ng", "branch": "b1"}, {"email": "cy@x.ng", "branch": ""}]}}])
    staff = _by_key(svc.checks(db, ORG))["staff"]
    assert not staff["ok"] and staff["detail"] == "No job: Bo; No branch: Ada"


def test_menu_differences_and_duplicates_are_advice():
    menu = [_row(id="m1", property_id=P1, name="Chapman", category="Drinks", outlet="bar", price_kobo=1),
            _row(id="m2", property_id=P1, name="Chapman", category="Drinks", outlet="bar", price_kobo=1),
            _row(id="m3", property_id=P2, name="Water", category="Drinks", outlet="bar", price_kobo=1)]
    out = svc.checks(_db(menu_items=menu), ORG)
    assert out["ok"]
    k = _by_key(out)
    assert "Chapman is sold in Gwarinpa only" in k["menu_gaps"]["detail"]
    assert k["duplicates"]["detail"] == "chapman"


def test_practice_is_remembered_and_nothing_else_is_written():
    db = _db()
    out = svc.save_practice(db, ORG, ["booking", "nonsense"])
    assert out["practice"] == {"booking": True, "order": False}
    assert list(db.tables["organisations"][0]) == ["id", "practice_checks"]
    with pytest.raises(Exception):
        svc.save_practice(db, ORG, ["nonsense"])


def test_a_waiting_hotel_may_save_practice():
    assert approval.is_setup_call("/api/v1/hospitality/checks/practice")


@pytest.mark.parametrize("found,status", [(None, 503), ({"ok": False, "required": [{"ok": False, "title": "T", "detail": "d"}]}, 409)])
def test_approve_is_refused(monkeypatch, found, status):
    from app.routers import hotel_signup as router
    monkeypatch.setattr(router, "_checks", lambda db, org_id: found)
    monkeypatch.setattr(router.svc, "approve", lambda *a: pytest.fail("approved"))
    with pytest.raises(HTTPException) as e:
        router.approve_hotel(ORG, None, db=None)
    assert e.value.status_code == status
