"""DELIVERY-3: the delivery report (on time / late, failed tries, by driver, costs, money to collect) and the 7pm email part."""
from __future__ import annotations

from datetime import timedelta

import pytest

from tests.unit.test_invoices_1 import ORG, USER, _plan_allows  # noqa: F401
from tests.unit.test_stock_2 import OWNER, _client, _no_side_effects  # noqa: F401
from tests.unit.test_delivery_2 import DRIVER, _db, _trip
from app.services import delivery_service as dl
from app.services import report_email_service as rep


def _today():
    return dl._today()


def test_report_counts_on_time_failed_cost_and_driver():
    db, _ = _db()
    d1, t1 = _trip(db)                                     # delivered today, booked today: on time
    dl.update(db, OWNER, t1["id"], {"delivery_fee": "5000"})
    dl.mark_delivered(db, DRIVER, t1["id"], "Mrs Kure")
    _, t2 = _trip(db, driver=False)                        # couldn't deliver once
    dl.mark_failed(db, OWNER, t2["id"], "Customer not home")
    r = dl.report(db, ORG, _today() - timedelta(days=6), _today())
    t = r["totals"]
    assert t["trips"] == 2 and t["delivered"] == 1 and t["on_time"] == 1 and t["late"] == 0
    assert t["tries_failed"] == 1 and t["not_yet"] == 1
    assert t["fees"] == 5000 and t["sales"] == float(d1["total"]) and t["fee_share"] is not None
    names = {g["name"]: g for g in r["drivers"]}
    assert names["Dayo Rider"]["delivered"] == 1 and names["No driver"]["tries_failed"] == 1
    csv = dl.report_csv(r)
    assert "Dayo Rider" in csv and "Couldn't deliver" in csv


def test_report_dates_and_late():
    db, _ = _db()
    _, t = _trip(db)
    db.tables["deliveries"][0]["scheduled_date"] = (_today() - timedelta(days=2)).isoformat()   # booked 2 days ago
    dl.mark_delivered(db, OWNER, t["id"])
    r = dl.report(db, ORG, _today(), _today())
    assert r["totals"]["late"] == 1 and r["totals"]["on_time"] == 0
    assert dl.report(db, ORG, _today() - timedelta(days=30), _today() - timedelta(days=1))["totals"]["trips"] == 0
    with pytest.raises(dl.StockError):
        dl.report(db, ORG, _today(), _today() - timedelta(days=1))


def test_report_money_to_collect():
    db, _ = _db(pod=True)
    d, t = _trip(db, paid=False)
    dl.mark_delivered(db, OWNER, t["id"])
    r = dl.report(db, ORG, _today(), _today())
    assert r["totals"]["to_collect_count"] == 1 and r["totals"]["to_collect"] == float(d["total"])
    assert r["collect"][0]["days"] == 0


def test_report_route_and_csv():
    db, _ = _db()
    _, t = _trip(db)
    dl.mark_delivered(db, OWNER, t["id"])
    c = _client(db, OWNER)
    res = c.get("/api/v1/inventory/trips/report")
    assert res.status_code == 200 and res.json()["data"]["totals"]["delivered"] == 1
    res = c.get("/api/v1/inventory/trips/report?format=csv")
    assert res.status_code == 200 and "attachment" in res.headers["content-disposition"]


def test_day_lines_and_email_section():
    db, _ = _db()
    assert dl.day_lines(db, ORG, _today()) is None          # no deliveries at all: nothing in the email
    _, t = _trip(db)
    dl.mark_delivered(db, OWNER, t["id"])
    _trip(db)
    lines = dl.day_lines(db, ORG, _today())
    assert lines["delivered"] == 1 and lines["booked_open"] == 1
    body, text = rep._night_html("Royal Rest", _today(), [], {"count": 0}, None, lines)
    assert "Deliveries" in body and "Delivered today: 1 (1 on time, 0 late)" in text
