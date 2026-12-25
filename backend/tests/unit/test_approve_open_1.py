"""APPROVE-OPEN-1: Home says what is waiting for the manager at this branch."""
from types import SimpleNamespace

from app.services import hospitality_dashboard_service as dash


class _Q:
    def __init__(self, rows): self.rows = rows
    def select(self, *a): return self
    def eq(self, k, v): return _Q([r for r in self.rows if r.get(k) == v])
    def execute(self): return SimpleNamespace(data=self.rows)


class _DB:
    def __init__(self, **tables): self.tables = tables
    def table(self, name): return _Q(self.tables.get(name, []))


def test_only_pending_requests_of_this_branch_are_listed():
    row = {"id": "1", "org_id": "o", "property_id": "a", "status": "pending"}
    db = _DB(order_corrections=[row, {**row, "id": "2"}, {**row, "id": "3", "property_id": "b"}], discount_requests=[{**row, "status": "approved"}], comp_requests=[row])
    assert [x["text"] for x in dash._approvals(db, "o", "a")] == ["2 order changes waiting for your approval.", "1 complimentary request waiting for your approval."]
