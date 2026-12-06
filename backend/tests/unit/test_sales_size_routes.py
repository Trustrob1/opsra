"""SALES-SIZE-2: missing-size list + setting a size, and the issue guard on typed lines."""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import growth_config as g
from app.database import get_supabase
from app.dependencies import get_current_org
from tests.unit.test_invoices_sales_1 import _sdb, _sized, ORG, USER, SIZED  # noqa: F401
from tests.unit.test_invoices_1 import _plan_allows  # noqa: F401  (autouse fixture)
from tests.unit.test_invoices_3 import _no_limits  # noqa: F401


def _client(db):
    app = FastAPI()
    app.include_router(g.router, prefix="/api/v1")
    owner = {"id": USER, "org_id": ORG, "roles": {"template": "owner"}, "role": "owner"}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: owner
    return TestClient(app)


def _sale(db, **kw):
    row = {"id": f"s{len(db.tables.get('direct_sales', []))}", "org_id": ORG, "sale_date": "2026-12-03", "rep_name": "Aishat",
           "customer_name": "Nancy", "model": "Elite Cool", "variant": None, "units": 1, "amount": 1095000}
    row.update(kw)
    db.tables.setdefault("direct_sales", []).append(row)
    return row


def test_missing_size_lists_only_sized_products_and_size_can_be_set():
    db = _sdb()
    _sized(db)
    a = _sale(db)
    _sale(db, model="Hotel Pillow", amount=45000)           # no sized product: not listed
    _sale(db, variant="Double: 4.5/6 ft.")                  # has a size: not listed
    c = _client(db)
    r = c.get("/api/v1/growth/direct-sales/missing-size")
    assert r.status_code == 200
    d = r.json()["data"]
    assert d["count"] == 1 and d["items"][0]["id"] == a["id"]
    assert "Emperor king: 7/7 ft." in d["items"][0]["sizes"]
    p = c.patch(f"/api/v1/growth/direct-sales/{a['id']}", json={"variant": "Emperor king: 7/7 ft."})
    assert p.status_code == 200
    assert c.get("/api/v1/growth/direct-sales/missing-size").json()["data"]["count"] == 0
