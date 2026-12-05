"""HOSP-8d: staff reads are limited to the roles that work with that data."""
import pytest

from tests.unit.test_hosp_2a import ORG, USER, DB, book, client, d, env, fixed_today, _payload  # noqa: F401

BASE = "/api/v1/hospitality"


def _reads(pid, rid):
    return {
        "settings": f"{BASE}/properties/{pid}/settings", "dashboard": f"{BASE}/properties/{pid}/dashboard",
        "board": f"{BASE}/properties/{pid}/board", "units": f"{BASE}/properties/{pid}/units",
        "today": f"{BASE}/properties/{pid}/today", "housekeeping": f"{BASE}/properties/{pid}/housekeeping",
        "issues": f"{BASE}/properties/{pid}/issues", "accounts": f"{BASE}/properties/{pid}/payment-accounts",
        "stock": f"{BASE}/properties/{pid}/stock-items", "folio": f"{BASE}/reservations/{rid}/folio",
        "reservation": f"{BASE}/reservations/{rid}",
    }


def test_a_crm_role_with_no_hotel_permission_cannot_read_hotel_data(client):
    db, prop, std, suite, units = client.env
    rid = "11111111-2222-4333-8444-555555555555"
    client.state["org"] = _payload("sales_agent")
    for name, url in _reads(prop["id"], rid).items():
        assert client.get(url).status_code == 403, name
    assert client.get(f"{BASE}/overview").status_code == 200          # the app shell still loads
    assert client.get(f"{BASE}/properties").status_code == 200


@pytest.mark.parametrize("perm,allowed,denied", [
    ("front_desk", {"settings", "dashboard", "board", "units", "today", "accounts", "housekeeping", "issues"}, {"stock"}),
    ("housekeeping", {"settings", "board", "units", "housekeeping", "issues"}, {"today", "accounts", "stock", "folio", "reservation"}),
    ("kitchen", {"units", "stock"}, {"today", "accounts", "housekeeping", "folio", "reservation"}),
    ("storekeeper", {"units", "stock"}, {"today", "accounts", "housekeeping", "folio"}),
])
def test_each_hotel_role_sees_only_its_own_screens(client, perm, allowed, denied):
    db, prop, std, suite, units = client.env
    rid = "11111111-2222-4333-8444-555555555555"
    client.state["org"] = _payload("sales_agent", {perm: True})
    reads = _reads(prop["id"], rid)
    for name in allowed:
        assert client.get(reads[name]).status_code != 403, name
    for name in denied:
        assert client.get(reads[name]).status_code == 403, name


def test_a_manager_reads_everything(client):
    db, prop, std, suite, units = client.env
    rid = "11111111-2222-4333-8444-555555555555"
    for name, url in _reads(prop["id"], rid).items():
        assert client.get(url).status_code != 403, name
