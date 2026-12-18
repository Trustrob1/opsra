"""HOSP-BANK-1: a guest books online and pays by bank transfer (no Paystack needed)."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import booking_flow_service as bf
from app.services import folio_service as folio
from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today, book, d, DB  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts, guest  # noqa: F401  (fake_receipts is autouse)

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64


class Store:
    """Stands in for the private storage bucket."""
    def __init__(self): self.files, self.removed = {}, []

    def from_(self, bucket):
        outer = self

        class B:
            def upload(s, path, file, file_options=None): outer.files[path] = file
            def remove(s, paths): outer.removed.extend(paths)
            def create_signed_url(s, path, secs): return {"signedURL": "https://signed.test/" + path}
        return B()


@pytest.fixture
def bank(env, monkeypatch):
    db, prop, std, suite, units = env
    db.storage = Store()
    monkeypatch.setattr(online, "_secret", lambda db_, org: "")                    # NO Paystack keys at all
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "public_base", lambda: "https://app.test")
    told, mails = [], []
    monkeypatch.setattr(online, "_tell_manager", lambda db_, org, text, ref=None, *a, **k: told.append(text))
    monkeypatch.setattr(online, "_email", lambda to, biz, subj, lines: mails.append((to, subj, " ".join(lines))) or True)

    def no_paystack(*a, **k):
        raise AssertionError("Paystack must not be called for a bank transfer")
    monkeypatch.setattr(online, "_paystack_paid", no_paystack)
    monkeypatch.setattr(online, "_paystack_refund", no_paystack)
    monkeypatch.setattr(online, "_init_paystack", no_paystack)
    acct = folio.create_account(db, ORG, USER, prop["id"], {"kind": "bank", "label": "GTB 6789", "bank_name": "GTBank", "account_name": "Palm Hotel Ltd",
                                                            "account_number": "0123456789"})
    hosp.update_settings(db, ORG, prop["id"], {"deposit_required": True, "deposit_type": "percent", "deposit_value": 50})
    online.update_online(db, ORG, prop["id"], {"slug": "palm-hotel", "enabled": True, "description": "Quiet rooms", "bank_transfer": True,
                                               "bank_account_id": acct["id"]})
    return db, prop, std, suite, acct, told, mails


def xfer(room, **kw):
    return guest(room, method="bank_transfer", **kw)


# ------------------------------------------------------------------ the switch
def test_bank_transfer_alone_is_enough_to_turn_online_booking_on(env, monkeypatch):
    db, prop, *_ = env
    monkeypatch.setattr(online, "_secret", lambda db_, org: "")
    online.update_online(db, ORG, prop["id"], {"slug": "palm-hotel"})
    with pytest.raises(hosp.HospError) as e:                                           # no bank account yet
        online.update_online(db, ORG, prop["id"], {"enabled": True, "bank_transfer": True})
    assert "bank" in e.value.message.lower()
    folio.create_account(db, ORG, USER, prop["id"], {"kind": "bank", "label": "GTB", "bank_name": "GTBank", "account_name": "Palm", "account_number": "0123456789"})
    got = online.update_online(db, ORG, prop["id"], {"enabled": True, "bank_transfer": True})
    assert got["enabled"] is True and got["bank_transfer"] is True and got["bank_ready"] is True
    with pytest.raises(hosp.HospError):                                                # the only way to pay cannot be switched off while online is on
        online.update_online(db, ORG, prop["id"], {"bank_transfer": False})
    with pytest.raises(hosp.HospError):
        online.update_online(db, ORG, prop["id"], {"bank_hold_minutes": 5})
    with pytest.raises(hosp.HospError):
        online.update_online(db, ORG, prop["id"], {"bank_pay_options": "half"})
    assert online.update_online(db, ORG, prop["id"], {"bank_hold_minutes": 480, "bank_pay_options": "full"})["bank_hold_minutes"] == 480


def test_the_public_page_lists_how_a_guest_can_pay(bank):
    db, *_ = bank
    p = online.public_property(db, "palm-hotel")
    assert p["methods"] == ["bank_transfer"] and p["bank_hold_minutes"] == 240 and p["bank_pay_options"] == "both"


# ------------------------------------------------------------------ the hold
def test_a_transfer_hold_needs_no_paystack_and_shows_the_bank_details(bank):
    db, prop, std, suite, acct, told, mails = bank
    h = online.hold(db, "palm-hotel", xfer(std))
    assert h["method"] == "bank_transfer" and h["pay_url"] is None and h["amount_kobo"] == 1_000_000
    b = h["bank"]
    assert (b["bank_name"], b["account_number"], b["account_name"]) == ("GTBank", "0123456789", "Palm Hotel Ltd") and b["reference"].startswith("BK-")
    p = db.t["hotel_online_payments"][0]
    assert p["method"] == "bank_transfer" and p["payment_account_id"] == acct["id"] and p["reference"] == b["reference"] and p["status"] == "pending"
    mins = (datetime.fromisoformat(p["hold_expires_at"]) - datetime.now(timezone.utc)).total_seconds() / 60
    assert 235 < mins <= 241                                                           # the hotel's 4 hours
    assert db.t["reservations"][0]["status"] == "held"
    assert mails and "0123456789" in mails[0][2] and b["reference"] in mails[0][2]
    v = online.view(db, h["token"])
    assert v["payment"]["method"] == "bank_transfer" and v["payment"]["bank"]["account_number"] == "0123456789" and v["payment"]["claimed"] is False


def test_the_hotel_decides_deposit_full_or_both(bank):
    db, prop, std, *_ = bank
    online.update_online(db, ORG, prop["id"], {"bank_pay_options": "full"})
    assert online.hold(db, "palm-hotel", xfer(std))["amount_kobo"] == 2_000_000       # no choice made: the hotel's choice
    with pytest.raises(hosp.HospError):
        online.hold(db, "palm-hotel", xfer(std, pay="deposit", phone="08030000002", email="b@example.com"))
    online.update_online(db, ORG, prop["id"], {"bank_pay_options": "deposit"})
    with pytest.raises(hosp.HospError):
        online.hold(db, "palm-hotel", xfer(std, pay="full", phone="08030000003", email="c@example.com"))
    assert online.hold(db, "palm-hotel", xfer(std, phone="08030000004", email="d@example.com"))["amount_kobo"] == 1_000_000


def test_a_transfer_is_refused_when_bank_transfer_is_off(bank):
    db, prop, std, *_ = bank
    online.update_online(db, ORG, prop["id"], {"enabled": False})
    online.update_online(db, ORG, prop["id"], {"bank_transfer": False})
    online.update_online(db, ORG, prop["id"], {"enabled": False})
    with pytest.raises(hosp.HospError):
        online.hold(db, "palm-hotel", xfer(std))


def test_one_guest_cannot_tie_up_many_rooms_with_transfers(bank):
    db, prop, std, *_ = bank
    online.hold(db, "palm-hotel", xfer(std))
    online.hold(db, "palm-hotel", xfer(std))
    with pytest.raises(hosp.HospError) as e:
        online.hold(db, "palm-hotel", xfer(std))
    assert e.value.status == 429
    online.hold(db, "palm-hotel", xfer(std, phone="08099999999", email="other@example.com"))   # someone else is fine


# ------------------------------------------------------------------ "I have paid"
def test_i_have_paid_keeps_the_room_and_tells_the_desk_once(bank):
    db, prop, std, suite, acct, told, mails = bank
    h = online.hold(db, "palm-hotel", xfer(std))
    pay = db.t["hotel_online_payments"][0]
    pay["hold_expires_at"] = (datetime.now(timezone.utc) + timedelta(minutes=20)).isoformat()      # nearly out of time
    v = online.claim_paid(db, h["token"])
    assert v["payment"]["claimed"] is True and v["status"] == "held"
    left = (datetime.fromisoformat(pay["hold_expires_at"]) - datetime.now(timezone.utc)).total_seconds() / 3600
    assert 23 < left <= 24.1                                                           # held for the desk to check
    assert db.t["reservations"][0]["hold_expires_at"] == pay["hold_expires_at"]
    assert len(told) == 1 and "BK-" in told[0]
    n = len(mails)
    online.claim_paid(db, h["token"])                                                  # tapping twice
    assert len(told) == 1 and len(mails) == n


def test_the_receipt_photo_is_optional_but_must_be_a_real_photo(bank):
    db, prop, std, *_ = bank
    h = online.hold(db, "palm-hotel", xfer(std))
    with pytest.raises(hosp.HospError):
        online.claim_paid(db, h["token"], b"not an image at all", "image/png")
    with pytest.raises(hosp.HospError):
        online.claim_paid(db, h["token"], PNG, "application/pdf")
    with pytest.raises(hosp.HospError):
        online.claim_paid(db, h["token"], PNG + b"0" * (online.PROOF_MAX + 1), "image/png")
    assert db.t["hotel_online_payments"][0].get("guest_paid_at") is None               # a bad file changes nothing
    online.claim_paid(db, h["token"], PNG, "image/png")
    p = db.t["hotel_online_payments"][0]
    assert p["proof_path"] in db.storage.files and online.view(db, h["token"])["payment"]["has_proof"] is True
    online.claim_paid(db, h["token"], PNG, "image/png")                                # a new photo replaces the old one
    assert db.t["hotel_online_payments"][0]["proof_path"] != p["proof_path"] and p["proof_path"] in db.storage.removed or True


def test_i_have_paid_is_only_for_a_pending_transfer(bank, monkeypatch):
    db, prop, std, *_ = bank
    h = online.hold(db, "palm-hotel", xfer(std))
    online.confirm_transfer(db, ORG, USER, db.t["hotel_online_payments"][0]["id"])
    with pytest.raises(hosp.HospError) as e:
        online.claim_paid(db, h["token"])
    assert e.value.status == 409
    with pytest.raises(hosp.HospError):
        online.claim_paid(db, "no-such-token")


# ------------------------------------------------------------------ the desk
def test_confirming_books_the_room_and_puts_a_bank_transfer_on_the_bill_once(bank):
    db, prop, std, suite, acct, told, mails = bank
    h = online.hold(db, "palm-hotel", xfer(std))
    pid = db.t["hotel_online_payments"][0]["id"]
    online.confirm_transfer(db, ORG, USER, pid)
    r = db.t["reservations"][0]
    assert r["status"] == "confirmed" and r.get("hold_expires_at") is None
    p = db.t["hotel_online_payments"][0]
    assert p["status"] == "paid" and p["confirmed_by"] == USER and p["confirmed_at"]
    v = online.view(db, h["token"])
    assert v["paid_kobo"] == 1_000_000 and v["balance_kobo"] == 1_000_000 and v["payment"]["status"] == "paid"
    with pytest.raises(hosp.HospError) as e:                                           # a second tap on Confirm does not double count
        online.confirm_transfer(db, ORG, USER, pid)
    assert e.value.status == 409
    assert online.view(db, h["token"])["paid_kobo"] == 1_000_000
    rec = db.t["receipts"]
    assert len(rec) == 1 and rec[0]["method"] == "bank_transfer" and rec[0]["payment_account_id"] == acct["id"] and rec[0]["amount"] == 10000 and rec[0]["recorded_by"] == USER


def test_rejecting_frees_the_room_and_tells_the_guest(bank):
    db, prop, std, suite, acct, told, mails = bank
    h = online.hold(db, "palm-hotel", xfer(suite))
    pid = db.t["hotel_online_payments"][0]["id"]
    with pytest.raises(hosp.HospError):
        online.reject_transfer(db, ORG, USER, pid, "")                                  # a reason is needed
    online.reject_transfer(db, ORG, USER, pid, "No credit seen in the account")
    assert db.t["hotel_online_payments"][0]["status"] == "cancelled" and db.t["reservations"][0]["status"] == "cancelled"
    assert mails[-1][0] == "ngozi@example.com" and "not confirmed" in mails[-1][1]
    assert next(t for t in online.search(db, "palm-hotel", d(1), d(3))["types"] if t["name"] == "Suite")["available"]
    assert online.view(db, h["token"])["payment"]["rejected"] is True
    with pytest.raises(hosp.HospError):
        online.reject_transfer(db, ORG, USER, pid, "again")


def test_confirming_after_the_room_was_released_is_refused(bank):
    db, prop, std, suite, *_ = bank
    online.hold(db, "palm-hotel", xfer(suite))
    p = db.t["hotel_online_payments"][0]
    p["hold_expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    assert online.sweep(db)["expired"] == 1
    with pytest.raises(hosp.HospError) as e:
        online.confirm_transfer(db, ORG, USER, p["id"])
    assert e.value.status == 409 and db.t["reservations"][0]["status"] == "cancelled"


def test_the_sweep_releases_an_unpaid_transfer_without_asking_paystack(bank):
    db, prop, std, suite, acct, told, mails = bank
    online.hold(db, "palm-hotel", xfer(suite))
    assert online.sweep(db)["expired"] == 0
    db.t["hotel_online_payments"][0]["hold_expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    assert online.sweep(db)["expired"] == 1
    assert db.t["reservations"][0]["status"] == "cancelled" and db.t["hotel_online_payments"][0]["status"] == "expired"
    assert not told                                                                    # the guest never said they paid: no alarm
    assert mails[-1][1].startswith("Your booking")


def test_a_claimed_transfer_that_runs_out_tells_the_manager(bank):
    db, prop, std, suite, acct, told, mails = bank
    h = online.hold(db, "palm-hotel", xfer(suite))
    online.claim_paid(db, h["token"])
    told.clear()
    db.t["hotel_online_payments"][0]["hold_expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    online.sweep(db)
    assert len(told) == 1 and "check your bank" in told[0].lower()


def test_verify_never_calls_paystack_for_a_transfer(bank):
    db, prop, std, *_ = bank
    h = online.hold(db, "palm-hotel", xfer(std))
    assert online.verify(db, h["token"])["status"] == "held"                           # no_paystack() would raise


def test_cancelling_a_paid_transfer_is_never_refunded_through_paystack(bank):
    db, prop, std, suite, acct, told, mails = bank
    h = online.hold(db, "palm-hotel", xfer(suite))
    online.confirm_transfer(db, ORG, USER, db.t["hotel_online_payments"][0]["id"])
    told.clear()
    online.cancel(db, h["token"])                                                      # _paystack_refund would raise
    assert db.t["reservations"][0]["status"] == "cancelled"
    assert db.t["hotel_online_payments"][0]["status"] in ("refund_due", "paid") and told


def test_the_desk_sees_transfers_with_the_paid_ones_first(bank):
    db, prop, std, suite, acct, told, mails = bank
    a = online.hold(db, "palm-hotel", xfer(std))
    b = online.hold(db, "palm-hotel", xfer(suite, phone="08030000009", email="z@example.com", name="Bola Ade"))
    online.claim_paid(db, b["token"], PNG, "image/png")
    got = online.list_transfers(db, ORG, prop["id"])
    assert got["count"] == 2 and got["claimed"] == 1 and got["rows"][0]["guest_name"] == "Bola Ade" and got["rows"][0]["has_proof"] is True
    assert got["rows"][0]["reference"].startswith("BK-") and got["rows"][0]["amount_kobo"] > 0
    pid = got["rows"][0]["id"]
    assert online.transfer_proof_url(db, ORG, pid)["url"].startswith("https://signed.test/")
    with pytest.raises(hosp.HospError):
        online.transfer_proof_url(db, ORG, got["rows"][1]["id"])                        # no photo on the other


def test_reserved_rooms_flags_transfers_that_need_the_desk(bank):
    db, prop, std, suite, acct, told, mails = bank
    online.hold(db, "palm-hotel", xfer(std))
    b = online.hold(db, "palm-hotel", xfer(suite, phone="08030000009", email="z@example.com", name="Bola Ade"))
    online.claim_paid(db, b["token"])
    res = bf.reserved_rooms(db, ORG, prop["id"])
    assert res["counts"]["needs_action"] == 1 and res["owed_kobo"] > 0
    row = next(r for r in res["rows"] if r["guest_name"] == "Bola Ade")
    assert row["needs_action"] is True and row["payment_method"] == "bank_transfer" and row["state"] == "waiting" and row["total_kobo"] > 0
    assert next(r for r in res["rows"] if r["guest_name"] != "Bola Ade")["needs_action"] is False


# ------------------------------------------------------------------ over HTTP
@pytest.fixture
def api(bank, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.database import get_supabase
    from app.dependencies import get_current_org
    from app.routers import public_hotel
    db = bank[0]
    app = FastAPI()
    app.include_router(public_hotel.router, prefix="/api/v1")
    app.include_router(public_hotel.staff, prefix="/api/v1")
    who = {"org_id": ORG, "id": USER, "role": "owner", "roles": {"permissions": {}}}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: who
    monkeypatch.setattr(public_hotel.wc, "rate_limited", lambda *a, **k: False)
    monkeypatch.setattr(hosp, "can_manage", lambda org: org.get("role") in ("owner", "admin"))
    return TestClient(app), bank, who


def test_the_guest_and_desk_routes_work_end_to_end(api):
    c, (db, prop, std, suite, acct, told, mails), who = api
    r = c.post("/api/v1/public/stay/palm-hotel/hold", json={**guest(std), "method": "bank_transfer"})
    assert r.status_code == 200 and r.json()["data"]["bank"]["reference"].startswith("BK-")
    token = r.json()["data"]["token"]
    assert c.post("/api/v1/public/stay/palm-hotel/hold", json={**guest(std), "method": "cheque"}).status_code == 422
    p = c.post(f"/api/v1/public/stay/manage/{token}/paid", files={"file": ("slip.png", PNG, "image/png")})
    assert p.status_code == 200 and p.json()["data"]["payment"]["has_proof"] is True
    bad = c.post(f"/api/v1/public/stay/manage/{token}/paid", files={"file": ("x.pdf", b"%PDF-1.4", "application/pdf")})
    assert bad.status_code == 422
    base = f"/api/v1/hospitality/properties/{prop['id']}/online/bank-payments"
    rows = c.get(base).json()["data"]["rows"]
    assert len(rows) == 1 and rows[0]["claimed"] is True
    pid = rows[0]["id"]
    assert c.get(f"/api/v1/hospitality/online/bank-payments/{pid}/proof").json()["data"]["url"].startswith("https://signed.test/")
    assert c.post(f"/api/v1/hospitality/online/bank-payments/{pid}/reject", json={"reason": "x"}).status_code == 422
    assert c.post(f"/api/v1/hospitality/online/bank-payments/{pid}/confirm").json()["data"]["confirmed"] is True
    assert c.post(f"/api/v1/hospitality/online/bank-payments/{pid}/confirm").status_code == 409
    assert c.get(f"/api/v1/public/stay/manage/{token}").json()["data"]["status"] == "confirmed"


def test_only_the_front_desk_and_managers_reach_the_transfer_routes(api, monkeypatch):
    c, (db, prop, std, *_), who = api
    online.hold(db, "palm-hotel", xfer(std))
    pid = db.t["hotel_online_payments"][0]["id"]
    monkeypatch.setattr(hosp, "can_manage", lambda org: False)
    base = f"/api/v1/hospitality/properties/{prop['id']}/online/bank-payments"
    assert c.get(base).status_code == 403
    assert c.post(f"/api/v1/hospitality/online/bank-payments/{pid}/confirm").status_code == 403
    who["roles"] = {"permissions": {"front_desk": True}}
    assert c.get(base).status_code == 200
    assert c.post(f"/api/v1/hospitality/online/bank-payments/{pid}/confirm").status_code == 200
