"""HOSP-3k: room service ordered from the QR code in the room: the room is known, the guest proves who they are, staff confirm."""
import pytest

from app.services import hospitality_online_service as online
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import plan_gate_service as plan_gate
from app.services import restaurant_service as rest
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401


@pytest.fixture
def stay(env, taken, receipts, monkeypatch):
    db, prop, std, suite, units = env
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "public_base", lambda: "https://app.test")
    monkeypatch.setattr(online, "_secret", lambda db_, org: "sk_test_x")
    told = []
    monkeypatch.setattr(ro, "_tell", lambda db_, org, o: told.append(o.get("room_number")))
    soup = rest.create_item(db, ORG, prop["id"], {"name": "Pepper soup", "category": "Starters", "outlet": "room_service", "price_kobo": 250000})
    rice = rest.create_item(db, ORG, prop["id"], {"name": "Jollof rice", "category": "Mains", "outlet": "room_service", "price_kobo": 350000})
    hidden = rest.create_item(db, ORG, prop["id"], {"name": "Hall buffet", "outlet": "restaurant", "price_kobo": 900000})
    guest = checked_in(db, prop, std, units, "Chidi Eze")
    guest["guest_email"] = "chidi@example.com"
    code = next(c for c in ro.room_codes(db, ORG, prop["id"]) if str(c["unit_id"]) == str(guest["unit_id"]))
    return db, prop, guest, code["url"].rsplit("/", 1)[1], soup, rice, hidden, told


def body(items, surname="Eze", pay="room", **kw):
    return {"surname": surname, "phone": "08031234567", "pay": pay, "lines": [{"menu_item_id": i["id"], "quantity": q} for i, q in items], **kw}


def test_every_room_gets_its_own_code_and_a_rotated_code_kills_the_old_one(stay):
    db, prop, guest, tok, *_ = stay
    codes = ro.room_codes(db, ORG, prop["id"])
    assert len(codes) == 4 and len({c["url"] for c in codes}) == 4 and all(c["url"].startswith("https://app.test/room/") for c in codes)
    assert ro.room_codes(db, ORG, prop["id"]) == codes                       # opening the list twice changes nothing
    assert b"<svg" in ro.qr_svg(codes[0]["url"])
    new = ro.rotate_code(db, ORG, guest["unit_id"])
    with pytest.raises(hosp.HospError):
        ro.menu(db, tok)
    assert ro.menu(db, new["url"].rsplit("/", 1)[1])["property"] == "Palm Hotel"
    with pytest.raises(hosp.HospError):
        ro.menu(db, "not-a-real-code-at-all-xx")


def test_the_menu_is_room_service_only_and_never_shows_the_room_number(stay):
    db, prop, guest, tok, soup, rice, hidden, _ = stay
    m = ro.menu(db, tok)
    assert sorted(i["name"] for i in m["items"]) == ["Jollof rice", "Pepper soup"] and m["can_pay_online"] is True
    assert "101" not in str(m) and "Hall buffet" not in str(m)


def test_the_surname_must_match_the_guest_checked_in_to_that_room(stay):
    db, prop, guest, tok, soup, rice, *_ = stay
    for bad in ("Obi", "", "E", "Chidi Obi"):
        with pytest.raises(hosp.HospError) as e:
            ro.place(db, tok, body([(soup, 1)], surname=bad))
        assert e.value.status == 403
    assert ro.place(db, tok, body([(soup, 1)], surname="  chídi "))["status"] == "waiting"      # case, accents and either name are fine
    guest["status"] = "checked_out"
    with pytest.raises(hosp.HospError) as e:
        ro.place(db, tok, body([(soup, 1)]))
    assert e.value.status == 403


def test_an_order_waits_for_staff_and_the_team_is_told(stay):
    db, prop, guest, tok, soup, rice, hidden, told = stay
    out = ro.place(db, tok, body([(soup, 2), (rice, 1)], note="No pepper please"))
    assert out["total_kobo"] == 850000 and len(told) == 1
    w = ro.waiting(db, ORG, prop["id"])
    assert len(w) == 1 and w[0]["guest_name"] == "Chidi Eze" and w[0]["pay"] == "room" and w[0]["total_kobo"] == 850000 and w[0]["note"] == "No pepper please"
    assert not db.t.get("pos_orders")                                         # nothing reaches the kitchen yet
    st = ro.status(db, out["token"])
    assert st["status"] == "waiting" and st["lines"][0]["name"] == "Pepper soup"
    with pytest.raises(hosp.HospError):
        ro.status(db, "wrong-token-xxxxxxxxxxxxxxxxx")


def test_bad_orders_are_refused(stay):
    db, prop, guest, tok, soup, rice, hidden, _ = stay
    for lines in ([], [(hidden, 1)], [(soup, 0)], [(soup, 11)], [(soup, 1), (soup, 1)]):
        with pytest.raises(hosp.HospError):
            ro.place(db, tok, body(lines))
    with pytest.raises(hosp.HospError):
        ro.place(db, tok, {**body([(soup, 1)]), "pay": "cash"})
    for _ in range(3):
        ro.place(db, tok, body([(soup, 1)]))
    with pytest.raises(hosp.HospError) as e:
        ro.place(db, tok, body([(soup, 1)]))
    assert e.value.status == 429


def test_confirming_sends_it_to_the_kitchen_and_charges_the_room_bill_once(stay):
    db, prop, guest, tok, soup, rice, *_ = stay
    ro.place(db, tok, body([(soup, 2), (rice, 1)]))
    oid = ro.waiting(db, ORG, prop["id"])[0]["id"]
    out = ro.confirm(db, ORG, USER, oid)
    assert out["confirmed"] is True
    po = db.t["pos_orders"][0]
    assert po["outlet"] == "room_service" and po["status"] == "charged" and po["reservation_id"] == guest["id"] and po["total_kobo"] >= 850000
    lines = [x for x in db.t["pos_order_lines"] if x["order_id"] == po["id"]]
    assert {x["name"] for x in lines} == {"Pepper soup", "Jollof rice"} and all(x["status"] == "sent" for x in lines)
    assert ro.waiting(db, ORG, prop["id"]) == []
    with pytest.raises(hosp.HospError) as e:
        ro.confirm(db, ORG, USER, oid)                                         # a second tap does nothing
    assert e.value.status == 409 and len(db.t["pos_orders"]) == 1


def test_declining_tells_the_guest_why_and_makes_no_kitchen_order(stay):
    db, prop, guest, tok, soup, *_ = stay
    out = ro.place(db, tok, body([(soup, 1)]))
    oid = ro.waiting(db, ORG, prop["id"])[0]["id"]
    assert ro.decline(db, ORG, USER, oid, "Kitchen is closed") == {"declined": True, "refunded": False}
    st = ro.status(db, out["token"])
    assert st["status"] == "declined" and st["reason"] == "Kitchen is closed" and not db.t.get("pos_orders")


def test_pay_now_waits_for_the_money_then_confirm_records_a_receipt_and_decline_refunds(stay, monkeypatch):
    db, prop, guest, tok, soup, rice, *_ = stay
    monkeypatch.setattr(online, "_init_paystack", lambda db_, org, r, kind, amount, ref, url: "https://checkout.paystack.com/" + ref)
    paid = set()
    monkeypatch.setattr(online, "_paystack_paid", lambda db_, org, p: p["reference"] in paid)
    refunds = []
    monkeypatch.setattr(online, "_paystack_refund", lambda db_, org, ref, amt: refunds.append((ref, amt)) or True)
    out = ro.place(db, tok, body([(rice, 1)], pay="paystack"))
    assert out["status"] == "awaiting_payment" and out["pay_url"].startswith("https://checkout.paystack.com/hotelfood_")
    assert ro.waiting(db, ORG, prop["id"]) == []                                # staff only see paid orders
    assert ro.status(db, out["token"])["status"] == "awaiting_payment"
    paid.add(db.t["hotel_guest_orders"][0]["pay_reference"])
    assert ro.status(db, out["token"])["status"] == "waiting" and len(ro.waiting(db, ORG, prop["id"])) == 1
    ro.status(db, out["token"])                                                 # checking again changes nothing
    oid = ro.waiting(db, ORG, prop["id"])[0]["id"]
    ro.confirm(db, ORG, USER, oid)
    po = db.t["pos_orders"][0]
    assert po["status"] == "paid" and po["receipt_id"]
    assert not [e for e in db.t.get("folio_entries", [])]                       # the money is not also put on the room bill
    o2 = ro.place(db, tok, body([(soup, 1)], pay="paystack"))
    paid.add(db.t["hotel_guest_orders"][1]["pay_reference"])
    ro.status(db, o2["token"])
    assert ro.decline(db, ORG, USER, ro.waiting(db, ORG, prop["id"])[0]["id"], None)["refunded"] is True
    assert refunds == [(db.t["hotel_guest_orders"][1]["pay_reference"], 250000)]


def test_paying_now_needs_an_email_on_the_booking(stay):
    db, prop, guest, tok, soup, *_ = stay
    guest["guest_email"] = ""
    with pytest.raises(hosp.HospError) as e:
        ro.place(db, tok, body([(soup, 1)], pay="paystack"))
    assert "email" in e.value.message and not db.t.get("hotel_guest_orders")


def test_a_failed_confirmation_leaves_the_order_waiting(stay, monkeypatch):
    db, prop, guest, tok, soup, *_ = stay
    ro.place(db, tok, body([(soup, 1)]))
    oid = ro.waiting(db, ORG, prop["id"])[0]["id"]
    def boom(*a, **k):
        raise hosp.HospError("STOCK_SHORT", "Pepper soup is out.", 422)
    monkeypatch.setattr(orders, "add_line", boom)
    with pytest.raises(hosp.HospError):
        ro.confirm(db, ORG, USER, oid)
    assert ro.waiting(db, ORG, prop["id"])[0]["id"] == oid
