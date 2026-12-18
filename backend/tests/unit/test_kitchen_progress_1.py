"""KITCHEN-PROGRESS-1: who started an item and when, shown on the live board."""
from app.services import orders_service as orders
from tests.unit.test_hosp_2a import USER
from tests.unit.test_hosp_2a import client, env  # noqa: F401
from tests.unit.test_live_orders import ORG, NOW, at, clean, get, line, lo, order  # noqa: F401


def test_start_records_who_and_when(clean):
    db, prop = clean
    oid = order(db, prop, 1)
    line(db, oid, "Jollof", "sent", sent=10)
    lid = db.t["pos_order_lines"][0]["id"]
    assert orders.set_line_status(db, ORG, USER, lid, "preparing")["status"] == "preparing"
    row = db.t["pos_order_lines"][0]
    assert row["started_by"] == USER and row["started_at"]
    orders.set_line_status(db, ORG, USER, lid, "ready")
    assert db.t["pos_order_lines"][0]["started_by"] == USER          # ready does not overwrite who started it


def test_live_board_carries_started_and_ready_by(clean):
    db, prop = clean
    oid = order(db, prop, 2)
    line(db, oid, "Suya", "preparing", sent=12)
    line(db, oid, "Plantain", "ready", sent=12)
    line(db, oid, "Fish", "sent", sent=12)
    rows = db.t["pos_order_lines"]
    rows[0].update(started_at=at(9), started_by="u-chidi")
    rows[1].update(started_at=at(8), started_by="u-chidi", ready_at=at(4), ready_by="u-bisi")
    db.t.setdefault("users", []).extend([{"id": "u-chidi", "org_id": ORG, "full_name": "Chidi", "email": "c@x.com"},
                                         {"id": "u-bisi", "org_id": ORG, "full_name": "Bisi", "email": "b@x.com"}])
    ln = {l["name"]: l for l in get(db, prop)["orders"][0]["lines"]}
    assert ln["Suya"]["started_by"] == "Chidi" and ln["Suya"]["started_at"] == at(9)
    assert ln["Plantain"]["ready_by"] == "Bisi" and ln["Plantain"]["started_by"] == "Chidi"
    assert ln["Fish"]["started_at"] is None and ln["Fish"]["started_by"] is None


def test_an_item_started_before_this_feature_has_no_name(clean):
    db, prop = clean
    oid = order(db, prop, 3)
    line(db, oid, "Rice", "preparing", sent=5)
    ln = get(db, prop)["orders"][0]["lines"][0]
    assert ln["status"] == "preparing" and ln["started_at"] is None and ln["started_by"] is None
