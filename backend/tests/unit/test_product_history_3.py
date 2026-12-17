"""PRODUCT-HISTORY-3: product edits are written to the audit log (only what changed), shown on the history as Edits,
cost changes hidden from staff who may not see cost, a size filter, a rep seeing none, a failed audit never blocks an edit."""
from __future__ import annotations

from datetime import date
from unittest.mock import patch

import pytest

from app.services import inventory_service as stock
from app.services import product_audit_service as audit
from app.services import product_history_service as ph
from tests.funnel_fake_db import FakeDB
from tests.unit import test_product_history_1 as t1

TODAY = date(2026, 12, 17)


def _db(logs=None):
    return FakeDB(
        users=[{"id": t1.USER, "org_id": t1.ORG, "full_name": "Ada Manager", "email": "ada@x.com"}],
        products=[{"id": t1.PROD, "org_id": t1.ORG, "title": "Cloud Mattress", "is_active": True, "variants": []}],
        stock_locations=[{"id": t1.LAGOS, "org_id": t1.ORG, "name": "Lagos Warehouse", "is_active": True, "is_default": True}],
        stock_items=[{"id": t1.ITEM, "org_id": t1.ORG, "product_id": t1.PROD, "variant": "", "sku": "SKU-1", "barcode": "123",
                      "cost_price": 41500, "reorder_level": 5}],
        stock_moves=t1._moves(), invoices=[], audit_logs=list(logs or []))


@pytest.fixture(autouse=True)
def _today():
    with patch.object(ph, "today", return_value=TODAY):
        yield


def _rows(db):
    return db.tables["audit_logs"] if hasattr(db, "tables") else db._tables["audit_logs"]


def test_diff_only_keeps_what_changed_and_ignores_number_formats():
    o, n = audit.diff({"cost_price": "41500.00", "sku": "A", "barcode": None}, {"cost_price": 41500, "sku": "B", "barcode": None},
                      ("cost_price", "sku", "barcode", "reorder_level"))
    assert o == {"sku": "A"} and n == {"sku": "B"}


def test_editing_cost_and_reorder_level_writes_one_audit_row():
    db = _db()
    stock.update_item(db, t1.ORG, {"product_id": t1.PROD, "variant": "", "cost_price": "45000", "reorder_level": 5, "sku": "SKU-1"},
                      user_id=t1.USER)
    logs = [r for r in _rows(db) if r.get("resource_type") == "product"]
    assert len(logs) == 1
    r = logs[0]
    assert r["resource_id"] == t1.PROD and r["user_id"] == t1.USER and r["action"] == "product.stock_item_updated"
    assert r["old_value"] == {"cost_price": 41500.0} and r["new_value"] == {"cost_price": 45000.0}


def test_nothing_changed_writes_nothing():
    db = _db()
    stock.update_item(db, t1.ORG, {"product_id": t1.PROD, "variant": "", "sku": "SKU-1", "reorder_level": 5}, user_id=t1.USER)
    assert [r for r in _rows(db) if r.get("resource_type") == "product"] == []


def test_a_failed_audit_write_never_blocks_the_edit():
    db = _db()
    real = db.table

    def table(name):
        if name == "audit_logs":
            raise RuntimeError("audit table down")
        return real(name)
    db.table = table
    out = stock.update_item(db, t1.ORG, {"product_id": t1.PROD, "variant": "", "sku": "NEW-SKU"}, user_id=t1.USER)
    assert out["sku"] == "NEW-SKU"


def _log(i, user, old, new, ts):
    return {"id": f"l{i}", "org_id": t1.ORG, "user_id": user, "action": "product.updated", "resource_type": "product",
            "resource_id": t1.PROD, "old_value": old, "new_value": new, "created_at": ts}


LOGS = [
    _log(1, t1.USER, {"price": 80000}, {"price": 85000}, "2026-12-10T09:00:00+00:00"),
    _log(2, t1.USER, {"cost_price": 38000}, {"cost_price": 41500, "size": "Single"}, "2026-12-11T09:00:00+00:00"),
    _log(3, t1.USER, {"sku": "A"}, {"sku": "B", "size": "Double"}, "2026-12-12T09:00:00+00:00"),
]


def test_edits_on_the_history_newest_first_with_names():
    h = ph.product_history(_db(LOGS), t1.ORG, t1.PROD, manager=True)
    e = h["edits"]
    assert e["total"] == 3 and [r["id"] for r in e["rows"]] == ["l3", "l2", "l1"]
    assert e["rows"][2]["by"] == "Ada Manager"
    assert e["rows"][2]["changes"] == [{"field": "price", "label": "Selling price", "from": 80000, "to": 85000}]


def test_staff_without_cost_do_not_see_cost_changes():
    e = ph.product_history(_db(LOGS), t1.ORG, t1.PROD, manager=False)["edits"]
    assert [r["id"] for r in e["rows"]] == ["l3", "l1"]


def test_size_filter_keeps_product_wide_and_that_size():
    e = ph.product_history(_db(LOGS), t1.ORG, t1.PROD, variant="Single", manager=True)["edits"]
    assert [r["id"] for r in e["rows"]] == ["l2", "l1"]


def test_a_rep_sees_no_edits():
    assert ph.product_history(_db(LOGS), t1.ORG, t1.PROD, manager=False, hide_customers=True)["edits"] is None
