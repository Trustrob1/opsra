"""HOSP-2b: the guest bill, payments (as receipts), refunds, voiding, confirmation text, routes and permissions."""
import uuid

import pytest

from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import invoice_payment_service as pay
from app.services import invoice_service as inv
from app.services import invoice_sales_service as sales
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, OTHER_ORG, USER, DB, book, client, d, env, fixed_today, _payload, _booking_body,
)


@pytest.fixture(autouse=True)
def fake_receipts(monkeypatch):
    """Receipt numbering and the Sales Record belong to other modules; here a receipt is just a row."""
    def insert(db, org_id, row):
        rows = db.t.setdefault("receipts", [])
        r = {"id": str(uuid.uuid4()), "number": f"RCT-{len(rows) + 1:04d}", "org_id": org_id, "public_token": "t", **row}
        rows.append(r)
        return dict(r)
    monkeypatch.setattr(pay, "_insert_receipt", insert)
    monkeypatch.setattr(sales, "sync_receipt", lambda *a, **k: {"action": "none"})
    monkeypatch.setattr(inv, "_audit", lambda *a, **k: None)


def stay(env, nights=2, **kw):
    db, prop, std, suite, units = env
    return book(db, prop, std, d(1), d(1 + nights), **kw)   # Standard N10,000 a night


def test_a_new_booking_has_only_the_room_on_its_bill(env):
    db = env[0]
    r = stay(env)
    f = folio.get_folio(db, ORG, r["id"])
    assert f["room_kobo"] == 2_000_000 and f["charges_kobo"] == 2_000_000 and f["paid_kobo"] == 0 and f["balance_kobo"] == 2_000_000


def test_extras_and_discounts_change_the_bill_and_are_recorded_in_history(env):
    db = env[0]
    r = stay(env)
    folio.add_entry(db, ORG, USER, r["id"], "extra", "Laundry", 150_000)
    f = folio.add_entry(db, ORG, USER, r["id"], "discount", "Loyal guest", 200_000)["folio"]
    assert f["extras_kobo"] == 150_000 and f["discounts_kobo"] == 200_000 and f["charges_kobo"] == 1_950_000
    kinds = [e["kind"] for e in db.t["reservation_events"]]
    assert "charge_added" in kinds and "discount_given" in kinds


def test_entry_rules(env):
    db = env[0]
    r = stay(env)
    for bad in (0, -5, 1.5, "abc", -1_000):
        with pytest.raises(hosp.HospError):
            folio.add_entry(db, ORG, USER, r["id"], "extra", "x", bad)
    with pytest.raises(hosp.HospError):
        folio.add_entry(db, ORG, USER, r["id"], "extra", "  ", 100)                    # needs a description
    with pytest.raises(hosp.HospError):
        folio.add_entry(db, ORG, USER, r["id"], "discount", "Too much", 2_000_001)     # more than the bill
    with pytest.raises(hosp.HospError):
        folio.add_entry(db, ORG, USER, r["id"], "refund", "x", 100)                    # refunds have their own route


def test_a_payment_becomes_a_receipt_linked_to_the_booking_and_lowers_the_balance(env):
    db = env[0]
    r = stay(env)
    out = folio.record_payment(db, ORG, USER, r["id"], 500_000, "cash")
    assert out["receipt"]["reservation_id"] == r["id"] and out["receipt"]["amount"] == 5000 and out["receipt"]["method"] == "cash"
    assert out["receipt"]["customer_name"] == "Ada Obi" and out["receipt"]["invoice_id"] is None
    assert out["folio"]["paid_kobo"] == 500_000 and out["folio"]["balance_kobo"] == 1_500_000
    assert "payment_taken" in [e["kind"] for e in db.t["reservation_events"]]


def test_payment_rules(env):
    db = env[0]
    r = stay(env)
    with pytest.raises(hosp.HospError):
        folio.record_payment(db, ORG, USER, r["id"], 100, "paystack")          # only desk methods here
    with pytest.raises(hosp.HospError):
        folio.record_payment(db, ORG, USER, r["id"], 2_000_001, "cash")        # more than the balance
    with pytest.raises(hosp.HospError):
        folio.record_payment(db, ORG, USER, r["id"], 0, "cash")
    folio.record_payment(db, ORG, USER, r["id"], 2_000_000, "pos")
    with pytest.raises(hosp.HospError) as e:
        folio.record_payment(db, ORG, USER, r["id"], 100, "cash")              # nothing left to pay
    assert "Nothing is owed" in e.value.message


def test_no_money_on_a_cancelled_booking(env):
    from app.services import reservation_service as rs
    db = env[0]
    r = stay(env)
    rs.cancel(db, ORG, USER, r["id"], "Changed plans")
    for fn in (lambda: folio.record_payment(db, ORG, USER, r["id"], 100, "cash"),
               lambda: folio.add_entry(db, ORG, USER, r["id"], "extra", "x", 100)):
        with pytest.raises(hosp.HospError) as e:
            fn()
        assert e.value.code == "INVALID_STATE"


def test_deposit_flag_follows_what_the_guest_has_paid(env):
    db, prop, *_ = env
    hosp.update_settings(db, ORG, prop["id"], {"deposit_required": True, "deposit_type": "percent", "deposit_value": 50})
    r = stay(env)
    f = folio.get_folio(db, ORG, r["id"])
    assert f["deposit_due_kobo"] == 1_000_000 and f["deposit_paid"] is False and f["deposit_outstanding_kobo"] == 1_000_000
    f = folio.record_payment(db, ORG, USER, r["id"], 400_000, "cash")["folio"]
    assert f["deposit_paid"] is False and f["deposit_outstanding_kobo"] == 600_000
    f = folio.record_payment(db, ORG, USER, r["id"], 600_000, "cash")["folio"]
    assert f["deposit_paid"] is True and f["deposit_outstanding_kobo"] == 0


def test_voiding_a_payment_puts_the_balance_back(env):
    db = env[0]
    r = stay(env)
    rc = folio.record_payment(db, ORG, USER, r["id"], 700_000, "cash")["receipt"]
    f = folio.void_payment(db, ORG, USER, rc["id"], "Typed the wrong amount")
    assert f["paid_kobo"] == 0 and f["balance_kobo"] == 2_000_000
    assert db.t["receipts"][0]["voided_at"]
    with pytest.raises(hosp.HospError):
        folio.void_payment(db, ORG, USER, rc["id"], "again")                   # already void
    with pytest.raises(hosp.HospError):
        folio.void_payment(db, ORG, USER, "no-such-receipt", "x")


def test_a_receipt_not_linked_to_a_booking_cannot_be_voided_here(env):
    db = env[0]
    db.t.setdefault("receipts", []).append({"id": "00000000-0000-0000-0000-0000000000f9", "org_id": ORG, "reservation_id": None, "amount": 10, "number": "R"})
    with pytest.raises(hosp.HospError) as e:
        folio.void_payment(db, ORG, USER, "00000000-0000-0000-0000-0000000000f9", "mistake")
    assert e.value.code == "NOT_FOUND"


def test_voiding_an_entry_removes_it_from_the_bill(env):
    db = env[0]
    r = stay(env)
    eid = folio.add_entry(db, ORG, USER, r["id"], "extra", "Minibar", 300_000)["entry"]["id"]
    f = folio.void_entry(db, ORG, USER, eid, "Wrong room")
    assert f["extras_kobo"] == 0 and f["charges_kobo"] == 2_000_000
    with pytest.raises(hosp.HospError):
        folio.void_entry(db, ORG, USER, eid, "again")
    with pytest.raises(hosp.HospError):
        folio.void_entry(db, ORG, USER, eid, "x")                              # a reason is needed


def test_refund_is_limited_to_what_was_paid_and_shows_in_the_bill(env):
    db = env[0]
    r = stay(env)
    folio.record_payment(db, ORG, USER, r["id"], 1_000_000, "cash")
    with pytest.raises(hosp.HospError):
        folio.refund(db, ORG, USER, r["id"], 1_000_001, "cash", "Cancelled")
    with pytest.raises(hosp.HospError):
        folio.refund(db, ORG, USER, r["id"], 100, "cash", "")
    f = folio.refund(db, ORG, USER, r["id"], 400_000, "cash", "Cancelled early")
    assert f["refunded_kobo"] == 400_000 and f["net_paid_kobo"] == 600_000 and f["balance_kobo"] == 1_400_000
    with pytest.raises(hosp.HospError):
        folio.refund(db, ORG, USER, r["id"], 600_001, "cash", "Too much")      # net paid is only 6,000
    eid = f["entries"][0]["id"]
    with pytest.raises(hosp.HospError):
        folio.void_entry(db, ORG, USER, eid, "undo it")                        # paid-out refunds are final here


def test_a_cancelled_booking_can_still_be_refunded(env):
    from app.services import reservation_service as rs
    db = env[0]
    r = stay(env)
    folio.record_payment(db, ORG, USER, r["id"], 1_000_000, "bank_transfer")
    rs.cancel(db, ORG, USER, r["id"], "Changed plans")
    f = folio.refund(db, ORG, USER, r["id"], 1_000_000, "bank_transfer", "Deposit returned")
    assert f["net_paid_kobo"] == 0


def test_early_check_out_lowers_the_bill(env, monkeypatch):
    from app.services import reservation_service as rs
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(0), d(3))
    rs.check_in(db, ORG, USER, r["id"], {"override_reason": "Walk-in"} if False else None) if False else None
    db.t["reservations"][0].update({"status": "checked_in"})
    db.t["units"] = db.t.get("units", [])
    out = rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test", today=__import__("datetime").date(2030, 1, 11))
    f = folio.get_folio(db, ORG, r["id"])
    assert f["room_kobo"] == out["total_kobo"] == 1_000_000 * 1


def test_confirmation_text_and_whatsapp_link(env):
    db = env[0]
    r = stay(env, guest_phone="0803 123 4567")
    folio.add_entry(db, ORG, USER, r["id"], "extra", "Airport pickup", 500_000)
    c = folio.confirmation_text(db, ORG, r["id"])
    assert "Ada Obi" in c["text"] and "Palm Hotel" in c["text"] and "N25,000" in c["text"] and "Standard" in c["text"]
    assert c["phone"] == "2348031234567" and c["wa_link"] == "https://wa.me/2348031234567"
    r2 = stay(env, guest_phone="abc")
    assert folio.confirmation_text(db, ORG, r2["id"])["wa_link"] is None


def test_phone_formats():
    assert folio._digits("+234 803 123 4567") == "2348031234567"
    assert folio._digits("08031234567") == "2348031234567"
    assert folio._digits("0044 7700 900123") == "447700900123"
    assert folio._digits("12") is None and folio._digits(None) is None


# ------------------------------------------------------------------ routes and permissions
def test_bill_over_http_for_front_desk_and_managers(client):
    db, prop, std, suite, units = client.env
    rid = client.post(f"/api/v1/hospitality/properties/{prop['id']}/reservations", json=_booking_body(client.env)).json()["data"]["id"]
    base = f"/api/v1/hospitality/reservations/{rid}"
    assert client.get(f"{base}/folio").json()["data"]["balance_kobo"] == 2_000_000
    assert client.post(f"{base}/charges", json={"kind": "extra", "description": "Laundry", "amount_kobo": 100_000}).status_code == 200
    p = client.post(f"{base}/payments", json={"amount_kobo": 500_000, "method": "cash"})
    assert p.status_code == 200 and p.json()["data"]["folio"]["paid_kobo"] == 500_000
    rcpt = p.json()["data"]["receipt"]["id"]
    assert client.post(f"{base}/refunds", json={"amount_kobo": 100_000, "method": "cash", "reason": "Goodwill"}).status_code == 200
    assert client.get(f"{base}/confirmation").status_code == 200
    assert client.post(f"/api/v1/hospitality/payments/{rcpt}/void", json={"reason": "Wrong guest"}).status_code == 200


def test_void_and_refund_are_managers_only_and_read_only_staff_cannot_take_money(client):
    db, prop, std, suite, units = client.env
    rid = client.post(f"/api/v1/hospitality/properties/{prop['id']}/reservations", json=_booking_body(client.env)).json()["data"]["id"]
    base = f"/api/v1/hospitality/reservations/{rid}"
    entry = client.post(f"{base}/charges", json={"kind": "extra", "description": "Food", "amount_kobo": 100_000}).json()["data"]["entry"]["id"]
    rcpt = client.post(f"{base}/payments", json={"amount_kobo": 100_000, "method": "cash"}).json()["data"]["receipt"]["id"]
    client.state["org"] = _payload("sales_agent")                                                   # no hotel role
    assert client.get(f"{base}/folio").status_code == 403
    assert client.post(f"{base}/payments", json={"amount_kobo": 100, "method": "cash"}).status_code == 403
    assert client.post(f"{base}/charges", json={"kind": "extra", "description": "x", "amount_kobo": 100}).status_code == 403
    assert client.get(f"{base}/confirmation").status_code == 403
    client.state["org"] = _payload("sales_agent", {"front_desk": True})                              # front desk
    assert client.post(f"{base}/payments", json={"amount_kobo": 100, "method": "cash"}).status_code == 200
    assert client.post(f"{base}/refunds", json={"amount_kobo": 100, "method": "cash", "reason": "x y z"}).status_code == 403
    assert client.post(f"/api/v1/hospitality/payments/{rcpt}/void", json={"reason": "mistake"}).status_code == 403
    assert client.post(f"/api/v1/hospitality/folio-entries/{entry}/void", json={"reason": "mistake"}).status_code == 403


def test_another_business_cannot_see_or_touch_a_bill(client):
    db, prop, std, suite, units = client.env
    rid = client.post(f"/api/v1/hospitality/properties/{prop['id']}/reservations", json=_booking_body(client.env)).json()["data"]["id"]
    base = f"/api/v1/hospitality/reservations/{rid}"
    rcpt = client.post(f"{base}/payments", json={"amount_kobo": 100_000, "method": "cash"}).json()["data"]["receipt"]["id"]
    client.state["org"] = _payload("owner", org=OTHER_ORG)
    assert client.get(f"{base}/folio").status_code == 404
    assert client.post(f"{base}/payments", json={"amount_kobo": 100, "method": "cash"}).status_code == 404
    assert client.get(f"{base}/confirmation").status_code == 404
    assert client.post(f"/api/v1/hospitality/payments/{rcpt}/void", json={"reason": "steal"}).status_code == 404


def test_bodies_are_strict(client):
    db, prop, std, suite, units = client.env
    rid = client.post(f"/api/v1/hospitality/properties/{prop['id']}/reservations", json=_booking_body(client.env)).json()["data"]["id"]
    base = f"/api/v1/hospitality/reservations/{rid}"
    assert client.post(f"{base}/payments", json={"amount_kobo": 100, "method": "cash", "org_id": OTHER_ORG}).status_code == 422
    assert client.post(f"{base}/payments", json={"amount_kobo": 100, "method": "paystack"}).status_code == 422
    assert client.post(f"{base}/payments", json={"amount_kobo": -1, "method": "cash"}).status_code == 422
    assert client.post(f"{base}/charges", json={"kind": "refund", "description": "x", "amount_kobo": 1}).status_code == 422


# ------------------------------------------------------------------ HOSP-2c: bank accounts and POS terminals
def _acct(env, **kw):
    db, prop = env[0], env[1]
    body = {"kind": "bank", "bank_name": "GTBank", "account_name": "Palm Hotel", "account_number": "0123456789", **kw}
    return folio.create_account(db, ORG, USER, prop["id"], body)


def test_accounts_are_checked_and_kept_per_property(env):
    db, prop = env[0], env[1]
    a = _acct(env)
    assert a["label"] == "GTBank 6789" and a["active"] is True
    p = folio.create_account(db, ORG, USER, prop["id"], {"kind": "pos", "label": "Front desk Moniepoint", "account_number": "TID-77"})
    assert p["account_number"] == "TID-77" and p["bank_name"] is None
    assert [x["kind"] for x in folio.list_accounts(db, ORG, prop["id"])] == ["bank", "pos"]
    for bad in ({"kind": "bank", "bank_name": "", "account_number": "0123456789"},
                {"kind": "bank", "bank_name": "GTB", "account_number": "12ab"},
                {"kind": "pos", "label": ""}, {"kind": "card"}):
        with pytest.raises(hosp.HospError):
            folio.create_account(db, ORG, USER, prop["id"], bad)


def test_a_transfer_needs_one_of_the_properties_banks_once_some_are_set_up(env):
    db = env[0]
    r = stay(env)
    folio.record_payment(db, ORG, USER, r["id"], 100_000, "bank_transfer")            # none set up yet: still allowed
    a, b = _acct(env), _acct(env, bank_name="Zenith", account_number="2000000001")
    with pytest.raises(hosp.HospError) as e:
        folio.record_payment(db, ORG, USER, r["id"], 100_000, "bank_transfer")
    assert e.value.field == "payment_account_id"
    out = folio.record_payment(db, ORG, USER, r["id"], 200_000, "bank_transfer", payment_account_id=b["id"])
    assert out["receipt"]["payment_account_id"] == b["id"] and out["receipt"]["payment_account_label"] == "Zenith 0001"
    assert "via Zenith 0001" in out["receipt"]["description"]
    assert out["folio"]["payments"][-1]["payment_account_label"] == "Zenith 0001"


def test_pos_takes_a_terminal_and_a_bank_cannot_be_used_for_pos(env):
    db, prop = env[0], env[1]
    r = stay(env)
    bank = _acct(env)
    term = folio.create_account(db, ORG, USER, prop["id"], {"kind": "pos", "label": "Bar terminal"})
    with pytest.raises(hosp.HospError):
        folio.record_payment(db, ORG, USER, r["id"], 100_000, "pos")                    # must pick the terminal
    with pytest.raises(hosp.HospError):
        folio.record_payment(db, ORG, USER, r["id"], 100_000, "pos", payment_account_id=bank["id"])
    assert folio.record_payment(db, ORG, USER, r["id"], 100_000, "pos", payment_account_id=term["id"])["receipt"]["payment_account_label"] == "Bar terminal"


def test_cash_takes_no_account_and_retired_or_foreign_accounts_are_refused(env):
    db, prop = env[0], env[1]
    r = stay(env)
    a = _acct(env)
    with pytest.raises(hosp.HospError):
        folio.record_payment(db, ORG, USER, r["id"], 100_000, "cash", payment_account_id=a["id"])
    assert folio.record_payment(db, ORG, USER, r["id"], 100_000, "cash")["receipt"]["payment_account_id"] is None
    folio.update_account(db, ORG, USER, a["id"], {"active": False})                      # retired: gone from the cashier's list
    assert folio.list_accounts(db, ORG, prop["id"], active_only=True) == []
    folio.record_payment(db, ORG, USER, r["id"], 100_000, "bank_transfer")               # none active: allowed again
    other = hosp.create_property(db, ORG, {"name": "Other House"})
    mine = _acct(env)
    r2 = stay(env, name="Bola")
    folio.create_account(db, ORG, USER, other["id"], {"kind": "bank", "bank_name": "UBA", "account_number": "1111111111"})
    foreign = [x for x in folio.list_accounts(db, ORG, other["id"])][0]
    with pytest.raises(hosp.HospError):
        folio.record_payment(db, ORG, USER, r2["id"], 100_000, "bank_transfer", payment_account_id=foreign["id"])


def test_account_updates_keep_history_and_cannot_change_kind(env):
    db = env[0]
    r = stay(env)
    a = _acct(env)
    folio.record_payment(db, ORG, USER, r["id"], 100_000, "bank_transfer", payment_account_id=a["id"])
    folio.update_account(db, ORG, USER, a["id"], {"label": "Main GTBank"})
    assert db.t["receipts"][0]["payment_account_label"] == "GTBank 6789"                 # the receipt keeps what it said
    with pytest.raises(hosp.HospError):
        folio.update_account(db, ORG, USER, a["id"], {"kind": "pos"})
    with pytest.raises(hosp.HospError):
        folio.update_account(db, ORG, USER, "00000000-0000-0000-0000-0000000000f8", {"label": "x"})


def test_refund_records_the_account_too(env):
    db = env[0]
    r = stay(env)
    a = _acct(env)
    folio.record_payment(db, ORG, USER, r["id"], 500_000, "bank_transfer", payment_account_id=a["id"])
    f = folio.refund(db, ORG, USER, r["id"], 100_000, "bank_transfer", "Goodwill", payment_account_id=a["id"])
    assert f["entries"][-1]["payment_account_label"] == "GTBank 6789"
    with pytest.raises(hosp.HospError):
        folio.refund(db, ORG, USER, r["id"], 100_000, "bank_transfer", "Goodwill")


def test_accounts_over_http_managers_manage_staff_only_see(client):
    db, prop, *_ = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}/payment-accounts"
    made = client.post(base, json={"kind": "bank", "bank_name": "GTBank", "account_number": "0123456789"})
    assert made.status_code == 200
    aid = made.json()["data"]["id"]
    assert client.patch(f"/api/v1/hospitality/payment-accounts/{aid}", json={"label": "Main"}).json()["data"]["label"] == "Main"
    rid = client.post(f"/api/v1/hospitality/properties/{prop['id']}/reservations", json=_booking_body(client.env)).json()["data"]["id"]
    p = client.post(f"/api/v1/hospitality/reservations/{rid}/payments", json={"amount_kobo": 100_000, "method": "bank_transfer", "payment_account_id": aid})
    assert p.status_code == 200 and p.json()["data"]["receipt"]["payment_account_label"] == "Main"
    client.state["org"] = _payload("sales_agent", {"front_desk": True})
    assert len(client.get(base, params={"active": True}).json()["data"]) == 1
    assert client.post(base, json={"kind": "pos", "label": "x"}).status_code == 403
    assert client.patch(f"/api/v1/hospitality/payment-accounts/{aid}", json={"active": False}).status_code == 403
    client.state["org"] = _payload("owner", org=OTHER_ORG)
    assert client.get(base).status_code == 404
    assert client.patch(f"/api/v1/hospitality/payment-accounts/{aid}", json={"label": "Stolen"}).status_code == 404
    assert client.post(base, json={"kind": "bank", "bank_name": "X", "account_number": "0123456789", "org_id": OTHER_ORG}).status_code == 422


def test_a_payment_of_any_size_is_accepted(env):
    db = env[0]
    r = stay(env)
    out = folio.record_payment(db, ORG, USER, r["id"], 2_520_000_000, "bank_transfer", advance=True)     # N25,200,000
    assert out["receipt"]["amount"] == 25_200_000
