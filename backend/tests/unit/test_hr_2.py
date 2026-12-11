"""HR-2: roster draft and publish, leave balances and approval, shift swaps, who may do what."""
from datetime import timedelta

import pytest

from app.services import hr_service as hr
from app.services import hr_time_service as t
from tests.unit import test_hr_1 as base
from tests.unit.test_hr_1 import ORG, OWNER, TODAY, refused, who


class Q(base.Q):
    def gte(self, c, v): self.f.append((c, "gte", v)); return self
    def lte(self, c, v): self.f.append((c, "lte", v)); return self
    def gt(self, c, v): self.f.append((c, "gt", v)); return self

    def _match(self, r):
        for c, o, v in self.f:
            x = r.get(c)
            if o == "gte" and (x is None or str(x) < str(v)): return False
            if o == "lte" and (x is None or str(x) > str(v)): return False
            if o == "gt" and (x is None or str(x) <= str(v)): return False
        keep, self.f = self.f, [f for f in self.f if f[1] not in ("gte", "lte", "gt")]
        ok = super()._match(r)
        self.f = keep
        return ok


class DB(base.DB):
    def table(self, name): return Q(self, name)


MON = TODAY + timedelta(days=4)          # Monday 14 December 2026
KEMI, FEMI, BOSS = who("u-kemi"), who("u-femi"), who("u-boss")


@pytest.fixture()
def db(monkeypatch):
    monkeypatch.setattr(hr, "_today", lambda: TODAY)
    d = DB()
    d.t["users"].append({"id": "u-boss", "org_id": ORG, "full_name": "Bola", "is_active": True, "roles": base.role()})
    return d


def ready(db):
    """Bola heads the bar, Kemi and Femi work in it, with a day and a night shift."""
    hr.setup(db, OWNER)
    ids = {s.get("user_id"): s["id"] for s in db.t["hr_staff"]}
    for uid in ("u-boss", "u-kemi", "u-femi"):
        hr.update_staff(db, OWNER, ids[uid], {"department_id": "d-bar"})
    hr.save_department(db, OWNER, {"head_staff_id": ids["u-boss"], "areas": ["Bar"],
                                   "shifts": [{"id": "day", "name": "Day", "start": "07:00", "end": "19:00", "min_staff": 2},
                                              {"id": "night", "name": "Night", "start": "19:00", "end": "07:00", "min_staff": 0}]}, "d-bar")
    return ids


def put(db, sid, day, kind="shift", shift="day", org=BOSS, week=False):
    t.set_cell(db, org, {"department_id": "d-bar", "staff_id": sid, "day": day.isoformat(), "kind": kind, "shift_id": shift,
                         "rest_of_week": week})


def person(view, sid):
    return next(p for p in view["people"] if p["id"] == sid)


def leave_type(db, name):
    t._types(db, ORG)
    return next(x["id"] for x in db.t["hr_leave_types"] if x["name"] == name)


def ask(db, org, first, last, name="Annual leave", **extra):
    return t.create_request(db, org, {"kind": "leave", "leave_type_id": leave_type(db, name), "date_from": first.isoformat(),
                                      "date_to": last.isoformat(), **extra})


def test_who_may_see_and_change_a_roster(db):
    ids = ready(db)
    assert t.me(db, BOSS)["head_of"] == ["d-bar"] and t.me(db, BOSS)["manage"] is False
    assert t.me(db, KEMI) == {"staff_id": ids["u-kemi"], "my_work": True, "manage": False, "head_of": [], "advances": False}
    assert [d["id"] for d in t.team(db, BOSS)["departments"]] == ["d-bar"]
    refused(lambda: t.roster(db, KEMI, "d-bar"), 403)
    refused(lambda: put(db, ids["u-femi"], MON, org=KEMI), 403)
    refused(lambda: t.team(db, KEMI), 403)
    refused(lambda: put(db, ids["u-hr"], MON))          # not in this department


def test_draft_is_hidden_until_published_then_people_are_told(db):
    ids = ready(db)
    put(db, ids["u-kemi"], MON, week=True)
    put(db, ids["u-femi"], MON, "shift", "night")
    view = t.roster(db, BOSS, "d-bar", MON.isoformat())
    assert view["changed"] == 8 and view["published"] is False and person(view, ids["u-kemi"])["shifts"] == 7
    assert view["cover"][0]["counts"][0] == 1 and view["cover"][1]["counts"][0] == 1
    assert t.my_work(db, KEMI, MON.isoformat())["shifts"][0]["cell"] is None
    done = t.publish(db, BOSS, "d-bar", MON.isoformat())
    assert done["told"] == 2 and t.my_work(db, KEMI, MON.isoformat())["shifts"][0]["cell"]["name"] == "Day"
    assert {n["user_id"] for n in db.t["notifications"]} == {"u-kemi", "u-femi"}
    put(db, ids["u-kemi"], MON, "off")
    assert t.my_work(db, KEMI, MON.isoformat())["shifts"][0]["cell"]["kind"] == "shift"      # still the published one
    assert t.publish(db, BOSS, "d-bar", MON.isoformat())["changed"] == 1
    put(db, ids["u-kemi"], MON, "clear")
    t.publish(db, BOSS, "d-bar", MON.isoformat())
    assert t.my_work(db, KEMI, MON.isoformat())["shifts"][0]["cell"] is None


def test_copy_last_week_fills_only_empty_boxes(db):
    ids = ready(db)
    put(db, ids["u-kemi"], MON, week=True)
    nxt = MON + timedelta(days=7)
    put(db, ids["u-kemi"], nxt, "off")
    assert t.copy_week(db, BOSS, "d-bar", nxt.isoformat())["copied"] == 6
    cells = person(t.roster(db, BOSS, "d-bar", nxt.isoformat()), ids["u-kemi"])["cells"]
    assert cells[0]["cell"]["kind"] == "off" and cells[1]["cell"]["shift_id"] == "day"


def test_leave_skips_off_days_and_holidays_and_waits_for_the_head(db):
    ids = ready(db)
    put(db, ids["u-kemi"], MON + timedelta(days=1), "off")
    t.set_holiday(db, OWNER, add={"date": (MON + timedelta(days=2)).isoformat(), "name": "Holiday"})
    c = t.check(db, KEMI, {"leave_type_id": leave_type(db, "Annual leave"), "date_from": MON.isoformat(), "date_to": (MON + timedelta(days=3)).isoformat()})
    assert c["days"] == 2 and c["left"] == 12 and c["left_after"] == 10 and c["goes_to"] == "Bola"
    made = ask(db, KEMI, MON, MON + timedelta(days=3))
    assert made["status"] == "waiting" and db.t["notifications"][-1]["user_id"] == "u-boss"
    refused(lambda: ask(db, KEMI, MON, MON))                                      # overlaps
    refused(lambda: t.decide(db, KEMI, made["id"], True), 403)                     # not her own
    refused(lambda: t.decide(db, FEMI, made["id"], True), 403)                     # a colleague
    t.decide(db, BOSS, made["id"], True)
    assert next(b for b in t.my_work(db, KEMI)["balances"] if b["name"] == "Annual leave")["left"] == 10
    cells = person(t.roster(db, BOSS, "d-bar", MON.isoformat()), ids["u-kemi"])["cells"]
    assert cells[0]["leave"] is True and cells[1]["leave"] is False
    assert t.away(db, OWNER, MON.isoformat()[:7])["items"][0]["name"] == "Kemi"
    refused(lambda: t.decide(db, BOSS, made["id"], False), 409)                    # answered already
    refused(lambda: t.cancel(db, KEMI, made["id"]), 403)                           # approved: only the head
    t.cancel(db, BOSS, made["id"])
    assert next(b for b in t.my_work(db, KEMI)["balances"] if b["name"] == "Annual leave")["left"] == 12


def test_limits_notes_and_recording_for_someone_else(db):
    ids = ready(db)
    refused(lambda: ask(db, KEMI, MON, MON + timedelta(days=20)))                  # more than 12 days
    refused(lambda: ask(db, KEMI, MON, MON + timedelta(days=3), "Sick leave"))     # over 2 days needs a note
    assert ask(db, KEMI, MON, MON + timedelta(days=3), "Sick leave", file_path=f"{ORG}/u-kemi/a.jpg")["status"] == "waiting"
    refused(lambda: ask(db, KEMI, MON + timedelta(days=9), MON + timedelta(days=9), staff_id=ids["u-femi"]), 403)
    made = ask(db, BOSS, MON, MON, "Sick leave", staff_id=ids["u-femi"], approve_now=True)
    assert made["status"] == "approved"
    refused(lambda: ask(db, BOSS, MON + timedelta(days=9), MON + timedelta(days=9), approve_now=True), 403)  # own leave


def test_a_short_shift_is_warned_about(db):
    ids = ready(db)
    for uid in ("u-kemi", "u-femi"):
        put(db, ids[uid], MON)
    c = t.check(db, KEMI, {"leave_type_id": leave_type(db, "Annual leave"), "date_from": MON.isoformat(), "date_to": MON.isoformat()})
    assert c["warnings"] == ["Day shift on Mon 14 Dec would have 1, needs 2."]
    put(db, ids["u-femi"], MON, "off")
    assert any(a["kind"] == "short" for a in t.today(db, OWNER)["attention"])


def test_today_keeps_the_persons_name_next_to_the_shift(db):
    ids = ready(db)
    put(db, ids["u-kemi"], TODAY)
    t.publish(db, BOSS, "d-bar", TODAY.isoformat())
    row = t.today(db, OWNER)["departments"][0]["working"][0]
    assert row["name"] == "Kemi" and row["shift"] == "Day"


def test_swap_asks_the_colleague_then_the_head_and_exchanges_the_shifts(db):
    ids = ready(db)
    put(db, ids["u-kemi"], MON)
    put(db, ids["u-femi"], MON, "shift", "night")
    refused(lambda: t.create_request(db, KEMI, {"kind": "swap", "day": MON.isoformat(), "with_staff_id": ids["u-femi"]}))  # not published
    t.publish(db, BOSS, "d-bar", MON.isoformat())
    assert [c["name"] for c in t.swap_choices(db, KEMI, MON.isoformat())] == ["Bola", "Femi"]
    made = t.create_request(db, KEMI, {"kind": "swap", "day": MON.isoformat(), "with_staff_id": ids["u-femi"]})
    assert made["status"] == "asked_colleague" and t.my_work(db, FEMI)["asked_me"][0]["name"] == "Kemi"
    refused(lambda: t.decide(db, BOSS, made["id"], True), 409)
    refused(lambda: t.colleague_answer(db, KEMI, made["id"], True), 403)
    t.colleague_answer(db, FEMI, made["id"], True)
    t.decide(db, BOSS, made["id"], True)
    assert t.my_work(db, KEMI, MON.isoformat())["shifts"][0]["cell"]["name"] == "Night"
    assert t.my_work(db, FEMI, MON.isoformat())["shifts"][0]["cell"]["name"] == "Day"


def test_other_requests_and_leaving_tidies_up(db):
    ids = ready(db)
    put(db, ids["u-kemi"], MON)
    made = t.create_request(db, KEMI, {"kind": "other", "title": "New uniform"})
    assert t.list_requests(db, BOSS)["items"][0]["can_decide"] is True and t.list_requests(db, BOSS)["total"] == 1
    hr.deactivate(db, OWNER, ids["u-kemi"], {"action": "leave", "date": TODAY.isoformat(), "reason": "resigned"})
    assert not [r for r in db.t["hr_roster"] if r["staff_id"] == ids["u-kemi"]]
    assert next(r for r in db.t["hr_requests"] if r["id"] == made["id"])["status"] == "cancelled"


def test_settings_start_with_suggestions_and_only_hr_changes_them(db):
    ready(db)
    s = t.leave_settings(db, OWNER)
    assert [x["name"] for x in s["types"]] == [x["name"] for x in t.DEFAULT_TYPES]
    refused(lambda: t.leave_settings(db, BOSS), 403)
    t.save_type(db, OWNER, {"days_per_year": 20}, s["types"][0]["id"])
    t.save_rules(db, OWNER, {"warn_short": False})
    again = t.leave_settings(db, OWNER)
    assert again["types"][0]["days_per_year"] == 20 and again["rules"]["warn_short"] is False
    refused(lambda: t.save_type(db, OWNER, {"name": "Sick leave"}))
