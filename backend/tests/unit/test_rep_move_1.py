"""REP-MOVE-1: a rep moves stock from their own front desk to another sales place; a rep there counts and accepts it.
The real stock_transfer_service runs on the Python copy of stock_apply used by the STOCK-1 tests."""
import pytest

from app.services import hotel_alerts as alerts
from app.services import inventory_service as stock
from app.services import rep_move_service as rm
from app.services import store_request_service as ss
from app.services import hospitality_service as hosp
from tests.unit.test_stock_1 import ORG, StockDB

P1, P2 = "10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002"
MAIN, DESK1, DESK2, KIT, BEER = ("a0000000-0000-4000-8000-00000000000%d" % n for n in range(1, 6))
FAITH, TOLU, BOSS, COOK, SAM = ("b0000000-0000-4000-8000-00000000000%d" % n for n in range(1, 6))


def who(uid, template="staff", **perms):
    return {"id": uid, "org_id": ORG, "roles": {"template": template, "permissions": perms}}


faith, tolu = who(FAITH, front_desk=True), who(TOLU, pos_cashier=True)
boss, cook, sam = who(BOSS, "owner"), who(COOK, kitchen=True), who(SAM, storekeeper=True)


@pytest.fixture
def biz(monkeypatch):
    loc = lambda i, name, prop=None: {"id": i, "org_id": ORG, "name": name, "is_active": True, "kind": "showroom", "property_id": prop}
    setting = lambda p, bar, kit=None: {"id": f"s-{p}", "org_id": ORG, "property_id": p, "bar_stock_location_id": bar,
                                         "kitchen_stock_location_id": kit, "store_stock_location_id": MAIN}
    db = StockDB(
        organisations=[{"id": ORG, "name": "Homes", "vertical": "hospitality"}],
        properties=[{"id": "p1", "org_id": ORG, "name": "Homes", "is_active": True}, {"id": "p2", "org_id": ORG, "name": "Homes2", "is_active": True}],
        hospitality_settings=[setting("p1", DESK1, KIT), setting("p2", DESK2)],
        stock_locations=[{**loc(MAIN, "Main store"), "is_default": True}, loc(DESK1, "Front desk - Homes", "p1"), loc(DESK2, "Front desk - Homes2", "p2"), loc(KIT, "Kitchen", "p1")],
        users=[{**u, "full_name": n, "is_active": True} for u, n in ((faith, "Faith"), (tolu, "Tolu"), (boss, "Boss"), (cook, "Cook"), (sam, "Sam"))],
        products=[{"id": P1, "org_id": ORG, "title": "Trophy", "is_active": True, "variants": [], "custom_fields": {"item_kind": "drink", "unit": "pcs"}},
                  {"id": P2, "org_id": ORG, "title": "Malt", "is_active": True, "variants": [], "custom_fields": {"item_kind": "drink", "unit": "pcs"}}],
        hotel_sections=[], user_properties=[{"org_id": ORG, "user_id": FAITH, "property_id": "p1"}, {"org_id": ORG, "user_id": TOLU, "property_id": "p2"}],
        audit_logs=[], stock_transfers=[], stock_transfer_lines=[], stock_items=[], stock_levels=[], stock_moves=[])
    stock.save_settings(db, ORG, BOSS, {"enabled": True})
    for pid, place, n in ((P1, DESK1, 11), (P2, DESK1, 4), (P1, MAIN, 12)):
        stock.apply(db, ORG, BOSS, pid, "", place, "receive", on_hand=n, refresh=False)
    told = []
    monkeypatch.setattr(alerts, "tell", lambda db_, org, jobs, title, body, *a, **kw: told.append((title, body, kw)) or 1)
    monkeypatch.setattr(stock, "refresh_product", lambda *a: None)
    return db, told


def have(db, pid, place):
    item = next((i for i in db.rows("stock_items") if i["product_id"] == pid), None)
    lv = next((x for x in db.rows("stock_levels") if item and x["item_id"] == item["id"] and x["location_id"] == place), None)
    return (lv["on_hand"], lv["in_transit_in"]) if lv else (0, 0)


def send(db, qty=6, user=faith, prop="p1", src=DESK1, dst=DESK2, pid=P1):
    return rm.send(db, user, prop, {"from_location_id": src, "to_location_id": dst, "lines": [{"product_id": pid, "variant": "", "quantity": qty}]})


def count(db, qty, user=tolu, prop="p2", reason=None):
    card = rm.waiting(db, user, prop)["incoming"][0]
    return rm.accept(db, user, prop, card["transfer_id"], [{"line_id": card["lines"][0]["line_id"], "quantity": qty, "reason": reason}])


def refused(fn, *a, **kw):
    with pytest.raises(hosp.HospError) as e:
        fn(*a, **kw)
    return e.value.message


def test_a_rep_sends_from_their_own_desk_only_and_never_the_main_store(biz):
    db, _ = biz
    o = rm.options(db, faith, "p1")
    assert [x["name"] for x in o["from"]] == ["Front desk - Homes"]
    assert [x["name"] for x in o["to"]] == ["Front desk - Homes", "Front desk - Homes2", "Kitchen"]        # no Main store
    assert [(i["label"], i["available"]) for i in o["from"][0]["items"]] == [("Malt", 4), ("Trophy", 11)]
    assert "your own place" in refused(send, db, src=MAIN)
    assert "your own place" in refused(send, db, src=DESK2)
    refused(send, db, dst=MAIN)
    refused(send, db, dst=DESK1)
    assert "only 11" in refused(send, db, qty=12)
    assert rm.options(db, sam, "p1")["from"] == []
    assert have(db, P1, DESK1) == (11, 0) and have(db, P1, MAIN) == (12, 0)


def test_send_then_a_rep_there_accepts(biz):
    db, told = biz
    send(db)
    assert have(db, P1, DESK1) == (5, 0) and have(db, P1, DESK2) == (0, 6)
    assert told[0][2]["only"] == [TOLU]                                     # the other branch's reps, not this one's
    assert rm.waiting(db, faith, "p1")["incoming"] == []
    assert rm.waiting(db, faith, "p1")["sent"][0]["lines"][0]["quantity"] == 6
    card = rm.waiting(db, tolu, "p2")["incoming"][0]
    assert card["sent_by"] == "Faith" and card["from_name"] == "Front desk - Homes"
    assert count(db, 6)["short"] == 0
    assert have(db, P1, DESK2) == (6, 0) and have(db, P1, DESK1) == (5, 0)
    assert rm.waiting(db, tolu, "p2") == {"incoming": [], "sent": []}
    kinds = [(m["kind"], m["location_id"], m["created_by"]) for m in db.rows("stock_moves")[-3:]]
    assert kinds == [("transfer_out", DESK1, FAITH), ("transfer_out", DESK2, FAITH), ("transfer_in", DESK2, TOLU)]
    row = ss.movement(db, ORG, "p1", 90, None)["items"][0]
    assert (row["status"], row["sent_by"], row["counted_by"], row["to"]) == ("received", "Faith", "Tolu", "Front desk - Homes2")


def test_who_may_accept(biz):
    db, _ = biz
    moved = send(db)
    line = rm.waiting(db, tolu, "p2")["incoming"][0]["lines"][0]["line_id"]
    body = [{"line_id": line, "quantity": 6}]
    assert "You sent this" not in refused(rm.accept, db, faith, "p1", moved["transfer_id"], body)     # wrong place
    assert "You sent this" in refused(rm.accept, db, boss, "p2", send(db, 1, user=boss)["transfer_id"], body)
    refused(rm.accept, db, sam, "p2", moved["transfer_id"], body)
    refused(rm.accept, db, tolu, "p2", "t-unknown", body)
    refused(rm.accept, db, tolu, "p2", moved["transfer_id"], [])


def test_short_count_needs_a_reason_and_tells_the_manager(biz):
    db, told = biz
    send(db)
    assert "Say why" in refused(count, db, 5)
    assert have(db, P1, DESK2) == (0, 6)
    assert count(db, 5, reason="one broke")["short"] == 1
    assert have(db, P1, DESK2) == (5, 1)
    assert told[-1][0] == "Stock short on arrival" and told[-1][2]["with_manager"]
    assert "one broke" in db.rows("stock_moves")[-1]["reason"]
    assert "one broke" in db.rows("stock_transfers")[0]["note"]
    row = ss.movement(db, ORG, "p2", 90, None)["items"][0]
    assert (row["status"], row["received_label"], row["reason"], row["counted_by"]) == ("short", "5 pcs", "one broke", "Tolu")
    assert rm.waiting(db, tolu, "p2")["incoming"] == []
    sent = rm.waiting(db, faith, "p1")["sent"]
    assert sent[0]["short"] and sent[0]["lines"][0]["quantity"] == 1
    assert "already been counted" in refused(rm.take_back, db, faith, "p1", sent[0]["transfer_id"])


def test_nothing_arrived(biz):
    db, _ = biz
    send(db)
    count(db, 0, reason="not delivered")
    assert have(db, P1, DESK2) == (0, 6) and ss.movement(db, ORG, "p2", 90, None)["items"][0]["status"] == "short"
    assert rm.waiting(db, tolu, "p2")["incoming"] == []


def test_take_back_before_it_is_accepted(biz):
    db, _ = biz
    moved = send(db)
    refused(rm.take_back, db, tolu, "p2", moved["transfer_id"])
    rm.take_back(db, faith, "p1", moved["transfer_id"])
    assert have(db, P1, DESK1) == (11, 0) and have(db, P1, DESK2) == (0, 0)
    assert ss.movement(db, ORG, "p1", 90, None)["items"][0]["status"] == "returned"
    assert "already" in refused(rm.take_back, db, faith, "p1", moved["transfer_id"])


def test_the_kitchen_accepts_what_is_sent_to_it_and_nobody_else(biz):
    db, _ = biz
    send(db, 2, dst=KIT, pid=P2)
    assert rm.waiting(db, cook, "p1")["incoming"][0]["to_name"] == "Kitchen"
    from app.services import stock_transfer_service as transfers


def by_hand(db, to=DESK1, qty=1):
    from app.services import stock_transfer_service as transfers
    return transfers.send(db, ORG, BOSS, {"from_location_id": MAIN, "to_location_id": to, "lines": [{"product_id": P1, "quantity": qty}]})


def test_a_move_sent_by_hand_is_counted_and_accepted_at_the_desk(biz):
    db, _ = biz
    moved = by_hand(db)
    w = rm.waiting(db, faith, "p1")
    assert w["incoming"][0]["from_name"] == "Main store" and w["sent"] == []
    assert rm.waiting(db, boss, "p1")["incoming"] == []                     # not by the one who sent it
    refused(rm.take_back, db, faith, "p1", moved["id"])
    count(db, 1, user=faith, prop="p1")
    assert have(db, P1, DESK1) == (12, 0) and have(db, P1, MAIN) == (11, 0)
    assert rm.waiting(db, faith, "p1")["incoming"] == []


def test_stock_given_for_a_request_is_left_to_its_own_screen(biz):
    db, _ = biz
    moved = by_hand(db)
    db.table("store_request_lines").insert({"org_id": ORG, "transfer_id": moved["id"]}).execute()
    assert rm.waiting(db, faith, "p1")["incoming"] == []
    refused(rm.accept, db, faith, "p1", moved["id"], [])
    assert have(db, P1, DESK1) == (11, 1)


def test_routes_allow_reps_and_refuse_others(biz):
    from app.routers import hospitality_store as r
    db, _ = biz
    assert r.rep_move_options(property_id="p1", db=db, org=faith).success
    assert r.rep_moves_waiting(property_id="p1", db=db, org=cook).success
    assert r.rep_move_options(property_id="p1", db=db, org=cook).status_code == 403
    assert r.rep_moves_waiting(property_id="p1", db=db, org=sam).status_code == 403
