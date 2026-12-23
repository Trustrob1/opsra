"""PAYPAGE-1: the confirmation email says the room link comes at check-in; check-in tells reception why no link went out; the hold length is sent for the countdown bar."""
from app.services import hospitality_online_service as online
from app.services import hospitality_roomgate_service as gate
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today, d  # noqa: F401
from tests.unit.test_hosp_3 import web, guest, fake_receipts  # noqa: F401
from tests.unit.test_hosp_3k import stay, body  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, checked_in  # noqa: F401


def test_the_confirmation_email_says_the_room_link_comes_at_check_in(web, monkeypatch):
    db, prop, std, *_ = web
    mails = []
    monkeypatch.setattr(online, "_email", lambda to, biz, subj, lines_: mails.append(" ".join(lines_)) or True)
    h = online.hold(db, "palm-hotel", guest(std))
    r = db.t["reservations"][0]
    r["guest_email"] = "ada@example.com"
    online._confirmation_email(db, ORG, r)
    assert mails and "When you check in, we will email you a link" in mails[0]


def test_the_reason_a_room_link_was_not_sent(stay, monkeypatch):
    db, prop, g, tok, *_ = stay
    monkeypatch.setattr(online, "_email", lambda *a, **k: True)
    assert gate.send_at_checkin_why(db, ORG, g) == "sent"
    assert gate.send_at_checkin_why(db, ORG, {**g, "guest_email": ""}) == "no_email"
    monkeypatch.setattr(online, "_email", lambda *a, **k: False)
    assert gate.send_at_checkin_why(db, ORG, g) == "failed"
    online.update_online(db, ORG, prop["id"], {"room_link": False})
    assert gate.send_at_checkin_why(db, ORG, g) == "off"


def test_check_in_returns_why_no_link_was_sent(env, taken, receipts, monkeypatch):
    from app.services import reservation_service as rs
    from app.services import plan_gate_service as plan_gate
    from tests.unit.test_hosp_2a import book
    db, prop, std, suite, units = env
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "_email", lambda *a, **k: True)
    r = book(db, prop, std, d(0), d(2), name="Ada Obi")
    row = next(x for x in db.t["reservations"] if x["id"] == r["id"])
    row.update(guest_email="", unit_id=units[sorted(units)[0]]["id"], status="confirmed")
    out = rs.check_in(db, ORG, USER, row["id"], {}, today=d(0) if not isinstance(d(0), str) else None)
    assert out["status"] == "checked_in" and out["room_link"] == "no_email"
