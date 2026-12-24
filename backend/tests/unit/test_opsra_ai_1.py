"""OPSRA-AI-1: today's figures and the staff book check."""
import pytest

from app.services import opsra_ai_service as ai
from tests.unit.test_ask_hotel_1 import DESK, OWNER, hotel  # noqa: F401  (fixtures are reused)
from tests.unit.test_hosp_2a import ORG, USER, d, env  # noqa: F401


def test_today_reads_every_figure(hotel):
    db, *_ = hotel
    out = ai.today_summary(db, OWNER)
    assert out["money"]["cash"] == 500_000 and out["money"]["total"] == 500_000 and out["money"]["yesterday"] == 0
    for key in ("sales", "rooms", "unpaid", "stock"):
        assert out[key] is not None, key


def test_staff_payments_and_a_saved_check(hotel):
    db, *_ = hotel
    got = ai.staff_sales(db, OWNER)
    person = got["staff"][0]
    assert person["name"] == "Ada Owner" and person["recorded"]["cash"] == 500_000 and person["payments"][0]["id"] == "r1"
    saved = ai.save_check(db, OWNER, {"staff_id": USER, "book": {"cash": "4,000", "transfer": ""}, "ticked": ["r1", "nope"]})
    assert saved["difference_kobo"] == -100_000
    row = db.t["staff_book_checks"][0]
    assert row["ticked"] == ["r1"] and row["book"]["transfer"] is None and row["org_id"] == ORG


@pytest.mark.parametrize("book", [{}, {"cash": "abc"}, {"cash": "-1"}, {"cash": "NaN"}])
def test_bad_book_figures_are_refused(hotel, book):
    db, *_ = hotel
    with pytest.raises(ai.CheckError):
        ai.save_check(db, OWNER, {"staff_id": USER, "book": book})


def test_another_branch_and_a_future_day_are_refused(hotel):
    db, one, two = hotel
    limited = {**OWNER, "id": "limited", "roles": {"template": "ops_manager", "permissions": {}}}
    with pytest.raises(ai.CheckError):
        ai.today_summary(db, limited, str(one["id"]))
    assert ai.staff_sales(db, limited)["staff"] == []
    with pytest.raises(ai.CheckError):
        ai.staff_sales(db, OWNER, d(1))


def test_the_lookups_work_with_the_installed_anthropic_library(hotel):
    """A stand-in client hid that the pinned library rejects `tools` on messages.create: use the real one here."""
    import asyncio
    import json

    import anthropic
    import httpx

    from app.services import ask_hotel_service as ask

    db, *_ = hotel
    seen = []

    def reply(request):
        seen.append((dict(request.headers), json.loads(request.content)))
        if len(seen) == 1:
            content, stop = [{"type": "tool_use", "id": "t1", "name": "takings", "input": {}}], "tool_use"
        else:
            content, stop = [{"type": "text", "text": "You made N5,000."}], "end_turn"
        return httpx.Response(200, json={"id": "m", "type": "message", "role": "assistant", "model": "x", "content": content,
                                         "stop_reason": stop, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}})

    async def go():
        async with anthropic.AsyncAnthropic(api_key="test", http_client=httpx.AsyncClient(transport=httpx.MockTransport(reply))) as client:
            return await ask.answer(db, OWNER, client, "x", 100, "system", [{"role": "user", "content": "money?"}], lambda i, o: None)

    assert asyncio.run(go()) == "You made N5,000."
    headers, body = seen[1]
    assert "anthropic-beta" not in headers and body["tools"]
    result = body["messages"][-1]["content"][0]
    assert result["type"] == "tool_result" and "5,000" in result["content"]


def test_the_streaming_reply_keeps_its_database_client_open(monkeypatch):
    import asyncio

    from app.database import _active_clients
    from app.routers import assistant as router

    db, closed = object(), []
    monkeypatch.setattr(router, "store_message", lambda *a: None)
    monkeypatch.setattr(router, "build_chat_payload", lambda *a: ("s", [{"role": "user", "content": "q"}]))
    monkeypatch.setattr(router, "close_client_sessions", closed.append)
    monkeypatch.setattr(router.ask_hotel, "applies", lambda *a: True)

    async def answer(*a, **k):
        return "ok"
    monkeypatch.setattr(router.ask_hotel, "answer", answer)

    async def go():
        tracked = [db]
        _active_clients.set(tracked)
        response = await router.post_message(router.MessageRequest(message="q"), org=OWNER, db=db)
        assert tracked == [] and closed == []          # the middleware can no longer close it early
        return [chunk async for chunk in response.body_iterator]

    chunks = asyncio.run(go())
    assert "ok" in chunks[0] and closed == [db]
