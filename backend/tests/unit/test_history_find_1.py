"""HISTORY-FIND-1: Order history shows receipt numbers, finds sales by receipt or item, and takes a date range."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import hospitality_service as hosp
from app.services import order_pages_service as pages
from tests.unit.test_hosp_2a import ORG, env, fixed_today  # noqa: F401
from tests.unit.test_pos_2 import seed


def line(db, order_id, name, qty=1, price=1000, status="served", **extra):
    db.t.setdefault("pos_order_lines", []).append({"id": f"{order_id}-{name}", "org_id": ORG, "order_id": order_id, "name": name, "quantity": qty, "price_kobo": price, "status": status, **extra})


def scene(db, prop):
    seed(db, prop, 1, status="paid", total=1200000, start=9, lines=(), receipt_id="rc-1")
    seed(db, prop, 1, status="paid", total=200000, start=10, lines=(), receipt_id="rc-2")
    line(db, "paid-9", "ACTION BITTER", 1, 200000)
    line(db, "paid-9", "4TH STREET WHITE WINE", 1, 1000000)
    line(db, "paid-10", "ORIGIN BITTERS", 2, 100000)
    db.t.setdefault("receipts", []).extend([{"id": "rc-1", "org_id": ORG, "number": "RCT-0011"}, {"id": "rc-2", "org_id": ORG, "number": "RCT-0012"}])


def test_receipt_number_is_listed_and_searchable(env):
    db, prop, *_ = env
    scene(db, prop)
    got = pages.history_page(db, ORG, prop["id"])
    assert {i["number"]: i["receipt_number"] for i in got["items"]} == {9: "RCT-0011", 10: "RCT-0012"}
    assert got["sold"] == []
    assert [i["number"] for i in pages.history_page(db, ORG, prop["id"], q="rct-0011")["items"]] == [9]
    assert [i["number"] for i in pages.history_page(db, ORG, prop["id"], q="0012")["items"]] == [10]


def test_search_by_item_counts_what_was_sold_and_puts_it_first(env):
    db, prop, *_ = env
    scene(db, prop)
    got = pages.history_page(db, ORG, prop["id"], q="4th street")
    assert got["total"] == 1 and got["items"][0]["items"][0] == "1 × 4TH STREET WHITE WINE"
    assert got["sold"] == [{"name": "4TH STREET WHITE WINE", "quantity": 1, "amount_kobo": 1000000}]
    bitters = pages.history_page(db, ORG, prop["id"], q="bitter")
    assert bitters["total"] == 2 and [x["name"] for x in bitters["sold"]] == ["ORIGIN BITTERS", "ACTION BITTER"]
    line(db, "paid-10", "GONE", status="void")
    assert pages.history_page(db, ORG, prop["id"], q="gone")["total"] == 0


def test_date_range_uses_lagos_days_both_included(env):
    db, prop, *_ = env
    for n, when in ((1, "2026-12-24T23:30:00+00:00"), (2, "2026-12-25T12:00:00+00:00"), (3, "2026-12-25T23:30:00+00:00")):
        seed(db, prop, 1, status="paid", total=100, start=n, lines=())
        db.t["pos_orders"][-1]["opened_at"] = when
    day = lambda a, b: sorted(i["number"] for i in pages.history_page(db, ORG, prop["id"], date_from=a, date_to=b)["items"])
    assert day("2026-12-25", "2026-12-25") == [1, 2]                # 11.30 pm UTC on the 24th is 12.30 am on the 25th in Lagos
    assert day("2026-12-26", "2026-12-26") == [3]
    assert day("2026-12-26", "2026-12-25") == [1, 2, 3]             # given backwards
    with pytest.raises(hosp.HospError):
        pages.history_page(db, ORG, prop["id"], date_from="yesterday")
