"""ATTN-1: the numbers on the Inventory tab pills only count what this person may open, and never break the page."""
import asyncio
from app.routers import inventory as r


class _Inv:
    def to_deliver_list(self, db, org_id): return [{"created_by": "u1"}, {"created_by": "u2"}, {"created_by": "u1"}]
    def approvals_list(self, db, org_id): return [{}, {}]


def _run(monkeypatch, own, manager, handler):
    import app.services.invoice_stock_service as inv_stock
    import app.services.stock_scope as scope
    monkeypatch.setattr(inv_stock, "to_deliver_list", _Inv().to_deliver_list)
    monkeypatch.setattr(inv_stock, "approvals_list", _Inv().approvals_list)
    monkeypatch.setattr(scope, "own_uid", lambda db, org: own)
    monkeypatch.setattr(r.stock, "is_manager", lambda org: manager)
    monkeypatch.setattr(r.stock, "can_handle", lambda org: handler)
    monkeypatch.setattr(r, "_count_rows", lambda db, table, org_id, **eq: {"stock_transfers": 3, "purchase_orders": 1, "stock_counts": 2}[table])
    return asyncio.run(r.get_attention({"org_id": "o1"}, object()))


def _data(res):
    return res["data"] if isinstance(res, dict) else res.data


def test_manager_sees_everything(monkeypatch):
    d = _data(_run(monkeypatch, None, True, True))
    assert d == {"to_deliver": 3, "approvals": 2, "moves": 3, "orders": 1, "counts": 2}


def test_rep_sees_only_own_deliveries(monkeypatch):
    d = _data(_run(monkeypatch, "u1", False, False))
    assert d == {"to_deliver": 2, "approvals": 0, "moves": 0, "orders": 0, "counts": 0}


def test_a_failing_count_gives_zero(monkeypatch):
    class _Bad:
        def table(self, *a): raise RuntimeError("db down")
    assert r._count_rows(_Bad(), "stock_counts", "o1", status="open") == 0
