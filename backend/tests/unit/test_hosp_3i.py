"""HOSP-3i: Chioma answers hotel room availability in the web chat, with the same system-written facts as on WhatsApp."""
import json

import pytest

from app.services import ai_service, credit_service
from app.services import hospitality_chioma_service as chi
from app.services import webchat_ai_service as wai
from app.services import webchat_plan_service as plan
from app.services import webchat_service as wc
from tests.unit.test_hosp_2a import ORG, TODAY, d, book, env, fixed_today  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401
from tests.unit.test_hosp_3c import hotel  # noqa: F401


@pytest.fixture
def chat(hotel, monkeypatch):
    db, prop, std, suite = hotel
    calls = {"prompts": [], "state": {}}
    monkeypatch.setattr(wai, "can_use_ai", lambda db_, s, cfg: (True, ""))
    monkeypatch.setattr(plan, "use_ai_allowance", lambda db_, org: True)
    monkeypatch.setattr(plan, "give_back_ai_allowance", lambda db_, org: calls.setdefault("gave_back", True))
    monkeypatch.setattr(credit_service, "get_ai_level", lambda db_, org: "standard")
    monkeypatch.setattr(wc, "set_state", lambda db_, s, **kw: calls["state"].update(kw))
    monkeypatch.setattr(wai, "_knowledge", lambda db_, s, cfg, text: "Palm Hotel is in Lagos.")
    monkeypatch.setattr(wai, "_history", lambda db_, s: "")
    monkeypatch.setattr(wai, "ho_line_times", lambda cfg: "")

    def say(model_json):
        def fake(**kw):
            calls["prompts"].append(kw["system"])
            return json.dumps(model_json)
        monkeypatch.setattr(ai_service, "call_claude", fake)
    session = {"org_id": ORG, "state": {}, "contact_name": "Ada", "_db": db}
    return db, prop, std, suite, calls, say, session


def ask(session, text="Do you have a room Friday?"):
    return wai.answer(session["_db"], session, {"business_name": "Palm Hotel", "ai_level": "standard"}, text)


def test_the_hotel_facts_and_the_web_rules_are_in_the_prompt(chat):
    db, prop, std, suite, calls, say, session = chat
    say({"reply": "Sure.", "handoff": False})
    ask(session)
    system = calls["prompts"][0]
    assert "<hotel>" in system and "Palm Hotel" in system and '"check_rooms"' in system and "in your JSON reply" in system
    assert "respond action" not in system and "set handoff to true as usual" in system
    for room in ("101", "102", "103", "S1"):
        assert room not in system


def test_a_room_question_gets_the_systems_answer_not_the_models_words(chat):
    db, prop, std, suite, calls, say, session = chat
    say({"reply": "Yes, plenty of rooms free and only 5000 naira!", "handoff": False,
         "check_rooms": {"check_in": d(1), "check_out": d(3), "adults": 2, "children": 0, "property": "palm-hotel", "evil": "x"}})
    out = ask(session)
    assert out["handoff"] is False
    assert "Standard ₦20,000" in out["reply"] and "Suite ₦60,000" in out["reply"] and "5000" not in out["reply"]
    assert f"https://app.test/stay/palm-hotel?check_in={d(1)}&check_out={d(3)}" in out["reply"]
    assert "check_rooms" not in out and len(out["reply"]) <= 700
    assert calls["state"].get("ai_turns") == 1 and "gave_back" not in calls                    # a real answer: the allowance stays used


def test_sold_out_dates_say_so(chat):
    db, prop, std, suite, calls, say, session = chat
    book(db, prop, suite, d(1), d(3))
    say({"reply": "ok", "handoff": False, "check_rooms": {"check_in": d(1), "check_out": d(3), "adults": 2, "children": 0, "property": "palm-hotel"}})
    out = ask(session)
    assert "Standard ₦20,000" in out["reply"] and "Not available: Suite" in out["reply"]


def test_bad_dates_get_a_helpful_line_not_an_error(chat):
    db, prop, std, suite, calls, say, session = chat
    say({"reply": "ok", "handoff": False, "check_rooms": {"check_in": "2020-01-01", "check_out": "2020-01-03", "adults": 2, "children": 0, "property": "palm-hotel"}})
    out = ask(session)
    assert out and "past" in out["reply"].lower() and "https://app.test/stay/palm-hotel" in out["reply"]


def test_a_normal_question_is_unchanged(chat):
    db, prop, std, suite, calls, say, session = chat
    say({"reply": "We are in Lagos.", "handoff": False})
    out = ask(session, "Where are you?")
    assert out["reply"] == "We are in Lagos." and "check_rooms" not in out


def test_a_business_that_is_not_a_hotel_sees_no_hotel_block(chat):
    db, prop, std, suite, calls, say, session = chat
    db.t["organisations"][0]["vertical"] = "general"
    say({"reply": "Hi.", "handoff": False})
    ask(session)
    assert "<hotel>" not in calls["prompts"][0] and "check_rooms" not in calls["prompts"][0]


def test_a_model_that_asks_for_rooms_in_a_non_hotel_chat_is_ignored(chat):
    db, prop, std, suite, calls, say, session = chat
    db.t["organisations"][0]["vertical"] = "general"
    say({"reply": "Let me check.", "handoff": False, "check_rooms": {"check_in": d(1), "check_out": d(3), "adults": 1, "children": 0, "property": "palm-hotel"}})
    out = ask(session)
    assert out["reply"] == "Let me check." and "₦" not in out["reply"]
