"""DAY-CLOSE-1: end-of-day closing."""
from datetime import date

import pytest

from app.services import day_close_service as dc
from app.services import invoice_service as inv

ORG = "org-1"
OWNER = {"org_id": ORG, "id": "o1", "roles": {"template": "owner"}}
OPSM = {"org_id": ORG, "id": "m1", "roles": {"template": "ops_manager"}}
REP = {"org_id": ORG, "id": "r1", "roles": {"template": "sales_agent"}}
DAY = "2026-12-02"


class Q:
    def __init__(self, db, name):
        self.db, self.name, self.f, self.op, self.payload = db, name, [], "select", None

    def select(self, *a, **k): return self
    def eq(self, c, v): self.f.append((c, "eq", v)); return self
    def gte(self, c, v): self.f.append((c, "gte", v)); return self
    def lt(self, c, v): self.f.append((c, "lt", v)); return self
    def in_(self, c, v): self.f.append((c, "in", list(v))); return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def insert(self, p): self.op, self.payload = "insert", p; return self
    def update(self, p): self.op, self.payload = "update", p; return self

    def _match(self, r):
        for c, o, v in self.f:
            x = r.get(c)
            if o == "eq" and str(x) != str(v): return False
            if o == "in" and x not in v: return False
            if o in ("gte", "lt"):
                if x is None: return False
                from datetime import datetime
                a, b = datetime.fromisoformat(str(x)), datetime.fromisoformat(str(v))
                if (o == "gte" and a < b) or (o == "lt" and a >= b): return False
        return True

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        if self.op == "insert":
            r = dict(self.payload); r.setdefault("id", f"{self.name}-{len(rows) + 1}"); rows.append(r)
            return type("R", (), {"data": [dict(r)]})()
        hit = [r for r in rows if self._match(r)]
        if self.op == "update":
            for r in hit: r.update(self.payload)
        return type("R", (), {"data": [dict(r) for r in hit]})()


class FakeDB:
    def __init__(self, **t): self.t = {k: [dict(r) for r in v] for k, v in t.items()}
    def table(self, n): return Q(self, n)


def rc(i, amount, method, who="u1", at="2026-12-02T10:00:00+01:00", **kw):
    return {"id": f"r{i}", "org_id": ORG, "invoice_id": f"i{i}", "amount": amount, "method": method, "recorded_by": who,
            "paid_at": at, "region": "Lagos Sales", "voided_at": None, **kw}


def make():
    return FakeDB(
        receipts=[rc(1, 3000000, "bank_transfer"), rc(2, 150000, "cash", "u2"), rc(3, 950000, "pos"),
                  rc(4, 100, "cash", at="2026-12-01T23:30:00+01:00"),                      # yesterday
                  rc(5, 100, "cash", voided_at="2026-12-02T12:00:00+01:00")],              # voided
        sale_returns=[{"id": "x1", "org_id": ORG, "invoice_id": "i2", "amount": 20000, "refund_method": "cash", "status": "approved",
                       "decided_at": "2026-12-02T15:00:00+01:00"},
                      {"id": "x2", "org_id": ORG, "invoice_id": "i1", "amount": 5000, "refund_method": "credit", "status": "approved",
                       "decided_at": "2026-12-02T15:00:00+01:00"},
                      {"id": "x3", "org_id": ORG, "invoice_id": "i1", "amount": 9999, "refund_method": "cash", "status": "pending",
                       "decided_at": None}],
        payment_approvals=[{"org_id": ORG, "status": "pending", "amount": 575000, "requested_at": "2026-12-02T09:00:00+01:00"}],
        invoices=[{"id": "i9", "org_id": ORG, "doc_type": "invoice", "issue_date": DAY, "status": "issued", "total": 875000,
                   "amount_paid": 0, "region": "Lagos Sales"}],
        users=[{"id": "u1", "org_id": ORG, "full_name": "Royal Rest Admin", "email": "a@x"},
               {"id": "u2", "org_id": ORG, "full_name": "Aishat", "email": "b@x"},
               {"id": "m1", "org_id": ORG, "full_name": "Ops Manager", "email": "m@x"}],
        day_closings=[])


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    monkeypatch.setattr(inv, "_audit", lambda *a, **k: None)
    monkeypatch.setattr(inv, "today", lambda: date(2026, 12, 2))


def counts(**over):
    base = {"bank_transfer": {"counted": 3000000}, "cash": {"counted": 130000}, "pos": {"counted": 950000}}
    base.update(over)
    return base


def test_expected_per_method_nets_refunds_and_skips_other_days_voided_pending():
    out = dc.get_day(make(), OPSM, DAY)
    by = {l["method"]: l for l in out["lines"]}
    assert by["bank_transfer"]["expected"] == 3000000.0 and by["pos"]["expected"] == 950000.0
    assert by["cash"]["received"] == 150000.0 and by["cash"]["refunded"] == 20000.0 and by["cash"]["expected"] == 130000.0
    assert out["summary"]["total_sold"] == 4100000.0 and out["summary"]["sales"] == 3
    assert out["summary"]["refunds"] == 25000.0 and out["summary"]["store_credit"] == 5000.0   # credit moves no cash
    assert out["summary"]["unpaid"] == 875000.0 and out["waiting"] == {"count": 1, "amount": 575000.0}
    assert [r["name"] for r in out["by_rep"]] == ["Royal Rest Admin", "Aishat"]


def test_region_filter():
    db = make()
    db.t["receipts"].append(rc(6, 777, "cash", region="Abuja Sales"))
    assert {l["method"]: l["received"] for l in dc.get_day(db, OPSM, DAY, "Abuja Sales")["lines"]} == {"cash": 777.0}


def test_rep_cannot_see_or_close():
    with pytest.raises(inv.InvoiceError):
        dc.get_day(make(), REP, DAY)
    with pytest.raises(inv.InvoiceError):
        dc.close_day(make(), REP, DAY, "", counts())


def test_future_day_refused():
    with pytest.raises(inv.InvoiceError):
        dc.get_day(make(), OPSM, "2026-12-03")


def test_close_matching_day():
    db = make()
    out = dc.close_day(db, OPSM, DAY, "", counts())
    assert out["closing"]["closed_by_name"] == "Ops Manager"
    assert out["closing"]["changed_since"] is False and db.t["day_closings"][0]["status"] == "closed"
    assert all(l["difference"] == 0 for l in out["closing"]["lines"])


def test_difference_needs_a_reason():
    db = make()
    with pytest.raises(inv.InvoiceError) as e:
        dc.close_day(db, OPSM, DAY, "", counts(cash={"counted": 120000}))
    assert "short" in e.value.message and not db.t["day_closings"]
    out = dc.close_day(db, OPSM, DAY, "", counts(cash={"counted": 120000, "reason": "Change given"}))
    cash = [l for l in out["closing"]["lines"] if l["method"] == "cash"][0]
    assert cash["difference"] == -10000.0 and cash["reason"] == "Change given"


def test_every_method_must_be_counted():
    c = counts(); del c["pos"]
    with pytest.raises(inv.InvoiceError):
        dc.close_day(make(), OPSM, DAY, "", c)


def test_cannot_close_twice_only_owner_reopens_then_close_again():
    db = make()
    dc.close_day(db, OPSM, DAY, "", counts())
    with pytest.raises(inv.InvoiceError):
        dc.close_day(db, OPSM, DAY, "", counts())
    with pytest.raises(inv.InvoiceError):
        dc.reopen_day(db, OPSM, DAY)
    assert dc.reopen_day(db, OWNER, DAY)["closing"] is None
    dc.close_day(db, OPSM, DAY, "", counts())
    assert len(db.t["day_closings"]) == 1 and db.t["day_closings"][0]["status"] == "closed"


def test_flags_money_changed_after_closing():
    db = make()
    dc.close_day(db, OPSM, DAY, "", counts())
    db.t["receipts"].append(rc(8, 5000, "cash"))
    assert dc.get_day(db, OPSM, DAY)["closing"]["changed_since"] is True


def test_history_lists_closed_days():
    db = make()
    dc.close_day(db, OPSM, DAY, "", counts(cash={"counted": 120000, "reason": "x"}))
    items = dc.list_closed(db, OPSM)["items"]
    assert items[0]["day"] == DAY and items[0]["difference"] == -10000.0
