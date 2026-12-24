"""BRANCHES-5: the branch chosen on a staff record limits what that person sees in the hotel."""
from app.services import hr_service as hr
from tests.unit.test_hr_1 import DB, ORG, OWNER, role

TWO = {"id": "p2", "org_id": ORG, "name": "Second"}


def _db():
    db = DB()
    db.t["properties"].append(dict(TWO))
    return db


def _branches(db, uid):
    return sorted(r["property_id"] for r in db.t.get("user_properties", []) if r["user_id"] == uid)


def test_new_staff_with_a_login_is_limited_to_their_branches():
    db = _db()
    hr.create_staff(db, OWNER, {"full_name": "Tina", "user_id": "u-femi", "property_id": "p1"})
    assert _branches(db, "u-femi") == ["p1"]


def test_changing_the_branches_on_the_record_changes_what_they_see():
    db = _db()
    staff = hr.create_staff(db, OWNER, {"full_name": "Tina", "user_id": "u-femi", "property_id": "p1"})["id"]
    hr.update_staff(db, OWNER, staff, {"property_id": "p1", "other_property_ids": ["p2"]})
    assert _branches(db, "u-femi") == ["p1", "p2"]
    hr.update_staff(db, OWNER, staff, {"property_id": "p2", "other_property_ids": []})
    assert _branches(db, "u-femi") == ["p2"]


def test_a_login_given_later_is_limited_too():
    db = _db()
    staff = hr.create_staff(db, OWNER, {"full_name": "Musa", "property_id": "p2"})["id"]
    hr.link_login(db, OWNER, staff, "u-femi")
    assert _branches(db, "u-femi") == ["p2"]


def test_the_owner_and_managers_are_not_limited():
    db = _db()
    db.user("u-femi")["roles"] = role("ops_manager")
    hr.create_staff(db, OWNER, {"full_name": "Boss", "user_id": "u-femi", "property_id": "p1"})
    hr.create_staff(db, OWNER, {"full_name": "Trust", "user_id": "u-owner", "property_id": "p1"})
    assert _branches(db, "u-femi") == [] and _branches(db, "u-owner") == []
