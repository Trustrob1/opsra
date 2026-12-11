"""HR-3: clock in with the daily code, late and absent, head corrections, and shift handover."""
from datetime import datetime, timedelta

import pytest

from app.services import hr_attendance_service as a
from app.services import hr_service as hr
from app.services import hr_time_service as t
from tests.unit import test_hr_1 as base
from tests.unit import test_hr_2 as two
from tests.unit.test_hr_1 import ORG, OWNER, TODAY, refused, who
from tests.unit.test_hr_2 import BOSS, FEMI, KEMI, put, ready


class Q(two.Q):
    def order(self, *a, **k): return self
    def range(self, a, b): self.rng = (a, b); return self

    def execute(self):
        res = super().execute()
        if getattr(self, "rng", None):
            res.data = res.data[self.rng[0]:self.rng[1] + 1]
        return res


class DB(base.DB):
    def table(self, name): return Q(self, name)


Y = TODAY - timedelta(days=1)


def at(day, hhmm):
    return datetime.fromisoformat(f"{day.isoformat()}T{hhmm}:00").replace(tzinfo=a.LAGOS)


class Clock:
    now = at(TODAY, "06:52")


@pytest.fixture()
def db(monkeypatch):
    Clock.now = at(TODAY, "06:52")
    monkeypatch.setattr(hr, "_today", lambda: Clock.now.date())
    monkeypatch.setattr(a, "_clock", lambda: Clock.now)
    d = DB()
    d.t["users"].append({"id": "u-boss", "org_id": ORG, "full_name": "Bola", "is_active": True, "roles": base.role()})
    return d


def setup(db, kemi="day", femi="night"):
    ids = ready(db)
    for day in (Y, TODAY):
        put(db, ids["u-kemi"], day, shift=kemi)
        put(db, ids["u-femi"], day, shift=femi)
    t.publish(db, BOSS, "d-bar", Y.isoformat())
    return ids


def code(db):
    return a.code(db, OWNER)["code"]


def rec(db, sid, day=TODAY):
    return next(r for r in db.t["hr_attendance"] if r["staff_id"] == sid and r["day"] == day.isoformat())


def wrong(db):
    return "0000" if code(db) != "0000" else "1111"


def test_only_hr_and_heads_see_the_code_and_it_changes_each_morning(db):
    setup(db)
    refused(lambda: a.code(db, KEMI), 403)
    first = code(db)
    assert len(first) == 4 and a.code(db, BOSS)["code"] == first
    Clock.now = at(TODAY + timedelta(days=1), "03:59")
    assert code(db) == first
    seen = {first}
    for i in range(2, 6):
        Clock.now = at(TODAY + timedelta(days=i), "05:00")
        seen.add(code(db))
    assert len(seen) > 1


def test_clock_in_needs_the_code_and_marks_lateness(db):
    ids = setup(db)
    refused(lambda: a.clock_in(db, KEMI, wrong(db)))
    Clock.now = at(TODAY, "07:24")
    assert a.clock_in(db, KEMI, code(db)) == {"clock_in": "07:24", "late_min": 24}
    assert rec(db, ids["u-kemi"])["shift"]["name"] == "Day"
    refused(lambda: a.clock_in(db, KEMI, code(db)), 409)
    mine = a.my_clock(db, KEMI)
    assert mine["state"] == "in" and mine["late_min"] == 24


def test_too_many_wrong_codes_stops_the_day(db):
    setup(db)
    for _ in range(a.MAX_CODE_TRIES):
        refused(lambda: a.clock_in(db, KEMI, wrong(db)))
    refused(lambda: a.clock_in(db, KEMI, code(db)), 429)


def test_a_night_shift_stays_on_the_day_it_starts(db):
    ids = setup(db)
    Clock.now = at(Y, "18:55")
    a.clock_in(db, FEMI, code(db))
    Clock.now = at(TODAY, "07:02")
    assert a.my_clock(db, FEMI)["state"] == "in"
    assert a.clock_out(db, FEMI, {})["clock_out"] == "07:02"
    r = rec(db, ids["u-femi"], Y)
    assert r["clock_out"] and a._hours(r) == 12.12


def test_forgetting_to_clock_out_shows_and_does_not_block_tomorrow(db):
    ids = setup(db)
    Clock.now = at(Y, "07:00")
    a.clock_in(db, KEMI, code(db))
    Clock.now = at(TODAY, "08:00")
    board = a.today(db, OWNER)
    assert any(x["kind"] == "no_out" and x["staff_id"] == ids["u-kemi"] for x in board["attention"])
    assert a.clock_in(db, KEMI, code(db))["late_min"] == 60


def test_today_shows_who_is_late_or_missing(db):
    ids = setup(db, femi="day")
    Clock.now = at(TODAY, "07:20")
    a.clock_in(db, KEMI, code(db))
    board = a.today(db, BOSS)
    people = {p["id"]: p for p in board["departments"][0]["people"]}
    assert people[ids["u-kemi"]]["state"] == "late" and people[ids["u-femi"]]["state"] == "not_in"
    assert board["totals"]["on_duty"] == 1 and board["totals"]["not_in"] == 1


def test_a_head_marks_someone_in_with_a_reason_but_not_themselves(db):
    ids = setup(db, femi="day")
    Clock.now = at(TODAY, "09:00")
    body = {"staff_id": ids["u-femi"], "day": TODAY.isoformat(), "time_in": "07:05", "reason": "No phone"}
    refused(lambda: a.mark(db, KEMI, body), 403)
    refused(lambda: a.mark(db, BOSS, {**body, "reason": " "}))
    refused(lambda: a.mark(db, BOSS, {**body, "time_out": None, "time_in": "10:00"}))
    a.mark(db, BOSS, body)
    a.mark(db, BOSS, {**body, "time_in": "07:00", "reason": "Gate log"})
    r = rec(db, ids["u-femi"])
    assert r["in_by"] == "head" and [c["reason"] for c in r["changes"]] == ["No phone", "Gate log"]
    assert r["changes"][1]["was_in"] == "07:05" and r["changes"][1]["by"] == "Bola"
    refused(lambda: a.mark(db, BOSS, {**body, "staff_id": ids["u-boss"]}), 403)


def test_absences_start_the_day_after_attendance_was_first_used(db):
    ids = setup(db, femi="day")
    a.clock_in(db, KEMI, code(db))
    Clock.now = at(TODAY, "21:00")
    assert a.month(db, OWNER, view="absent")["total"] == 0
    put(db, ids["u-femi"], TODAY + timedelta(days=1))
    t.publish(db, BOSS, "d-bar", (TODAY + timedelta(days=1)).isoformat())
    Clock.now = at(TODAY + timedelta(days=1), "20:00")
    out = a.month(db, OWNER, view="absent")
    assert [p["id"] for p in out["items"]] == [ids["u-femi"]] and out["items"][0]["absent"] == 1
    days = a.person_month(db, BOSS, ids["u-femi"])["days"]
    assert days[0]["absent"] is True
    refused(lambda: a.person_month(db, KEMI, ids["u-femi"]), 403)
    content, name = a.export(db, OWNER)
    assert content[:2] == b"PK" and name.startswith("attendance-2026-12")


def test_handover_is_written_at_clock_out_and_received_by_the_next_shift(db):
    setup(db)
    a.save_checklist(db, BOSS, {"department_id": "d-bar", "on": True, "items": [{"label": "Bar key"}, {"label": "Till clean"}]})
    key = db.t["organisations"][0]["departments"][0]["handover_items"][0]["id"]
    assert db.t["organisations"][0]["departments"][0]["kept"] == 1
    Clock.now = at(Y, "18:55")
    a.clock_in(db, FEMI, code(db))
    Clock.now = at(TODAY, "06:55")
    a.clock_in(db, KEMI, code(db))
    Clock.now = at(TODAY, "07:02")
    refused(lambda: a.clock_out(db, FEMI, {"issues": [{"title": " "}]}))
    assert a.clock_out(db, FEMI, {"note": "Quiet night", "ticks": [key], "issues": [{"title": "Fridge not cooling"}]})["handover"]
    mine = a.my_clock(db, KEMI)
    assert mine["handover"]["notes"][0]["text"] == "Quiet night" and [x["done"] for x in mine["handover"]["ticks"]] == [True, False]
    assert [i["title"] for i in mine["issues"]] == ["Fridge not cooling"]
    refused(lambda: a.receive(db, FEMI, mine["handover"]["id"], None), 403)
    a.receive(db, KEMI, mine["handover"]["id"], "Till was not clean")
    refused(lambda: a.receive(db, KEMI, mine["handover"]["id"], None), 409)
    assert any(n["title"] == "Kemi found a problem at handover" for n in db.t["notifications"])
    view = a.handovers(db, BOSS, "d-bar", Y.isoformat())
    assert view["handovers"][0]["state"] == "received" and view["handovers"][0]["problem"] == "Till was not clean"
    a.done_issue(db, KEMI, view["issues"][0]["id"])
    assert a.my_clock(db, KEMI)["issues"] == []


def test_every_route_answers_through_the_api(db):
    from fastapi.testclient import TestClient

    from app.database import get_supabase
    from app.dependencies import get_current_org
    from app.main import app

    ids = setup(db)
    who_now = {"org": OWNER}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: who_now["org"]
    try:
        c = TestClient(app)
        sid = str(ids["u-kemi"])
        for path in ("/hr/my/clock", "/hr/code", "/hr/attendance/today", "/hr/attendance", "/hr/attendance/export",
                     "/hr/handovers?department_id=d-bar"):
            r = c.get(f"/api/v1{path}")
            assert r.status_code == 200, (path, r.text)
        assert c.put("/api/v1/hr/attendance-rules", json={"late_after_min": 10}).status_code == 200
        assert c.put("/api/v1/hr/handover-checklist", json={"department_id": "d-bar", "items": [{"label": "Key"}]}).status_code == 200
        assert c.post("/api/v1/hr/issues", json={"department_id": "d-bar", "title": "Leak"}).status_code == 200
        assert c.post("/api/v1/hr/issues", json={"title": "x", "org_id": "other"}).status_code == 422
        who_now["org"] = KEMI
        assert c.post("/api/v1/hr/my/clock-in", json={"code": wrong(db)}).status_code == 422
        assert c.post("/api/v1/hr/my/clock-in", json={"code": code(db)}).status_code == 200
        assert c.post("/api/v1/hr/my/clock-out", json={"note": "bye"}).status_code == 200
        assert c.get("/api/v1/hr/code").status_code == 403
        assert c.get("/api/v1/hr/attendance/export").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_a_missed_shift_reads_absent_and_unrostered_work_is_counted_apart(db):
    ids = setup(db, femi="day")
    Clock.now = at(TODAY, "20:00")
    people = {p["id"]: p for p in a.today(db, OWNER)["departments"][0]["people"]}
    assert people[ids["u-femi"]]["state"] == "absent"
    Clock.now = at(TODAY + timedelta(days=1), "09:00")
    a.clock_in(db, KEMI, code(db))
    row = next(p for p in a.month(db, OWNER)["items"] if p["id"] == ids["u-kemi"])
    assert (row["worked"], row["extra"]) == (0, 1)
