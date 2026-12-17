"""PLAN-HOTEL-1 - Opsra Hospitality plans: what each plan opens, read-only when unpaid, room limits, who is left alone."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.testclient import TestClient

from app.database import get_supabase
from app.dependencies import get_current_org
from app.services import account_entitlement_service as acc
from app.services import account_plan_billing_service as billing
from app.services import hospitality_service as hosp
from app.services import hotel_plan_service as hotel
from app.services import plan_gate_service as gate
from app.services import site_entitlement_service as ent
from app.services import site_feature_registry as reg

ORG = "org-1"
NOW = datetime.now(timezone.utc)


class _Q:
    def __init__(self, rows):
        self.rows = rows

    def select(self, *a, **k):
        return self

    def eq(self, col, val):
        self.rows = [r for r in self.rows if r.get(col) == val]
        return self

    def neq(self, col, val):
        self.rows = [r for r in self.rows if r.get(col) != val]
        return self

    def order(self, *a, **k):
        return self

    def limit(self, n):
        return self

    def execute(self):
        return SimpleNamespace(data=list(self.rows))


class _DB:
    def __init__(self, enforced=True, plans=(), units=0):
        self.t = {"organisations": [{"id": ORG, "plans_enforced": enforced}],
                  "org_plans": [{"id": str(i), "org_id": ORG, "config": {}, **p} for i, p in enumerate(plans)],
                  "units": [{"id": str(i), "org_id": ORG, "is_active": True} for i in range(units)],
                  "site_builder_settings": []}

    def table(self, name):
        return _Q(list(self.t.get(name, [])))


def tier(key, ended_days_ago=None, status="active"):
    until = None if ended_days_ago is None else (NOW - timedelta(days=ended_days_ago)).isoformat()
    return {"kind": "tier", "key": key, "status": status, "source": "staff" if until is None else "paid", "paid_until": until}


def addon(key, **config):
    return {"kind": "addon", "key": key, "status": "active", "source": "staff", "paid_until": None, "config": config}


STARTER, OPS, FULL = tier("hotel_starter"), tier("hotel_operations"), tier("hotel_complete")


def client(db):
    app = FastAPI()
    r = APIRouter(prefix="/api/v1", dependencies=[Depends(gate.require("hospitality"))])
    h = APIRouter(prefix="/api/v1", dependencies=[Depends(gate.require_hotel())])
    ok = lambda: {"ok": True}
    for path in ["/hospitality/properties/p/reservations", "/hospitality/reservations/r/check-out", "/hospitality/units/u/mark-clean",
                 "/hospitality/units/u/start", "/hospitality/properties/p/minibar", "/hospitality/properties/p/kitchen",
                 "/hospitality/properties/p/kitchen/prep", "/hospitality/properties/p/live-orders", "/hospitality/properties/p/guest-orders", "/hospitality/properties/p/online",
                 "/hospitality/properties/p/orders"]:
        r.add_api_route(path, ok, methods=["GET", "POST"])
    for path in ["/hr/roster", "/expenses", "/accounts/bills", "/accounts/reports/end-of-day", "/accounts/reports/sales",
                 "/assistant/message", "/briefing"]:
        h.add_api_route(path, ok, methods=["GET", "POST"])
    app.include_router(r)
    app.include_router(h)
    app.dependency_overrides[get_current_org] = lambda: {"org_id": ORG}
    app.dependency_overrides[get_supabase] = lambda: db
    return TestClient(app)


def code(db, method, path):
    res = client(db).request(method, "/api/v1" + path)
    return "ok" if res.status_code == 200 else res.json()["detail"]["code"]


BASE_PATHS = ["/hospitality/properties/p/reservations", "/hospitality/reservations/r/check-out", "/hospitality/units/u/mark-clean",
              "/hospitality/properties/p/orders", "/accounts/reports/sales"]
EXTRA_PATHS = {"/hospitality/units/u/start": "hotel_housekeeping", "/hospitality/properties/p/minibar": "hotel_housekeeping",
               "/hospitality/properties/p/online": "hotel_online_booking", "/hr/roster": "hotel_hr", "/expenses": "hotel_accounting",
               "/accounts/bills": "hotel_accounting", "/accounts/reports/end-of-day": "hotel_accounting"}
UPPER_PATHS = ["/hospitality/properties/p/kitchen", "/hospitality/properties/p/live-orders", "/hospitality/properties/p/guest-orders"]


@pytest.mark.parametrize("path", BASE_PATHS)
@pytest.mark.parametrize("plan", [STARTER, OPS, FULL])
def test_every_plan_has_the_basics(plan, path):
    assert code(_DB(plans=[plan]), "POST", path) == "ok"


@pytest.mark.parametrize("path", list(EXTRA_PATHS) + UPPER_PATHS + ["/assistant/message"])
def test_starter_is_locked_out_of_the_rest(path):
    assert code(_DB(plans=[STARTER]), "POST", path) == "PLAN_REQUIRED"


@pytest.mark.parametrize("path,key", list(EXTRA_PATHS.items()))
def test_an_addon_opens_its_own_area_on_starter(path, key):
    assert code(_DB(plans=[STARTER, addon(key)]), "POST", path) == "ok"


def test_one_addon_does_not_open_another():
    db = _DB(plans=[STARTER, addon("hotel_hr")])
    assert code(db, "GET", "/expenses") == "PLAN_REQUIRED"


@pytest.mark.parametrize("path", list(EXTRA_PATHS) + UPPER_PATHS)
def test_operations_has_everything_up_to_ask_opsra(path):
    assert code(_DB(plans=[OPS]), "POST", path) == "ok"


def test_ask_opsra_is_complete_only():
    assert code(_DB(plans=[OPS]), "POST", "/assistant/message") == "PLAN_REQUIRED"
    assert code(_DB(plans=[FULL]), "POST", "/assistant/message") == "ok"
    assert code(_DB(plans=[STARTER]), "GET", "/briefing") == "ok"


@pytest.mark.parametrize("path", list(EXTRA_PATHS) + UPPER_PATHS + BASE_PATHS)
def test_nothing_changes_while_the_switch_is_off(path):
    assert code(_DB(enforced=False, plans=[STARTER]), "POST", path) == "ok"


@pytest.mark.parametrize("path", list(EXTRA_PATHS) + UPPER_PATHS)
def test_a_business_on_an_older_plan_keeps_the_single_hotel_switch(path):
    assert code(_DB(plans=[tier("convert")]), "POST", path) == "ok"


@pytest.mark.parametrize("plan", [tier("hotel_operations", ended_days_ago=30), tier("hotel_operations", status="paused")])
def test_unpaid_is_read_only(plan):
    db = _DB(plans=[plan])
    assert code(db, "GET", "/hospitality/properties/p/reservations") == "ok"
    assert code(db, "GET", "/hr/roster") == "ok"
    assert code(db, "POST", "/hospitality/properties/p/reservations") == "PLAN_READ_ONLY"
    assert code(db, "POST", "/hospitality/reservations/r/check-out") == "PLAN_READ_ONLY"
    assert code(db, "POST", "/expenses") == "PLAN_READ_ONLY"


def test_unpaid_starter_cannot_read_what_it_never_had():
    assert code(_DB(plans=[tier("hotel_starter", ended_days_ago=30)]), "GET", "/hr/roster") == "PLAN_REQUIRED"


def test_grace_days_are_still_fully_live():
    db = _DB(plans=[tier("hotel_operations", ended_days_ago=3)])
    assert code(db, "POST", "/hospitality/reservations/r/check-out") == "ok"


def test_a_plan_never_paid_for_opens_nothing():
    assert code(_DB(plans=[tier("hotel_complete", status="pending")]), "GET", "/hospitality/properties/p/reservations") == "PLAN_REQUIRED"


@pytest.mark.parametrize("key", ["hotel_guest_qr", "hotel_online_booking"])
def test_guest_pages(key):
    assert hotel.allowed(_DB(plans=[OPS]), ORG, key)
    assert not hotel.allowed(_DB(plans=[STARTER]), ORG, key)
    assert not hotel.allowed(_DB(plans=[tier("hotel_operations", ended_days_ago=30)]), ORG, key)
    assert hotel.allowed(_DB(enforced=False, plans=[STARTER]), ORG, key)


def test_qr_room_page_is_closed_on_starter():
    from app.services import hospitality_roomorder_service as ro
    db = _DB(plans=[STARTER])
    db.t["units"] = [{"id": "u1", "org_id": ORG, "order_token": "t" * 24, "property_id": "p1"}]
    with pytest.raises(hosp.HospError) as e:
        ro._room(db, "t" * 24)
    assert e.value.status == 404


def test_online_booking_page_is_closed_on_starter():
    from app.services import hospitality_online_service as online
    db = _DB(plans=[STARTER])
    db.t["properties"] = [{"id": "p1", "org_id": ORG, "public_slug": "ade-suites", "online_booking_enabled": True}]
    with pytest.raises(hosp.HospError) as e:
        online._public_property(db, "ade-suites")
    assert e.value.status == 404


@pytest.mark.parametrize("plans,have,adding,fits", [
    ([STARTER], 14, 1, True), ([STARTER], 15, 1, False), ([STARTER], 10, 6, False),
    ([OPS], 39, 1, True), ([OPS], 40, 1, False), ([FULL], 79, 1, True), ([FULL], 80, 1, False),
    ([STARTER, addon("hotel_extra_rooms")], 24, 1, True), ([STARTER, addon("hotel_extra_rooms")], 25, 1, False),
    ([STARTER, addon("hotel_extra_rooms", quantity=2)], 34, 1, True), ([STARTER], 30, 0, True),
    ([tier("grow")], 500, 1, True),
])
def test_room_limit(plans, have, adding, fits):
    db = _DB(plans=plans, units=have)
    if fits:
        hotel.check_room_limit(db, ORG, adding)
    else:
        with pytest.raises(hosp.HospError) as e:
            hotel.check_room_limit(db, ORG, adding)
        assert e.value.code == "PLAN_ROOM_LIMIT" and "Add 10 more rooms" in e.value.message


def test_no_room_limit_while_the_switch_is_off():
    hotel.check_room_limit(_DB(enforced=False, plans=[STARTER], units=200), ORG, 1)


@pytest.mark.parametrize("plan,users", [(STARTER, 5), (OPS, 15), (FULL, 30)])
def test_staff_logins_included(plan, users):
    from app.services import account_seat_service as seats
    assert seats.included_users(_DB(plans=[plan]), ORG) == users


def test_chioma_is_complete_or_the_addon():
    assert gate.allowed(_DB(plans=[FULL]), ORG, "ai_assistant")
    assert not gate.allowed(_DB(plans=[OPS]), ORG, "ai_assistant")
    assert gate.allowed(_DB(plans=[OPS, addon("hotel_chioma")]), ORG, "ai_assistant")


@pytest.mark.parametrize("key", ["bulk_messaging", "team_tasks", "performance_hub"])
def test_complete_only_tools(key):
    assert gate.allowed(_DB(plans=[FULL]), ORG, key)
    assert not gate.allowed(_DB(plans=[OPS]), ORG, key)


def test_published_prices_and_credit():
    cfg = ent.get_config({})
    assert [cfg["tiers"][k]["monthly_ngn"] for k in reg.HOTEL_TIERS] == [40000, 85000, 150000]
    assert cfg["tiers"]["hotel_complete"]["included_credit_ngn"] == 15000
    assert cfg["addons"]["hotel_chioma"]["monthly_ngn"] == 25000
    assert cfg["tiers"]["grow"]["monthly_ngn"] == 0


@pytest.mark.parametrize("vertical,key,fits", [("hospitality", "hotel_starter", True), ("hospitality", "grow", False),
                                               ("general", "hotel_starter", False), ("general", "grow", True)])
def test_who_is_offered_which_plans(vertical, key, fits):
    with patch("app.services.product_mode.get_mode", return_value="full"), \
         patch("app.services.hospitality_service.get_vertical", return_value=vertical):
        assert billing._tier_fits_org(None, ORG, ent.get_config({})["tiers"][key]) is fits


# PLAN-HOTEL-2 - who may mark a room clean from the rooms board
@pytest.mark.parametrize("desk,st,expected", [
    (True, {"features": {"hospitality"}}, True),
    (True, {"features": {"hospitality", "hotel_housekeeping"}}, False),
    (True, None, False),
    (False, {"features": {"hospitality"}}, False),
])
def test_front_desk_marks_clean_only_without_housekeeping(monkeypatch, desk, st, expected):
    from app.routers import hospitality_housekeeping as r
    from app.services import hotel_plan_service as hps
    monkeypatch.setattr(r, "can_front_desk", lambda org: desk)
    monkeypatch.setattr(r, "_org_id", lambda org: "o1")
    monkeypatch.setattr(hps, "state", lambda db, org_id: st)
    assert r._desk_marks_clean(None, {}) is expected


# PLAN-HOTEL-3 - kitchen prep goes with the kitchen screen
@pytest.mark.parametrize("path", ["kitchen/prep", "kitchen/prep/abc", "kitchen/prep/abc/make", "kitchen/prep/abc/throw", "kitchen/prep/abc/archive", "kitchen/prep-log"])
def test_prep_needs_kitchen_screen(path):
    from app.services import hotel_plan_service as hps
    assert hps.required_key(f"/api/v1/hospitality/properties/p1/{path}") == "hotel_kitchen_screen"
