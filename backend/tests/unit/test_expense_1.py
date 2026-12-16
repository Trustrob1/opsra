"""ACCOUNTS-1: expenses - who may do what, approval, receipts, closed days, end of day."""
from datetime import date

import pytest

from app.services import day_close_service as dc
from app.services import expense_service as ex
from app.services import invoice_service as inv

ORG = "org-1"
DAY = "2026-12-10"


def who(uid, template="sales_agent", **perms):
    return {"org_id": ORG, "id": uid, "roles": {"template": template, "permissions": perms}}


OWNER = who("o1", "owner")
MGR = who("m1", "ops_manager")
CASHIER = who("c1", expenses_record=True, pos_cashier=True)
OTHER = who("c2", expenses_record=True)
APPROVER = who("a1", expenses_approve=True)
NOBODY = who("n1")


class Q:
    def __init__(self, db, name):
        self.db, self.name, self.f, self.op, self.payload, self.sort, self.lim, self.rng = db, name, [], "select", None, [], None, None

    def select(self, *a, **k): return self
    def eq(self, c, v): self.f.append((c, "eq", v)); return self
    def gte(self, c, v): self.f.append((c, "gte", v)); return self
    def lte(self, c, v): self.f.append((c, "lte", v)); return self
    def lt(self, c, v): self.f.append((c, "lt", v)); return self
    def in_(self, c, v): self.f.append((c, "in", list(v))); return self
    def is_(self, c, v): self.f.append((c, "is", v)); return self
    def order(self, c, desc=False): self.sort.append((c, desc)); return self
    def limit(self, n): self.lim = n; return self
    def range(self, a, b): self.rng = (a, b); return self
    def insert(self, p): self.op, self.payload = "insert", p; return self
    def update(self, p): self.op, self.payload = "update", p; return self

    def _match(self, r):
        for c, o, v in self.f:
            x = r.get(c)
            if o == "eq" and str(x) != str(v): return False
            if o == "in" and x not in v: return False
            if o == "is" and v == "null" and x is not None: return False
            if o == "gte" and (x is None or str(x) < str(v)): return False
            if o == "lte" and (x is None or str(x) > str(v)): return False
            if o == "lt" and (x is None or str(x) >= str(v)): return False
        return True

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        if self.op == "insert":
            r = dict(self.payload); r.setdefault("id", f"{self.name}-{len(rows) + 1}"); rows.append(r)
            return type("R", (), {"data": [dict(r)]})()
        hit = [r for r in rows if self._match(r)]
        if self.op == "update":
            for r in hit: r.update(self.payload)
        for c, desc in reversed(self.sort):
            hit = sorted(hit, key=lambda r: (r.get(c) is None, r.get(c) or 0), reverse=desc)
        if self.rng: hit = hit[self.rng[0]:self.rng[1] + 1]
        if self.lim: hit = hit[:self.lim]
        return type("R", (), {"data": [dict(r) for r in hit]})()


class Bucket:
    def __init__(self, store): self.store = store
    def upload(self, path, file, file_options=None): self.store[path] = file
    def create_signed_url(self, path, secs): return {"signedURL": "https://x/" + path}


class Storage:
    def __init__(self): self.files = {}
    def from_(self, name): return Bucket(self.files)


class FakeDB:
    def __init__(self, **t):
        self.t = {k: [dict(r) for r in v] for k, v in t.items()}
        self.storage = Storage()

    def table(self, n): return Q(self, n)


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    monkeypatch.setattr(inv, "today", lambda: date(2026, 12, 10))
    monkeypatch.setattr(inv, "_audit", lambda *a, **k: None)


def make(**extra):
    return FakeDB(organisations=[{"id": ORG, "vertical": "hospitality"}],
                  users=[{"id": u, "org_id": ORG, "full_name": u.upper()} for u in ("o1", "m1", "c1", "c2", "a1")],
                  roles=[{"id": "ro", "org_id": ORG, "name": "Owner", "template": "owner", "permissions": {}},
                         {"id": "rc", "org_id": ORG, "name": "Cashier", "template": "sales_agent", "permissions": {"pos_cashier": True}}],
                  **extra)


def cat(db):
    return ex.list_categories(db, ORG)[0]["id"]


def add(db, org=CASHIER, amount=2000, **kw):
    data = {"amount": amount, "description": "Diesel", "category_id": cat(db), "paid_from": "till_cash", **kw}
    return ex.create_expense(db, org, data)


def err(fn, code):
    with pytest.raises(inv.InvoiceError) as e:
        fn()
    assert e.value.code == code, e.value.message
    return e.value


def test_hotel_categories_are_seeded_once():
    db = make()
    a, b = ex.list_categories(db, ORG), ex.list_categories(db, ORG)
    assert len(a) == len(b) == len(ex.HOTEL_CATEGORIES) and a[0]["department"] == "Food and drinks"


def test_without_permission_nothing_works():
    db = make()
    err(lambda: ex.setup(db, NOBODY), "FORBIDDEN")
    err(lambda: ex.list_expenses(db, NOBODY), "FORBIDDEN")
    err(lambda: add(db, NOBODY), "FORBIDDEN")
    assert not any(ex.caps(who("x", "affiliate_partner", is_admin=True)).values())


def test_small_expense_needs_no_approval_and_large_one_waits():
    db = make()
    small, big = add(db), add(db, amount=60000, paid_from=None, description="Generator", receipt_path=f"{ORG}/c1/a.jpg")
    assert small["state"] == "paid" and small["code"] == "EXP-0001" and big["state"] == "waiting" and big["code"] == "EXP-0002"
    assert not big["can"]["approve"] and big["can"]["cancel"]


def test_exactly_the_limit_needs_no_approval():
    assert add(make(), amount=50000, receipt_path=f"{ORG}/c1/a.jpg")["state"] == "paid"


def test_recorder_sees_only_their_own():
    db = make()
    mine = add(db)
    add(db, OTHER, amount=3000)
    assert ex.list_expenses(db, CASHIER)["total"] == 1 and ex.list_expenses(db, MGR)["total"] == 2
    err(lambda: ex.get_expense(db, OTHER, mine["id"]), "NOT_FOUND")


def test_the_owners_own_entry_waits_and_the_owner_may_approve_it():
    db = make()
    e = add(db, OWNER, amount=70000, paid_from=None, receipt_path=f"{ORG}/o1/a.jpg")
    assert e["state"] == "waiting" and e["can"]["approve"] and not e["can"]["own_waiting"]
    assert ex.decide(db, OWNER, e["id"], True)["state"] == "to_pay"


def test_nobody_else_approves_their_own():
    db = make()
    e = add(db, MGR, amount=70000, paid_from=None, receipt_path=f"{ORG}/m1/a.jpg")
    assert e["state"] == "waiting" and e["can"]["own_waiting"] and not e["can"]["approve"]
    err(lambda: ex.decide(db, MGR, e["id"], True), "FORBIDDEN")
    assert ex.decide(db, APPROVER, e["id"], True)["state"] == "to_pay"


def test_manager_approves_only_when_allowed():
    db = make()
    e = add(db, amount=70000, paid_from=None, receipt_path=f"{ORG}/c1/a.jpg")
    db.t["expense_settings"] = [{"org_id": ORG, "approver": "owner"}]
    err(lambda: ex.decide(db, MGR, e["id"], True), "FORBIDDEN")
    assert ex.decide(db, OWNER, e["id"], True)["state"] == "to_pay"
    err(lambda: ex.decide(db, OWNER, e["id"], True), "INVALID_TRANSITION")


def test_reject_needs_a_reason_and_pay_needs_approval_first():
    db = make()
    e = add(db, amount=70000, paid_from=None, receipt_path=f"{ORG}/c1/a.jpg")
    err(lambda: ex.mark_paid(db, OWNER, e["id"], "card"), "INVALID_TRANSITION")
    err(lambda: ex.decide(db, OWNER, e["id"], False, ""), "VALIDATION_ERROR")
    out = ex.decide(db, OWNER, e["id"], False, "Too dear")
    assert out["state"] == "rejected" and out["steps"][-1]["reason"] == "Too dear"


def test_mark_paid_then_cancel_with_reason():
    db = make()
    e = add(db, paid_from=None)
    assert e["state"] == "to_pay"
    err(lambda: ex.mark_paid(db, CASHIER, e["id"], "card"), "FORBIDDEN")
    assert ex.mark_paid(db, MGR, e["id"], "bank_transfer")["state"] == "paid"
    err(lambda: ex.cancel(db, CASHIER, e["id"], "oops"), "FORBIDDEN")
    err(lambda: ex.cancel(db, OWNER, e["id"], " "), "VALIDATION_ERROR")
    assert ex.cancel(db, OWNER, e["id"], "Entered twice")["state"] == "cancelled" and len(db.t["expenses"]) == 1


def test_receipt_required_above_the_amount_and_only_your_own_photo():
    db = make()
    err(lambda: add(db, amount=6000), "VALIDATION_ERROR")
    err(lambda: add(db, amount=6000, receipt_path=f"{ORG}/c2/a.jpg"), "VALIDATION_ERROR")
    err(lambda: add(db, amount=6000, receipt_path="other-org/c1/a.jpg"), "VALIDATION_ERROR")
    e = add(db, amount=6000, receipt_path=f"{ORG}/c1/a.jpg")
    assert e["has_receipt"] and e["receipt_url"].startswith("https://x/")


def test_photo_is_redrawn_as_jpeg():
    from io import BytesIO
    from PIL import Image
    db, buf = make(), BytesIO()
    Image.new("RGB", (3000, 2000), "white").save(buf, "PNG")
    path = ex.upload_receipt(db, CASHIER, buf.getvalue())["path"]
    assert path.startswith(f"{ORG}/c1/") and db.storage.files[path][:3] == b"\xff\xd8\xff"
    err(lambda: ex.upload_receipt(db, CASHIER, b"%PDF-1.4 nope"), "VALIDATION_ERROR")


def test_duplicate_is_warned_then_allowed():
    db = make()
    add(db, paid_to="Total Energies")
    err(lambda: add(db, OTHER, paid_to="total energies"), "DUPLICATE")
    assert add(db, OTHER, paid_to="Total Energies", confirm_duplicate=True)["code"] == "EXP-0002"


def test_closed_day_locks_till_cash_only():
    db = make(day_closings=[{"org_id": ORG, "day": DAY, "region": "", "status": "closed"}])
    err(lambda: add(db), "DAY_CLOSED")
    e = add(db, paid_from="bank_transfer")
    assert e["state"] == "paid"
    err(lambda: add(db, spent_on="2026-12-11"), "VALIDATION_ERROR")
    t = add(db, paid_from=None, description="Water")
    err(lambda: ex.mark_paid(db, OWNER, t["id"], "till_cash"), "DAY_CLOSED")


def test_end_of_day_takes_till_cash_off():
    db = make(receipts=[{"id": "r1", "org_id": ORG, "invoice_id": "i1", "amount": 50000, "method": "cash", "recorded_by": "c1",
                         "paid_at": "2026-12-10T10:00:00+01:00", "region": "", "voided_at": None}])
    add(db, amount=3000)
    big = add(db, amount=60000, description="Pump", receipt_path=f"{ORG}/c1/a.jpg")        # waiting: the cash is gone all the same
    gone = add(db, amount=1000, description="Wrong")
    ex.cancel(db, OWNER, gone["id"], "mistake")
    add(db, amount=900, paid_from="bank_transfer", description="Data")
    day = dc.compute(db, ORG, date(2026, 12, 10))
    cash = next(l for l in day["lines"] if l["method"] == "cash")
    assert cash["paid_out"] == 63000 and cash["expected"] == -13000 and [p["amount"] for p in day["paid_out"]] == [3000, 60000]
    assert day["paid_out"][1]["waiting"] and big["state"] == "waiting"
    closed = dc.close_day(db, OWNER, DAY, "", {"cash": {"counted": -13000}})
    assert closed["closing"]["lines"][0]["difference"] == 0 and len(closed["closing"]["summary"]["paid_out"]) == 2
    err(lambda: ex.cancel(db, OWNER, big["id"], "x"), "DAY_CLOSED")


def test_list_filters_search_and_stats():
    db = make()
    add(db, paid_to="Mama Ngozi", description="Tomatoes", amount=4500)
    add(db, amount=70000, paid_from=None, description="Pump", receipt_path=f"{ORG}/c1/a.jpg")
    add(db, description="Old bill", amount=1200, spent_on="2026-11-05", paid_from=None)
    r = ex.list_expenses(db, OWNER)
    assert r["total"] == 2 and r["stats"]["waiting"] == {"amount": 70000.0, "count": 1}
    assert r["stats"]["to_pay"]["amount"] == 1200 and r["stats"]["month"]["amount"] == 4500 and r["stats"]["till_today"]["amount"] == 4500
    assert ex.list_expenses(db, OWNER, view="to_pay")["total"] == 1                    # an older unpaid bill still shows
    assert r["counts"]["all"] == 2 and r["counts"]["to_pay"] == 1 and r["counts"]["waiting"] == 1 and r["counts"]["paid"] == 1
    assert ex.list_expenses(db, OWNER, q="mama")["total"] == 1 and ex.list_expenses(db, OWNER, q="4,500")["total"] == 1
    assert ex.list_expenses(db, OWNER, month="last")["total"] == 1 and ex.list_expenses(db, OWNER, paid_from="none")["total"] == 1
    assert ex.list_expenses(db, OWNER, month="all", limit=2)["total"] == 3
    assert len(ex.list_expenses(db, OWNER, month="all", limit=2, offset=2)["items"]) == 1


def test_settings_choose_which_roles_record():
    db = make()
    err(lambda: ex.save_settings(db, MGR, {"approval_above": 1}), "FORBIDDEN")
    out = ex.save_settings(db, OWNER, {"approval_above": 20000, "petty_cash_on": True, "record_role_ids": ["rc"]})
    assert out["settings"]["approval_above"] == 20000 and [r for r in out["roles"] if r["id"] == "rc"][0]["record"]
    assert db.t["roles"][1]["permissions"] == {"pos_cashier": True, "expenses_record": True}
    assert [m["key"] for m in out["paid_from"]] == ["till_cash", "petty_cash", "bank_transfer", "card"]
    ex.save_settings(db, OWNER, {"record_role_ids": []})
    assert db.t["roles"][1]["permissions"]["expenses_record"] is False and db.t["roles"][1]["permissions"]["pos_cashier"]


def test_categories_can_be_added_and_switched_off():
    db = make()
    cats = ex.save_category(db, OWNER, {"name": "Laundry", "department": "Rooms", "code": "5220"})
    new = next(c for c in cats if c["name"] == "Laundry")
    err(lambda: ex.save_category(db, OWNER, {"name": "laundry"}), "CONFLICT")
    err(lambda: ex.save_category(db, MGR, {"name": "x"}), "FORBIDDEN")
    ex.save_category(db, OWNER, {"is_active": False}, new["id"])
    err(lambda: add(db, category_id=new["id"]), "VALIDATION_ERROR")
