"""TEAM-ASK-1 and HOURS-24.

TEAM-ASK-1: a visitor handed to the team with no details is asked for their WhatsApp number first (tied to what they asked),
then their name, then told when the team will message them (15 minutes inside hours, else from the next opening time).
HOURS-24: a day can be open 24 hours (00:00 to 24:00); the Business Hours page also sets the web chat's hours.
"""
from datetime import datetime, timezone
from unittest.mock import patch

import pytest

from tests.unit.test_webchat_3 import _db, _session, _cfg, ORG, _no_rate_limit  # noqa: F401
from app.services import webchat_contact_service as c
from app.services import webchat_flow_service as f
from app.services import webchat_handover_service as ho
from app.services import webchat_service as wc
from app.services import webchat_call_service as call

TEAM_MENU = [{"id": "team", "label": "Talk to the team", "action": "human"}]


def _team(db, state=ho.TEAM_OPEN, reopens=""):
    s, cfg = _session(db, contact=False), _cfg(db)
    cfg["menu"] = TEAM_MENU
    with patch.object(wc, "notify_managers"), patch.object(ho, "team_state", return_value=(state, reopens)):
        r = f.handle_message(db, s, cfg, kind="menu", menu_id="team")
    return s, cfg, r


def _say(db, s, cfg, text, state=ho.TEAM_OPEN, reopens=""):
    with patch("app.services.funnel_service._find_org_lead", return_value=None), \
         patch("app.services.lead_service.create_lead", return_value={"id": "L9"}), \
         patch.object(wc, "notify_managers"), patch.object(ho, "team_state", return_value=(state, reopens)):
        return f.handle_message(db, s, cfg, kind="text", text=text)


# ───────────────────────── the ask ─────────────────────────

def test_number_is_asked_first_with_one_clear_message():
    db = _db()
    s, cfg, r = _team(db)
    bot = [m["text"] for m in r["messages"] if m["role"] == "bot"]
    assert len(bot) == 1 and "WhatsApp number" in bot[0] and r["contact_step"] == "phone" and r["human"] is True


@pytest.mark.parametrize("text,product,start", [
    ("how much is it?", "Elite Cool", "Our team can confirm the price of the Elite Cool for you."),
    ("how much?", "", "Our team can confirm the price for you."),
    ("is it in stock?", "Elite Cool", "Our team can check if the Elite Cool is available for you."),
    ("do you deliver to Abuja?", "", "Our team can sort out delivery for you."),
    ("I sleep on both", "Elite Cool", "Our team can help you with the Elite Cool."),
    ("I sleep on both", "", "Our team can help with that."),
])
def test_the_ask_is_tied_to_what_they_asked(text, product, start):
    q = c.team_phone_q(text, product)
    assert q.startswith(start) and "WhatsApp number" in q


def test_full_flow_number_then_name_then_confirmation_inside_hours():
    db = _db()
    s, cfg, _ = _team(db)
    r = _say(db, s, cfg, "0803 123 4567")
    assert r["messages"][0]["text"] == "My WhatsApp number (ends 567)"           # the number is not kept in the chat text
    assert r["contact_step"] == "name" and r["messages"][-1]["text"] == c.TEAM_NAME_Q
    r = _say(db, s, cfg, "Ada")
    last = r["messages"][-1]["text"]
    assert last == "Thanks, Ada. I've passed your question to the team. They'll message you on WhatsApp at 0803 123 4567 within the next 15 minutes."
    assert not r.get("contact_step") and s.get("lead_id") == "L9"


@pytest.mark.parametrize("reopens,expect", [
    ("tomorrow at 8:00 am", "We're closed for today, so they'll message you on WhatsApp at 0803 123 4567 tomorrow from 8:00 am."),
    ("today at 9:00 am", "We're closed right now, so they'll message you on WhatsApp at 0803 123 4567 today from 9:00 am."),
    ("Monday at 8:00 am", "We're closed now, so they'll message you on WhatsApp at 0803 123 4567 on Monday from 8:00 am."),
])
def test_after_hours_says_when_they_will_hear_back(reopens, expect):
    with patch.object(ho, "team_state", return_value=(ho.TEAM_CLOSED, reopens)):
        assert ho.team_confirm({}, "Ada", "2348031234567").endswith(expect)


def test_name_and_number_in_one_reply_skips_the_name_question():
    db = _db()
    s, cfg, _ = _team(db)
    r = _say(db, s, cfg, "Ada, 0803 123 4567")
    assert not r.get("contact_step") and "Thanks, Ada." in r["messages"][-1]["text"] and s.get("lead_id") == "L9"


def test_name_first_is_kept_and_the_number_asked():
    db = _db()
    s, cfg, _ = _team(db)
    r = _say(db, s, cfg, "Ada")
    assert r["contact_step"] == "phone" and r["messages"][-1]["text"].startswith("Thanks, Ada! What's your WhatsApp number")
    r = _say(db, s, cfg, "08031234567")
    assert not r.get("contact_step") and "Thanks, Ada." in r["messages"][-1]["text"]


def test_bad_number_is_asked_again_with_an_example():
    db = _db()
    s, cfg, _ = _team(db)
    r = _say(db, s, cfg, "0803 12")
    assert r["contact_step"] == "phone" and r["messages"][-1]["text"] == c.TEAM_PHONE_AGAIN


def test_a_reply_with_no_digits_gets_a_gentler_number_prompt():
    db = _db()
    s, cfg, _ = _team(db)
    r = _say(db, s, cfg, "ok")
    assert r["contact_step"] == "phone" and r["messages"][-1]["text"] == c.TEAM_PHONE_NONE


def test_refusing_is_asked_once_more_then_left_alone():
    db = _db()
    s, cfg, _ = _team(db)
    r = _say(db, s, cfg, "no")
    assert r["contact_step"] == "phone" and r["messages"][-1]["text"] == c.TEAM_REFUSED
    r = _say(db, s, cfg, "no thanks")
    assert not r.get("contact_step") and "anytime" in r["messages"][-1]["text"] and not s.get("lead_id")


def test_no_usable_name_still_hands_over():
    db = _db()
    s, cfg, _ = _team(db)
    _say(db, s, cfg, "08031234567")
    r = _say(db, s, cfg, "skip")
    assert not r.get("contact_step") and r["messages"][-1]["text"].startswith("Thanks. I've passed your question to the team.")
    assert s.get("lead_id") == "L9"


def test_known_visitor_is_not_asked():
    db = _db()
    s, cfg = _session(db, contact=True), _cfg(db)
    cfg["menu"] = TEAM_MENU
    with patch.object(wc, "notify_managers"):
        r = f.handle_message(db, s, cfg, kind="menu", menu_id="team")
    assert not r.get("contact_step") and r["human"] is True


# ───────────────────────── 24 hours ─────────────────────────

ALL_DAY = {d: {"start": "00:00", "end": "24:00"} for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")}


def test_open_24_hours_is_always_open_and_says_so():
    for h in (0, 3, 12, 23):
        now = datetime(2026, 11, 28, h, 30, tzinfo=timezone.utc)
        assert call.open_state(ALL_DAY, "Africa/Lagos", now)["open"] is True
    assert call.hours_text(ALL_DAY) == "Open 24 hours, every day"
    mixed = {**{d: {"start": "08:00", "end": "17:00"} for d in ("mon", "tue", "wed", "thu", "fri")},
             "sat": {"start": "00:00", "end": "24:00"}}
    assert call.hours_text(mixed) == "Mon to Fri 8:00 am to 5:00 pm, Sat open 24 hours"


def test_page_hours_become_the_chat_hours():
    from app.routers.admin import sla_to_business_hours
    cfg = {"days": {"monday": {"enabled": True, "open": "00:00", "close": "24:00"},
                    "sunday": {"enabled": False, "open": "08:00", "close": "18:00"}}}
    out = sla_to_business_hours(cfg)
    assert out["mon"] == {"start": "00:00", "end": "24:00"} and out["sun"] == {"start": None, "end": None}
    assert out["tue"] == {"start": None, "end": None} and len(out) == 7


def test_day_config_accepts_24_00_only_as_a_close():
    from app.routers.admin import SLADayConfig
    SLADayConfig(enabled=True, open="00:00", close="24:00")
    for bad in (("00:00", "25:00"), ("24:00", "24:00")):
        with pytest.raises(Exception):
            SLADayConfig(enabled=True, open=bad[0], close=bad[1])


def test_bookings_copy_24_hours_as_until_midnight():
    from app.services.booking_service import hours_from_business_hours, _parse_hhmm
    rules = hours_from_business_hours({"mon": {"start": "00:00", "end": "24:00"}})
    assert rules == [{"weekday": 0, "start_time": "00:00", "end_time": "23:59"}]
    _parse_hhmm(rules[0]["end_time"])


def test_alert_clock_counts_every_hour_on_a_24_hour_day():
    from app.workers.lead_sla_worker import _business_hours_elapsed
    cfg = {"days": {d: {"enabled": True, "open": "00:00", "close": "24:00"}
                    for d in ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")}}
    a = datetime(2026, 11, 27, 22, 0, tzinfo=timezone.utc)
    b = datetime(2026, 11, 28, 2, 0, tzinfo=timezone.utc)
    assert _business_hours_elapsed(a, b, cfg) == pytest.approx(4.0)
