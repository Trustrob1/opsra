"""STOCK-SHEET-1: the daily stock sheet - opening, movements, current, sales value, and who may see which place."""
from datetime import datetime, timedelta, timezone

from app.services import inventory_service as stock
from app.services import stock_sheet_service as sh
from app.services import hospitality_service as hosp
from tests.unit.test_rep_move_1 import (biz, boss, faith, sam, send, count, refused, ORG, BOSS, DESK1, DESK2, MAIN, P1, P2)  # noqa: F401

NOW = lambda: datetime.now(timezone.utc)


def _prepare(db):
    for p in db.rows("products"):
        p["custom_fields"]["internal_supply"] = True
    for i, m in enumerate(db.rows("stock_moves")):        # everything the fixture did happened yesterday
        m.update(id=m.get("id") or f"old{i}", created_at=(NOW() - timedelta(days=1)).isoformat())


def _stamp(db):
    n = 0
    for m in db.rows("stock_moves"):
        n += 1
        m.setdefault("id", f"m{n}")
        if m["created_at"].startswith("2026-11-25"):   # the fake database's fixed stamp
            m["created_at"] = (NOW() - timedelta(seconds=100 - n)).isoformat()


def row(data, pid=P1):
    return next(r for r in data["rows"] if r["product_id"] == pid)


def test_opening_movements_current_and_who_did_them(biz):
    db, _ = biz
    _prepare(db)
    stock.apply(db, ORG, BOSS, P1, "", DESK1, "receive", on_hand=3, refresh=False)
    stock.apply(db, ORG, BOSS, P1, "", DESK1, "adjust", on_hand=-2, reason="Damaged: broken", refresh=False)
    _stamp(db)
    r = row(sh.sheet(db, boss, "p1", None, DESK1, True))
    assert (r["opening"], r["received"], r["damaged"], r["current"]) == (11, 3, -2, 12)
    assert r["adds_up"] and [m["column"] for m in r["moves"]] == ["received", "damaged"]
    assert r["moves"][-1]["before"] == 14 and r["moves"][-1]["after"] == 12


def test_yesterday_ignores_todays_movements(biz):
    db, _ = biz
    _prepare(db)
    stock.apply(db, ORG, BOSS, P1, "", DESK1, "receive", on_hand=5, refresh=False)
    _stamp(db)
    yesterday = (datetime.now(sh.WAT) - timedelta(days=1)).date().isoformat()
    r = row(sh.sheet(db, boss, "p1", yesterday, DESK1, True))
    assert r["current"] == 11


def test_a_sale_has_a_value_and_a_complimentary_one_is_free(biz):
    db, _ = biz
    _prepare(db)
    order = {"id": "o1", "org_id": ORG, "property_id": "p1", "number": 104}
    line = lambda i, qty, comp: {"id": i, "org_id": ORG, "order_id": "o1", "menu_item_id": "mi1", "quantity": qty, "price_kobo": 180000,
                                 "discount_kobo": 0, "comp": comp, "status": "served"}
    db.table("pos_orders").insert(order).execute()
    db.table("pos_order_lines").insert([line("l1", 2, False), line("l2", 1, True)]).execute()
    db.table("recipe_lines").insert({"id": "r1", "org_id": ORG, "menu_item_id": "mi1", "product_id": P1, "quantity": 1}).execute()
    stock.apply(db, ORG, BOSS, P1, "", DESK1, "adjust", on_hand=-3, reason="Other: Restaurant order #104", refresh=False)
    _stamp(db)
    data = sh.sheet(db, boss, "p1", None, DESK1, True)
    r = row(data)
    assert (r["sold"], r["free"], r["sold_value"], r["current"]) == (-2, -1, 3600.0, 8)
    assert data["sold_value"] == 3600.0


def test_a_move_between_desks_shows_on_both(biz):
    db, _ = biz
    _prepare(db)
    send(db, qty=6)
    count(db, 6)
    _stamp(db)
    everywhere = sh.sheet(db, boss, "p1", None, "all", True)
    assert row(everywhere)["received"] == 6 and row(everywhere)["moved_out"] == -6
    assert row(sh.sheet(db, boss, "p1", None, DESK1, True))["moved_out"] == -6
    assert row(sh.sheet(db, boss, "p1", None, DESK2, True))["received"] == 6


def test_a_rep_sees_only_their_own_place(biz):
    db, _ = biz
    _prepare(db)
    data = sh.sheet(db, faith, "p1")
    assert data["location_id"] == DESK1 and [p["id"] for p in data["places"]] == [DESK1]
    assert "own stock place" in refused(sh.sheet, db, faith, "p1", None, DESK2)
    assert "own stock place" in refused(sh.sheet, db, faith, "p1", None, MAIN)
    assert "own stock place" in refused(sh.sheet, db, faith, "p1", None, "all")


def test_the_storekeeper_sees_the_main_store_and_the_excel_file_is_made(biz):
    db, _ = biz
    _prepare(db)
    data = sh.sheet(db, sam, "p1", None, MAIN, True)
    assert row(data)["current"] == 12
    assert sh.workbook(data)[:2] == b"PK"


def test_a_date_in_the_future_is_refused(biz):
    db, _ = biz
    tomorrow = (datetime.now(sh.WAT) + timedelta(days=1)).date().isoformat()
    assert "up to today" in refused(sh.sheet, db, boss, "p1", tomorrow, DESK1, True)
