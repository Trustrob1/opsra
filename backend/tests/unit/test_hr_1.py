"""HR-1: departments and staff records - access, staff from logins, leaving, suspending, handover, departments."""
from datetime import date, timedelta

import pytest

from app.services import hr_service as hr
from app.services import invoice_service as inv
from app.services import plan_gate_service

ORG, OTHER_ORG = "org-1", "org-2"
TODAY = date(2026, 12, 10)


def role(template="sales_agent", **perms):
    return {"id": f"r-{template}", "name": template.title(), "template": template, "permissions": perms}


def who(uid, template="sales_agent", **perms):
    return {"org_id": ORG, "id": uid, "roles": role(template, **perms)}


OWNER = who("u-owner", "owner")
HR_OFFICER = who("u-hr", hr_manage=True)
STAFF = who("u-kemi")


class Q:
    def __init__(self, db, name):
        self.db, self.name, self.f, self.op, self.payload, self.lim = db, name, [], "select", None, None

    def select(self, *a, **k): return self
    def eq(self, c, v): self.f.append((c, "eq", v)); return self
    def in_(self, c, v): self.f.append((c, "in", list(v))); return self
    def is_(self, c, v): self.f.append((c, "is", v)); return self
    def lt(self, c, v): self.f.append((c, "lt", v)); return self
    def limit(self, n): self.lim = n; return self
    def insert(self, p): self.op, self.payload = "insert", p; return self
    def update(self, p): self.op, self.payload = "update", p; return self
    def delete(self): self.op = "delete"; return self

    def _match(self, r):
        for c, o, v in self.f:
            x = r.get(c)
            if o == "eq" and str(x) != str(v): return False
            if o == "in" and x not in v: return False
            if o == "is" and x is not None: return False
            if o == "lt" and (x is None or str(x) >= str(v)): return False
        return True

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        if self.op == "insert":
            self.db.n += 1
            r = dict(self.payload); r.setdefault("id", f"{self.name}-{self.db.n}"); r.setdefault("created_at", f"{self.db.n:06d}")
            if self.name == "hr_staff":
                r.setdefault("status", "active"); r.setdefault("login_off", False)
            rows.append(r)
            return type("R", (), {"data": [dict(r)]})()
        hit = [r for r in rows if self._match(r)]
        if self.op == "update":
            for r in hit: r.update(self.payload)
        if self.op == "delete":
            for r in hit: rows.remove(r)
        return type("R", (), {"data": [dict(r) for r in hit][: self.lim]})()


class DB:
    def __init__(self):
        self.n = 0
        self.t = {
            "organisations": [{"id": ORG, "departments": [{"id": "d-bar", "name": "Restaurant and Bar", "is_active": True, "sort_order": 0, "kept": 1}],
                               "teams": [{"id": "t1", "name": "Sales", "department_id": "d-bar", "is_active": True}]}],
            "users": [
                {"id": "u-owner", "org_id": ORG, "full_name": "Trust", "is_active": True, "roles": role("owner")},
                {"id": "u-hr", "org_id": ORG, "full_name": "Hope", "is_active": True, "roles": role(hr_manage=True)},
                {"id": "u-kemi", "org_id": ORG, "full_name": "Kemi", "is_active": True, "team": "Sales", "whatsapp_number": "0805 555 0167", "roles": role()},
                {"id": "u-femi", "org_id": ORG, "full_name": "Femi", "is_active": True, "roles": role()},
                {"id": "u-bot", "org_id": ORG, "full_name": "AI", "is_active": True, "is_system_user": True, "roles": role()},
                {"id": "u-aff", "org_id": ORG, "full_name": "Partner", "is_active": True, "roles": role("affiliate_partner")},
                {"id": "u-else", "org_id": OTHER_ORG, "full_name": "Stranger", "is_active": True, "roles": role()},
            ],
            "roles": [dict(role(), org_id=ORG, id="role-1")],
            "properties": [{"id": "p1", "org_id": ORG, "name": "Lagoon Hotel"}],
            "leads": [{"id": "l1", "org_id": ORG, "assigned_to": "u-kemi", "stage": "new", "deleted_at": None},
                      {"id": "l2", "org_id": ORG, "assigned_to": "u-kemi", "stage": "converted", "deleted_at": None}],
            "tasks": [{"id": "k1", "org_id": ORG, "assigned_to": "u-kemi", "status": "open", "deleted_at": None}],
            "expense_settings": [{"org_id": ORG, "petty_keeper_id": "u-kemi"}],
            "lead_assignment_shifts": [{"id": "s1", "org_id": ORG, "fixed_user_id": None, "assignee_ids": ["u-kemi", "u-femi"]}],
            "hotel_sections": [{"id": "h1", "org_id": ORG, "name": "Pool bar", "staff_ids": ["u-kemi"]}],
        }

    def table(self, name): return Q(self, name)

    def user(self, uid): return next(u for u in self.t["users"] if u["id"] == uid)


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setattr(hr, "_today", lambda: TODAY)
    monkeypatch.setattr(plan_gate_service, "check_can_add_user", lambda db, org_id: None)


@pytest.fixture
def db():
    return DB()


def sid(db, uid):
    return next(s["id"] for s in db.t["hr_staff"] if s.get("user_id") == uid)


def ready(db):
    hr.sync_logins(db, ORG)
    return sid(db, "u-kemi")


def refused(fn, status=422):
    with pytest.raises(inv.InvoiceError) as e:
        fn()
    assert e.value.status == status
    return e.value.message


def test_only_hr_people_get_in(db):
    assert hr.setup(db, STAFF) == {"me": {"manage": False}}
    refused(lambda: hr.list_staff(db, STAFF), 403)
    refused(lambda: hr.create_staff(db, STAFF, {"full_name": "X"}), 403)
    assert hr.setup(db, HR_OFFICER)["me"]["manage"] is True


def test_logins_become_staff_once_and_not_robots_partners_or_other_businesses(db):
    assert hr.sync_logins(db, ORG) == 4
    assert hr.sync_logins(db, ORG) == 0
    assert sorted(s["user_id"] for s in db.t["hr_staff"]) == ["u-femi", "u-hr", "u-kemi", "u-owner"]
    assert next(s for s in db.t["hr_staff"] if s["user_id"] == "u-kemi")["department_id"] == "d-bar"   # from her team


def test_add_someone_without_a_login_and_find_them(db):
    hr.create_staff(db, OWNER, {"full_name": " Musa  Ibrahim ", "phone": "0813 555 0102", "department_id": "d-bar", "job_title": "Cook"})
    got = hr.list_staff(db, OWNER, "no_login")
    assert [c["full_name"] for c in got["items"]] == ["Musa Ibrahim"] and got["items"][0]["login"] == "none"
    assert hr.list_staff(db, OWNER, q="0813555")["total"] == 1
    assert hr.list_staff(db, OWNER, q="cook")["total"] == 1


def test_bad_department_branch_and_stranger_login_are_refused(db):
    refused(lambda: hr.create_staff(db, OWNER, {"full_name": "A", "department_id": "nope"}))
    refused(lambda: hr.create_staff(db, OWNER, {"full_name": "A", "property_id": "nope"}))
    refused(lambda: hr.create_staff(db, OWNER, {"full_name": "A", "user_id": "u-else"}), 404)


def test_another_business_cannot_open_a_record(db):
    kemi = ready(db)
    refused(lambda: hr.get_staff(db, {**OWNER, "org_id": OTHER_ORG}, kemi), 404)


def test_holdings_show_only_open_work(db):
    kemi = ready(db)
    titles = {h["key"]: h["title"] for h in hr.get_staff(db, OWNER, kemi)["holds"]}
    assert titles["leads"] == "1 open lead"
    assert set(titles) == {"leads", "tasks", "petty_cash", "lead_shifts", "sales_points"}


def test_leaving_today_hands_over_and_switches_off_the_login(db):
    kemi = ready(db)
    hr.save_department(db, OWNER, {"head_staff_id": kemi}, "d-bar")
    plan = {k: "u-femi" for k in ("leads", "tasks", "petty_cash", "lead_shifts", "sales_points")}
    out = hr.deactivate(db, OWNER, kemi, {"action": "leave", "date": TODAY.isoformat(), "reason": "resigned", "switch_off_login": True, "handover": plan})
    assert out["status"] == "left" and out["login"] == "off"
    assert db.t["leads"][0]["assigned_to"] == "u-femi" and db.t["leads"][1]["assigned_to"] == "u-kemi"   # the closed one stays
    assert db.t["tasks"][0]["assigned_to"] == "u-femi"
    assert db.t["expense_settings"][0]["petty_keeper_id"] == "u-femi"
    assert db.t["lead_assignment_shifts"][0]["assignee_ids"] == ["u-femi"]
    assert db.t["hotel_sections"][0]["staff_ids"] == ["u-femi"]
    assert db.t["organisations"][0]["departments"][0]["head_staff_id"] is None
    assert hr.list_staff(db, OWNER, "left")["total"] == 1


def test_a_later_leaving_date_waits_for_the_nightly_job(db, monkeypatch):
    kemi = ready(db)
    later = (TODAY + timedelta(days=5)).isoformat()
    out = hr.deactivate(db, OWNER, kemi, {"action": "leave", "date": later, "reason": "resigned", "switch_off_login": True, "handover": {"leads": "u-femi"}})
    assert out["status"] == "active" and out["leaving_on"] == later and db.user("u-kemi")["is_active"]
    assert db.t["leads"][0]["assigned_to"] == "u-kemi"
    assert hr.finish_due(db) == {"finished": 0}
    monkeypatch.setattr(hr, "_today", lambda: TODAY + timedelta(days=6))
    assert hr.finish_due(db) == {"finished": 1}
    assert db.user("u-kemi")["is_active"] is False and db.t["leads"][0]["assigned_to"] == "u-femi"


def test_suspend_then_bring_back_checks_the_plan(db, monkeypatch):
    kemi = ready(db)
    hr.deactivate(db, OWNER, kemi, {"action": "suspend", "switch_off_login": True, "note": "Till shortage"})
    assert db.user("u-kemi")["is_active"] is False
    asked = []
    monkeypatch.setattr(plan_gate_service, "check_can_add_user", lambda d, o: asked.append(o))
    out = hr.reactivate(db, OWNER, kemi)
    assert out["status"] == "active" and db.user("u-kemi")["is_active"] and asked == [ORG]


def test_who_may_switch_off_whom(db):
    ready(db)
    go = {"action": "suspend"}
    refused(lambda: hr.deactivate(db, OWNER, sid(db, "u-owner"), go))                 # yourself
    refused(lambda: hr.deactivate(db, HR_OFFICER, sid(db, "u-owner"), go), 403)       # the owner
    hr.deactivate(db, HR_OFFICER, sid(db, "u-femi"), go)


def test_handover_only_to_someone_who_can_sign_in(db):
    kemi = ready(db)
    refused(lambda: hr.deactivate(db, OWNER, kemi, {"action": "leave", "handover": {"leads": "u-else"}}))
    assert db.t["leads"][0]["assigned_to"] == "u-kemi"


def test_added_by_mistake_can_be_removed_but_not_someone_with_a_login(db):
    kemi = ready(db)
    refused(lambda: hr.delete_staff(db, OWNER, kemi))
    new = hr.create_staff(db, OWNER, {"full_name": "Oops"})["id"]
    assert hr.delete_staff(db, OWNER, new) == {"removed": True}


def test_linking_a_new_login_replaces_the_empty_record(db):
    musa = hr.create_staff(db, OWNER, {"full_name": "Musa", "job_title": "Cook"})["id"]
    hr.sync_logins(db, ORG)                       # femi's empty record now exists
    hr.link_login(db, OWNER, musa, "u-femi")
    assert [s["id"] for s in db.t["hr_staff"] if s.get("user_id") == "u-femi"] == [musa]


def test_records_files_and_items(db):
    kemi = ready(db)
    keys = hr.add_record(db, OWNER, kemi, {"kind": "item", "title": "Bar store keys"})["id"]
    hr.return_item(db, OWNER, keys)
    assert hr.get_staff(db, OWNER, kemi)["items"][0]["returned_on"] == TODAY.isoformat()
    refused(lambda: hr.add_record(db, OWNER, kemi, {"kind": "document", "title": "ID", "file_path": "org-2/x/y.jpg"}))
    refused(lambda: hr.add_record(db, OWNER, kemi, {"kind": "document", "title": "ID"}))
    refused(lambda: hr.upload_file(db, OWNER, b"MZ not a photo"))


def test_departments_keep_what_was_there_and_check_shifts(db):
    kemi = ready(db)
    day = {"name": "Day", "start": "07:00", "end": "19:00", "min_staff": 5}
    hr.save_department(db, OWNER, {"shifts": [day], "head_staff_id": kemi, "cost_group": "Food and drinks", "areas": ["Pool bar", "Pool bar"],
                                   "job_titles": [{"name": "Waiter", "role_id": "role-1"}]}, "d-bar")
    d = db.t["organisations"][0]["departments"][0]
    assert d["kept"] == 1 and d["name"] == "Restaurant and Bar" and d["areas"] == ["Pool bar"] and d["shifts"][0]["id"]
    refused(lambda: hr.save_department(db, OWNER, {"shifts": [{"name": "Night", "start": "19:00", "end": "25:00"}]}, "d-bar"))
    refused(lambda: hr.save_department(db, OWNER, {"shifts": [day, day]}, "d-bar"))
    refused(lambda: hr.save_department(db, OWNER, {"deputy_staff_id": kemi}, "d-bar"))
    refused(lambda: hr.save_department(db, OWNER, {"is_active": False}, "d-bar"))        # has people
    refused(lambda: hr.save_department(db, OWNER, {"name": "restaurant and bar"}))


def test_usual_departments_are_added_once(db):
    assert hr.add_usual_departments(db, OWNER) == {"added": 5}
    assert hr.add_usual_departments(db, OWNER) == {"added": 0}


def test_an_old_team_name_does_not_block_other_edits_and_names_follow(db):
    kemi = ready(db)
    db.user("u-kemi")["team"] = "Gone team"
    hr.update_staff(db, OWNER, kemi, {"team": "Gone team", "full_name": "Kemi Adeyemi"})
    assert db.user("u-kemi")["full_name"] == "Kemi Adeyemi" and db.user("u-kemi")["team"] == "Gone team"
    refused(lambda: hr.update_staff(db, OWNER, kemi, {"team": "Made up"}))
