"""HOSP-3: public booking page - search, hold, Paystack payment, expiry, cancel and refund, waitlist, leak scan, routes."""
import json
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import public_hotel
import uuid

from app.services import hospitality_online_service as online
from app.services import invoice_payment_service as pay
from app.services import invoice_service as inv
from app.services import invoice_sales_service as sales
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today, book, d, DB  # noqa: F401


@pytest.fixture(autouse=True)
def fake_receipts(monkeypatch):
    def insert(db, org_id, row):
        rows = db.t.setdefault("receipts", [])
        r = {"id": str(uuid.uuid4()), "number": f"RCT-{len(rows) + 1:04d}", "org_id": org_id, "public_token": "t", **row}
        rows.append(r)
        return dict(r)
    monkeypatch.setattr(pay, "_insert_receipt", insert)
    monkeypatch.setattr(sales, "sync_receipt", lambda *a, **k: {"action": "none"})
    monkeypatch.setattr(inv, "_audit", lambda *a, **k: None)


class FakeResp:
    def __init__(self, status, data): self.status_code, self._d = status, data; self.content = b"1"
    def json(self): return self._d


class Paystack:
    """Stands in for api.paystack.co: remembers what was initialised, which references are paid, and what was refunded."""
    def __init__(self): self.paid, self.init, self.refunds, self.down = set(), [], [], False

    def client(self, *a, **k):
        outer = self

        class C:
            def __enter__(s): return s
            def __exit__(s, *x): return False
            def post(s, url, headers=None, json=None):
                if outer.down:
                    return FakeResp(500, {})
                if url.endswith("/transaction/initialize"):
                    outer.init.append(json)
                    return FakeResp(200, {"status": True, "data": {"authorization_url": "https://checkout.paystack.com/" + json["reference"]}})
                outer.refunds.append(json)
                return FakeResp(200, {"status": True})
            def get(s, url, headers=None):
                ref = url.rsplit("/", 1)[1]
                amt = next((i["amount"] for i in outer.init if i["reference"] == ref), 0)
                return FakeResp(200, {"data": {"status": "success" if ref in outer.paid else "abandoned", "amount": amt, "currency": "NGN"}})
        return C()


@pytest.fixture
def web(env, monkeypatch):
    db, prop, std, suite, units = env
    ps = Paystack()
    monkeypatch.setattr(online.httpx, "Client", ps.client)
    monkeypatch.setattr(online, "_secret", lambda db_, org: "sk_test_x")
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "public_base", lambda: "https://app.test")
    told = []
    monkeypatch.setattr(online, "_tell_manager", lambda db_, org, text, ref=None: told.append(text))
    mails = []
    monkeypatch.setattr(online, "_email", lambda to, biz, subj, lines: mails.append((to, subj)) or True)
    hosp.update_settings(db, ORG, prop["id"], {"deposit_required": True, "deposit_type": "percent", "deposit_value": 50})
    online.update_online(db, ORG, prop["id"], {"slug": "palm-hotel", "enabled": True, "description": "Quiet rooms"})
    return db, prop, std, suite, ps, told, mails


def guest(room, ci=1, co=3, **kw):
    return {"room_type": str(room["id"]), "check_in": d(ci), "check_out": d(co), "adults": 1, "children": 0, "name": "Ngozi Eze",
            "phone": "08030000001", "email": "ngozi@example.com", **kw}


# ------------------------------------------------------------------ the switch
def test_online_booking_needs_a_slug_and_paystack_keys(env, monkeypatch):
    db, prop, *_ = env
    monkeypatch.setattr(online, "_secret", lambda db_, org: "")
    with pytest.raises(hosp.HospError):
        online.update_online(db, ORG, prop["id"], {"enabled": True})                      # no slug
    online.update_online(db, ORG, prop["id"], {"slug": "palm-hotel"})
    with pytest.raises(hosp.HospError) as e:
        online.update_online(db, ORG, prop["id"], {"enabled": True})                      # no keys
    assert "Paystack" in e.value.message
    with pytest.raises(hosp.HospError):
        online.update_online(db, ORG, prop["id"], {"slug": "Bad Slug!"})
    other = hosp.create_property(db, ORG, {"name": "Second"})
    with pytest.raises(hosp.HospError):
        online.update_online(db, ORG, other["id"], {"slug": "palm-hotel"})               # taken


def test_a_page_that_is_off_or_unknown_is_not_found(web):
    db, prop, *_ = web
    online.update_online(db, ORG, prop["id"], {"enabled": False})
    for slug in ("palm-hotel", "nope-nope"):
        with pytest.raises(hosp.HospError) as e:
            online.public_property(db, slug)
        assert e.value.status == 404


# ------------------------------------------------------------------ search
def test_search_shows_types_prices_and_deposit_but_no_room_numbers(web):
    db, prop, std, suite, *_ = web
    book(db, prop, suite, d(1), d(3))
    out = online.search(db, "palm-hotel", d(1), d(3), 2, 0)
    s = next(t for t in out["types"] if t["name"] == "Standard")
    su = next(t for t in out["types"] if t["name"] == "Suite")
    assert s["available"] and s["total_kobo"] == 2_000_000 and s["deposit_kobo"] == 1_000_000 and s["per_night_kobo"] == 1_000_000
    assert not su["available"] and su["can_wait"] and su["next_available"] == d(3)
    text = json.dumps(out)
    for secret in ("101", "102", "103", "S1", "unit_id", "units", str(prop["id"])):
        assert secret not in text
    with pytest.raises(hosp.HospError):
        online.search(db, "palm-hotel", d(-1), d(2))
    with pytest.raises(hosp.HospError):
        online.search(db, "palm-hotel", d(1), d(1 + 31))


def test_too_many_guests_for_a_room_type_shows_it_unavailable(web):
    db, prop, std, *_ = web
    out = online.search(db, "palm-hotel", d(1), d(2), 2, 1)
    assert next(t for t in out["types"] if t["name"] == "Standard")["available"] is False


# ------------------------------------------------------------------ hold and pay
def test_hold_takes_a_room_and_pays_the_deposit_once(web):
    db, prop, std, suite, ps, told, mails = web
    h = online.hold(db, "palm-hotel", guest(std))
    assert h["amount_kobo"] == 1_000_000 and h["total_kobo"] == 2_000_000 and h["pay_url"].startswith("https://checkout.paystack.com/hotel_")
    assert ps.init[0]["amount"] == 1_000_000 and ps.init[0]["callback_url"] == f"https://app.test/stay/manage/{h['token']}?paid=1"
    r = db.t["reservations"][0]
    assert r["status"] == "held" and r["source"] == "online" and r["online_token_hash"] == online._hash(h["token"]) and h["token"] not in json.dumps(r)
    assert next(t for t in online.search(db, "palm-hotel", d(1), d(3))["types"] if t["name"] == "Standard")["available"] is True     # 2 of 3 left
    assert len([x for x in db.t["reservations"] if x["status"] == "held"]) == 1

    assert online.view(db, h["token"])["status"] == "held"
    ps.paid.add(ps.init[0]["reference"])
    v = online.verify(db, h["token"])
    assert v["status"] == "confirmed" and v["paid_kobo"] == 1_000_000 and v["balance_kobo"] == 1_000_000 and v["payment"]["status"] == "paid"
    online.verify(db, h["token"])                                                    # again: nothing is counted twice
    online.sweep(db)
    assert online.view(db, h["token"])["paid_kobo"] == 1_000_000 and len(db.t["hotel_online_payments"]) == 1
    assert len(mails) == 1 and mails[0][0] == "ngozi@example.com"


def test_paying_in_full_and_the_amount_cannot_exceed_the_total(web):
    db, prop, std, *_ = web
    h = online.hold(db, "palm-hotel", guest(std, pay="full"))
    assert h["amount_kobo"] == 2_000_000
    web[4].paid.add(web[4].init[0]["reference"])
    assert online.verify(db, h["token"])["balance_kobo"] == 0


def test_an_unpaid_hold_runs_out_and_frees_the_room(web):
    db, prop, std, suite, ps, *_ = web
    h = online.hold(db, "palm-hotel", guest(std, check_in=1, co=3) if False else guest(suite))
    assert not next(t for t in online.search(db, "palm-hotel", d(1), d(3))["types"] if t["name"] == "Suite")["available"]
    assert online.sweep(db)["expired"] == 0                                           # not yet
    db.t["hotel_online_payments"][0]["hold_expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    assert online.sweep(db)["expired"] == 1
    assert db.t["reservations"][0]["status"] == "cancelled" and db.t["hotel_online_payments"][0]["status"] == "expired"
    assert next(t for t in online.search(db, "palm-hotel", d(1), d(3))["types"] if t["name"] == "Suite")["available"]
    again = online.hold(db, "palm-hotel", guest(suite))                               # the next guest gets it
    assert again["amount_kobo"] > 0


def test_a_payment_that_arrives_after_the_hold_ended_is_flagged_for_refund(web):
    db, prop, std, suite, ps, told, _ = web
    h = online.hold(db, "palm-hotel", guest(suite))
    db.t["hotel_online_payments"][0]["hold_expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    online.sweep(db)
    ps.paid.add(ps.init[0]["reference"])
    online.verify(db, h["token"])
    assert db.t["hotel_online_payments"][0]["status"] == "refund_due" and told and "refund" in told[0].lower()
    assert db.t["reservations"][0]["status"] == "cancelled"                           # never silently confirmed over someone else's stay


def test_a_paid_sweep_confirms_even_if_the_guest_never_comes_back(web):
    db, prop, std, suite, ps, *_ = web
    h = online.hold(db, "palm-hotel", guest(std))
    ps.paid.add(ps.init[0]["reference"])
    assert online.sweep(db)["settled"] == 1 and db.t["reservations"][0]["status"] == "confirmed"


def test_when_paystack_is_down_nothing_is_left_held(web):
    db, prop, std, suite, ps, *_ = web
    ps.down = True
    with pytest.raises(hosp.HospError) as e:
        online.hold(db, "palm-hotel", guest(std))
    assert e.value.code == "PAYMENT_UNAVAILABLE" and db.t.get("reservations", []) == []


def test_the_last_room_cannot_be_held_twice(web):
    db, prop, std, suite, *_ = web
    online.hold(db, "palm-hotel", guest(suite))
    with pytest.raises(hosp.HospError) as e:
        online.hold(db, "palm-hotel", guest(suite, name="Someone Else"))
    assert e.value.status == 409


def test_hold_needs_contact_details_and_a_real_room_type(web):
    db, prop, std, *_ = web
    for bad in ({"phone": ""}, {"email": ""}, {"email": "nope"}, {"name": " "}, {"room_type": "zzz"}, {"pay": "none"}):
        with pytest.raises(hosp.HospError):
            online.hold(db, "palm-hotel", guest(std, **bad))


# ------------------------------------------------------------------ the guest's page and cancelling
def test_a_wrong_token_finds_nothing(web):
    db, *_ = web
    for t in ("", "short", "x" * 40):
        with pytest.raises(hosp.HospError) as e:
            online.view(db, t)
        assert e.value.status == 404


def test_the_guest_view_hides_other_room_numbers_and_ids(web):
    """ONLINE-ROOMNO-1: the guest may see the number of their own room, never another room's, and no internal ids."""
    db, prop, std, suite, ps, *_ = web
    h = online.hold(db, "palm-hotel", guest(std))
    ps.paid.add(ps.init[0]["reference"])
    v = online.verify(db, h["token"])
    text = json.dumps(v)
    mine = str(v.get("room_number") or "")
    assert mine in ("101", "102", "103")
    for secret in [n for n in ("101", "102", "103") if n != mine] + ["unit_id", "org_id", "property_id", str(prop["id"]), str(db.t["reservations"][0]["id"])]:
        assert secret not in text


def test_cancelling_before_the_cutoff_refunds_everything(web, monkeypatch):
    db, prop, std, suite, ps, told, _ = web
    h = online.hold(db, "palm-hotel", guest(std, ci=5, co=7))
    ps.paid.add(ps.init[0]["reference"])
    online.verify(db, h["token"])
    out = online.cancel(db, h["token"])
    assert out == {"cancelled": True, "refund": "refunded", "refund_kobo": 1_000_000} and ps.refunds[0]["amount"] == 1_000_000
    assert db.t["reservations"][0]["status"] == "cancelled" and db.t["hotel_online_payments"][0]["status"] == "refunded"
    with pytest.raises(hosp.HospError):
        online.cancel(db, h["token"])                                                 # twice is refused


def test_cancelling_after_the_cutoff_refunds_nothing(web, monkeypatch):
    db, prop, std, suite, ps, *_ = web
    h = online.hold(db, "palm-hotel", guest(std, ci=1, co=3))
    ps.paid.add(ps.init[0]["reference"])
    online.verify(db, h["token"])
    monkeypatch.setattr(rs, "_local_now", lambda p: datetime(2030, 1, 11, 10, 0))     # 4 hours before the 14:00 check-in
    v = online.view(db, h["token"])
    assert v["will_refund"] is False and v["can_cancel"] is True
    assert online.cancel(db, h["token"])["refund"] == "none" and not ps.refunds


def test_deposit_kept_rule_refunds_only_the_rest(web):
    db, prop, std, suite, ps, *_ = web
    hosp.update_settings(db, ORG, prop["id"], {"refund_rule": "deposit_kept"})
    h = online.hold(db, "palm-hotel", guest(std, pay="full", ci=5, co=7))
    ps.paid.add(ps.init[0]["reference"])
    online.verify(db, h["token"])
    assert online.cancel(db, h["token"])["refund_kobo"] == 1_000_000


def test_a_refund_paystack_refuses_goes_to_the_manager(web, monkeypatch):
    db, prop, std, suite, ps, told, _ = web
    h = online.hold(db, "palm-hotel", guest(std, ci=5, co=7))
    ps.paid.add(ps.init[0]["reference"])
    online.verify(db, h["token"])
    monkeypatch.setattr(online, "_paystack_refund", lambda *a: False)
    out = online.cancel(db, h["token"])
    assert out["refund"] == "refund_due" and db.t["hotel_online_payments"][0]["status"] == "refund_due" and any("Refund" in t for t in told)


def test_cancelling_an_unpaid_hold_frees_the_room(web):
    db, prop, std, suite, *_ = web
    h = online.hold(db, "palm-hotel", guest(suite))
    assert online.cancel(db, h["token"])["refund"] == "none"
    assert next(t for t in online.search(db, "palm-hotel", d(1), d(3))["types"] if t["name"] == "Suite")["available"]
    assert online.sweep(db)["settled"] == 0


# ------------------------------------------------------------------ waitlist
def test_the_waitlist_tells_the_oldest_guest_when_a_room_frees(web):
    db, prop, std, suite, ps, told, mails = web
    h = online.hold(db, "palm-hotel", guest(suite))
    wait = {"room_type": str(suite["id"]), "check_in": d(1), "check_out": d(3), "guests": 2}
    assert online.join_waitlist(db, "palm-hotel", {**wait, "name": "First", "phone": "0801", "email": "late@example.com"})["joined"]
    online.join_waitlist(db, "palm-hotel", {**wait, "name": "Second", "phone": "0802", "email": "second@example.com"})
    online.join_waitlist(db, "palm-hotel", {**wait, "name": "First", "phone": "0801", "email": "late@example.com"})      # the same guest twice is one entry
    assert len(db.t["hotel_waitlist"]) == 2
    assert online.notify_waitlist(db, ORG, prop["id"]) == 0                                   # still sold out
    online.cancel(db, h["token"])
    assert online.notify_waitlist(db, ORG, prop["id"]) == 1                                   # one room, one message
    states = {w["name"]: w["status"] for w in db.t["hotel_waitlist"]}
    assert states == {"First": "notified", "Second": "waiting"} and mails[-1][0] == "late@example.com"
    assert online.list_waitlist(db, ORG, prop["id"])[0]["type"] == "Suite"


def test_waitlist_needs_a_way_to_reach_the_guest(web):
    db, prop, std, suite, *_ = web
    with pytest.raises(hosp.HospError):
        online.join_waitlist(db, "palm-hotel", {"room_type": str(suite["id"]), "check_in": d(1), "check_out": d(3), "name": "Nobody"})


# ------------------------------------------------------------------ routes
@pytest.fixture
def api(web, monkeypatch):
    from app.database import get_supabase
    from app.dependencies import get_current_org
    db = web[0]
    app = FastAPI()
    app.include_router(public_hotel.router, prefix="/api/v1")
    app.include_router(public_hotel.staff, prefix="/api/v1")
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: {"org_id": ORG, "role": "owner", "roles": ["owner"], "user_id": USER}
    monkeypatch.setattr(public_hotel.wc, "rate_limited", lambda *a, **k: False)
    monkeypatch.setattr(hosp, "can_manage", lambda org: org.get("role") in ("owner", "admin"))
    return TestClient(app), web


def test_routes_end_to_end_without_a_login_header(api):
    c, (db, prop, std, suite, ps, *_) = api
    assert c.get("/api/v1/public/stay/palm-hotel").json()["data"]["name"] == "Palm Hotel"
    s = c.get(f"/api/v1/public/stay/palm-hotel/search?check_in={d(1)}&check_out={d(3)}")
    assert s.status_code == 200 and s.headers["cache-control"] == "no-store"
    body = {**guest(std), "pay": "deposit"}
    r = c.post("/api/v1/public/stay/palm-hotel/hold", json=body)
    assert r.status_code == 200
    token = r.json()["data"]["token"]
    assert c.post("/api/v1/public/stay/palm-hotel/hold", json={**body, "extra": 1}).status_code == 422                 # strict body
    ps.paid.add(ps.init[0]["reference"])
    assert c.get(f"/api/v1/public/stay/manage/{token}").json()["data"]["status"] == "confirmed"
    assert c.post(f"/api/v1/public/stay/manage/{token}/cancel").json()["data"]["cancelled"] is True
    assert c.get("/api/v1/public/stay/manage/" + "z" * 30).status_code == 404
    assert c.get("/api/v1/public/stay/no-such").status_code == 404


def test_a_bot_that_fills_the_hidden_field_gets_a_fake_answer_and_no_booking(api):
    c, (db, prop, std, *_rest) = api
    r = c.post("/api/v1/public/stay/palm-hotel/hold", json={**guest(std), "website": "http://spam"})
    assert r.status_code == 200 and not db.t.get("reservations")


def test_the_rate_limit_answers_429(api, monkeypatch):
    c, _ = api
    monkeypatch.setattr(public_hotel.wc, "rate_limited", lambda *a, **k: True)
    assert c.get("/api/v1/public/stay/palm-hotel").status_code == 429


def test_staff_routes_manage_the_switch_and_only_managers_change_it(api, monkeypatch):
    c, (db, prop, *_rest) = api
    got = c.get(f"/api/v1/hospitality/properties/{prop['id']}/online").json()["data"]
    assert got["enabled"] and got["url"] == "https://app.test/stay/palm-hotel" and got["payments_ready"]
    assert c.patch(f"/api/v1/hospitality/properties/{prop['id']}/online", json={"hold_minutes": 45}).json()["data"]["hold_minutes"] == 45
    assert c.patch(f"/api/v1/hospitality/properties/{prop['id']}/online", json={"hold_minutes": 5}).status_code == 422
    monkeypatch.setattr(hosp, "can_manage", lambda org: False)
    assert c.patch(f"/api/v1/hospitality/properties/{prop['id']}/online", json={"enabled": False}).status_code == 403
    assert c.get(f"/api/v1/hospitality/properties/{prop['id']}/waitlist").json()["data"] == []
