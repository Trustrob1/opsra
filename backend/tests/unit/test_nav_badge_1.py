"""NAV-BADGE-1: the red number on the Stock requests menu counts waiting items, only for the branches the person has."""
from app.services import store_request_service as store


def test_waiting_by_property_counts_only_waiting_items_and_allowed_branches(monkeypatch):
    monkeypatch.setattr(store.hosp, "list_properties", lambda db, org: [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}, {"id": "c", "name": "C"}])
    monkeypatch.setattr(store, "waiting_count", lambda db, org, pid: {"a": 3, "b": 1, "c": 0}[pid])
    assert store.waiting_by_property(None, "o")["total"] == 4
    assert store.waiting_by_property(None, "o", frozenset({"b", "c"})) == {"total": 1, "properties": [{"property_id": "b", "name": "B", "waiting": 1}]}
