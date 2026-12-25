"""REDIS-SSL-1: the Redis address for redis-py clients.

Celery wants ssl_cert_reqs=CERT_NONE, but redis-py only accepts none / optional / required and refuses the
connection otherwise, which silently switched off every limit that uses Redis (they all fail open).
Use client_url() for redis-py; Celery keeps its own spelling.
"""
import re


def client_url(url: str) -> str:
    return re.sub(r"(ssl_cert_reqs=)CERT_(NONE|OPTIONAL|REQUIRED)", lambda m: m.group(1) + m.group(2).lower(), url or "")
