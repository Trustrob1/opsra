"""BRANCHES-4c: one branch's end of day counts its own money, plus only the till payments ticked for it."""
import pytest

from app.services import branch_access
from app.services import day_close_service as dc
from app.services import invoice_service as inv
from tests.unit.test_day_close_1 import DAY, ORG, OWNER, OPSM, make


def _world():
    db = make()
    db.t["properties"] = [{"id": "p1", "org_id": ORG, "name": "One"}, {"id": "p2", "org_id": ORG, "name": "Two"}]
    db.t["reservations"] = [{"id": "s1", "org_id": ORG, "property_id": "p1"}, {"id": "s2", "org_id": ORG, "property_id": "p2"}]
    db.t["receipts"] = [{"id": i, "org_id": ORG, "reservation_id": res, "amount": amt, "method": "cash", "voided_at": None,
                         "paid_at": f"{DAY}T10:00:00+01:00"} for i, res, amt in (("a", "s1", 1000), ("b", "s2", 5000), ("c", None, 300))]
    db.t["sale_returns"] = []
    db.t["expenses"] = [{"id": "e1", "org_id": ORG, "number": 1, "description": "Diesel", "amount": 200, "status": "approved",
                         "paid_from": "till_cash", "paid_on": DAY, "region": ""}]
    branch_access._cache.clear()
    return db


def _cash(out):
    return next(l for l in out["lines"] if l["method"] == "cash")


def test_a_branch_counts_its_own_money_and_ticked_till_payments():
    db = _world()
    out = dc.get_day(db, OWNER, DAY, "branch:p1")
    assert _cash(out)["expected"] == 1000 and out["untied"] == 300 and [e["id"] for e in out["till_choices"]["paid_out"]] == ["e1"]
    assert [b["name"] for b in out["branches"]] == ["One", "Two"]
    closed = dc.close_day(db, OWNER, DAY, "branch:p1", {"cash": {"counted": 800}}, ["e1"])
    assert _cash(closed["closing"])["expected"] == 800 and closed["closing"]["changed_since"] is False
    two = dc.get_day(db, OWNER, DAY, "branch:p2")
    assert _cash(two)["expected"] == 5000 and two["till_choices"]["paid_out"] == []
    with pytest.raises(inv.InvoiceError):
        dc.close_day(db, OWNER, DAY, "branch:p2", {"cash": {"counted": 4800}}, ["e1"])
    assert dc.list_closed(db, OWNER)["items"][0]["branch_name"] == "One"


def test_a_manager_limited_to_a_branch_only_closes_that_branch():
    db = _world()
    db.t["user_properties"] = [{"org_id": ORG, "user_id": "m1", "property_id": "p2"}]
    out = dc.get_day(db, OPSM, DAY)
    assert out["region"] == "branch:p2" and out["whole_business"] is False and [b["id"] for b in out["branches"]] == ["p2"]
    with pytest.raises(inv.InvoiceError):
        dc.get_day(db, OPSM, DAY, "branch:p1")
    branch_access._cache.clear()
