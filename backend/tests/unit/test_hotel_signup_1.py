"""HOTEL-SIGNUP-1: sign-up, set-up only until approved, approval and free trial."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import hotel_approval_service as approval
from app.services import hotel_signup_service as svc
from app.services import site_entitlement_service as ent

NOW = datetime(2026, 12, 27, 12, 0, tzinfo=timezone.utc)
PID = "11111111-1111-1111-1111-111111111111"
P = f"/api/v1/hospitality/properties/{PID}"


class _Q:
    def __init__(self, db, name):
        self.db, self.name, self.filters, self.op, self.payload = db, name, [], "select", None

    def select(self, *_a, **_k):
        return self

    def eq(self, k, v):
        self.filters.append(lambda r: r.get(k) == v)
        return self

    def neq(self, k, v):
        self.filters.append(lambda r: r.get(k) != v)
        return self

    def gte(self, k, v):
        self.filters.append(lambda r: str(r.get(k) or "") >= v)
        return self

    def limit(self, *_a):
        return self

    def insert(self, row):
        self.op, self.payload = "insert", row
        return self

    def update(self, row):
        self.op, self.payload = "update", row
        return self

    def upsert(self, row, **_k):
        self.op, self.payload = "upsert", row
        return self

    def execute(self):
        rows = self.db.rows.setdefault(self.name, [])
        hit = [r for r in rows if all(f(r) for f in self.filters)]
        if self.op == "insert":
            hit = []
            for item in (self.payload if isinstance(self.payload, list) else [self.payload]):
                row = {"id": f"{self.name}-{len(rows) + 1}", **item}
                rows.append(row)
                hit.append(row)
        elif self.op == "update":
            for r in hit:
                r.update(self.payload)
        elif self.op == "upsert":
            have = next((r for r in rows if r.get("id") == self.payload.get("id")), None)
            if have:
                have.update(self.payload)
            else:
                rows.append(dict(self.payload))
        return type("R", (), {"data": [dict(r) for r in hit]})()


class Db:
    def __init__(self, **rows):
        self.rows = {k: [dict(r) for r in v] for k, v in rows.items()}

    def table(self, name):
        return _Q(self, name)


def _pending():
    return Db(organisations=[{"id": "o1", "name": "Palm Court", "approval_status": "pending"}],
              org_plans=[{"id": "p1", "org_id": "o1", "kind": "tier", "key": "hotel_starter", "status": "active", "source": "free", "paid_until": None}])


@pytest.mark.parametrize("path", [
    "/api/v1/hospitality/properties", P, f"{P}/settings", f"{P}/unit-types", f"{P}/units", f"{P}/menu", f"{P}/stock-items",
    f"{P}/add-item", f"{P}/stock-import/commit", f"{P}/media/photo", f"{P}/branding/logo", "/api/v1/hospitality/onboarding",
    "/api/v1/hospitality/onboarding/apply", f"/api/v1/hospitality/unit-types/{PID}/rates", f"/api/v1/hospitality/menu/{PID}/photo",
    "/api/v1/users", f"/api/v1/admin/users/{PID}", "/api/v1/auth/logout", "/api/v1/notifications/read-all",
    f"{P}/payment-accounts", f"/api/v1/hospitality/payment-accounts/{PID}", f"{P}/online", f"{P}/caution-rules",
    f"{P}/long-stay-rules", f"{P}/room-orders", f"{P}/minibar/items", f"{P}/short-stay/plans",
    f"/api/v1/hospitality/short-stay/plans/{PID}/prices", f"/api/v1/hospitality/rooms/{PID}/room-code/new",
])
def test_setup_calls_stay_open(path):
    assert approval.blocked(_pending(), "o1", path, "POST") is False


@pytest.mark.parametrize("path", [
    "/api/v1/hospitality/reservations", "/api/v1/hospitality/walk-ins", f"/api/v1/hospitality/reservations/{PID}/check-in",
    f"{P}/orders", f"{P}/stock-moves", f"{P}/stock-items/receive", f"{P}/add-item/stock", f"{P}/stocktakes",
    f"{P}/guest-requests", f"{P}/short-stay/bookings", f"{P}/minibar/items/{PID}/x", "/api/v1/inventory/receive", "/api/v1/inventory/adjust", "/api/v1/onboarding/activate",
    "/api/v1/billing/checkout", "/api/v1/sales", "/api/v1/something-added-later",
])
def test_daily_work_is_refused_while_waiting(path):
    assert approval.blocked(_pending(), "o1", path, "POST") is True
    assert approval.blocked(_pending(), "o1", path, "GET") is False


def test_approved_and_unknown_businesses_are_untouched():
    db = Db(organisations=[{"id": "o2", "approval_status": "approved"}, {"id": "o3"}])
    for org in ("o2", "o3", "missing", None):
        assert approval.blocked(db, org, "/api/v1/hospitality/reservations", "POST") is False


def test_no_stock_quantity_before_approval():
    from app.services import hospitality_service as hosp
    approval.refuse_stock(_pending(), "o1", 0)
    with pytest.raises(hosp.HospError) as err:
        approval.refuse_stock(_pending(), "o1", 5)
    assert err.value.code == approval.PENDING_CODE


def test_guest_pages_are_closed_while_waiting():
    from app.services import hotel_plan_service as hotel_plan
    for key in ("hotel_online_booking", "hotel_guest_qr"):
        assert hotel_plan.allowed(_pending(), "o1", key) is False


def test_approve_opens_the_hotel_and_starts_a_trial_with_no_grace(monkeypatch):
    monkeypatch.setattr(svc, "_send_email", lambda *a: True)
    db = _pending()
    db.rows["hotel_signup_settings"] = [{"id": 1, "trial_days": 7}]
    out = svc.approve(db, "o1", now=NOW)
    assert out["trial_days"] == 7
    org, plan = db.rows["organisations"][0], db.rows["org_plans"][0]
    assert org["approval_status"] == "approved" and org["is_live"] is True
    assert plan["source"] == "trial" and plan["paid_until"] == plan["grace_until"]
    cfg = {"billing": {"grace_days": 7}}
    assert ent.effective_status(plan, cfg, NOW + timedelta(days=6)) == "active"
    assert ent.effective_status(plan, cfg, NOW + timedelta(days=7, seconds=1)) == "paused"
    with pytest.raises(svc.SignupError):
        svc.approve(db, "o1", now=NOW)
    assert svc.status(db, "o1", now=NOW)["trial"]["days_left"] == 7
    assert svc.status(db, "o1", now=NOW + timedelta(days=8))["trial"]["ended"] is True


def test_approve_never_replaces_a_paid_plan(monkeypatch):
    monkeypatch.setattr(svc, "_send_email", lambda *a: True)
    db = _pending()
    db.rows["org_plans"][0].update({"source": "paid", "paid_until": "2027-06-01T00:00:00+00:00"})
    svc.approve(db, "o1", now=NOW)
    assert db.rows["org_plans"][0]["source"] == "paid"


FORM = {"business_name": "Palm Court", "full_name": "Ada Obi", "email": "ada@example.com", "phone": "0803 123 4567",
        "plan": "hotel_operations", "accept_terms": True}


def test_closed_by_default_and_plan_required():
    with pytest.raises(svc.SignupError) as closed:
        svc.start(Db(), FORM, "1.2.3.4", now=NOW)
    assert closed.value.code == "SIGNUP_CLOSED"
    with pytest.raises(svc.SignupError):
        svc.start(Db(), {**FORM, "plan": "chioma"}, "1.2.3.4", now=NOW)


def test_sign_up_creates_a_waiting_hotel(monkeypatch):
    sent, made = {}, {}
    monkeypatch.setattr(svc.prov, "auth_email_exists", lambda _e: False)
    monkeypatch.setattr(svc, "_send_code_email", lambda _e, _n, code: sent.update(code=code) or True)
    monkeypatch.setattr(svc.prov, "provision_wa_org", lambda _db, **kw: made.update(kw) or {"org_id": "o9"})
    db = Db(hotel_signup_settings=[{"id": 1, "is_open": True}])
    started = svc.start(db, FORM, "1.2.3.4", now=NOW)
    assert "o9" not in str(db.rows) and not made          # nothing exists before the code
    out = svc.verify(db, started["request_id"], sent["code"], "password123", now=NOW)
    assert out["org_id"] == "o9"
    assert made["product_mode"] == "full" and made["org_extra"] == {"vertical": "hospitality", "approval_status": "pending"}
    assert db.rows["org_plans"][0]["key"] == "hotel_operations" and db.rows["org_plans"][0]["source"] == "free"


def test_an_email_with_a_login_gets_sign_in_help_and_no_code(monkeypatch):
    sent = []
    monkeypatch.setattr(svc.prov, "auth_email_exists", lambda _e: True)
    monkeypatch.setattr(svc, "_send_email", lambda to, subject, text: sent.append((subject, text)) or True)
    db = Db(hotel_signup_settings=[{"id": 1, "is_open": True}])
    out = svc.start(db, FORM, "1.2.3.4", now=NOW)
    assert out["request_id"] and [s for s, _ in sent] == ["You already have an Opsra account"]
    assert "code is" not in sent[0][1]
    assert db.rows["hotel_signup_requests"][0]["status"] == "blocked"
