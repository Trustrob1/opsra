"""HR-4: salary advances (who sees them, paying, repaying, cash) and fixing a missed clock-in."""
from datetime import timedelta

import pytest

from app.services import cash_service as cash
from app.services import expense_service as exp
from app.services import hr_advance_service as adv
from app.services import hr_attendance_service as a
from app.services import invoice_service as inv
from tests.unit import test_hr_1 as base
from tests.unit import test_hr_3 as three
from tests.unit.test_hr_1 import ORG, OWNER, TODAY, refused, who
from tests.unit.test_hr_2 import BOSS, FEMI, KEMI
from tests.unit.test_hr_3 import Clock, Y, at, setup


class Q(three.Q):
    def gte(self, c, v): self.f.append((c, "gte", v)); return self
    def lte(self, c, v): self.f.append((c, "lte", v)); return self


class DB(base.DB):
    def table(self, name): return Q(self, name)


@pytest.fixture()
def db(monkeypatch):
    from app.services import hr_service as hr
    Clock.now = at(TODAY, "09:00")
    monkeypatch.setattr(hr, "_today", lambda: Clock.now.date())
    monkeypatch.setattr(a, "_clock", lambda: Clock.now)
    monkeypatch.setattr(inv, "today", lambda: Clock.now.date())
    monkeypatch.setattr(exp, "get_settings", lambda db, org_id: {**exp.DEFAULT_SETTINGS, "petty_cash_on": True})
    d = DB()
    d.t["users"].append({"id": "u-boss", "org_id": ORG, "full_name": "Bola", "is_active": True, "roles": base.role()})
    d.t["cash_moves"] = [{"id": "m0", "org_id": ORG, "kind": "topup", "amount": 85000, "source": "owner", "entry_on": TODAY.isoformat(),
                          "created_at": "0", "region": ""}]
    return d


def box(db):
    return float(cash.balance(db, ORG))


def ask(db, org=KEMI, amount=60000, months=3, **more):
    return adv.ask(db, org, {"amount": amount, "months": months, "reason": "School fees", **more})["id"]


def row(db, aid):
    return next(r for r in db.t["hr_advances"] if r["id"] == aid)


def paid(db, into="petty_cash"):
    aid = ask(db)
    adv.decide(db, OWNER, aid, {"approve": True})
    adv.pay(db, OWNER, aid, {"paid_from": into})
    return aid


def test_only_owner_and_managers_see_and_decide(db):
    setup(db)
    aid = ask(db)
    assert [e["amount"] for e in row(db, aid)["plan"]] == [20000, 20000, 20000]
    assert [e["month"] for e in row(db, aid)["plan"]] == ["2026-12", "2027-01", "2027-02"]
    for org in (KEMI, BOSS, who("u-hr", hr_manage=True)):
        refused(lambda: adv.listing(db, org), 403)
        refused(lambda: adv.decide(db, org, aid, {"approve": True}), 403)
    refused(lambda: ask(db), 409)
    assert adv.mine(db, KEMI)["items"][0]["status"] == "waiting"
    assert adv.mine(db, FEMI)["items"] == []
    assert adv.listing(db, OWNER, "waiting")["items"][0]["name"] == "Kemi"
    assert any(n["user_id"] == "u-owner" for n in db.t["notifications"])


def test_a_manager_cannot_decide_their_own(db):
    setup(db)
    manager = who("u-kemi", "ops_manager")
    aid = ask(db, manager)
    refused(lambda: adv.decide(db, manager, aid, {"approve": True}), 403)


def test_declining_needs_a_note(db):
    setup(db)
    aid = ask(db)
    refused(lambda: adv.decide(db, OWNER, aid, {"approve": False}))
    adv.decide(db, OWNER, aid, {"approve": False, "note": "Too soon"})
    assert adv.mine(db, KEMI)["items"][0]["decide_note"] == "Too soon"


def test_paying_takes_it_out_of_petty_cash_but_not_as_an_expense(db):
    setup(db)
    aid = ask(db, amount=100000)
    adv.decide(db, OWNER, aid, {"approve": True})
    refused(lambda: adv.pay(db, OWNER, aid, {"paid_from": "petty_cash"}))     # the box only has 85,000
    assert row(db, aid)["status"] == "approved"
    refused(lambda: adv.repay(db, OWNER, aid, {"how": "salary"}), 409)
    row(db, aid)["amount"] = 60000
    adv.pay(db, OWNER, aid, {"paid_from": "petty_cash"})
    assert box(db) == 25000 and not db.t.get("expenses")
    entry = cash._ledger(db, ORG)[-1]
    assert entry["type"] == "advance" and entry["what"] == "Salary advance" and not entry["can_cancel"]
    move = db.t["cash_moves"][-1]["id"]
    refused(lambda: cash.cancel(db, OWNER, move, "oops"), 409)
    adv.unpay(db, OWNER, aid)
    assert box(db) == 85000 and row(db, aid)["status"] == "approved"


def test_salary_cash_and_skip_run_the_plan_to_the_end(db):
    setup(db)
    aid = paid(db)
    assert adv.repay(db, OWNER, aid, {"how": "salary"})["left"] == 40000
    refused(lambda: adv.repay(db, OWNER, aid, {"how": "skip"}))
    adv.repay(db, OWNER, aid, {"how": "skip", "note": "Hospital bill"})
    plan = row(db, aid)["plan"]
    assert [e["state"] for e in plan] == ["salary", "skipped", "due", "due"] and plan[-1]["month"] == "2027-03"
    refused(lambda: adv.repay(db, OWNER, aid, {"how": "cash", "amount": 50000, "into": "petty_cash"}))
    assert adv.repay(db, OWNER, aid, {"how": "cash", "amount": 25000, "into": "petty_cash"})["left"] == 15000
    assert box(db) == 50000
    assert [(e["state"], e["amount"]) for e in row(db, aid)["plan"]] == [
        ("salary", 20000), ("skipped", 20000), ("cash", 25000), ("due", 15000)]
    assert adv.repay(db, OWNER, aid, {"how": "salary"})["status"] == "finished"
    assert adv.listing(db, OWNER, "finished")["stats"]["owed"] == 0
    adv.undo(db, OWNER, aid)
    assert row(db, aid)["status"] == "paid" and row(db, aid)["paid_back"] == 45000
    adv.undo(db, OWNER, aid)
    assert box(db) == 25000 and row(db, aid)["paid_back"] == 20000


def test_till_cash_paid_back_raises_what_the_till_should_hold(db, monkeypatch):
    setup(db)
    monkeypatch.setattr(exp, "_day_closed", lambda *x: False)
    aid = paid(db, "till_cash")
    adv.repay(db, OWNER, aid, {"how": "cash", "amount": 5000, "into": "till_cash"})
    monkeypatch.setattr(inv, "staff_names", lambda *x: {})
    assert [m["amount"] for m in cash.till_moves(db, ORG, TODAY.isoformat())] == [60000, -5000]
    monkeypatch.setattr(exp, "_day_closed", lambda *x: True)
    refused(lambda: adv.undo(db, OWNER, aid), 409)
    assert row(db, aid)["paid_back"] == 5000


def test_petty_cash_screen_shows_advances_to_the_owner_only(db, monkeypatch):
    setup(db)
    monkeypatch.setattr(inv, "staff_names", lambda *x: {})
    paid(db)
    seen = cash.list_box(db, OWNER)
    assert seen["stats"]["advances"] == {"out": 60000.0, "owed": 60000.0}
    assert seen["items"][0]["what"] == "Salary advance"
    viewer = who("u-hr", expenses_view_all=True)
    assert cash.list_box(db, viewer)["stats"]["advances"] is None


def test_leaving_drops_unpaid_requests_but_keeps_money_owed(db):
    from app.services import hr_service as hr
    ids = setup(db)
    owed = paid(db)
    pending = ask(db, amount=5000, months=1)
    hr._drop_future(db, ORG, {"id": ids["u-kemi"]})
    assert row(db, pending)["status"] == "cancelled" and row(db, owed)["status"] == "paid"
    content, name = adv.export(db, OWNER)
    assert content[:2] == b"PK" and name.startswith("salary-advances")


def test_staff_ask_to_fix_a_time_and_the_head_approves(db):
    ids = setup(db, femi="day")
    Clock.now = at(Y, "06:55")
    a.clock_in(db, KEMI, a.code(db, OWNER)["code"])
    Clock.now = at(TODAY, "09:00")
    mine = a.my_fixes(db, KEMI)
    assert mine["problems"] == [{"day": Y.isoformat(), "kind": "no_out"}]
    refused(lambda: a.ask_fix(db, KEMI, {"day": (TODAY - timedelta(days=20)).isoformat(), "time_in": "07:00", "reason": "x"}))
    refused(lambda: a.ask_fix(db, KEMI, {"day": TODAY.isoformat(), "time_in": "07:00", "time_out": "19:00", "reason": "x"}))
    body = {"day": Y.isoformat(), "time_in": "06:55", "time_out": "19:00", "reason": "Battery died"}
    a.ask_fix(db, KEMI, body)
    refused(lambda: a.ask_fix(db, KEMI, body), 409)
    assert a.my_fixes(db, KEMI)["problems"] == []
    refused(lambda: a.waiting_fixes(db, KEMI), 403)
    waiting = a.waiting_fixes(db, BOSS)
    assert waiting[0]["was_out"] is None and any(x["kind"] == "time_fix" for x in a.today(db, BOSS)["attention"])
    refused(lambda: a.decide_fix(db, KEMI, waiting[0]["id"], {"approve": True}), 403)
    a.decide_fix(db, BOSS, waiting[0]["id"], {"approve": True})
    rec = next(r for r in db.t["hr_attendance"] if r["staff_id"] == ids["u-kemi"])
    assert rec["clock_out"] and rec["changes"][-1]["by"] == "Bola" and rec["changes"][-1]["reason"].startswith("Asked by Kemi")
    refused(lambda: a.decide_fix(db, BOSS, waiting[0]["id"], {"approve": True}), 409)


def test_every_new_route_answers(db):
    from fastapi.testclient import TestClient

    from app.database import get_supabase
    from app.dependencies import get_current_org
    from app.main import app

    setup(db)
    now = {"org": KEMI}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: now["org"]
    try:
        c = TestClient(app)
        for path in ("/hr/my/advances", "/hr/my/time-fixes"):
            assert c.get(f"/api/v1{path}").status_code == 200, path
        assert c.post("/api/v1/hr/advances", json={"amount": 1000, "months": 1, "reason": "x", "org_id": "z"}).status_code == 422
        made = c.post("/api/v1/hr/advances", json={"amount": 1000, "months": 1, "reason": "x"})
        assert made.status_code == 200, made.text
        assert c.get("/api/v1/hr/advances").status_code == 403
        assert c.get("/api/v1/hr/advances/export").status_code == 403
        fix = c.post("/api/v1/hr/my/time-fixes", json={"day": Y.isoformat(), "time_in": "07:00", "time_out": "19:00", "reason": "x"})
        assert fix.status_code == 200, fix.text
        now["org"] = OWNER
        aid = row(db, made.json()["data"]["id"])
        aid["id"] = "11111111-1111-1111-1111-111111111111"
        base_ = f"/api/v1/hr/advances/{aid['id']}"
        for step, body in (("decide", {"approve": True}), ("pay", {"paid_from": "bank"}), ("unpay", None), ("pay", {"paid_from": "petty_cash"}),
                           ("repay", {"how": "salary"}), ("undo", None)):
            r = c.post(f"{base_}/{step}", json=body)
            assert r.status_code == 200, (step, r.text)
        assert c.get("/api/v1/hr/advances?view=owing").status_code == 200
        assert c.get("/api/v1/hr/advances/export").status_code == 200
        assert c.get("/api/v1/hr/time-fixes").status_code == 200
        f = db.t["hr_time_fixes"][0]
        f["id"] = "22222222-2222-2222-2222-222222222222"
        assert c.post(f"/api/v1/hr/time-fixes/{f['id']}/decide", json={"approve": False}).status_code == 200
    finally:
        app.dependency_overrides.clear()
