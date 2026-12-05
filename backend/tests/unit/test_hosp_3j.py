"""HOSP-3j: guests get their booking confirmation, cancellation and 'a room is free' notice on WhatsApp (approved templates)."""
import pytest

from app.services import hospitality_online_service as online
from app.services import whatsapp_service as wa
from tests.unit.test_hosp_2a import ORG, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import web, guest, fake_receipts  # noqa: F401


@pytest.fixture
def sent(monkeypatch):
    calls = []

    def fake(db, org_id, lead, text, template_name=None, template_vars=None):
        calls.append({"org": org_id, "lead": lead, "text": text, "template": template_name, "vars": template_vars})
        return {"sent": True, "via": "template", "reason": None}
    monkeypatch.setattr(wa, "send_booking_message", fake)
    return calls


def test_a_paid_booking_sends_the_confirmation_template_to_the_guest(web, sent):
    db, prop, std, suite, ps, told, mails = web
    h = online.hold(db, "palm-hotel", guest(std))
    assert sent == []                                                 # nothing before payment
    ps.paid.add(ps.init[0]["reference"])
    online.verify(db, h["token"])
    online.verify(db, h["token"])                                     # settled once, told once
    assert len(sent) == 1 and sent[0]["template"] == online.CONFIRM_TEMPLATE
    assert sent[0]["lead"]["whatsapp"] == "2348030000001" and sent[0]["lead"]["id"] is None
    v = sent[0]["vars"]
    assert v[0] == "Ngozi" and v[1] == "Palm Hotel" and v[4] == "Standard" and len(v) == 6 and len(v[5]) == 8
    assert "Ngozi" in sent[0]["text"] and "confirmed" in sent[0]["text"]


def test_a_failing_whatsapp_never_breaks_the_booking(web, monkeypatch):
    db, prop, std, suite, ps, told, mails = web
    def boom(*a, **k):
        raise RuntimeError("meta down")
    monkeypatch.setattr(wa, "send_booking_message", boom)
    h = online.hold(db, "palm-hotel", guest(std))
    ps.paid.add(ps.init[0]["reference"])
    assert online.verify(db, h["token"])["status"] == "confirmed" and len(mails) == 1


def test_a_guest_without_a_usable_number_is_skipped(web, sent):
    db, prop, std, suite, ps, told, mails = web
    h = online.hold(db, "palm-hotel", guest(std, phone="12"))
    ps.paid.add(ps.init[0]["reference"])
    online.verify(db, h["token"])
    assert sent == [] and len(mails) == 1


def test_cancelling_tells_the_guest_what_happens_to_the_money(web, sent):
    db, prop, std, suite, ps, told, mails = web
    h = online.hold(db, "palm-hotel", guest(std, ci=5, co=7))
    ps.paid.add(ps.init[0]["reference"])
    online.verify(db, h["token"])
    sent.clear()
    online.cancel(db, h["token"])
    assert len(sent) == 1 and sent[0]["template"] == online.CANCEL_TEMPLATE
    assert "refund" in sent[0]["vars"][3].lower() and "cancelled" in sent[0]["text"]


def test_the_waitlist_is_texted_when_there_is_a_phone(web, sent):
    db, prop, std, suite, ps, told, mails = web
    h = online.hold(db, "palm-hotel", guest(suite))
    wait = {"room_type": str(suite["id"]), "check_in": d(1), "check_out": d(3), "guests": 2}
    online.join_waitlist(db, "palm-hotel", {**wait, "name": "First Guest", "phone": "08011111111", "email": "late@example.com"})
    online.cancel(db, h["token"])
    sent.clear()
    assert online.notify_waitlist(db, ORG, prop["id"]) == 1
    assert len(sent) == 1 and sent[0]["template"] == online.FREE_TEMPLATE and sent[0]["vars"][0] == "First" and "/stay/palm-hotel" in sent[0]["vars"][3]
    assert told == []
