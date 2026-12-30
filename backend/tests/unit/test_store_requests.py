"""STORE-REQ: the kitchen and the bar ask the storekeeper for stock; the storekeeper gives all, part or declines."""
import pytest

from app.services import hospitality_batch_service as hb
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import hotel_alerts as alerts
from app.services import inventory_service as stock
from app.services import store_request_service as ss
from tests.unit.test_hosp_2a import ORG, USER, _payload, client, env  # noqa: F401  (fixtures are reused)
from tests.unit.test_hosp_6a import BAR, BEER, KITCHEN, OIL, RICE, STORE, places, stock_item

MAIN = "a4444444-4444-4444-8444-444444444444"
ASKER, GIVER = "00000000-0000-0000-0000-0000000000d4", "00000000-0000-0000-0000-0000000000e5"


def level(db, pid, loc):
    return next(r for r in db.t["stock_levels"] if r["item_id"] == f"si-{pid}" and r["location_id"] == loc)


def put(db, pid, loc, qty):
    if not any(r["item_id"] == f"si-{pid}" and r["location_id"] == loc for r in db.t["stock_levels"]):
        db.t["stock_levels"].append({"org_id": ORG, "item_id": f"si-{pid}", "location_id": loc, "on_hand": 0, "held": 0, "sold_pending": 0})
    level(db, pid, loc)["on_hand"] = qty


@pytest.fixture
def shop(env, monkeypatch):
    db, prop, *_ = env
    monkeypatch.setattr(hs.stock, "_location", lambda db, org, lid: {"id": str(lid), "name": "Place"})
    places(db, prop)
    hosp.update_settings(db, ORG, prop["id"], {"store_stock_location_id": MAIN})
    stock_item(db, RICE, "Rice", "ingredient", "g", 25000, KITCHEN)
    put(db, RICE, MAIN, 40000)
    stock_item(db, OIL, "Oil", "ingredient", "ml", 0, KITCHEN)
    put(db, OIL, MAIN, 0)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 12, BAR)
    put(db, BEER, MAIN, 60)
    told, moved = [], []

    def send(db_, org, user, body):
        line = body["lines"][0]
        assert level(db, line["product_id"], body["from_location_id"])["on_hand"] >= line["quantity"]
        level(db, line["product_id"], body["from_location_id"])["on_hand"] -= line["quantity"]
        moved.append((body["from_location_id"], body["to_location_id"], line["product_id"], line["quantity"], body["note"]))
        tid = f"t{len(moved)}"
        db.t.setdefault("stock_transfers", []).append({"id": tid, "org_id": org, "from_location_id": body["from_location_id"],
                                                       "to_location_id": body["to_location_id"], "status": "in_transit",
                                                       "sent_by": user, "sent_at": ss._now()})
        db.t.setdefault("stock_transfer_lines", []).append({"id": f"l{len(moved)}", "org_id": org, "transfer_id": tid,
                                                            "product_id": line["product_id"], "variant": "",
                                                            "quantity": line["quantity"], "received": 0, "cancelled": 0})
        return {"id": tid, "to": body["to_location_id"], "lines": [{"id": f"l{len(moved)}", **line}]}

    def receive(db_, org, user, tid, lines, cancel_rest=False):
        _, to, pid, _q, _n = moved[int(tid[1:]) - 1]
        if cancel_rest:                                                   # SHORT-LEFT-1: the rest goes back
            tline = next(r for r in db.t["stock_transfer_lines"] if r["transfer_id"] == tid)
            tline["cancelled"] = tline["quantity"] - tline["received"]
            next(t for t in db.t["stock_transfers"] if t["id"] == tid)["status"] = "done"
            return
        qty = lines[0]["quantity"]
        tline = next(r for r in db.t["stock_transfer_lines"] if r["transfer_id"] == tid)
        tline["received"] += qty
        if tline["received"] >= tline["quantity"]:
            next(t for t in db.t["stock_transfers"] if t["id"] == tid)["status"] = "done"
        put(db, pid, to, level(db, pid, to)["on_hand"] + qty if any(r["item_id"] == f"si-{pid}" and r["location_id"] == to for r in db.t["stock_levels"]) else qty)
    monkeypatch.setattr(ss.transfers, "send", send)
    monkeypatch.setattr(ss.transfers, "receive", receive)
    monkeypatch.setattr(hb, "moved", lambda *a, **k: None)
    monkeypatch.setattr(alerts, "tell", lambda db_, org, jobs, title, body, kind, screen, ref=None, **kw: told.append((title, body, kw.get("only"))) or 1)
    monkeypatch.setattr(ss, "_givers", lambda db_, org: [GIVER])
    return db, prop, told, moved


def ask(db, prop, lines, place="kitchen", note=None):
    return ss.ask(db, ORG, ASKER, prop["id"], {"place": place, "note": note, "lines": lines})


def waiting(db, prop):
    return ss.list_requests(db, ORG, GIVER, prop["id"], "open", True)["items"]


def test_main_store_is_chosen_or_found_by_name(env, monkeypatch):
    db, prop, *_ = env
    monkeypatch.setattr(hs.stock, "_location", lambda db, org, lid: {"id": str(lid), "name": "Place"})
    with pytest.raises(hosp.HospError) as e:
        hs.main_store(db, ORG, prop["id"])
    assert e.value.field == "store_stock_location_id"
    db.t["stock_locations"] = [{"id": MAIN, "org_id": ORG, "name": "Main store", "is_active": True}]
    assert hs.main_store(db, ORG, prop["id"]) == MAIN
    hosp.update_settings(db, ORG, prop["id"], {"store_stock_location_id": STORE})
    assert hs.main_store(db, ORG, prop["id"]) == STORE


def test_kitchen_asks_and_the_store_is_told(shop):
    db, prop, told, _ = shop
    out = ask(db, prop, [{"product_id": RICE, "quantity": "10", "unit": "kg"}, {"product_id": OIL, "quantity": "5", "unit": "l"}], note="Saturday wedding")
    assert out["lines"] == 2
    title, body, only = told[-1]
    assert title.startswith("Kitchen asks for") and "1 more item" in body and only == [GIVER]
    rows = {r["label"]: r for r in waiting(db, prop)}
    assert rows["Rice"]["asked"] == 10000 and rows["Rice"]["asked_label"] == "10 kg" and rows["Rice"]["main_has_label"] == "40 kg"
    assert rows["Rice"]["note"] == "Saturday wedding" and rows["Oil"]["status"] == "waiting"


def test_ask_rules(shop):
    db, prop, *_ = shop
    for lines, place in (([], "kitchen"), ([{"product_id": BEER, "quantity": 2}], "kitchen"),      # a drink is not the kitchen's
                         ([{"product_id": RICE, "quantity": 2, "unit": "kg"}], "bar"),               # nor rice the bar's
                         ([{"product_id": RICE, "quantity": 0, "unit": "kg"}], "kitchen"),
                         ([{"product_id": RICE, "quantity": 1, "unit": "l"}], "kitchen"),            # wrong unit
                         ([{"product_id": "b9999999-9999-4999-8999-999999999999", "quantity": 1}], "kitchen")):
        with pytest.raises(hosp.HospError):
            ask(db, prop, lines, place)
    ask(db, prop, [{"product_id": BEER, "quantity": 24}], "bar")
    assert waiting(db, prop)[0]["place"] == "bar"
    assert db.t["store_requests"][-1]["asked_by"] == ASKER


def test_same_item_twice_is_added_together(shop):
    db, prop, *_ = shop
    ask(db, prop, [{"product_id": RICE, "quantity": "2", "unit": "kg"}, {"product_id": RICE, "quantity": "3", "unit": "kg"}])
    assert [r["asked"] for r in waiting(db, prop)] == [5000]


def test_give_all_moves_stock_from_store_to_kitchen_and_tells_the_asker(shop):
    db, prop, told, moved = shop
    ask(db, prop, [{"product_id": RICE, "quantity": "10", "unit": "kg"}])
    line = waiting(db, prop)[0]
    out = ss.give(db, ORG, GIVER, prop["id"], line["line_id"], {})
    assert out["status"] == "given" and out["given"] == 10000
    assert moved[-1][:4] == (MAIN, KITCHEN, RICE, 10000)
    assert level(db, RICE, MAIN)["on_hand"] == 30000 and level(db, RICE, KITCHEN)["on_hand"] == 25000     # on the way, not yet theirs
    assert told[-1][0] == "The store answered your request" and "10 kg given" in told[-1][1] and told[-1][2] == [ASKER]
    assert waiting(db, prop) == []                                         # nothing left waiting
    mine = ss.list_requests(db, ORG, ASKER, prop["id"], "mine", False)["items"]
    assert mine[0]["status"] == "given" and mine[0]["main_has"] is None     # the kitchen never sees the store's stock


def test_give_part_and_never_more_than_asked_or_held(shop):
    db, prop, told, _ = shop
    ask(db, prop, [{"product_id": RICE, "quantity": "10", "unit": "kg"}])
    line = waiting(db, prop)[0]["line_id"]
    with pytest.raises(hosp.HospError):
        ss.give(db, ORG, GIVER, prop["id"], line, {"quantity": "11", "unit": "kg"})        # more than asked
    put(db, RICE, MAIN, 3000)
    with pytest.raises(hosp.HospError) as e:
        ss.give(db, ORG, GIVER, prop["id"], line, {"quantity": "5", "unit": "kg"})         # more than the store holds
    assert "only 3 kg" in e.value.message and level(db, RICE, KITCHEN)["on_hand"] == 25000
    out = ss.give(db, ORG, GIVER, prop["id"], line, {"quantity": "3", "unit": "kg"})
    assert out["status"] == "part" and "3 kg of 10 kg" in told[-1][1]


def test_decline_needs_a_reason_and_each_line_is_answered_once(shop):
    db, prop, told, _ = shop
    ask(db, prop, [{"product_id": OIL, "quantity": "2", "unit": "l"}, {"product_id": RICE, "quantity": "1", "unit": "kg"}])
    rows = {r["label"]: r for r in waiting(db, prop)}
    with pytest.raises(hosp.HospError):
        ss.decline(db, ORG, GIVER, prop["id"], rows["Oil"]["line_id"], " ")
    ss.decline(db, ORG, GIVER, prop["id"], rows["Oil"]["line_id"], "Out of stock")
    assert len(told) == 1                                                   # only the first alert: the request is not finished yet
    with pytest.raises(hosp.HospError) as e:
        ss.give(db, ORG, GIVER, prop["id"], rows["Oil"]["line_id"], {})
    assert e.value.status == 409
    ss.give(db, ORG, GIVER, prop["id"], rows["Rice"]["line_id"], {})
    assert "Oil: declined (Out of stock)" in told[-1][1] and "Rice: 1 kg given" in told[-1][1]
    assert ss.waiting_count(db, ORG, prop["id"]) == 0


def test_a_failed_move_leaves_the_line_waiting(shop, monkeypatch):
    db, prop, *_ = shop
    ask(db, prop, [{"product_id": RICE, "quantity": "1", "unit": "kg"}])
    line = waiting(db, prop)[0]["line_id"]

    def boom(*a, **k):
        raise stock.StockError("VALIDATION_ERROR", "Not enough stock.", 422)
    monkeypatch.setattr(ss.transfers, "send", boom)
    with pytest.raises(hosp.HospError):
        ss.give(db, ORG, GIVER, prop["id"], line, {})
    assert waiting(db, prop)[0]["status"] == "waiting"


def test_other_hotels_requests_are_not_reachable(shop):
    db, prop, *_ = shop
    ask(db, prop, [{"product_id": RICE, "quantity": "1", "unit": "kg"}])
    line = waiting(db, prop)[0]["line_id"]
    with pytest.raises(hosp.HospError) as e:
        ss.give(db, "00000000-0000-0000-0000-0000000000b2", GIVER, prop["id"], line, {})
    assert e.value.status == 404


def test_store_stock_and_report(shop):
    db, prop, *_ = shop
    ask(db, prop, [{"product_id": RICE, "quantity": "10", "unit": "kg"}, {"product_id": OIL, "quantity": "1", "unit": "l"}])
    rows = {r["label"]: r for r in waiting(db, prop)}
    ss.give(db, ORG, GIVER, prop["id"], rows["Rice"]["line_id"], {"quantity": "4", "unit": "kg"})
    ss.decline(db, ORG, GIVER, prop["id"], rows["Oil"]["line_id"], "Not today")
    items = {i["label"]: i for i in ss.store_stock(db, ORG, prop["id"])}
    assert items["Rice"]["store_label"] == "36 kg" and items["Rice"]["on_hand_label"] == "25 kg" and items["Star beer"]["store_on_hand"] == 60
    rep = ss.report(db, ORG, prop["id"], 7)
    assert rep["totals"] == {"asked": 2, "given": 1, "declined": 1, "waiting": 0}
    assert ss.report_xlsx(db, ORG, prop["id"], 7)[:2] == b"PK"             # a real .xlsx file


def test_delivery_can_go_to_the_main_store(shop, monkeypatch):
    db, prop, *_ = shop
    calls = []
    monkeypatch.setattr(hs.stock, "receive", lambda db_, org, user, body: calls.append(body) or {"lines": [{"on_hand": 1}]})
    hs.receive_item(db, ORG, USER, prop["id"], {"product_id": RICE, "quantity": "50", "unit": "kg", "to_store": True})
    hs.receive_item(db, ORG, USER, prop["id"], {"product_id": RICE, "quantity": "5", "unit": "kg"})
    assert calls[0]["location_id"] == MAIN and calls[1]["location_id"] == KITCHEN


def test_storekeeper_can_work_inventory_and_every_manager_is_told():
    assert stock.can_handle({"roles": {"template": "customer_success", "permissions": {"storekeeper": True}}}) is True
    assert stock.can_handle({"roles": {"template": "customer_success", "permissions": {"kitchen": True}}}) is False
    assert stock.can_handle({"roles": {"template": "inventory_manager", "permissions": {}}}) is True
    people = [{"id": "m1", "roles": {"template": "owner"}}, {"id": "m2", "roles": {"template": "ops_manager"}}, {"id": "s1", "roles": {"template": "x"}}]
    assert [u["id"] for u in alerts._managers(people)] == ["m1", "m2"]


def test_who_may_use_the_routes(client, shop):
    db, prop, *_ = shop
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    body = {"place": "kitchen", "lines": [{"product_id": RICE, "quantity": 2, "unit": "kg"}]}
    client.state["org"] = _payload("customer_success", {"housekeeping": True})
    assert client.post(f"{base}/store-requests", json=body).status_code == 403
    assert client.get(f"{base}/store-requests?scope=open").status_code == 403
    client.state["org"] = _payload("customer_success", {"kitchen": True})
    assert client.post(f"{base}/store-requests", json=body).status_code == 200
    assert client.get(f"{base}/store-requests?scope=mine").status_code == 200
    assert client.get(f"{base}/store-requests?scope=open").status_code == 403          # the kitchen cannot read everyone's, or give
    assert client.get(f"{base}/store-report?days=7").status_code == 403
    client.state["org"] = _payload("customer_success", {"storekeeper": True})
    got = client.get(f"{base}/store-requests?scope=open").json()["data"]
    assert got["can_give"] is True and len(got["items"]) == 1
    line = got["items"][0]["line_id"]
    assert client.post(f"{base}/store-requests/lines/{line}/give", json={"quantity": 1, "unit": "kg"}).status_code == 200
    assert client.get(f"{base}/store-report.xlsx?days=7").headers["content-type"].startswith("application/vnd.openxmlformats")
    assert client.post(f"{base}/store-requests", json={"place": "kitchen", "lines": []}).status_code == 422


def test_the_front_desk_and_cashiers_may_ask_but_not_answer(client, shop):   # STOREREQ-2
    db, prop, *_ = shop
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    body = {"place": "bar", "lines": [{"product_id": BEER, "quantity": 6, "unit": "pcs"}]}
    for job in ("front_desk", "pos_cashier"):
        client.state["org"] = _payload("customer_success", {job: True})
        assert client.post(f"{base}/store-requests", json=body).status_code == 200
        assert client.get(f"{base}/store-requests?scope=mine").status_code == 200
        assert client.get(f"{base}/store-stock").status_code == 200
        assert client.get(f"{base}/store-requests?scope=open").status_code == 403


# ── STORE-RECEIVE-1 ──

def sent_beer(db, prop, qty=12):
    ask(db, prop, [{"product_id": BEER, "quantity": qty}], "bar")
    line = waiting(db, prop)[0]["line_id"]
    ss.give(db, ORG, GIVER, prop["id"], line, {})
    return line


def count(db, prop, line, qty, reason=None, places=("bar",)):
    return ss.receive(db, ORG, ASKER, prop["id"], set(places), [{"line_id": line, "quantity": qty, "unit": "pcs", "reason": reason}])


def test_nothing_is_theirs_until_counted(shop):
    db, prop, told, _ = shop
    line = sent_beer(db, prop)
    before = level(db, BEER, BAR)["on_hand"]
    got = ss.deliveries(db, ORG, prop["id"], {"bar"})["items"]
    assert [(x["line_id"], x["sent"]) for x in got] == [(line, 12)]
    assert ss.deliveries(db, ORG, prop["id"], {"kitchen"})["items"] == []
    assert ss.list_requests(db, ORG, ASKER, prop["id"], "mine", False)["items"][0]["on_way"] is True
    assert count(db, prop, line, 12) == {"received": 1, "short": 0}
    assert level(db, BEER, BAR)["on_hand"] == before + 12
    assert ss.deliveries(db, ORG, prop["id"], {"bar"})["items"] == []
    with pytest.raises(hosp.HospError):
        count(db, prop, line, 12)                                  # never twice


def test_short_needs_a_reason_and_the_managers_are_told(shop):
    db, prop, told, _ = shop
    db.t["stock_locations"] = [{"id": x, "org_id": ORG, "name": n, "is_active": True} for x, n in ((MAIN, "Main store"), (BAR, "Front desk"))]
    line = sent_beer(db, prop, 6)
    before = level(db, BEER, BAR)["on_hand"]
    for bad in ((7, "x"), (5, None)):
        with pytest.raises(hosp.HospError):
            count(db, prop, line, *bad)
    with pytest.raises(hosp.HospError):
        count(db, prop, line, 6, places=("kitchen",))
    assert level(db, BEER, BAR)["on_hand"] == before
    assert count(db, prop, line, 5, "one broken")["short"] == 1
    assert level(db, BEER, BAR)["on_hand"] == before + 5
    assert "received 5" in told[-1][1] and "one broken" in told[-1][1] and told[-1][2] == [GIVER]
    row = ss.movement(db, ORG, prop["id"], 1, None)["items"][0]
    assert row["status"] == "short" and row["received_label"] == "5 pcs" and row["reason"] == "one broken"


def short_beer(db, prop):
    db.t["stock_locations"] = [{"id": x, "org_id": ORG, "name": n, "is_active": True} for x, n in ((MAIN, "Main store"), (BAR, "Front desk"))]
    line = sent_beer(db, prop, 6)
    count(db, prop, line, 5, "kept one aside")
    return line


def settle(db, prop, line, action, places=("bar",), back=False):
    return ss.settle_short(db, ORG, ASKER, prop["id"], set(places), line, action, back)


def test_the_missing_part_of_a_short_delivery_stays_listed_until_it_arrives(shop):   # SHORT-LEFT-1
    db, prop, *_ = shop
    line = short_beer(db, prop)
    left = ss.deliveries(db, ORG, prop["id"], {"bar"})
    assert left["items"] == [] and [(x["line_id"], x["left_label"], x["reason"]) for x in left["short"]] == [(line, "1 pcs", "kept one aside")]
    assert ss.deliveries(db, ORG, prop["id"], {"kitchen"})["short"] == []
    before = level(db, BEER, BAR)["on_hand"]
    with pytest.raises(hosp.HospError):
        settle(db, prop, line, "arrived", places=("kitchen",))
    assert settle(db, prop, line, "arrived") == {"action": "arrived", "left": 1}
    assert level(db, BEER, BAR)["on_hand"] == before + 1
    assert ss.deliveries(db, ORG, prop["id"], {"bar"})["short"] == []
    row = ss.movement(db, ORG, prop["id"], 1, None)["items"][0]
    assert row["status"] == "received" and row["received_label"] == "6 pcs"
    with pytest.raises(hosp.HospError):
        settle(db, prop, line, "arrived")


def test_only_a_manager_or_storekeeper_sends_the_missing_part_back(shop):   # SHORT-LEFT-1
    db, prop, *_ = shop
    line = short_beer(db, prop)
    before = level(db, BEER, BAR)["on_hand"]
    with pytest.raises(hosp.HospError) as e:
        settle(db, prop, line, "back")
    assert e.value.code == "FORBIDDEN"
    assert settle(db, prop, line, "back", back=True) == {"action": "back", "left": 1}
    assert level(db, BEER, BAR)["on_hand"] == before
    assert ss.deliveries(db, ORG, prop["id"], {"bar"})["short"] == []
    assert ss.movement(db, ORG, prop["id"], 1, None)["items"][0]["status"] == "short"


def test_movement_for_staff_is_their_own_place_only(shop):
    db, prop, *_ = shop
    sent_beer(db, prop)
    assert [r["status"] for r in ss.movement(db, ORG, prop["id"], 7, {"bar"})["items"]] == ["on_way"]
    assert ss.movement(db, ORG, prop["id"], 7, {"kitchen"})["items"] == []
    assert ss.movement_xlsx(db, ORG, prop["id"], 7, None)[:2] == b"PK"


def test_who_may_receive(client, shop):
    db, prop, *_ = shop
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    line = sent_beer(db, prop)
    body = {"lines": [{"line_id": line, "quantity": 12, "unit": "pcs"}]}
    client.state["org"] = _payload("customer_success", {"storekeeper": True})
    assert client.post(f"{base}/store-requests/receive", json=body).status_code == 403    # the sender does not confirm his own send
    client.state["org"] = _payload("customer_success", {"front_desk": True})
    assert len(client.get(f"{base}/store-deliveries").json()["data"]["items"]) == 1
    assert client.get(f"{base}/store-movement").status_code == 200
    assert client.post(f"{base}/store-requests/receive", json=body).status_code == 200


def test_the_asker_changes_or_cancels_only_while_waiting(shop):
    db, prop, told, moved = shop
    ask(db, prop, [{"product_id": BEER, "quantity": 12}], place="bar")
    line = waiting(db, prop)[0]["line_id"]
    with pytest.raises(hosp.HospError):
        ss.change(db, ORG, GIVER, prop["id"], line, {"quantity": 6})          # not the asker, not a manager
    assert ss.change(db, ORG, ASKER, prop["id"], line, {"quantity": 6})["asked"] == 6
    ss.cancel(db, ORG, ASKER, prop["id"], line)
    assert waiting(db, prop) == []
    with pytest.raises(hosp.HospError):
        ss.change(db, ORG, ASKER, prop["id"], line, {"quantity": 3})
    assert ss.report(db, ORG, prop["id"], 7)["totals"]["asked"] == 0
    assert moved == []
