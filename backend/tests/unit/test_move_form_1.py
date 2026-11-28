"""MOVE-FORM-1: the Move stock product dropdown lists only products that have stock rows (something to move)."""
from app.services import inventory_service as stock
from tests.unit.test_stock_1 import _db, ORG, P_SIZED


def test_tracked_only_lists_products_with_stock_rows():
    db = _db()
    every = stock.search_products(db, ORG, limit=500)
    assert len(every) == 2
    assert stock.search_products(db, ORG, limit=500, tracked_only=True) == []          # nothing tracked yet
    db.tables.setdefault("stock_items", []).append({"id": "i1", "org_id": ORG, "product_id": P_SIZED, "variant": "King"})
    out = stock.search_products(db, ORG, limit=500, tracked_only=True)
    assert [p["id"] for p in out] == [P_SIZED]
