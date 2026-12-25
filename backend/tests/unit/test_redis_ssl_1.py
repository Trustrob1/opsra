"""REDIS-SSL-1: the limits that use Redis can connect again."""
import re
from pathlib import Path

import pytest
import redis

from app.utils.redis_url import client_url

URL = "rediss://default:pw@example.upstash.io:6379"


@pytest.mark.parametrize("url", [URL + "?ssl_cert_reqs=CERT_NONE", URL + "?db=0&ssl_cert_reqs=CERT_REQUIRED", URL, ""])
def test_the_address_is_one_redis_py_accepts(url):
    out = client_url(url)
    assert "CERT_" not in out
    if out:
        redis.from_url(out).connection_pool.make_connection()      # raised "Invalid SSL Certificate Requirements Flag" before


def test_every_redis_client_in_the_app_goes_through_it():
    root = Path(__file__).resolve().parents[2] / "app"
    for path in root.rglob("*.py"):
        src = path.read_text(encoding="utf-8")
        for found in re.finditer(r"\b(?:_redis|redis|redis_lib)\.from_url\(\s*", src):
            assert src[found.end():].startswith("client_url("), f"{path.name} builds a Redis client without client_url"


def test_the_daily_question_limit_answers_429_not_an_error(monkeypatch):
    import asyncio

    from fastapi import HTTPException

    from app.routers import assistant as router

    def full(*a):
        raise ValueError("aria_daily_limit_reached")
    monkeypatch.setattr(router, "store_message", lambda *a: None)
    monkeypatch.setattr(router, "build_chat_payload", full)
    org = {"id": "u", "org_id": "o", "roles": {"template": "owner"}}
    with pytest.raises(HTTPException) as err:
        asyncio.run(router.post_message(router.MessageRequest(message="q"), org=org, db=object()))
    assert err.value.status_code == 429
