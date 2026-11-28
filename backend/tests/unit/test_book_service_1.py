"""BOOK-SERVICE-1: a web chat booking button can name the booking service it books (e.g. a 1-hour and a 40-minute consultation),
so each button sends a personal link for its own service. A button without a service still books the first active one."""
from __future__ import annotations

from unittest.mock import patch

from app.services import webchat_flow_service as flow
from app.services import webchat_service as wc
from tests.unit.test_webchat_3 import _cfg, _db, _session, _no_rate_limit  # noqa: F401

BK = "app.services.booking_service."
LONG = "11111111-1111-4111-8111-111111111111"
SHORT = "22222222-2222-4222-8222-222222222222"
MENU = [{"id": "long", "label": "Book 1 hour", "action": "booking", "service_id": LONG, "keywords": []},
        {"id": "short", "label": "Book 40 minutes", "action": "booking", "service_id": SHORT, "keywords": []},
        {"id": "any", "label": "Book a call", "action": "booking", "keywords": []},
        {"id": "human", "label": "Talk to the team", "action": "human", "keywords": []}]


class _Env:
    def __init__(self):
        self.ps = [patch(BK + "get_settings", return_value={"native_enabled": True}),
                   patch(BK + "list_services", return_value=[{"id": LONG}, {"id": SHORT}]),
                   patch(BK + "create_link", side_effect=lambda db, org, lead, sid, user: f"TOK-{sid[:2]}"),
                   patch(BK + "public_base", return_value="https://opsra.com.ng")]

    def __enter__(self):
        self.mocks = [p.start() for p in self.ps]
        return self.mocks[2]

    def __exit__(self, *a):
        for p in self.ps:
            p.stop()


def _setup(contact=True):
    db = _db(menu=MENU)
    return db, _session(db, contact=contact), _cfg(db)


def _tap(db, s, cfg, mid):
    return flow.handle_message(db, s, cfg, kind="menu", menu_id=mid)


def test_sanitise_keeps_a_valid_service_on_a_booking_button_only():
    out = wc.sanitise_config({"menu": [
        {"id": "a", "label": "A", "action": "booking", "service_id": LONG.upper()},
        {"id": "b", "label": "B", "action": "booking", "service_id": "not-a-uuid"},
        {"id": "c", "label": "C", "answer": "x", "service_id": LONG},
        {"id": "d", "label": "D", "action": "human", "service_id": LONG}]})["menu"]
    assert out[0]["service_id"] == LONG
    assert all("service_id" not in m for m in out[1:])


def test_each_button_books_its_own_service():
    db, s, cfg = _setup()
    with _Env() as create:
        r1 = _tap(db, s, cfg, "short")
        r2 = _tap(db, s, cfg, "long")
    assert [c.args[3] for c in create.call_args_list] == [SHORT, LONG]
    assert r1["messages"][-1]["text"].endswith("/b/TOK-22") and r2["messages"][-1]["text"].endswith("/b/TOK-11")


def test_same_button_twice_reuses_its_link():
    db, s, cfg = _setup()
    with _Env() as create:
        _tap(db, s, cfg, "short")
        r = _tap(db, s, cfg, "short")
    assert create.call_count == 1 and r["messages"][-1]["text"].endswith("/b/TOK-22")


def test_button_without_service_books_the_first_active_one():
    db, s, cfg = _setup()
    with _Env() as create:
        _tap(db, s, cfg, "any")
    assert create.call_args.args[3] == LONG


def test_service_no_longer_active_falls_back_to_the_first():
    db, s, cfg = _setup()
    with _Env() as create, patch(BK + "list_services", return_value=[{"id": LONG}]):
        _tap(db, s, cfg, "short")
    assert create.call_args.args[3] == LONG


def test_visitor_without_details_gets_the_link_for_the_button_they_tapped():
    db, s, cfg = _setup(contact=False)
    with _Env():
        r = _tap(db, s, cfg, "short")
    assert r.get("contact_step") == "name" and s["state"].get("pending_service") == SHORT
    s["lead_id"] = "L9"
    with _Env() as create:
        out = flow.handle_contact(db, s, cfg, name="Ada Obi", phone="08031234567", email=None, consent=True)
    assert create.call_args.args[3] == SHORT and out["messages"][-1]["text"].endswith("/b/TOK-22")
    assert s["state"].get("pending_service") is None
