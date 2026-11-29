"""BOOKING-SVC-SWITCH - a booking link lets the visitor pick between the business's active services
(e.g. Velora's 1-hour and 40-minute consultations), and the chosen one drives times, price and the booking."""
from unittest.mock import MagicMock, patch

from app.routers import booking as rt

HOUR = {"id": "s-60", "name": "Strategy consultation (1 hour)", "duration_minutes": 60, "medium": "virtual",
        "deposit_amount": 100000, "deposit_method": "paystack", "deposit_refund_rule": "never"}
FORTY = {"id": "s-40", "name": "Focused consultation (40 minutes)", "duration_minutes": 40, "medium": "virtual",
         "deposit_amount": 50000, "deposit_method": "paystack", "deposit_refund_rule": "never"}
LINK = {"id": "k1", "org_id": "o1", "lead_id": "l1", "service_id": "s-60"}


def test_service_priority():
    svcs = [HOUR, FORTY]
    assert rt._link_service(None, LINK, services=svcs)["id"] == "s-60"                       # the link's own
    assert rt._link_service(None, LINK, choice="s-40", services=svcs)["id"] == "s-40"         # visitor's choice
    assert rt._link_service(None, LINK, choice="not-ours", services=svcs)["id"] == "s-60"     # unknown id ignored
    assert rt._link_service(None, LINK, choice="s-60", current={"service_id": "s-40"}, services=svcs)["id"] == "s-40"  # booking keeps its service
    assert rt._link_service(None, {**LINK, "service_id": None}, services=svcs)["id"] == "s-60"  # first active


def _db():
    db = MagicMock()
    q = db.table.return_value
    for m in ("select", "eq", "limit"):
        getattr(q, m).return_value = q
    q.execute.return_value = MagicMock(data=[{"full_name": "Ayomide Bello"}])
    return db


def _ctx():
    return patch.object(rt, "_link_context", return_value=(LINK, {"id": "o1", "name": "Velora Studio"},
                        {"label": "consultation", "cancel_cutoff_hours": 24, "calendar_mode": "single", "native_enabled": True}))


def _link(services, current=None):
    with _ctx(), patch.object(rt.bk, "list_services", return_value=services), \
         patch.object(rt, "_current_booking", return_value=current), patch.object(rt, "_limit"):
        return rt.public_link("tok", MagicMock(), MagicMock(), _db()).data


def test_link_lists_both_services_with_their_prices():
    d = _link([HOUR, FORTY])
    assert d["service"]["id"] == "s-60"
    assert [(s["id"], s["deposit"]["amount"]) for s in d["services"]] == [("s-60", 100000), ("s-40", 50000)]
    assert d["services"][1]["duration_minutes"] == 40


def test_single_service_sends_no_switch():
    assert _link([HOUR])["services"] == []


def test_existing_booking_shows_its_own_service():
    d = _link([HOUR, FORTY], current={"id": "d1", "status": "pending_assignment", "service_id": "s-40"})
    assert d["service"]["id"] == "s-40"
    assert d["deposit"]["amount"] == 50000


def test_slots_use_the_chosen_service():
    with _ctx(), patch.object(rt.bk, "list_services", return_value=[HOUR, FORTY]), \
         patch.object(rt, "_current_booking", return_value=None), patch.object(rt, "_limit"), \
         patch.object(rt.bk, "get_open_slots", return_value=[]) as slots, \
         patch.object(rt, "_slots_payload", return_value={}):
        rt.public_slots("tok", MagicMock(), MagicMock(), _db(), from_=None, to=None, staff_id=None, service_id="s-40")
    assert slots.call_args[0][2]["id"] == "s-40"


def test_book_uses_the_chosen_service():
    body = rt.BookBody(start="2026-12-02T10:00:00Z", service_id="s-40")
    with _ctx(), patch.object(rt.bk, "list_services", return_value=[HOUR, FORTY]), \
         patch.object(rt, "_current_booking", return_value=None), patch.object(rt, "_limit"), \
         patch.object(rt.bk, "book_slot", return_value={"id": "d9", "status": "pending_assignment", "service_id": "s-40"}) as book, \
         patch.object(rt.bk, "link_attach_booking"), patch.object(rt.bk, "public_base", return_value="https://opsra.com.ng"):
        rt.public_book("tok", body, MagicMock(), MagicMock(), _db())
    assert book.call_args[0][3]["id"] == "s-40"
