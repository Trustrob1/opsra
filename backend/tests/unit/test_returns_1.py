"""RETURNS-1: returns and refunds against paid invoices."""
import pytest

from app.services import invoice_service as inv
from app.services import inventory_service as stock
from app.services import sale_return_service as ret

ORG = "org-1"
MGR = {"org_id": ORG, "id": "m1", "roles": {"template": "owner"}}
REP = {"org_id": ORG, "id": "r1", "roles": {"template": "sales_agent"}}
OTHER = {"org_id": ORG, "id": "r2", "roles": {"template": "sales_agent"}}


class Q:
    def __init__(self, db, name):
        self.db, self.name, self.f, self.op, self.payload = db, name, [], "select", None

    def select(self, *a, **k): return self
    def eq(self, c, v): self.f.append((c, "eq", v)); return self
    def in_(self, c, v): self.f.append((c, "in", list(v))); return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def insert(self, p): self.op, self.payload = "insert", p; return self
    def update(self, p): self.op, self.payload = "update", p; return self
    def delete(self): self.op = "delete"; return self

    def _match(self, r):
        for c, o, v in self.f:
            if o == "eq" and str(r.get(c)) != str(v): return False
            if o == "in" and r.get(c) not in v: return False
        return True

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        if self.op == "insert":
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            out = []
            for p in items:
                r = dict(p); r.setdefault("id", f"{self.name}-{len(rows) + 1}"); rows.append(r); out.append(dict(r))
            return type("R", (), {"data": out})()
        hit = [r for r in rows if self._match(r)]
        if self.op == "update":
            for r in hit: r.update(self.payload)
        if self.op == "delete":
            for r in hit: rows.remove(r)
        return type("R", (), {"data": [dict(r) for r in hit]})()


class FakeDB:
    def __init__(self, **t): self.t = {k: [dict(r) for r in v] for k, v in t.items()}
    def table(self, n): return Q(self, n)


def make(status="paid", paid=200.0, tracked=True, total=200.0):
    return FakeDB(
        invoices=[{"id": "inv1", "org_id": ORG, "doc_type": "invoice", "number": "INV-0001", "status": status, "total": total,
                   "amount_paid": paid, "stock_tracked": tracked, "location_id": "loc1", "customer_name": "Ada"}],
        invoice_items=[{"id": "it1", "invoice_id": "inv1", "org_id": ORG, "position": 1, "description": "Mattress", "variant": "Queen",
                        "product_id": "p1", "quantity": 2, "line_total": total, "stock_delivered": 2}],
        users=[{"id": "m1", "full_name": "Boss", "email": "b@x"}, {"id": "r1", "full_name": "Rep", "email": "r@x"}])


@pytest.fixture(autouse=True)
def patch(monkeypatch):
    calls = []
    monkeypatch.setattr(stock, "apply", lambda *a, **k: calls.append((a, k)) or {})
    monkeypatch.setattr(inv, "next_number", lambda db, org, kind, prefix: f"{prefix}0001")
    monkeypatch.setattr(ret, "_notify_managers", lambda *a, **k: calls.append("notified"))
    return calls


def body(qty=1, cond="restock", **kw):
    return {"items": [{"invoice_item_id": "it1", "quantity": qty, "condition": cond}], "reason": "wrong_size",
            "refund_method": "bank_transfer", "location_id": None, **kw}


def test_returnable_numbers():
    info = ret.returnable(make(), ORG, "inv1")
    assert info["can_return"] and info["refundable"] == 200.0
    assert info["lines"][0]["returnable"] == 2 and info["lines"][0]["unit_price"] == 100.0


def test_unpaid_invoice_cannot_be_returned():
    with pytest.raises(inv.InvoiceError):
        ret.request_return(make(status="issued", paid=0), REP, "inv1", body())


def test_manager_request_is_approved_at_once_and_restocks(patch):
    out = ret.request_return(make(), MGR, "inv1", body(qty=1))
    assert out["status"] == "approved" and out["number"] == "CN-0001" and out["amount"] == 100.0
    moves = [c for c in patch if c != "notified"]
    assert len(moves) == 1 and moves[0][0][6] == "return" and moves[0][1]["on_hand"] == 1


def test_rep_request_waits_and_notifies(patch):
    db = make()
    out = ret.request_return(db, REP, "inv1", body())
    assert out["status"] == "pending" and out.get("number") is None
    assert patch == ["notified"]          # no stock moved yet


def test_damaged_goods_do_not_go_back_to_stock(patch):
    out = ret.request_return(make(), MGR, "inv1", body(cond="damaged"))
    assert out["status"] == "approved" and patch == []


def test_cannot_return_more_than_sold_or_twice():
    db = make()
    ret.request_return(db, MGR, "inv1", body(qty=2))
    with pytest.raises(inv.InvoiceError):
        ret.request_return(db, MGR, "inv1", body(qty=1))


def test_rejected_return_frees_the_units():
    db = make()
    r = ret.request_return(db, REP, "inv1", body(qty=2))
    ret.reject(db, MGR, r["id"], "no")
    assert ret.returnable(db, ORG, "inv1")["lines"][0]["returnable"] == 2


def test_refund_cannot_exceed_what_was_paid():
    db = make(paid=50.0)
    with pytest.raises(inv.InvoiceError):
        ret.request_return(db, MGR, "inv1", body(qty=1))


def test_rep_cannot_approve_and_double_approve_is_blocked():
    db = make()
    r = ret.request_return(db, REP, "inv1", body())
    with pytest.raises(inv.InvoiceError):
        ret.approve(db, REP, r["id"])
    ret.approve(db, MGR, r["id"])
    with pytest.raises(inv.InvoiceError):
        ret.approve(db, MGR, r["id"])


def test_failed_restock_puts_the_return_back_to_pending(monkeypatch):
    db = make()
    r = ret.request_return(db, REP, "inv1", body())
    def boom(*a, **k): raise stock.StockError("STOCK_FAILED", "no", 500)
    monkeypatch.setattr(stock, "apply", boom)
    with pytest.raises(inv.InvoiceError):
        ret.approve(db, MGR, r["id"])
    assert db.t["sale_returns"][0]["status"] == "pending" and db.t["sale_returns"][0].get("number") is None


def test_sales_record_gets_negative_rows_only_when_invoice_rows_exist():
    db = make()
    db.t["direct_sales"] = [{"id": "s1", "org_id": ORG, "invoice_id": "inv1", "import_source": "invoice", "rep_name": "Rep"}]
    ret.request_return(db, MGR, "inv1", body(qty=1))
    neg = [r for r in db.t["direct_sales"] if r.get("import_source") == "invoice_refund"]
    assert len(neg) == 1 and neg[0]["amount"] == -100.0 and neg[0]["units"] == -1.0 and neg[0]["rep_name"] == "Rep"
    db2 = make()
    ret.request_return(db2, MGR, "inv1", body(qty=1))
    assert not db2.t.get("direct_sales")


def test_rep_sees_only_own_returns():
    db = make()
    ret.request_return(db, REP, "inv1", body(qty=1))
    assert len(ret.list_returns(db, REP)["items"]) == 1
    assert ret.list_returns(db, OTHER)["items"] == []
    assert len(ret.list_returns(db, MGR)["items"]) == 1 and ret.count_pending(db, MGR) == 1


def test_cancel_by_requester():
    db = make()
    r = ret.request_return(db, REP, "inv1", body())
    assert ret.cancel(db, REP, r["id"])["status"] == "cancelled"
