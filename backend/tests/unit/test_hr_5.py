"""HR-5: Lead Assignment takes who is on duty from the published HR roster, with the shift windows as backup."""
from datetime import date, datetime

import pytest

from app.services import hr_time_service as hrt
from app.services import lead_assignment_service as las
from tests.unit.test_expense_1 import Q

ORG = "org-1"
DEPT = "d-sales"
SHIFT_DAY = {"kind": "shift", "start": "09:00", "end": "18:00"}
SHIFT_NIGHT = {"kind": "shift", "start": "22:00", "end": "06:00"}


class DB:
    def __init__(self):
        self.t = {"organisations": [{"id": ORG, "lead_roster_department_id": DEPT, "departments": [{"id": DEPT, "name": "Sales", "is_active": True}]}],
                  "hr_staff": [], "hr_roster": [], "hr_requests": [], "users": []}

    def table(self, name): return Q(self, name)


def person(db, sid, name, uid=None):
    db.t["hr_staff"].append({"id": sid, "org_id": ORG, "full_name": name, "department_id": DEPT, "status": "active", "user_id": uid or f"u-{sid}"})
    db.t["users"].append({"id": uid or f"u-{sid}", "org_id": ORG, "is_active": True, "full_name": name})


def rostered(db, sid, day, cell, published=True):
    db.t["hr_roster"].append({"org_id": ORG, "staff_id": sid, "day": day, "cell": cell, "published": cell if published else None})


def at(day, hh, mm=0):
    y, m, d = map(int, day.split("-"))
    return datetime(y, m, d, hh, mm)


WED = "2026-12-16"      # a Wednesday; the week runs 14 to 20 December


def test_who_is_on_now_follows_the_published_roster():
    db = DB()
    person(db, "s1", "Maryanne"); person(db, "s2", "Tolu")
    rostered(db, "s1", WED, SHIFT_DAY)
    rostered(db, "s2", WED, SHIFT_NIGHT)
    v = hrt.duty_view(db, ORG, DEPT, at(WED, 10))
    assert v["filled"] and [p["name"] for p in v["on_now"]] == ["Maryanne"]
    assert [p["name"] for p in hrt.duty_view(db, ORG, DEPT, at(WED, 23))["on_now"]] == ["Tolu"]


def test_a_night_shift_covers_the_hours_after_midnight():
    db = DB()
    person(db, "s2", "Tolu")
    rostered(db, "s2", "2026-12-15", SHIFT_NIGHT)
    assert [p["name"] for p in hrt.duty_view(db, ORG, DEPT, at(WED, 2))["on_now"]] == ["Tolu"]
    assert hrt.duty_view(db, ORG, DEPT, at(WED, 7))["on_now"] == []


def test_leave_and_drafts_do_not_count():
    db = DB()
    person(db, "s1", "Maryanne"); person(db, "s2", "Tolu"); person(db, "s3", "Draft only")
    for sid in ("s1", "s2"):
        rostered(db, sid, WED, SHIFT_DAY)
    rostered(db, "s3", WED, SHIFT_DAY, published=False)
    db.t["hr_requests"].append({"org_id": ORG, "staff_id": "s2", "kind": "leave", "status": "approved", "date_to": WED, "dates": [WED]})
    assert [p["name"] for p in hrt.duty_view(db, ORG, DEPT, at(WED, 10))["on_now"]] == ["Maryanne"]


def test_a_week_with_nothing_published_is_not_filled_in_and_gives_no_gaps():
    db = DB()
    person(db, "s1", "Maryanne")
    rostered(db, "s1", WED, SHIFT_DAY, published=False)
    v = hrt.duty_view(db, ORG, DEPT, at(WED, 10))
    assert v["filled"] is False and v["gaps"] == []


def test_gaps_are_the_hours_nobody_is_rostered():
    db = DB()
    person(db, "s1", "Maryanne")
    rostered(db, "s1", WED, SHIFT_DAY)
    gaps = [g for g in hrt.duty_view(db, ORG, DEPT, at(WED, 10))["gaps"] if g["day"] == WED]
    assert gaps == [{"day": WED, "from": "00:00", "to": "09:00"}, {"day": WED, "from": "18:00", "to": "00:00"}]


def test_roster_reps_is_empty_when_no_department_is_chosen_or_the_week_is_empty():
    db = DB()
    person(db, "s1", "Maryanne")
    rostered(db, "s1", WED, SHIFT_DAY)
    assert las.roster_reps(db, ORG, at(WED, 10)) == ["u-s1"]
    db.t["organisations"][0]["lead_roster_department_id"] = None
    assert las.roster_reps(db, ORG, at(WED, 10)) == []
    db.t["organisations"][0]["lead_roster_department_id"] = DEPT
    assert las.roster_reps(db, ORG, at("2026-12-23", 10)) == []                      # next week is not filled in


def test_choosing_a_department_checks_it_exists():
    db = DB()
    assert las.set_roster_department(db, ORG, DEPT)["department_id"] == DEPT
    with pytest.raises(ValueError):
        las.set_roster_department(db, ORG, "nope")
    assert las.set_roster_department(db, ORG, None)["department_id"] is None
