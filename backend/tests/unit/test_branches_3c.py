"""BRANCHES-3c: one guest line across branches; a person limited to a branch sees only that branch's stays."""
from app.services import guest_list_service as guest_list
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, DB


def _world():
    db = DB()
    one, two = (hosp.create_property(db, ORG, {"name": n}) for n in ("One", "Two"))
    for n, (prop, name, phone, day, status) in enumerate((
            (one, "Chioma", "0803 111 2222", "2026-12-20", "checked_out"),
            (two, "Chioma O", "+234 803 111 2222", "2026-12-22", "checked_in"),
            (two, "Ngozi", "08030000001", "2026-12-01", "checked_out"),
            (one, "Walk in", None, "2026-12-02", "checked_out"),
            (one, "Walk in", None, "2026-12-03", "checked_out"),
            (one, "Later", "08055555555", "2027-01-05", "confirmed"))):
        db.table("reservations").insert({"org_id": ORG, "property_id": prop["id"], "guest_name": name, "guest_phone": phone,
                                         "check_in": day, "check_out": day, "status": status, "unit_id": f"u{n}"}).execute()
    return db, one["id"], two["id"]


def test_one_line_per_person_with_a_tag_for_each_branch():
    db, one, two = _world()
    out = guest_list.guests(db, ORG)
    assert [g["name"] for g in out["guests"]] == ["Chioma O", "Walk in", "Walk in", "Ngozi"]   # future bookings are not stays
    chioma = out["guests"][0]
    assert chioma["stays"] == 2 and {b["property_id"] for b in chioma["branches"]} == {one, two}


def test_branch_filter_and_search():
    db, one, two = _world()
    assert [g["name"] for g in guest_list.guests(db, ORG, property_id=two)["guests"]] == ["Chioma O", "Ngozi"]
    assert [g["name"] for g in guest_list.guests(db, ORG, q="0803 111")["guests"]] == ["Chioma O"]
    assert [g["name"] for g in guest_list.guests(db, ORG, q="ngo")["guests"]] == ["Ngozi"]


def test_limited_staff_see_only_their_branches_stays():
    db, one, two = _world()
    out = guest_list.guests(db, ORG, branches=frozenset({one}))
    assert [b["id"] for b in out["branches"]] == [one]
    chioma = next(g for g in out["guests"] if g["name"] == "Chioma")
    assert chioma["stays"] == 1 and [h["property_id"] for h in chioma["history"]] == [one]
    assert "Ngozi" not in [g["name"] for g in out["guests"]]
    assert guest_list.guests(db, ORG, branches=frozenset({one}), property_id=two)["total"] == 0
