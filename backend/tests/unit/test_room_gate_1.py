"""ROOM-GATE-1: the room QR code is a gateway: surname AND phone for a checked-in booking, a session, the guest's name and balance, a limited page after check-out."""
import pytest

from app.services import folio_service as folio
from app.services import hospitality_online_service as online
from app.services import hospitality_online_topup_service as tu
from app.services import hospitality_roomgate_service as gate
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today, d, DB  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_3k import stay, body  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401

PHONE = "08031234567"


def lines(items):
    return [{"menu_item_id": i["id"], "quantity": q} for i, q in items]


def test_the_page_shows_nothing_but_the_hotel_until_the_guest_enters(stay):
    db, prop, guest, tok, soup, rice, hidden, told = stay
    out = gate.front(db, tok)
    assert out["gate"] is True and out["property"]["name"] and "items" not in out and "services" not in out


def test_surname_alone_or_a_wrong_phone_does_not_get_in(stay):
    db, prop, guest, tok, *_ = stay
    for bad in ({"surname": "Eze"}, {"surname": "Eze", "phone": "08099999999"}, {"surname": "Obi", "phone": PHONE}, {"phone": PHONE}, {}):
        with pytest.raises(hosp.HospError) as e:
            gate.enter(db, tok, bad)
        assert e.value.code == "NOT_VERIFIED"


def test_surname_and_phone_open_the_page_with_the_guest_name_bill_and_a_session(stay):
    db, prop, guest, tok, soup, rice, hidden, told = stay
    out = gate.enter(db, tok, {"surname": "eze", "phone": "+234 803 123 4567"})        # spacing, case and country code do not matter
    st = out["stay"]
    assert st["guest_name"] == "Chidi Eze" and st["room"] and st["session"] and out["items"]
    assert set(st["bill"]) == {"charges_kobo", "paid_kobo", "balance_kobo", "credit_kobo"}
    back = gate.enter(db, tok, {"session": st["session"]})                               # reopening needs no typing
    assert back["stay"]["guest_name"] == "Chidi Eze"


def test_a_session_places_an_order_and_nothing_else_works_without_details(stay):
    db, prop, guest, tok, soup, rice, hidden, told = stay
    ses = gate.enter(db, tok, {"surname": "Eze", "phone": PHONE})["stay"]["session"]
    out = ro.place(db, tok, {"session": ses, "pay": "room", "lines": lines([(soup, 1)])})
    assert out["status"] == "waiting"
    with pytest.raises(hosp.HospError):
        ro.place(db, tok, {"surname": "Eze", "pay": "room", "lines": lines([(soup, 1)])})        # surname alone is no longer enough here
    with pytest.raises(hosp.HospError):
        ro.place(db, tok, {"session": ses + "x", "pay": "room", "lines": lines([(soup, 1)])})    # tampered


def test_a_session_for_one_room_does_not_open_another(stay):
    db, prop, guest, tok, *_ = stay
    ses = gate.enter(db, tok, {"surname": "Eze", "phone": PHONE})["stay"]["session"]
    other = next(c for c in ro.room_codes(db, ORG, prop["id"]) if c["url"].rsplit("/", 1)[1] != tok)["url"].rsplit("/", 1)[1]
    with pytest.raises(hosp.HospError):
        gate.enter(db, other, {"session": ses})


def test_after_check_out_the_same_code_and_session_stop_working(stay):
    db, prop, guest, tok, soup, *_ = stay
    ses = gate.enter(db, tok, {"surname": "Eze", "phone": PHONE})["stay"]["session"]
    guest["status"] = "checked_out"
    for attempt in ({"session": ses}, {"surname": "Eze", "phone": PHONE}):
        with pytest.raises(hosp.HospError):
            gate.enter(db, tok, attempt)
    with pytest.raises(hosp.HospError):
        ro.place(db, tok, {"session": ses, "pay": "room", "lines": lines([(soup, 1)])})
    assert gate.front(db, tok)["property"]["name"]                                        # the limited page is still there


def test_spending_money_from_the_room_page(stay, monkeypatch):
    db, prop, guest, tok, *_ = stay
    guest["status"] = "checked_in"
    acct = folio.create_account(db, ORG, USER, prop["id"], {"kind": "bank", "label": "GTB", "bank_name": "GTBank", "account_name": "Palm Hotel", "account_number": "0123456789"})
    online.update_online(db, ORG, prop["id"], {"topup": True, "bank_transfer": True, "bank_account_id": acct["id"]})
    ses = gate.enter(db, tok, {"surname": "Eze", "phone": PHONE})["stay"]["session"]
    got = gate.add_money(db, tok, {"session": ses, "amount_kobo": 5000000, "method": "bank_transfer"})
    assert got["bank"]["reference"].startswith("BK-") and got["stay"]["topup"]["items"][0]["status"] == "pending"
    gate.claim_topup(db, tok, ses, got["reference"], None, None)
    pay = next(p for p in db.t["hotel_online_payments"] if p["kind"] == "topup")
    assert pay["guest_paid_at"]
    online.confirm_transfer(db, ORG, USER, pay["id"])
    after = gate.enter(db, tok, {"session": ses})["stay"]
    assert after["topup"]["paid_kobo"] == 5000000 and after["bill"]["paid_kobo"] >= 5000000
    with pytest.raises(hosp.HospError):
        gate.add_money(db, tok, {"session": "bad", "amount_kobo": 5000000, "method": "bank_transfer"})


def test_the_room_link_is_emailed_at_check_in(stay, monkeypatch):
    db, prop, guest, tok, *_ = stay
    mails = []
    monkeypatch.setattr(online, "_email", lambda to, biz, subj, lines_: mails.append((to, subj, " ".join(lines_))) or True)
    assert gate.send_at_checkin(db, ORG, guest) is True
    assert mails[0][0] == "chidi@example.com" and f"/room/{tok}" in mails[0][2] and "surname" in mails[0][2]
    online.update_online(db, ORG, prop["id"], {"room_link": False})
    assert gate.send_at_checkin(db, ORG, guest) is False and len(mails) == 1
    online.update_online(db, ORG, prop["id"], {"room_link": True})
    assert gate.send_at_checkin(db, ORG, {**guest, "guest_email": ""}) is False


def test_checking_a_guest_in_sends_the_link(env, taken, receipts, monkeypatch):
    from app.services import reservation_service as rs
    from app.services import plan_gate_service as plan_gate
    from tests.unit.test_hosp_2a import book
    db, prop, std, suite, units = env
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "public_base", lambda: "https://app.test")
    mails = []
    monkeypatch.setattr(online, "_email", lambda to, biz, subj, lines_: mails.append((to, " ".join(lines_))) or True)
    r = book(db, prop, std, d(0), d(2), name="Ada Obi")
    row = next(x for x in db.t["reservations"] if x["id"] == r["id"])
    row.update(guest_email="ada@example.com", unit_id=units[sorted(units)[0]]["id"], status="confirmed")
    rs.check_in(db, ORG, USER, row["id"], {}, today=d(0) if not isinstance(d(0), str) else None)
    assert row["status"] == "checked_in" and mails and "/room/" in mails[0][1]
