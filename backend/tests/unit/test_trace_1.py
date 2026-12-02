"""TRACE-1: who made each invoice / receipt is shown, and a business whose Shopify is disconnected can add products."""
import asyncio

import pytest
from fastapi import HTTPException

from app.routers import catalog
from app.services import invoice_payment_service as pay
from app.services import invoice_service as inv

ORG = "org-1"


class Q:
    def __init__(self, db, name):
        self.db, self.name = db, name

    def __getattr__(self, _):          # select / eq / neq / in_ / or_ / order / range / limit ... all chain
        return lambda *a, **k: self

    def execute(self):
        self.db.calls.append(self.name)
        if self.db.boom == self.name:
            raise RuntimeError("db down")
        return type("R", (), {"data": list(self.db.data.get(self.name, []))})()


class FakeDB:
    def __init__(self, data=None, boom=None):
        self.data, self.boom, self.calls = data or {}, boom, []

    def table(self, name):
        return Q(self, name)


USERS = [{"id": "u1", "full_name": "Aishat Abdulazeez", "email": "a@x.com"}, {"id": "u2", "full_name": None, "email": "b@x.com"}]


def test_staff_names_uses_name_then_email():
    db = FakeDB({"users": USERS})
    assert inv.staff_names(db, ORG, ["u1", "u2", None]) == {"u1": "Aishat Abdulazeez", "u2": "b@x.com"}


def test_staff_names_no_ids_makes_no_query():
    db = FakeDB({"users": USERS})
    assert inv.staff_names(db, ORG, [None, ""]) == {}
    assert db.calls == []


def test_staff_names_never_raises():
    assert inv.staff_names(FakeDB({"users": USERS}, boom="users"), ORG, ["u1"]) == {}


def test_list_docs_shows_who_created_each():
    rows = [{"id": "d1", "created_by": "u1", "status": "issued", "doc_type": "invoice", "total": 10, "amount_paid": 0},
            {"id": "d2", "created_by": None, "status": "issued", "doc_type": "invoice", "total": 10, "amount_paid": 0},
            {"id": "d3", "created_by": "gone", "status": "issued", "doc_type": "invoice", "total": 10, "amount_paid": 0}]
    out = inv.list_docs(FakeDB({"invoices": rows, "users": USERS}), ORG, "invoice")
    by = {r["id"]: r["created_by_name"] for r in out["items"]}
    assert by == {"d1": "Aishat Abdulazeez", "d2": None, "d3": None}


def test_list_docs_status_filter_path_also_named():
    rows = [{"id": "d1", "created_by": "u2", "status": "issued", "doc_type": "invoice", "total": 10, "amount_paid": 0,
             "due_date": "2000-01-01"}]
    out = inv.list_docs(FakeDB({"invoices": rows, "users": USERS}), ORG, "invoice", status="overdue")
    assert [r.get("created_by_name") for r in out["items"]] == ["b@x.com"]


def test_list_docs_survives_a_names_failure():
    rows = [{"id": "d1", "created_by": "u1", "status": "issued", "doc_type": "invoice", "total": 1, "amount_paid": 0}]
    out = inv.list_docs(FakeDB({"invoices": rows}, boom="users"), ORG, "invoice")
    assert out["items"][0]["created_by_name"] is None


def test_list_receipts_shows_who_recorded_each():
    rows = [{"id": "r1", "invoice_id": None, "recorded_by": "u1"}, {"id": "r2", "invoice_id": None, "recorded_by": None}]
    out = pay.list_receipts(FakeDB({"receipts": rows, "users": USERS}), ORG)
    assert [(r["id"], r["recorded_by_name"]) for r in out["items"]] == [("r1", "Aishat Abdulazeez"), ("r2", None)]


def _org(connected):
    return {"organisations": [{"shopify_connected": connected}]}


def test_shopify_marker_without_a_connection_does_not_lock_products():
    assert catalog._shopify_managed(FakeDB(_org(False)), ORG, {"external_sync": "shopify"}) is False


def test_shopify_connected_still_locks_products():
    assert catalog._shopify_managed(FakeDB(_org(True)), ORG, {"external_sync": "shopify"}) is True


def test_no_marker_is_never_locked_and_asks_nothing():
    db = FakeDB(_org(True))
    assert catalog._shopify_managed(db, ORG, {"external_sync": "none"}) is False
    assert catalog._shopify_managed(db, ORG, {}) is False
    assert db.calls == []


def test_unsure_keeps_the_safe_lock():
    assert catalog._shopify_managed(FakeDB(_org(False), boom="organisations"), ORG, {"external_sync": "shopify"}) is True
    assert catalog._shopify_managed(FakeDB({}), ORG, {"external_sync": "shopify"}) is True


def test_create_item_allowed_after_disconnect_and_blocked_while_connected(monkeypatch):
    made = []
    monkeypatch.setattr(catalog, "get_catalog_config", lambda db, org: {"external_sync": "shopify"})
    monkeypatch.setattr(catalog, "create_catalog_item", lambda db, org, body: made.append(body) or {"id": "p1"})
    body = catalog.CatalogItemCreate(title="Pillow", price=1000, variants=[{"title": "Std", "price": "1000"}])
    org = {"org_id": ORG, "roles": {"template": "owner"}}
    out = asyncio.run(catalog.create_item(body, org, FakeDB(_org(False))))
    assert out == {"item": {"id": "p1"}} and made
    with pytest.raises(HTTPException) as e:
        asyncio.run(catalog.create_item(body, org, FakeDB(_org(True))))
    assert e.value.status_code == 403


def test_get_config_stops_reporting_shopify_after_disconnect(monkeypatch):
    monkeypatch.setattr(catalog, "get_catalog_config", lambda db, org: {"external_sync": "shopify", "accent": "#fff"})
    monkeypatch.setattr(catalog.storefront, "storefront_allowed", lambda db, org: True)
    org = {"org_id": ORG, "roles": {"template": "owner"}}
    off = asyncio.run(catalog.get_config(org, FakeDB(_org(False))))
    on = asyncio.run(catalog.get_config(org, FakeDB(_org(True))))
    assert off["catalog_config"]["external_sync"] == "none" and off["catalog_config"]["accent"] == "#fff"
    assert on["catalog_config"]["external_sync"] == "shopify"
