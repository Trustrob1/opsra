"""HISTORY-FIND-2: the stock sheet over several days, and one item's history with dates, a place and a balance on every line."""
from datetime import date, datetime, timedelta, timezone

from app.services import hospitality_stock_report_service as report
from app.services import inventory_service as stock
from app.services import stock_sheet_service as sh
from tests.unit.test_rep_move_1 import (biz, boss, ORG, BOSS, DESK1, DESK2, MAIN, P1)  # noqa: F401
from tests.unit.test_stock_sheet_1 import _prepare, _stamp, row

TODAY = lambda: datetime.now(sh.WAT).date()


def _days_ago(db, ids, n):
    for m in db.rows("stock_moves"):
        if m["id"] in ids:
            m["created_at"] = (datetime.now(timezone.utc) - timedelta(days=n)).isoformat()


def _history(db):
    """12 units to start with (yesterday's fixture), then 4 damaged two days ago... and 5 received today."""
    _prepare(db)
    stock.apply(db, ORG, BOSS, P1, "", DESK1, "receive", on_hand=5, refresh=False)
    _stamp(db)


def test_the_sheet_covers_several_days(biz):
    db, _ = biz
    _history(db)
    one = row(sh.sheet(db, boss, "p1", TODAY().isoformat(), DESK1, True))
    data = sh.sheet(db, boss, "p1", TODAY().isoformat(), DESK1, True, (TODAY() - timedelta(days=3)).isoformat())
    many = row(data)
    assert data["from"] == (TODAY() - timedelta(days=3)).isoformat() and data["date"] == TODAY().isoformat()
    assert many["current"] == one["current"] and many["received"] >= one["received"]
    assert many["opening"] + sum(many[c] for c in sh.COLUMNS) == many["current"]
    back = sh.sheet(db, boss, "p1", (TODAY() - timedelta(days=3)).isoformat(), DESK1, True, TODAY().isoformat())     # given backwards
    assert back["from"] == data["from"] and back["date"] == data["date"]
    assert b"PK" == sh.workbook(data)[:2]


def test_item_history_counts_every_place_and_each_line_has_its_balance(biz):
    db, _ = biz
    _history(db)
    levels = [x for x in db.rows("stock_levels") if any(i["id"] == x["item_id"] and i["product_id"] == P1 for i in db.rows("stock_items"))]
    everywhere = sum(x["on_hand"] for x in levels)
    got = report.trail(db, ORG, "p1", P1)
    assert got["now"] == everywhere
    assert got["opening"] + sum(m["change"] for m in got["moves"]) == got["closing"] == everywhere
    assert got["moves"][0]["after"] == everywhere
    desk = report.trail(db, ORG, "p1", P1, location_id=DESK1)
    assert desk["now"] == sum(x["on_hand"] for x in levels if x["location_id"] == DESK1)
    assert {m["place"] for m in desk["moves"]} == {next(x["name"] for x in db.rows("stock_locations") if x["id"] == DESK1)}


def test_item_history_for_past_dates_ignores_what_came_later(biz):
    db, _ = biz
    _history(db)
    yesterday = TODAY() - timedelta(days=1)
    got = report.trail(db, ORG, "p1", P1, date_from=yesterday, date_to=yesterday, location_id=DESK1)
    now = report.trail(db, ORG, "p1", P1, location_id=DESK1)
    assert got["closing"] == now["now"] - 5 and got["now"] == now["now"]
    assert all(m["change"] != 5 for m in got["moves"])
    assert got["date_from"] == got["date_to"] == yesterday.isoformat()
