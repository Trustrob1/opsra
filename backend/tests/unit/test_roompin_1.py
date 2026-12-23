"""ROOMPIN-1: the room PIN. One PIN per booking, kept only as a keyed hash; 5 wrong tries lock the room; reception sends a new one without seeing it;
a visitor can ask the room guest to approve an order."""
import pytest

from app.services import hospitality_online_service as online
from app.services import hospitality_roompin_service as pin
from app.services import hospitality_roomgate_service as gate
from app.services import hospitality_roomorder_service as ro
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today, d  # noqa: F401
from tests.unit.test_hosp_3 import web, guest, fake_receipts  # noqa: F401
from tests.unit.test_hosp_3k import stay, body  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401
from tests.unit.test_hosp_9a import venue, lines  # noqa: F401


@pytest.fixture
def mails(monkeypatch):
    out = []
    monkeypatch.setattr(online, "_email", lambda to, biz, subj, lines_: out.append((to, subj, "\n".join(lines_))) or True)
    return out


def test_a_pin_is_six_digits_and_only_a_keyed_hash_is_kept(stay, mails):
    db, prop, g, tok, *_ = stay
    out = pin.issue(db, ORG, USER, g["id"], "show")
    assert len(out["pin"]) == 6 and out["pin"].isdigit() and out["state"] == "set"
    assert out["pin"] not in str(g.get("room_pin_hash")) and g["room_pin_hash"] == pin.hash_pin(g["id"], out["pin"])
    assert out["pin"] not in str(pin.state(g)) and "room_pin_hash" not in pin.scrub(g)


def test_reception_can_email_a_new_pin_and_never_sees_it(stay, mails):
    db, prop, g, tok, *_ = stay
    out = pin.issue(db, ORG, USER, g["id"], "email")
    assert out["sent"] is True and "pin" not in out and mails[-1][0] == "chidi@example.com"
    sent = [w for w in mails[-1][2].split("\n") if w.startswith("YOUR ROOM PIN")][0].split(": ")[1].replace(" ", "")
    assert gate.enter(db, tok, {"pin": sent})["stay"]["guest_name"] == "Chidi Eze"
    with pytest.raises(hosp.HospError):
        gate.enter(db, tok, {"pin": "123456"})                       # the old PIN stopped working


def test_a_failed_email_leaves_the_old_pin_working(stay, monkeypatch):
    db, prop, g, tok, *_ = stay
    monkeypatch.setattr(online, "_email", lambda *a, **k: False)
    with pytest.raises(hosp.HospError):
        pin.issue(db, ORG, USER, g["id"], "email")
    assert gate.enter(db, tok, {"pin": "123456"})["stay"]["guest_name"] == "Chidi Eze"


def test_no_email_means_the_pin_is_shown_once_not_emailed(stay, mails):
    db, prop, g, tok, *_ = stay
    g["guest_email"] = ""
    with pytest.raises(hosp.HospError):
        pin.issue(db, ORG, USER, g["id"], "email")
    out = pin.issue(db, ORG, USER, g["id"], "show")
    assert out["pin"] and out["room"] and out["guest_name"] == "Chidi Eze" and mails == []
    assert pin.state(g)["sent_to"] == "on screen"


def test_five_wrong_tries_lock_the_room_and_reception_can_unlock_it(stay):
    db, prop, g, tok, *_ = stay
    left = []
    for _ in range(4):
        with pytest.raises(hosp.HospError) as e:
            gate.enter(db, tok, {"pin": "000000"})
        left.append(e.value.message)
    assert "3 tries" in left[1] and "1 try" in left[3]
    with pytest.raises(hosp.HospError) as e:
        gate.enter(db, tok, {"pin": "000000"})
    assert e.value.code == "PIN_LOCKED" and e.value.status == 429
    with pytest.raises(hosp.HospError) as e:
        gate.enter(db, tok, {"pin": "123456"})                       # even the right PIN waits while locked
    assert e.value.code == "PIN_LOCKED" and pin.state(g)["locked"] is True
    pin.unlock(db, ORG, USER, g["id"])
    assert gate.enter(db, tok, {"pin": "123456"})["stay"]["session"]


def test_a_vacant_room_answers_like_a_wrong_pin(stay):
    db, prop, g, tok, *_ = stay
    g["status"] = "checked_out"
    with pytest.raises(hosp.HospError) as e:
        gate.enter(db, tok, {"pin": "123456"})
    assert e.value.code == "NOT_VERIFIED" and e.value.status == 403


def test_a_booking_with_no_pin_cannot_get_in(stay):
    db, prop, g, tok, *_ = stay
    g["room_pin_hash"] = None
    with pytest.raises(hosp.HospError):
        gate.enter(db, tok, {"pin": "000000"})


def test_asking_for_a_new_pin_tells_reception_once_and_reception_must_check_first(stay, mails):
    db, prop, g, tok, *_ = stay
    unit, org_id, _p = ro._room(db, tok)
    assert pin.ask_for_new(db, org_id, unit) == {"sent": True}
    assert pin.ask_for_new(db, org_id, unit) == {"sent": True}                 # a second tap adds nothing
    reqs = pin.list_requests(db, ORG, prop["id"])
    assert len(reqs) == 1 and reqs[0]["guest_name"] == "Chidi Eze" and "pin" not in str(reqs[0]).lower().replace("pin_", "")
    with pytest.raises(hosp.HospError):
        pin.approve_request(db, ORG, USER, reqs[0]["id"], {"mode": "email", "checks": {"called": True}})
    out = pin.approve_request(db, ORG, USER, reqs[0]["id"], {"mode": "email", "checks": {"called": True, "name_matches": True}})
    assert out["sent"] is True and pin.list_requests(db, ORG, prop["id"]) == []
    with pytest.raises(hosp.HospError):
        pin.approve_request(db, ORG, USER, reqs[0]["id"], {"mode": "email", "checks": {"called": True, "name_matches": True}})


def test_a_vacant_room_asking_for_a_pin_makes_no_request(stay):
    db, prop, g, tok, *_ = stay
    g["status"] = "checked_out"
    unit, org_id, _p = ro._room(db, tok)
    assert pin.ask_for_new(db, org_id, unit) == {"sent": True} and pin.list_requests(db, ORG, prop["id"]) == []


def test_the_booking_confirmation_email_carries_a_new_pin_once(web, mails):
    db, prop, std, *_ = web
    h = online.hold(db, "palm-hotel", guest(std))
    r = db.t["reservations"][0]
    r["guest_email"] = "ada@example.com"
    online._confirmation_email(db, ORG, r)
    text = mails[-1][2]
    assert "YOUR ROOM PIN: " in text and r["room_pin_hash"]
    first = r["room_pin_hash"]
    online._confirmation_email(db, ORG, r)                                       # a second confirmation does not change or repeat it
    assert "YOUR ROOM PIN" not in mails[-1][2] and r["room_pin_hash"] == first


def test_if_the_confirmation_email_fails_no_pin_is_kept(web, monkeypatch):
    db, prop, std, *_ = web
    online.hold(db, "palm-hotel", guest(std))
    r = db.t["reservations"][0]
    r["guest_email"] = "ada@example.com"
    monkeypatch.setattr(online, "_email", lambda *a, **k: False)
    online._confirmation_email(db, ORG, r)
    assert not r.get("room_pin_hash")


def test_check_in_makes_and_emails_a_pin_when_there_is_none(env, taken, receipts, mails, monkeypatch):
    from app.services import plan_gate_service as plan_gate
    from tests.unit.test_hosp_2a import book
    db, prop, std, suite, units = env
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    r = book(db, prop, std, d(0), d(2), name="Ada Obi")
    row = next(x for x in db.t["reservations"] if x["id"] == r["id"])
    row.update(guest_email="ada@example.com", unit_id=units[sorted(units)[0]]["id"], status="confirmed")
    out = rs.check_in(db, ORG, USER, row["id"], {}, today=d(0) if not isinstance(d(0), str) else None)
    assert out["room_pin"] == "sent" and row["room_pin_hash"] and "room_pin_hash" not in out
    assert any("YOUR ROOM PIN" in m[2] for m in mails)


def test_staff_lists_show_whether_a_pin_exists_but_never_the_pin(stay):
    db, prop, g, tok, *_ = stay
    one = rs._decorate([g], [], [], False)[0]
    assert one["room_pin"]["state"] == "set" and "room_pin_hash" not in one


# ------------------------------------------------------------------ the lounge or bar
def test_a_visitor_needs_the_room_and_the_pin_to_charge_a_room(venue, mails):
    db, prop, g, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    with pytest.raises(hosp.HospError):
        ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "pin": "000000", "lines": lines([(suya, 1)])})
    out = ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "pin": "123456", "lines": lines([(suya, 1)])})
    assert out["status"] == "waiting"


def test_the_room_guest_can_approve_a_visitors_order(venue, mails):
    db, prop, g, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    g["guest_email"] = "chidi@example.com"
    out = ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "approval": True, "name": "Ada", "lines": lines([(suya, 1)])})
    assert out["status"] == "awaiting_approval" and ro.waiting(db, ORG, prop["id"]) == []       # staff see nothing until the guest says yes
    link = [w for w in mails[-1][2].split("\n") if "/room/approve/" in w][0]
    atok = link.rsplit("/", 1)[1]
    assert "Ada" in mails[-1][1] and mails[-1][0] == "chidi@example.com"
    view = ro.approval_view(db, atok)
    assert view["by"] == "Ada" and view["total_kobo"] == 500000 and "Chidi" not in str(view) and view["status"] == "awaiting_approval"
    assert ro.status(db, out["token"])["status"] == "awaiting_approval"
    done = ro.approval_decide(db, atok, True)
    assert done["status"] == "waiting" and len(ro.waiting(db, ORG, prop["id"])) == 1
    assert ro.approval_decide(db, atok, False)["status"] == "waiting"                      # it only works once


def test_the_room_guest_can_say_no_and_nothing_is_charged(venue, mails):
    db, prop, g, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    g["guest_email"] = "chidi@example.com"
    out = ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "approval": True, "name": "Ada", "lines": lines([(suya, 1)])})
    atok = [w for w in mails[-1][2].split("\n") if "/room/approve/" in w][0].rsplit("/", 1)[1]
    assert ro.approval_decide(db, atok, False)["status"] == "declined"
    assert ro.status(db, out["token"])["status"] == "declined" and ro.waiting(db, ORG, prop["id"]) == []


def test_an_unanswered_request_expires(venue, mails):
    db, prop, g, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    g["guest_email"] = "chidi@example.com"
    out = ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "approval": True, "name": "Ada", "lines": lines([(suya, 1)])})
    atok = [w for w in mails[-1][2].split("\n") if "/room/approve/" in w][0].rsplit("/", 1)[1]
    next(o for o in db.t["hotel_guest_orders"] if o.get("approval_token_hash"))["approval_expires_at"] = "2020-01-01T00:00:00+00:00"
    assert ro.approval_view(db, atok)["status"] == "expired" and ro.approval_decide(db, atok, True)["status"] == "expired"
    assert ro.status(db, out["token"])["status"] == "expired"


def test_approval_needs_a_guest_with_an_email_a_name_and_is_throttled(venue, mails):
    db, prop, g, unit_no, rtok, ttok, soup, suya, beer, t4 = venue
    g["guest_email"] = "chidi@example.com"
    with pytest.raises(hosp.HospError):
        ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "approval": True, "name": "", "lines": lines([(suya, 1)])})
    for _ in range(3):
        ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "approval": True, "name": "Ada", "lines": lines([(suya, 1)])})
        for o in db.t["hotel_guest_orders"]:
            o["status"] = "declined"                                                          # so the table's own waiting limit is not the one that stops us
    with pytest.raises(hosp.HospError) as e:
        ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "approval": True, "name": "Ada", "lines": lines([(suya, 1)])})
    assert e.value.status == 429
    g["guest_email"] = ""
    for o in db.t["hotel_guest_orders"]:
        o["approval_token_hash"] = None
    with pytest.raises(hosp.HospError) as e:
        ro.place_table(db, ttok, {"pay": "room", "room": unit_no, "approval": True, "name": "Ada", "lines": lines([(suya, 1)])})
    assert e.value.status == 403
