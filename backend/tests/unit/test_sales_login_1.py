"""SALES-LOGIN-1: a cashier can be limited to one sales point's screens, and a new Cashier or Waiter is added from the sales point."""
import pytest

from app.services import hotel_access
from app.services import hospitality_service as hosp
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, level, kitchen_ready  # noqa: F401
from tests.unit.test_pos_1 import ADA, NGOZI, scene, staff_row, who

NEW = "c3333333-3333-4333-8333-333333333333"


@pytest.fixture(autouse=True)
def _fresh():
    sp.forget_point_only()
    yield
    sp.forget_point_only()


def two(db, prop):
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    return restaurant, roof


def test_only_a_cashier_can_be_limited_and_it_follows_the_ticks(env):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI, ADA], "screens_only_ids": [NGOZI]})
    row = next(r for r in db.t["hotel_sections"] if r["id"] == roof["id"])
    assert row["screens_only_ids"] == [NGOZI]
    with pytest.raises(hosp.HospError) as e:                                     # Ada is front desk
        rest.update_section(db, ORG, roof["id"], {"screens_only_ids": [ADA]})
    assert e.value.field == "screens_only_ids"
    rest.update_section(db, ORG, roof["id"], {"staff_ids": [ADA]})              # unticking the cashier drops the limit
    assert next(r for r in db.t["hotel_sections"] if r["id"] == roof["id"])["screens_only_ids"] == []


def test_a_plain_save_never_touches_the_column(env):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    assert "screens_only_ids" not in next(r for r in db.t["hotel_sections"] if r["id"] == roof["id"])


def test_who_is_limited(env):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    me = who(NGOZI, pos_cashier=True)
    assert sp.is_point_only(db, me) is False
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI], "screens_only_ids": [NGOZI]})
    sp.forget_point_only()
    assert sp.is_point_only(db, me) is True
    assert sp.is_point_only(db, who(ADA, front_desk=True)) is False
    assert sp.is_point_only(db, {**me, "roles": {"template": "owner", "permissions": {"pos_cashier": True}}}) is False
    assert sp.is_point_only(db, who(NGOZI, pos_cashier=True, front_desk=True)) is False
    assert sp.overview(db, me, prop["id"])["point_only"] is True
    assert sp.overview(db, who(ADA, front_desk=True), prop["id"])["point_only"] is False
    full = sp.overview(db, {"org_id": ORG, "id": USER, "roles": {"template": "owner", "permissions": {}}}, prop["id"])
    assert next(p for p in full["points"] if p["name"] == "Rooftop")["screens_only_ids"] == [NGOZI]
    assert {u["id"]: u["job"] for u in full["staff"]} == {NGOZI: "cashier", ADA: "front_desk"}


def test_the_server_refuses_make_a_sale_and_invoices_for_a_limited_cashier(env, monkeypatch):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    monkeypatch.setattr(hotel_access, "_vertical", lambda *_a: "hospitality")
    me = who(NGOZI, pos_cashier=True)
    assert hotel_access.blocked(db, me, "/api/v1/invoices") is False             # not limited yet
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI], "screens_only_ids": [NGOZI]})
    sp.forget_point_only()
    for path in ("/api/v1/invoices", "/api/v1/sales/quote", "/api/v1/inventory/lookup", "/api/v1/day-close"):
        assert hotel_access.blocked(db, me, path) is True
    assert hotel_access.blocked(db, me, f"/api/v1/hospitality/properties/{prop['id']}/orders") is False
    assert hotel_access.blocked(db, me, "/api/v1/receipts/abc") is False
    assert hotel_access.blocked(db, who(ADA, front_desk=True), "/api/v1/invoices") is False


def test_other_businesses_are_never_touched(env, monkeypatch):
    db, prop, *_ = env
    monkeypatch.setattr(hotel_access, "_vertical", lambda *_a: "general")
    assert hotel_access.blocked(db, who(NGOZI, pos_cashier=True), "/api/v1/invoices") is False


def test_a_missing_column_means_nobody_is_limited(env, monkeypatch):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    monkeypatch.setattr(sp.rs, "_rows", lambda *_a, **_k: (_ for _ in ()).throw(RuntimeError("column does not exist")))
    assert sp.is_point_only(db, who(NGOZI, pos_cashier=True)) is False


def test_the_role_is_found_or_made(env):
    db, prop, *_ = env
    db.t.setdefault("roles", []).extend([
        {"id": "r-boss", "org_id": ORG, "name": "Cashier", "template": "support_agent", "permissions": {"pos_cashier": True, "manage_users": True}},
        {"id": "r-ok", "org_id": ORG, "name": "cashier", "template": "support_agent", "permissions": {"pos_cashier": True}}])
    assert sp.person_role_id(db, ORG, "cashier") == "r-ok"                       # never a role that can do more
    made = sp.person_role_id(db, ORG, "waiter")
    row = next(r for r in db.t["roles"] if r["id"] == made)
    assert row["name"] == "Waiter" and row["permissions"] == {"order_taker": True} and row["template"] == "support_agent"


def add(client, point, **over):
    body = {"full_name": "Kemi Adeyemi", "email": "kemi@example.com", "password": "Lounge#2026", "job": "cashier", "screens_only": True, **over}
    return client.post(f"/api/v1/hospitality/sales-points/{point}/people", json=body)


@pytest.fixture
def made(monkeypatch, env):
    db = env[0]
    from app.routers import admin
    calls = []

    async def fake_create(payload, request, org, db_):
        calls.append(payload)
        staff_row(db, NEW, payload.full_name, **({"pos_cashier": True} if payload.role_id == "role-c" else {"order_taker": True}))
        return {"data": {"id": NEW}}
    monkeypatch.setattr(admin, "create_user", fake_create)
    monkeypatch.setattr(sp, "person_role_id", lambda _db, _org, job: "role-c" if job == "cashier" else "role-w")
    return calls


def test_adding_someone_creates_the_login_and_ticks_them(env, client, made):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    r = add(client, roof["id"])
    assert r.status_code == 200 and r.json()["data"] == {"id": NEW, "name": "Kemi Adeyemi", "job": "cashier"}
    row = next(x for x in db.t["hotel_sections"] if x["id"] == roof["id"])
    assert row["staff_ids"] == [NGOZI, NEW] and row["screens_only_ids"] == [NEW]
    assert made[0].role_id == "role-c" and made[0].email == "kemi@example.com" and made[0].full_name == "Kemi Adeyemi"
    assert sp.is_point_only(db, who(NEW, pos_cashier=True)) is True


def test_a_waiter_is_never_limited_by_the_switch(env, client, made):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    assert add(client, roof["id"], job="waiter", screens_only=True).status_code == 200
    row = next(x for x in db.t["hotel_sections"] if x["id"] == roof["id"])
    assert NEW in row["staff_ids"] and "screens_only_ids" not in row
    assert made[0].role_id == "role-w"


def test_a_point_for_all_staff_is_refused_before_a_login_is_made(env, client, made):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    r = add(client, roof["id"])
    assert r.status_code == 422 and "Only chosen staff" in r.json()["error"]["message"] and made == []


def test_only_someone_who_can_add_staff_may_do_it(env, client, made):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    from app.main import app
    from app.dependencies import get_current_org
    app.dependency_overrides[get_current_org] = lambda: _payload("staff", {"manage_property_settings": True})      # manages the hotel, not the team
    assert add(client, roof["id"]).status_code == 403 and made == []


def test_a_bad_email_and_a_refused_login_are_explained(env, client, made, monkeypatch):
    db, prop, *_ = env
    restaurant, roof = two(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    r = add(client, roof["id"], email="not-an-email")
    assert r.status_code == 422 and r.json()["error"]["field"] == "email"
    from fastapi import HTTPException
    from app.routers import admin

    async def refuse(*_a, **_k):
        raise HTTPException(status_code=400, detail={"code": "VALIDATION_ERROR", "message": "User already registered"})
    monkeypatch.setattr(admin, "create_user", refuse)
    r = add(client, roof["id"])
    assert r.status_code == 422 and r.json()["error"]["message"] == "User already registered"
    assert next(x for x in db.t["hotel_sections"] if x["id"] == roof["id"])["staff_ids"] == [NGOZI]
