"""BRANCHES-3a: a person limited to one branch cannot reach another, through the address, the query or the body."""
import re

import pytest
from fastapi.testclient import TestClient

from app import dependencies
from app.database import get_supabase
from app.main import app
from app.services import branch_access, hotel_access
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, USER, DB

API = "/api/v1/hospitality"
OTHER_USER = "99999999-9999-4999-8999-999999999999"


def _staff(template="front_desk", **perms):
    perms = perms or {"front_desk": True}
    return {"id": USER, "org_id": ORG, "roles": {"template": template, "permissions": perms}}


@pytest.fixture
def world(monkeypatch):
    db = DB()
    db.t.setdefault("organisations", [{"id": ORG, "vertical": "hospitality"}])
    made = {}
    for name in ("One", "Two"):
        prop = hosp.create_property(db, ORG, {"name": name})
        kind = hosp.create_unit_type(db, ORG, prop["id"], {"name": "Standard", "base_rate_kobo": 3_000_000, "max_guests": 2})
        hosp.create_units(db, ORG, prop["id"], kind["id"], {"floors": 1, "per_floor": 1})
        unit = hosp.list_units(db, ORG, prop["id"])[0]
        res = db.table("reservations").insert({"org_id": ORG, "property_id": prop["id"], "unit_id": unit["id"]}).execute().data[0]
        order = db.table("pos_orders").insert({"org_id": ORG, "property_id": prop["id"]}).execute().data[0]
        line = db.table("pos_order_lines").insert({"org_id": ORG, "order_id": order["id"]}).execute().data[0]
        made[name] = {"property": prop["id"], "unit": unit["id"], "type": kind["id"], "reservation": res["id"],
                      "order": order["id"], "line": line["id"]}
    db.table("user_properties").insert({"org_id": ORG, "user_id": USER, "property_id": made["One"]["property"]}).execute()
    who = {"user": _staff()}

    async def load(current_user=None, supabase=None):
        return dict(who["user"])

    monkeypatch.setattr(dependencies, "_load_current_org", load)
    monkeypatch.setattr(hotel_access, "blocked", lambda *a, **k: False)
    branch_access._cache.clear()
    app.dependency_overrides[dependencies.get_current_user] = lambda: object()
    app.dependency_overrides[get_supabase] = lambda: db
    yield db, made, who, TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.pop(dependencies.get_current_user, None)
    app.dependency_overrides.pop(get_supabase, None)
    branch_access._cache.clear()


def refused(r):
    return r.status_code == 403 and "branch you do not work at" in r.text


def test_other_branch_is_refused_by_address(world):
    db, made, who, c = world
    two = made["Two"]
    for method, path in [("get", f"/properties/{two['property']}/units"), ("get", f"/reservations/{two['reservation']}"),
                         ("get", f"/reservations/{two['reservation']}/folio"), ("get", f"/orders/{two['order']}"),
                         ("delete", f"/orders/{two['order']}"), ("post", f"/units/{two['unit']}/dirty"),
                         ("post", f"/order-lines/{two['line']}/void"), ("get", f"/unit-types/{two['type']}/rates"),
                         ("get", f"/room-pin-requests?property_id={two['property']}")]:
        assert refused(getattr(c, method)(API + path)), path


def test_own_branch_still_works(world):
    db, made, who, c = world
    one = made["One"]
    for path in (f"/properties/{one['property']}/units", f"/reservations/{one['reservation']}", f"/orders/{one['order']}",
                 f"/unit-types/{one['type']}/rates"):
        r = c.get(API + path)
        assert not refused(r), path
    assert c.get(f"{API}/properties/{one['property']}/units").status_code == 200


def test_body_cannot_name_another_branch(world):
    db, made, who, c = world
    one, two = made["One"], made["Two"]
    assert refused(c.post(f"{API}/blocks", json={"unit_id": two["unit"], "start_date": "2030-01-01", "end_date": "2030-01-02", "reason": "maintenance"}))
    assert refused(c.post(f"{API}/housekeeping/assign-many", json={"items": [{"unit_id": one["unit"]}, {"unit_id": two["unit"]}]}))
    assert refused(c.post(f"{API}/reservations/{one['reservation']}/move", json={"unit_id": two["unit"]}))
    assert refused(c.post(f"{API}/properties/{one['property']}/reservations", json={"unit_type_id": two["type"]}))


def test_lists_show_only_own_branch(world):
    db, made, who, c = world
    assert [p["name"] for p in c.get(f"{API}/properties").json()["data"]] == ["One"]
    assert c.get(f"{API}/overview").json()["data"]["properties"] == 1


def test_no_rows_and_owner_see_everything(world):
    db, made, who, c = world
    who["user"] = _staff("owner", is_admin=True)
    assert len(c.get(f"{API}/properties").json()["data"]) == 2          # the owner is never limited, even with a row
    who["user"] = {**_staff(), "id": OTHER_USER}
    assert len(c.get(f"{API}/properties").json()["data"]) == 2


def test_limited_manager_cannot_add_properties_or_change_branches(world):
    db, made, who, c = world
    who["user"] = _staff("ops_manager", manage_users=True, manage_property_settings=True)
    assert refused(c.post(f"{API}/properties", json={"name": "Three"}))
    assert refused(c.post(f"{API}/onboarding/apply"))
    assert refused(c.get(f"{API}/staff-branches"))
    assert refused(c.put(f"{API}/staff-branches/{USER}", json={"property_ids": []}))


def test_owner_sets_branches(world):
    db, made, who, c = world
    one, two = made["One"]["property"], made["Two"]["property"]
    db.table("users").insert({"id": OTHER_USER, "org_id": ORG, "roles": {"template": "front_desk"}}).execute()
    who["user"] = _staff("owner", is_admin=True, manage_users=True)
    who["user"]["id"] = "88888888-8888-4888-8888-888888888888"
    url = f"{API}/staff-branches/{OTHER_USER}"
    assert c.put(url, json={"property_ids": [one, two]}).status_code == 200
    assert sorted(c.get(f"{API}/staff-branches").json()["data"]["users"][OTHER_USER]) == sorted([one, two])
    assert c.put(url, json={"property_ids": [two]}).status_code == 200
    assert c.get(f"{API}/staff-branches").json()["data"]["users"][OTHER_USER] == [two]
    assert c.put(url, json={"property_ids": []}).status_code == 200
    assert OTHER_USER not in c.get(f"{API}/staff-branches").json()["data"]["users"]
    assert c.put(url, json={"property_ids": [OTHER_USER]}).status_code == 404


def test_every_hotel_route_is_covered():
    """A new route with an id the branch check does not know is refused to limited staff: list it in branch_access."""
    unknown = []
    for route in app.routes:
        path = getattr(route, "path", "")
        if not path.startswith(API + "/") or path.startswith(API + "/staff-branches"):
            continue
        for name in re.findall(r"{(\w+)}", path):
            if name != "property_id" and name not in branch_access._STOCK_IDS and branch_access._path_target(path, name) is None:
                unknown.append((path, name))
    assert unknown == []
