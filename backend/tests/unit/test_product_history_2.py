"""PRODUCT-HISTORY-2: Sales (units, revenue, cost, profit) and Price & cost (when the selling price and average cost
changed) on the product history, the purchase order behind a receive, managers-only cost, and reps seeing none of it."""
from __future__ import annotations

from datetime import date
from unittest.mock import patch

import pytest

from app.services import product_history_service as ph
from tests.funnel_fake_db import FakeDB
from tests.unit import test_product_history_1 as t1

PO = "dddddddd-0000-0000-0000-000000000001"
TODAY = date(2026, 12, 17)


def _extra(priced=True):
    base = t1._moves()
    for m in base:
        if m["id"] == "m001":
            m["avg_cost_after"] = 38000
        if m["id"] == "m004":
            m.update({"avg_cost_after": 41500, "po_id": PO})
        if m["id"] == "m009" and priced:
            m.update({"unit_price": 60000, "unit_cost": 41500})
    return base


def _db(priced=True):
    d = t1._db()
    return FakeDB(users=list(d.tables["users"]) if hasattr(d, "tables") else [
        {"id": t1.USER, "org_id": t1.ORG, "full_name": "Ada Manager", "email": "ada@x.com"}],
        products=[{"id": t1.PROD, "org_id": t1.ORG, "title": "Cloud Mattress", "is_active": True, "variants": []}],
        stock_locations=[{"id": t1.LAGOS, "org_id": t1.ORG, "name": "Lagos Warehouse", "is_active": True, "is_default": True},
                         {"id": t1.LEKKI, "org_id": t1.ORG, "name": "Lekki Showroom", "is_active": True, "is_default": False}],
        stock_items=[{"id": t1.ITEM, "org_id": t1.ORG, "product_id": t1.PROD, "variant": "", "sku": "SKU-1", "barcode": "123",
                      "cost_price": 41500, "reorder_level": 5}],
        stock_moves=_extra(priced),
        invoices=[{"id": t1.INV_A, "org_id": t1.ORG, "number": "INV-0049", "customer_name": "Ada Okafor"},
                  {"id": t1.INV_B, "org_id": t1.ORG, "number": "INV-0058", "customer_name": "Chukwudi Eze"}],
        purchase_orders=[{"id": PO, "org_id": t1.ORG, "number": "PO-7"}])


@pytest.fixture(autouse=True)
def _today():
    with patch.object(ph, "today", return_value=TODAY):
        yield


def _h(db=None, **kw):
    return ph.product_history(db or _db(), t1.ORG, t1.PROD, manager=kw.pop("manager", True), page_size=100, **kw)


def test_sales_for_a_manager():
    s = _h()["sales"]
    assert s["summary"] == {"deliveries": 1, "units": 2, "priced_units": 2, "unpriced_units": 0, "revenue": 120000.0,
                            "cost": 83000.0, "profit": 37000.0, "unknown_cost_units": 0}
    r = s["rows"][0]
    assert (r["quantity"], r["unit_price"], r["total"], r["profit"]) == (2, 60000.0, 120000.0, 37000.0)
    assert r["invoice_number"] == "INV-0049" and r["customer"] == "Ada Okafor" and r["location"] == "Lekki Showroom"


def test_sales_without_cost_for_staff():
    s = _h(manager=False)["sales"]
    assert s["summary"]["revenue"] == 120000.0
    assert "cost" not in s["summary"] and "profit" not in s["summary"]
    assert "unit_cost" not in s["rows"][0] and "profit" not in s["rows"][0]
    assert "cost" not in _h(manager=False)["price_cost"]


def test_old_deliveries_without_a_price_are_counted_as_unpriced():
    s = _h(_db(priced=False))["sales"]["summary"]
    assert s["units"] == 2 and s["priced_units"] == 0 and s["unpriced_units"] == 2 and s["revenue"] == 0


def test_a_rep_sees_no_sales_or_prices():
    h = ph.product_history(_db(), t1.ORG, t1.PROD, manager=False, hide_customers=True)
    assert h["sales"] is None and h["price_cost"] is None
    assert all("unit_price" not in r for r in h["rows"])


def test_price_and_cost_changes_over_time():
    pc = _h()["price_cost"]
    assert pc["price"] == [{"date": "2026-12-05", "unit_price": 60000.0}]
    assert [(c["date"], c["avg_cost"]) for c in pc["cost"]] == [("2026-11-25", 38000.0), ("2026-11-30", 41500.0)]
    assert pc["cost"][1]["ref"] == "PO-7"


def test_receive_row_names_its_purchase_order():
    rows = {r["kind"]: r for r in _h()["rows"] if r["kind"] in ("receive", "deliver")}
    assert rows["receive"]["po_number"] == "PO-7" and rows["receive"]["po_id"] == PO
    assert rows["deliver"]["unit_price"] == 60000.0


class _Rpc:
    def __init__(self):
        self.calls = []

    def rpc(self, name, params):
        self.calls.append((name, params))

        class _R:
            def execute(_s):
                class _D:
                    data = {"on_hand": 1, "available": 1}
                return _D()
        return _R()


def test_apply_sends_the_source_only_when_there_is_one():
    from app.services import inventory_service as stock
    db = _Rpc()
    stock.apply(db, t1.ORG, t1.USER, t1.PROD, "", t1.LAGOS, "receive", on_hand=1, refresh=False)
    assert "p_po" not in db.calls[0][1] and "p_count" not in db.calls[0][1]      # works before the SQL is run too
    stock.apply(db, t1.ORG, t1.USER, t1.PROD, "", t1.LAGOS, "receive", on_hand=1, po_id=PO, refresh=False)
    stock.apply(db, t1.ORG, t1.USER, t1.PROD, "", t1.LAGOS, "adjust", set_on_hand=3, count_id=PO, refresh=False)
    assert db.calls[1][1]["p_po"] == PO and db.calls[2][1]["p_count"] == PO
