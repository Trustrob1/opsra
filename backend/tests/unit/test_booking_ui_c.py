"""BOOKING-UI-C - the public booking link tells the page the deposit's refund rule, so it can say "No refunds"."""
from unittest.mock import MagicMock, patch

from app.routers import booking as rt


def _call(service):
    db = MagicMock()
    q = db.table.return_value
    for m in ("select", "eq", "limit"):
        getattr(q, m).return_value = q
    q.execute.return_value = MagicMock(data=[{"full_name": "Ada Obi"}])
    cfg = {"label": "consultation", "cancel_cutoff_hours": 12, "calendar_mode": "pool"}
    with patch.object(rt, "_link_context", return_value=({"lead_id": "l1", "org_id": "o1"}, {"id": "o1", "name": "Velora Studio"}, cfg)), \
         patch.object(rt, "_link_service", return_value=service), \
         patch.object(rt, "_current_booking", return_value=None), \
         patch.object(rt.bk, "list_services", return_value=[service]), \
         patch.object(rt, "_limit"):
        out = rt.public_link("tok", MagicMock(), MagicMock(), db)
    return out.data if hasattr(out, "data") else out["data"]


def test_refund_rule_is_sent_with_the_deposit():
    d = _call({"id": "s1", "name": "Strategy", "deposit_amount": 100000, "deposit_method": "paystack", "deposit_refund_rule": "never"})
    assert d["deposit"] == {"amount": 100000, "currency": "NGN", "refund_rule": "never"}


def test_refund_rule_defaults_to_before_cutoff():
    d = _call({"id": "s1", "name": "Strategy", "deposit_amount": 5000})
    assert d["deposit"]["refund_rule"] == "before_cutoff"


def test_no_deposit_stays_none():
    assert _call({"id": "s1", "name": "Strategy", "deposit_amount": 0})["deposit"] is None
