"""REDIS-RO-FIX: a Redis 'writes temporarily rejected' answer must count as a lost connection, not kill the Celery worker."""
from kombu import Connection
from redis.exceptions import ReadOnlyError

from app.workers import celery_app as mod


def test_readonly_error_is_a_recoverable_connection_error():
    assert mod._treat_redis_readonly_as_connection_error() is True
    conn = Connection("redis://localhost:6379/0")
    assert ReadOnlyError in conn.connection_errors


def test_patch_is_safe_to_apply_twice():
    mod._treat_redis_readonly_as_connection_error()
    mod._treat_redis_readonly_as_connection_error()
    conn = Connection("redis://localhost:6379/0")
    assert tuple(conn.connection_errors).count(ReadOnlyError) == 1
