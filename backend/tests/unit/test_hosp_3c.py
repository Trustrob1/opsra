"""HOSP-3c: Chioma answers room availability and prices from live data and sends the booking link."""
import json
from unittest.mock import MagicMock, patch

import pytest

from app.services import ai_agent_service as agent
from app.services import hospitality_chioma_service as chi
from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from tests.unit.test_hosp_2a import ORG, TODAY, env, fixed_today, book, d  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts  # noqa: F401


@pytest.fixture
def hotel(env, monkeypatch):
    db, prop, std, suite, units = env
    monkeypatch.setattr(online, "_secret", lambda db_, org: "sk_test_x")
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "public_base", lambda: "https://app.test")
    hosp.update_settings(db, ORG, prop["id"], {"deposit_required": True, "deposit_type": "percent", "deposit_value": 50})
    online.update_online(db, ORG, prop["id"], {"slug": "palm-hotel", "enabled": True})
    db.t["organisations"][0]["vertical"] = "hospitality"
    return db, prop, std, suite


def ask(**kw):
    return {"check_rooms": {"check_in": d(1), "check_out": d(3), "adults": 2, "children": 0, "property": "palm-hotel", **kw}}


def test_the_prompt_has_the_facts_and_the_rules_but_no_room_numbers(hotel):
    db, *_ = hotel
    text = chi.prompt_block(db, ORG, TODAY)
    assert "Palm Hotel" in text and "palm-hotel" in text and "Standard" in text and "₦10,000" in text and "2030-01-10" in text
    assert "check_rooms" in text and "Never say a room is available" in text and "14:00" in text
    for room in ("101", "102", "103", "S1"):
        assert room not in text


def test_other_businesses_and_hotels_with_online_booking_off_get_nothing(hotel):
    db, prop, *_ = hotel
    online.update_online(db, ORG, prop["id"], {"enabled": False})
    assert chi.prompt_block(db, ORG, TODAY) == "" and chi.answer(db, ORG, ask()) is None
    online.update_online(db, ORG, prop["id"], {"enabled": True})
    db.t["organisations"][0]["vertical"] = "general"
    assert chi.prompt_block(db, ORG, TODAY) == "" and chi.answer(db, ORG, ask()) is None


def test_availability_answer_has_prices_deposit_and_a_prefilled_link(hotel):
    db, prop, std, suite = hotel
    out = chi.answer(db, ORG, ask())
    assert "Standard: ₦20,000 in total (₦10,000 a night), deposit ₦10,000" in out and "Suite: ₦60,000 in total" in out
    assert f"https://app.test/stay/palm-hotel?check_in={d(1)}&check_out={d(3)}" in out and "Cancel up to 24 hours" in out
    for room in ("101", "102", "103", "S1"):
        assert room not in out


def test_a_sold_out_type_says_so_and_when_it_is_next_free(hotel):
    db, prop, std, suite = hotel
    book(db, prop, suite, d(1), d(3))
    out = chi.answer(db, ORG, ask())
    assert "Suite: not available for these dates (free from" in out and "Standard: ₦20,000" in out


def test_everything_sold_out_points_to_the_waiting_list(hotel):
    db, prop, std, suite = hotel
    for u in ("101", "102", "103"):
        book(db, prop, std, d(1), d(3), unit_id=next(x["id"] for x in hosp.list_units(db, ORG, prop["id"]) if x["number"] == u))
    book(db, prop, suite, d(1), d(3))
    out = chi.answer(db, ORG, ask())
    assert "waiting list" in out and "not available" in out


def test_bad_dates_get_a_plain_reason_and_the_link(hotel):
    db, *_ = hotel
    out = chi.answer(db, ORG, ask(check_in=d(-3), check_out=d(-1)))
    assert "past" in out and "https://app.test/stay/palm-hotel" in out
    assert "couldn't check" in chi.answer(db, ORG, ask(check_in="soon", check_out="later"))


def test_a_message_without_a_room_question_is_left_alone(hotel):
    db, *_ = hotel
    assert chi.answer(db, ORG, {}) is None and chi.answer(db, ORG, {"check_rooms": "yes"}) is None
    assert chi.answer(db, ORG, ask(property="someone-else")) is not None      # one hotel: the only property is used


# ---------------------------------------------------------------- the hook in run_agent_turn
def _turn(reply, hotel_text="", rooms=None):
    db = MagicMock()
    chain = MagicMock()
    chain.select.return_value = chain; chain.eq.return_value = chain; chain.maybe_single.return_value = chain; chain.update.return_value = chain
    chain.execute.return_value = MagicMock(data={"name": "Palm Hotel", "ai_agent_config": {}, "commerce_config": {}})
    db.table.return_value = chain
    sent = {}

    def claude(**kw):
        sent["system"] = kw["system"]
        return json.dumps(reply)

    with patch.object(agent, "call_claude", side_effect=claude), \
         patch.object(agent, "_fetch_qualification_questions", return_value=[]), patch.object(agent, "_fetch_tag_dimensions", return_value={}), \
         patch.object(agent, "_fetch_kb_articles", return_value=[]), patch.object(agent, "_fetch_catalog_products", return_value=[]), \
         patch.object(agent, "_fetch_cart", return_value=None), \
         patch.object(chi, "prompt_block", return_value=hotel_text), patch.object(chi, "answer", return_value=rooms):
        out = agent.run_agent_turn(db, ORG, {"id": "s1", "phone_number": "234803", "session_data": {}, "conversation_history": []}, None, "rooms for friday?")
    return out, sent


def test_run_agent_turn_adds_the_hotel_facts_and_swaps_in_the_real_answer():
    reply = {"action": "respond", "message": "Let me check!", "data": {"check_rooms": {"check_in": "2030-01-11", "check_out": "2030-01-13"}}}
    out, sent = _turn(reply, "HOTEL BOOKINGS: facts", "Standard: ₦20,000 in total")
    assert "HOTEL BOOKINGS: facts" in sent["system"] and out["action"] == "respond" and out["message"] == "Standard: ₦20,000 in total"


def test_run_agent_turn_keeps_the_models_words_when_there_is_no_real_answer_or_no_hotel():
    reply = {"action": "respond", "message": "Hello!", "data": {}}
    out, sent = _turn(reply)
    assert out["message"] == "Hello!" and "HOTEL" not in sent["system"]
    reply2 = {"action": "respond", "message": "Let me check!", "data": {"check_rooms": {"check_in": "x"}}}
    assert _turn(reply2, "", None)[0]["message"] == "Let me check!"
