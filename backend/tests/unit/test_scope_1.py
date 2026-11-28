"""SCOPE-1: reps see only their own deliveries and held stock; managers, the Inventory Manager and anyone given
view_all_deliveries (role or user override) see everything."""
from __future__ import annotations

from tests.unit.test_invoices_1 import LEAD, ORG, USER, _plan_allows  # noqa: F401
from tests.unit.test_stock_2 import (  # noqa: F401
    BED, OWNER, PILLOW, REP, _client, _draft, _lines, _lv, _no_side_effects, _pay, _sdb,
)
from tests.unit.test_stock_4 import IM, RITA
from tests.unit.test_delivery_1 import _day, _db
from app.services import invoice_service as inv
from app.services import stock_scope

OTHER = "99999999-0000-0000-0000-000000000009"
OTHER_REP = {"id": OTHER, "org_id": ORG, "roles": {"template": "sales_agent"}}


def _two_sales():
    db, main = _db()
    db.tables["users"].append({"id": OTHER, "org_id": ORG, "full_name": "Obi Rep"})
    db.tables.setdefault("user_permission_overrides", [])
    mine = inv.issue(db, ORG, REP, _draft(db, user=REP)["id"])
    theirs = inv.issue(db, ORG, OTHER, _draft(db, user=OTHER)["id"])
    _pay(db, theirs, theirs["total"])
    return db, mine, theirs


def test_who_sees_all():
    db, *_ = _two_sales()
    assert stock_scope.sees_all(db, OWNER) and stock_scope.sees_all(db, IM)
    assert not stock_scope.sees_all(db, RITA)
    assert stock_scope.sees_all(db, {**RITA, "roles": {"template": "sales_agent", "permissions": {"view_all_deliveries": True}}})
    db.tables["user_permission_overrides"].append({"id": "o1", "org_id": ORG, "user_id": REP,
                                                   "permission_key": "view_all_deliveries", "granted": True})
    assert stock_scope.sees_all(db, RITA)
    db.tables["user_permission_overrides"][0]["granted"] = False
    assert not stock_scope.sees_all(db, {**RITA, "roles": {"template": "sales_agent", "permissions": {"view_all_deliveries": True}}})


def test_rep_sees_only_own_board_holds_and_lists():
    db, mine, theirs = _two_sales()
    c = _client(db, RITA)
    b = c.get("/api/v1/inventory/trips").json()["data"]
    assert b["scope"] == "own" and b["can_manage"] is False
    assert [w["invoice_id"] for w in b["waiting"]] == [mine["id"]]
    h = c.get("/api/v1/inventory/holds").json()["data"]
    assert h["scope"] == "own" and h["check"] is None
    assert {r["ref"] for r in h["items"]} == {mine["number"]}
    assert c.get("/api/v1/inventory/to-deliver").json()["data"]["items"] == []
    assert [i["id"] for i in c.get("/api/v1/inventory/held").json()["data"]["items"]] == [mine["id"]]
    o = _client(db, OTHER_REP)
    assert [i["id"] for i in o.get("/api/v1/inventory/to-deliver").json()["data"]["items"]] == [theirs["id"]]
    assert c.post("/api/v1/inventory/trips", json={"invoice_id": mine["id"], "scheduled_date": _day()}).status_code == 403


def test_granted_rep_and_owner_see_everything():
    db, mine, theirs = _two_sales()
    db.tables["user_permission_overrides"].append({"id": "o1", "org_id": ORG, "user_id": REP,
                                                   "permission_key": "view_all_deliveries", "granted": True})
    b = _client(db, RITA).get("/api/v1/inventory/trips").json()["data"]
    assert b["scope"] == "all" and len(b["waiting"]) == 2 and b["can_manage"] is False
    h = _client(db, OWNER).get("/api/v1/inventory/holds").json()["data"]
    assert h["scope"] == "all" and h["check"]["ok"] and h["totals"]["unpaid"] == 5 and h["totals"]["to_deliver"] == 5
