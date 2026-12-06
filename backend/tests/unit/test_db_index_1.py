"""DB-INDEX-1: a successful JWT check is remembered briefly; failures never are."""
import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from app import dependencies as dep


def _creds(t):
    return SimpleNamespace(credentials=t)


def _db(user=None, boom=False):
    db = MagicMock()
    if boom:
        db.auth.get_user = MagicMock(side_effect=Exception("bad"))
    else:
        db.auth.get_user = MagicMock(return_value=SimpleNamespace(user=user))
    return db


def test_second_call_with_same_token_skips_supabase_auth():
    u = SimpleNamespace(id="u1")
    db = _db(u)
    a = asyncio.run(dep.get_current_user(_creds("tok-a"), db))
    b = asyncio.run(dep.get_current_user(_creds("tok-a"), db))
    assert a is u and b is u
    assert db.auth.get_user.call_count == 1


def test_different_tokens_are_checked_separately():
    db = _db(SimpleNamespace(id="u1"))
    asyncio.run(dep.get_current_user(_creds("tok-a"), db))
    asyncio.run(dep.get_current_user(_creds("tok-b"), db))
    assert db.auth.get_user.call_count == 2


def test_failed_check_is_not_cached():
    with pytest.raises(HTTPException):
        asyncio.run(dep.get_current_user(_creds("tok-x"), _db(boom=True)))
    good = _db(SimpleNamespace(id="u2"))
    assert asyncio.run(dep.get_current_user(_creds("tok-x"), good)).id == "u2"


def test_token_itself_is_not_stored_as_cache_key():
    asyncio.run(dep.get_current_user(_creds("secret-token-123"), _db(SimpleNamespace(id="u3"))))
    assert all("secret-token-123" not in k for k in dep._token_cache.keys())
