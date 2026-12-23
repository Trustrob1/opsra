"""HOSP-1: hospitality foundation - settings, properties, room types, rates, rooms, onboarding, routes and permissions."""
import uuid
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.services import hospitality_service as svc
from app.services import plan_gate_service as plan_gate

ORG = "00000000-0000-0000-0000-0000000000a1"
OTHER_ORG = "00000000-0000-0000-0000-0000000000b2"
USER = "00000000-0000-0000-0000-0000000000c3"


class Res:
    def __init__(self, data): self.data = data


class Q:
    def __init__(self, db, name):
        self.db, self.name, self.op, self.payload, self.f = db, name, "select", None, []

    def select(self, *a, **k): return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def eq(self, c, v): self.f.append(lambda r: str(r.get(c)) == str(v)); return self
    def insert(self, p): self.op, self.payload = "insert", p; return self
    def update(self, p): self.op, self.payload = "update", p; return self
    def delete(self): self.op = "delete"; return self

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        hit = [r for r in rows if all(f(r) for f in self.f)]
        if self.op == "select":
            return Res([dict(r) for r in hit])
        if self.op == "insert":
            r = {"id": str(uuid.uuid4()), **self.payload}
            if self.name in ("hospitality_settings", "hospitality_onboarding"):
                key = "property_id" if self.name == "hospitality_settings" else "org_id"
                if any(x.get(key) == r.get(key) for x in rows):
                    raise Exception("duplicate key 23505")
            rows.append(r)
            return Res([dict(r)])
        if self.op == "update":
            for r in hit: r.update(self.payload)
            return Res([dict(r) for r in hit])
        for r in hit: rows.remove(r)
        return Res([])


class DB:
    def __init__(self): self.t = {"organisations": [{"id": ORG, "vertical": "general"}]}
    def table(self, name): return Q(self, name)


@pytest.fixture
def db(monkeypatch):
    d = DB()
    d.places = []   # names of the stock locations created through the (faked) stock service
    d.locs = []     # the same locations as rows
    d.stock = {"enabled": False}

    def make(db, org_id, body):
        row = {"id": f"loc-{len(d.locs) + 1}", "name": body["name"], "role": body.get("role"), "is_active": True,
               "kind": "warehouse" if body.get("needs_approval") else "showroom"}
        d.places.append(body["name"])
        d.locs.append(row)
        return row
    monkeypatch.setattr(svc.stock, "list_locations", lambda db, org_id: list(d.locs))
    monkeypatch.setattr(svc.stock, "create_location", make)
    monkeypatch.setattr(svc.stock, "stock_on", lambda db, org_id: d.stock["enabled"])
    monkeypatch.setattr(svc.stock, "save_settings", lambda db, org_id, user, body: d.stock.update(enabled=bool(body.get("enabled"))) or d.stock)
    return d


def _prop(db, name="Palm Hotel", kind="hotel"):
    return svc.create_property(db, ORG, {"name": name, "kind": kind})


# ------------------------------------------------------------------ vertical
def test_vertical_defaults_and_switch(db):
    assert svc.get_vertical(db, ORG) == "general"
    assert svc.get_vertical(db, "unknown-org") == "general"
    svc.set_vertical(db, ORG, "hospitality")
    assert svc.get_vertical(db, ORG) == "hospitality"
    with pytest.raises(svc.HospError):
        svc.set_vertical(db, ORG, "casino")
    with pytest.raises(svc.HospError) as e:
        svc.set_vertical(db, "nope", "hospitality")
    assert e.value.status == 404


# ------------------------------------------------------------------ properties and settings
def test_property_gets_default_settings_and_rejects_duplicates(db):
    p = _prop(db)
    s = svc.get_settings(db, ORG, p["id"])
    assert s["check_in_time"] == "14:00" and s["id_details_enabled"] is False and s["same_day_online"] == "ready_by_arrival"
    with pytest.raises(svc.HospError):
        _prop(db, "palm hotel")
    with pytest.raises(svc.HospError):
        svc.create_property(db, ORG, {"name": "  "})
    with pytest.raises(svc.HospError):
        svc.create_property(db, ORG, {"name": "X", "kind": "castle"})


def test_property_of_another_business_is_not_found(db):
    p = _prop(db)
    with pytest.raises(svc.HospError) as e:
        svc.get_settings(db, OTHER_ORG, p["id"])
    assert e.value.status == 404


def test_settings_validation_and_choices(db):
    p = _prop(db)
    out = svc.update_settings(db, ORG, p["id"], {
        "check_in_time": "15:30", "deposit_required": True, "deposit_type": "percent", "deposit_value": 30,
        "charge_lines": [{"name": "VAT", "percent": 7.5, "applies_to": "all", "inclusive": False}],
        "same_day_online": "off", "stock_deduct_on": {"bar": "paid"}})
    assert out["check_in_time"] == "15:30" and out["same_day_online"] == "off"
    assert out["stock_deduct_on"] == {"kitchen": "sent", "bar": "paid"}
    assert svc.get_settings(db, ORG, p["id"])["charge_lines"][0]["percent"] == 7.5
    for bad in ({"check_in_time": "25:00"}, {"currency": "NAIRA"}, {"deposit_value": -1}, {"refund_rule": "maybe"},
                {"charge_lines": [{"name": "VAT", "percent": 101}]}, {"stock_deduct_on": {"spa": "sent"}},
                {"deposit_type": "percent", "deposit_value": 150}):
        with pytest.raises(svc.HospError):
            svc.update_settings(db, ORG, p["id"], bad)


def test_id_photo_needs_id_details_switch(db):
    p = _prop(db)
    with pytest.raises(svc.HospError):
        svc.update_settings(db, ORG, p["id"], {"id_photo_enabled": True})
    out = svc.update_settings(db, ORG, p["id"], {"id_details_enabled": True, "id_photo_enabled": True})
    assert out["id_photo_enabled"] is True


# ------------------------------------------------------------------ numbering, types, rooms
def test_unit_numbering():
    assert svc.number_units("A", 1, 3) == ["A1", "A2", "A3"]
    assert svc.number_units("", floors=2, per_floor=3) == ["101", "102", "103", "201", "202", "203"]
    assert svc.number_units("T", 10, 2) == ["T10", "T11"]
    with pytest.raises(svc.HospError):
        svc.number_units("", 1, 0)
    with pytest.raises(svc.HospError):
        svc.number_units("", 1, 501)
    with pytest.raises(svc.HospError):
        svc.number_units("", floors=2, per_floor=0)


def test_rooms_are_added_once_and_listed_in_order(db):
    p = _prop(db)
    t = svc.create_unit_type(db, ORG, p["id"], {"name": "Deluxe", "base_rate_kobo": 5_000_000, "max_guests": 3})
    first = svc.create_units(db, ORG, p["id"], t["id"], {"prefix": "", "start": 1, "count": 0, "floors": 2, "per_floor": 2})
    assert [u["number"] for u in first["created"]] == ["101", "102", "201", "202"]
    again = svc.create_units(db, ORG, p["id"], t["id"], {"floors": 2, "per_floor": 3})
    assert [u["number"] for u in again["created"]] == ["103", "203"] and len(again["skipped"]) == 4
    assert [u["number"] for u in svc.list_units(db, ORG, p["id"])] == ["101", "102", "103", "201", "202", "203"]


def test_type_rules(db):
    p = _prop(db)
    t = svc.create_unit_type(db, ORG, p["id"], {"name": "Studio"})
    with pytest.raises(svc.HospError):
        svc.create_unit_type(db, ORG, p["id"], {"name": "studio"})
    with pytest.raises(svc.HospError):
        svc.create_unit_type(db, ORG, p["id"], {"name": "Big", "max_guests": 0})
    svc.create_units(db, ORG, p["id"], t["id"], {"count": 1, "prefix": "S"})
    with pytest.raises(svc.HospError):
        svc.update_unit_type(db, ORG, t["id"], {"is_active": False})   # still has a room
    other = _prop(db, "Beach Shortlets", "shortlet")
    t2 = svc.create_unit_type(db, ORG, other["id"], {"name": "Apartment"})
    with pytest.raises(svc.HospError):
        svc.create_units(db, ORG, p["id"], t2["id"], {"count": 1})   # a type from another property


def test_unit_number_must_stay_unique(db):
    p = _prop(db)
    t = svc.create_unit_type(db, ORG, p["id"], {"name": "Std"})
    units = svc.create_units(db, ORG, p["id"], t["id"], {"count": 2, "prefix": "R"})["created"]
    with pytest.raises(svc.HospError):
        svc.update_unit(db, ORG, units[0]["id"], {"number": "r2"})
    assert svc.update_unit(db, ORG, units[0]["id"], {"number": "R9"})["number"] == "R9"


# ------------------------------------------------------------------ rates
def test_special_rates_win_on_their_nights_and_cannot_overlap(db):
    p = _prop(db)
    t = svc.create_unit_type(db, ORG, p["id"], {"name": "Suite", "base_rate_kobo": 10_000_000})
    svc.add_rate_override(db, ORG, t["id"], {"start_date": "2026-12-24", "end_date": "2026-12-31",
                                             "rate_kobo": 15_000_000, "label": "Christmas"})
    assert svc.rate_for_night(db, ORG, t["id"], date(2026, 12, 25)) == 15_000_000
    assert svc.rate_for_night(db, ORG, t["id"], date(2026, 12, 31)) == 15_000_000
    assert svc.rate_for_night(db, ORG, t["id"], date(2027, 1, 1)) == 10_000_000
    with pytest.raises(svc.HospError):
        svc.add_rate_override(db, ORG, t["id"], {"start_date": "2026-12-30", "end_date": "2027-01-02", "rate_kobo": 1})
    with pytest.raises(svc.HospError):
        svc.add_rate_override(db, ORG, t["id"], {"start_date": "2027-02-02", "end_date": "2027-02-01", "rate_kobo": 1})
    with pytest.raises(svc.HospError):
        svc.add_rate_override(db, ORG, t["id"], {"start_date": "tomorrow", "end_date": "2027-02-01", "rate_kobo": 1})


# ------------------------------------------------------------------ onboarding
ANSWERS = {"property": {"name": "Palm Hotel", "kind": "hotel", "city": "Lagos"},
           "room_types": [{"name": "Standard", "base_rate_kobo": 3_500_000, "max_guests": 2, "floors": 2, "per_floor": 3},
                          {"name": "Suite", "base_rate_kobo": 9_000_000, "max_guests": 4, "prefix": "S", "count": 2}],
           "has_kitchen": True, "has_bar": True, "has_minibars": False,
           "settings": {"deposit_required": True, "deposit_type": "percent", "deposit_value": 50}}


def test_onboarding_saves_progress_and_merges_answers(db):
    assert svc.get_onboarding(db, ORG)["step"] == 1
    svc.save_onboarding(db, ORG, 2, {"property": {"name": "Palm Hotel"}})
    out = svc.save_onboarding(db, ORG, 3, {"has_bar": True})
    assert out["step"] == 3 and out["answers"]["property"]["name"] == "Palm Hotel" and out["answers"]["has_bar"] is True
    with pytest.raises(svc.HospError):
        svc.save_onboarding(db, ORG, 9, {})


def test_onboarding_apply_is_idempotent(db):
    svc.save_onboarding(db, ORG, 7, ANSWERS)
    first = svc.apply_onboarding(db, ORG)
    snapshot = {k: len(v) for k, v in db.t.items()}
    assert first["units_created"] == 8 and first["completed"] is True
    assert sorted(db.places) == ["Bar", "Kitchen", "Linen room", "Main store"]
    second = svc.apply_onboarding(db, ORG)
    assert second["units_created"] == 0 and second["property_id"] == first["property_id"]
    assert {k: len(v) for k, v in db.t.items()} == snapshot
    assert len(db.places) == 4
    assert svc.get_settings(db, ORG, first["property_id"])["deposit_value"] == 50
    assert svc.get_onboarding(db, ORG)["completed"] is True
    # STOCK-IMPORT-3: the places know what they are for, the kitchen / bar / housekeeping / store settings are filled in, stock is on
    assert first["stock_on"] is True and db.stock["enabled"] is True
    st = svc.get_settings(db, ORG, first["property_id"])
    ids = {l["name"]: l["id"] for l in db.locs}
    assert (st["kitchen_stock_location_id"], st["bar_stock_location_id"], st["hk_stock_location_id"], st["store_stock_location_id"]) \
        == (ids["Kitchen"], ids["Bar"], ids["Linen room"], ids["Main store"])
    assert all(l["kind"] == "showroom" for l in db.locs)                 # no new approval rule for hotels set up this way


def test_onboarding_after_finishing_starts_a_new_set_up(db):
    svc.save_onboarding(db, ORG, 7, ANSWERS)
    svc.apply_onboarding(db, ORG)
    out = svc.save_onboarding(db, ORG, 2, {"property": {"name": "Second Branch"}})
    assert out["completed"] is False and out["property_id"] is None
    assert out["answers"] == {"property": {"name": "Second Branch"}}


def test_setup_numbers_carry_on_between_types_and_take_floor_names():
    plan = svc.plan_setup_rooms([{"floors": 1, "per_floor": 2}, {"floors": 2, "per_floor": 2},
                                 {"floors": 1, "per_floor": 1, "first_floor": 1}, {"count": 2, "floor": "1st Floor"}, {"count": 1}],
                                ["Ground Floor", "1st Floor"])
    assert plan == [[("Ground Floor", ["101", "102"])],
                    [("Ground Floor", ["103", "104"]), ("1st Floor", ["201", "202"])],
                    [("1st Floor", ["203"])], [("1st Floor", ["1", "2"])], [(None, ["3"])]]


def test_setup_over_the_plan_room_limit_creates_nothing(db, monkeypatch):
    from app.services import hotel_plan_service as hotel_plan
    asked = []

    def refuse(_db, _org, adding=1):
        asked.append(adding)
        raise svc.HospError("PLAN_ROOM_LIMIT", "Your plan includes 5 rooms.", 403)

    monkeypatch.setattr(hotel_plan, "check_room_limit", refuse)
    svc.save_onboarding(db, ORG, 7, ANSWERS)
    with pytest.raises(svc.HospError):
        svc.apply_onboarding(db, ORG)
    assert asked == [8]                                   # every room at once, not type by type
    assert svc.list_properties(db, ORG) == []


def test_onboarding_apply_needs_a_property_name(db):
    svc.save_onboarding(db, ORG, 1, {})
    with pytest.raises(svc.HospError):
        svc.apply_onboarding(db, ORG)


# ------------------------------------------------------------------ routes and permissions
def _payload(template, perms=None):
    return {"id": USER, "org_id": ORG, "roles": {"template": template, "permissions": perms or {}}}


@pytest.fixture
def client(db, monkeypatch):
    from app.main import app
    from app.database import get_supabase
    from app.dependencies import get_current_org
    monkeypatch.setattr(plan_gate, "allowed", lambda *a, **k: True)
    state = {"org": _payload("owner")}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: state["org"]
    c = TestClient(app)
    c.state = state
    yield c
    app.dependency_overrides.pop(get_supabase, None)       # Pattern 32: pop, never clear()
    app.dependency_overrides.pop(get_current_org, None)


def test_owner_can_build_a_property_over_http(client):
    r = client.post("/api/v1/hospitality/properties", json={"name": "Palm Hotel", "kind": "hotel"})
    assert r.status_code == 200 and r.json()["data"]["name"] == "Palm Hotel"
    pid = r.json()["data"]["id"]
    assert r.json()["data"]["org_id"] == ORG
    t = client.post(f"/api/v1/hospitality/properties/{pid}/unit-types", json={"name": "Std", "base_rate_kobo": 100})
    assert t.status_code == 200
    u = client.post(f"/api/v1/hospitality/properties/{pid}/units",
                    json={"unit_type_id": t.json()["data"]["id"], "floors": 1, "per_floor": 2})
    assert [x["number"] for x in u.json()["data"]["created"]] == ["101", "102"]
    s = client.put(f"/api/v1/hospitality/properties/{pid}/settings", json={"check_in_time": "13:00"})
    assert s.json()["data"]["check_in_time"] == "13:00"
    o = client.get("/api/v1/hospitality/overview").json()["data"]
    assert o["properties"] == 1 and o["can_manage"] is True


def test_body_cannot_carry_org_id_or_unknown_fields(client):
    r = client.post("/api/v1/hospitality/properties", json={"name": "X", "org_id": OTHER_ORG})
    assert r.status_code == 422


def test_validation_error_uses_the_envelope(client):
    r = client.post("/api/v1/hospitality/properties", json={"name": "   "})
    assert r.status_code == 422 and r.json()["success"] is False and r.json()["error"]["field"] == "name"


def test_staff_without_permission_can_only_see_the_property_list_not_hotel_data(client):
    pid = client.post("/api/v1/hospitality/properties", json={"name": "Palm"}).json()["data"]["id"]
    client.state["org"] = _payload("sales_agent")
    assert client.get("/api/v1/hospitality/properties").status_code == 200
    assert client.get(f"/api/v1/hospitality/properties/{pid}/settings").status_code == 403
    assert client.post("/api/v1/hospitality/properties", json={"name": "Other"}).status_code == 403
    assert client.put(f"/api/v1/hospitality/properties/{pid}/settings", json={"currency": "USD"}).status_code == 403
    assert client.post("/api/v1/hospitality/onboarding/apply").status_code == 403
    client.state["org"] = _payload("sales_agent", {"manage_property_settings": True})
    assert client.put(f"/api/v1/hospitality/properties/{pid}/settings", json={"currency": "USD"}).status_code == 200


def test_plan_gate_blocks_the_whole_router(client, monkeypatch):
    monkeypatch.setattr(plan_gate, "allowed", lambda *a, **k: False)
    r = client.get("/api/v1/hospitality/properties")
    assert r.status_code == 403 and r.json()["detail"]["code"] == "PLAN_REQUIRED"


def test_another_business_cannot_touch_this_property(client):
    pid = client.post("/api/v1/hospitality/properties", json={"name": "Palm"}).json()["data"]["id"]
    client.state["org"] = {**_payload("owner"), "org_id": OTHER_ORG}
    assert client.get(f"/api/v1/hospitality/properties/{pid}/settings").status_code == 404
    assert client.patch(f"/api/v1/hospitality/properties/{pid}", json={"name": "Stolen"}).status_code == 404


def test_onboarding_over_http(client):
    r = client.put("/api/v1/hospitality/onboarding", json={"step": 2, "answers": ANSWERS})
    assert r.status_code == 200 and r.json()["data"]["step"] == 2
    a = client.post("/api/v1/hospitality/onboarding/apply")
    assert a.status_code == 200 and a.json()["data"]["units_created"] == 8
    assert client.post("/api/v1/hospitality/onboarding/apply").json()["data"]["units_created"] == 0
