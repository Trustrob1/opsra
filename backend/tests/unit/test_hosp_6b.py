"""HOSP-6b: orders, send to kitchen / bar (stock leaves per the property setting), void and wastage, kitchen tickets, pay or charge to a room."""
import uuid

import pytest

from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from app.services import restaurant_service as rest
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, DB, client, env, fixed_today, _payload, book, d,
)
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401


@pytest.fixture
def taken(monkeypatch):
    """Stock moves: a fake adjust_many that records each call and really lowers the level, short stock is refused."""
    calls = []

    def fake_adjust_many(db, org, user, body):
        calls.append(body)
        for ln in body["lines"]:
            item = next(i for i in db.t["stock_items"] if i["product_id"] == ln["product_id"])
            lv = next(x for x in db.t["stock_levels"] if x["item_id"] == item["id"] and x["location_id"] == body["location_id"])
            if ln["quantity"] > lv["on_hand"]:
                raise orders.stock.StockError("STOCK_SHORT", "short", 422)
            lv["on_hand"] -= ln["quantity"]
        return {"lines": []}
    monkeypatch.setattr(orders.stock, "adjust_many", fake_adjust_many)
    return calls


@pytest.fixture
def receipts(monkeypatch):
    made = []

    def fake_receipt(db, org, row):
        r = {"id": str(uuid.uuid4()), "org_id": org, "number": f"R-{len(made) + 1}", **row}
        db.t.setdefault("receipts", []).append(r)
        made.append(r)
        return r
    monkeypatch.setattr(orders.pay, "_insert_receipt", fake_receipt)
    return made


def kitchen_ready(db, prop, rice=2500, oil=1000, beer=24):
    places(db, prop)
    stock_item(db, RICE, "Rice", "ingredient", "g", rice, KITCHEN)
    stock_item(db, OIL, "Vegetable oil", "ingredient", "ml", oil, KITCHEN)
    stock_item(db, BEER, "Star beer", "drink", "pcs", beer, BAR)
    jollof = dish(db, prop)
    star = rest.create_item(db, ORG, prop["id"], {"name": "Star beer", "outlet": "bar", "price_kobo": 120000, "recipe": [{"product_id": BEER, "quantity": 1}]})
    bread = rest.create_item(db, ORG, prop["id"], {"name": "Bread basket", "price_kobo": 100000})
    table = rest.create_table(db, ORG, prop["id"], {"name": "T1"})
    return jollof, star, bread, table


def level(db, pid, loc):
    item = next(i for i in db.t["stock_items"] if i["product_id"] == pid)
    return next(x for x in db.t["stock_levels"] if x["item_id"] == item["id"] and x["location_id"] == loc)["on_hand"]


def new_order(db, prop, table=None, outlet="restaurant"):
    return orders.open_order(db, ORG, USER, prop["id"], {"outlet": outlet, **({"table_id": table["id"]} if table else {})})


# ───────────────────────────── money ─────────────────────────────

def test_totals_vat_service_charge_and_inclusive_tax():
    lines = [{"status": "new", "outlet": "restaurant", "price_kobo": 350000, "quantity": 2},
             {"status": "sent", "outlet": "bar", "price_kobo": 120000, "quantity": 1},
             {"status": "void", "outlet": "bar", "price_kobo": 999999, "quantity": 5}]
    t = orders.totals(lines, [{"name": "VAT", "percent": 7.5, "applies_to": "all"}, {"name": "Service", "percent": 10, "applies_to": "food"},
                              {"name": "Room tax", "percent": 5, "applies_to": "room"}])
    assert t["subtotal_kobo"] == 820000
    assert [(c["name"], c["amount_kobo"]) for c in t["charges"]] == [("VAT", 61500), ("Service", 70000)]      # room-only line never applies
    assert t["total_kobo"] == 820000 + 61500 + 70000
    inc = orders.totals(lines, [{"name": "VAT", "percent": 7.5, "applies_to": "all", "inclusive": True}])
    assert inc["total_kobo"] == 820000 and inc["charges"][0]["amount_kobo"] == 57209 and inc["charges"][0]["inclusive"] is True


# ───────────────────────────── order flow and stock ─────────────────────────────

def test_send_takes_the_recipe_out_of_each_place_exactly(env, taken):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    o = new_order(db, prop, table)
    assert o["number"] == 1 and o["table_name"] == "T1"
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 2})
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"], "quantity": 3})
    v = orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": bread["id"], "quantity": 1})
    assert v["unsent"] == 3 and v["subtotal_kobo"] == 2 * 350000 + 3 * 120000 + 100000
    assert taken == [] and level(db, RICE, KITCHEN) == 2500                       # adding takes nothing out
    v = orders.send(db, ORG, USER, o["id"])
    assert v["unsent"] == 0 and v["in_kitchen"] == 3 and {ln["name"]: ln["status"] for ln in v["lines"]}.get(star["name"]) == "ready"      # PREP-3: a bottled beer is ready at once
    assert {ln["status"] for ln in v["lines"] if ln["name"] != star["name"]} == {"sent"}
    by_loc = {c["location_id"]: {ln["product_id"]: ln["quantity"] for ln in c["lines"]} for c in taken}
    assert by_loc == {KITCHEN: {RICE: 300, OIL: 40}, BAR: {BEER: 3}}              # two portions of jollof, three beers, bread has no recipe
    assert level(db, RICE, KITCHEN) == 2200 and level(db, OIL, KITCHEN) == 960 and level(db, BEER, BAR) == 21
    assert all(c["reason"] == "other" and "order #1" in c["note"] for c in taken)
    with pytest.raises(hosp.HospError):
        orders.send(db, ORG, USER, o["id"])                                       # nothing new to send


def test_same_dish_added_twice_joins_one_line_and_quantity_can_change_before_sending(env, taken):
    db, prop, *_ = env
    jollof, *_ = kitchen_ready(db, prop)
    o = new_order(db, prop)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})
    v = orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 2})
    assert len(v["lines"]) == 1 and v["lines"][0]["quantity"] == 3
    v = orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1, "note": "no pepper"})
    assert len(v["lines"]) == 2
    v = orders.set_quantity(db, ORG, USER, v["lines"][0]["id"], 2)
    assert v["lines"][0]["quantity"] == 2
    orders.send(db, ORG, USER, o["id"])
    with pytest.raises(hosp.HospError) as e:
        orders.set_quantity(db, ORG, USER, v["lines"][0]["id"], 1)
    assert e.value.status == 409


def test_portions_limit_what_can_be_added(env, taken):
    db, prop, *_ = env
    jollof, *_ = kitchen_ready(db, prop, oil=100)                                  # oil 100 ml, 20 per portion: 5 portions
    o = new_order(db, prop)
    with pytest.raises(hosp.HospError) as e:
        orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 6})
    assert "Only 5 portions" in e.value.message and "Vegetable oil" in e.value.message
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 5})
    with pytest.raises(hosp.HospError):
        orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})


def test_two_tills_selling_the_last_portion(env, taken):
    db, prop, *_ = env
    jollof, *_ = kitchen_ready(db, prop, rice=150)                                 # exactly one portion
    a, b = new_order(db, prop), new_order(db, prop)
    orders.add_line(db, ORG, USER, a["id"], {"menu_item_id": jollof["id"]})
    orders.add_line(db, ORG, USER, b["id"], {"menu_item_id": jollof["id"]})        # both saw "1 left"
    orders.send(db, ORG, USER, a["id"])
    with pytest.raises(hosp.HospError) as e:
        orders.send(db, ORG, USER, b["id"])
    assert e.value.code == "STOCK_SHORT" and "Rice" in e.value.message
    assert [ln["status"] for ln in orders.get_order(db, ORG, b["id"])["lines"]] == ["new"]      # still waiting, nothing lost
    assert level(db, RICE, KITCHEN) == 0


def test_void_before_send_deducts_nothing_and_after_send_is_wastage(env, taken):
    db, prop, *_ = env
    jollof, star, *_ = kitchen_ready(db, prop)
    o = new_order(db, prop)
    v = orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 2})
    v = orders.void_line(db, ORG, USER, v["lines"][0]["id"])                        # never sent: just removed
    assert v["lines"] == [] and taken == [] and level(db, RICE, KITCHEN) == 2500
    v = orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})
    orders.send(db, ORG, USER, o["id"])
    assert len(taken) == 1
    lid = orders.get_order(db, ORG, o["id"])["lines"][0]["id"]
    with pytest.raises(hosp.HospError) as e:
        orders.void_line(db, ORG, USER, lid, None)                                 # a sent line needs a reason
    assert e.value.field == "reason"
    v = orders.void_line(db, ORG, USER, lid, "Guest changed their mind")
    ln = v["lines"][0]
    assert ln["status"] == "void" and ln["wasted"] is True and ln["void_reason"] == "Guest changed their mind"
    assert len(taken) == 1 and level(db, RICE, KITCHEN) == 2350                    # already out: it stays out, not taken twice
    assert v["subtotal_kobo"] == 0


def test_stock_can_leave_on_payment_instead(env, taken, receipts):
    db, prop, *_ = env
    jollof, *_ = kitchen_ready(db, prop)
    hosp.update_settings(db, ORG, prop["id"], {"stock_deduct_on": {"kitchen": "paid"}})
    o = new_order(db, prop)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 2})
    orders.send(db, ORG, USER, o["id"])
    assert taken == [] and level(db, RICE, KITCHEN) == 2500                          # sent, but stock not out yet
    done = orders.settle(db, ORG, USER, o["id"], {"mode": "pay", "method": "cash"})
    assert done["status"] == "paid" and level(db, RICE, KITCHEN) == 2200 and len(taken) == 1
    # a dish voided after it was sent, before payment, is still wastage: the stock goes now, with the reason
    o2 = new_order(db, prop)
    v = orders.add_line(db, ORG, USER, o2["id"], {"menu_item_id": jollof["id"]})
    orders.send(db, ORG, USER, o2["id"])
    orders.void_line(db, ORG, USER, orders.get_order(db, ORG, o2["id"])["lines"][0]["id"], "Dropped")
    assert level(db, RICE, KITCHEN) == 2050 and taken[-1]["reason"] == "damaged" and "Dropped" in taken[-1]["note"]


def test_one_open_order_per_table_and_void_whole_order(env, taken):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    o = new_order(db, prop, table)
    with pytest.raises(hosp.HospError) as e:
        new_order(db, prop, table)
    assert "#1" in e.value.message and e.value.status == 409
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"]})
    done = orders.void_order(db, ORG, USER, o["id"], None)                          # nothing sent: no reason needed, nothing out of stock
    assert done["status"] == "void" and taken == []
    o2 = new_order(db, prop, table)                                                  # the table is free again
    assert o2["number"] == 2
    orders.add_line(db, ORG, USER, o2["id"], {"menu_item_id": jollof["id"]})
    orders.send(db, ORG, USER, o2["id"])
    with pytest.raises(hosp.HospError) as e:
        orders.void_order(db, ORG, USER, o2["id"], None)                            # sent: say why
    assert e.value.field == "reason"
    assert orders.void_order(db, ORG, USER, o2["id"], "Walked out")["status"] == "void"
    assert orders.list_orders(db, ORG, prop["id"], "open") == []
    assert {x["status"] for x in orders.list_orders(db, ORG, prop["id"], "closed")} == {"void"}


# ───────────────────────────── kitchen and bar tickets ─────────────────────────────

def test_kitchen_and_bar_tickets_move_forward_only(env, taken):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    o = new_order(db, prop, table)
    for item in (jollof, star):
        orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": item["id"]})
    assert orders.kitchen(db, ORG, prop["id"], "kitchen") == []                      # nothing is on a ticket until it is sent
    orders.send(db, ORG, USER, o["id"])
    k = orders.kitchen(db, ORG, prop["id"], "kitchen")
    b = orders.kitchen(db, ORG, prop["id"], "bar")
    assert [(t["number"], [ln["name"] for ln in t["lines"]]) for t in k] == [(1, ["Jollof rice"])]
    assert [(t["number"], [ln["name"] for ln in t["lines"]]) for t in b] == [(1, ["Star beer"])]
    lid = k[0]["lines"][0]["id"]
    assert orders.set_line_status(db, ORG, USER, lid, "preparing")["status"] == "preparing"
    assert orders.set_line_status(db, ORG, USER, lid, "ready")["ready_at"]
    with pytest.raises(hosp.HospError):
        orders.set_line_status(db, ORG, USER, lid, "preparing")                       # no going back
    orders.set_line_status(db, ORG, USER, lid, "served")
    assert orders.kitchen(db, ORG, prop["id"], "kitchen") == []                       # served: off the ticket
    with pytest.raises(hosp.HospError):
        orders.set_line_status(db, ORG, USER, orders.get_order(db, ORG, o["id"])["lines"][1]["id"], "nonsense")


# ───────────────────────────── settling ─────────────────────────────

def test_pay_makes_a_receipt_freezes_the_bill_and_sends_what_was_unsent(env, taken, receipts):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    hosp.update_settings(db, ORG, prop["id"], {"charge_lines": [{"name": "VAT", "percent": 7.5, "applies_to": "all"}]})
    o = new_order(db, prop, table)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"], "quantity": 2})
    done = orders.settle(db, ORG, USER, o["id"], {"mode": "pay", "method": "cash"})        # paid at the bar without a separate send
    assert done["status"] == "paid" and done["subtotal_kobo"] == 240000 and done["total_kobo"] == 258000
    assert done["receipt_number"] == "R-1" and done["method"] == "cash" and level(db, BEER, BAR) == 22
    r = receipts[0]
    assert r["amount"] == 2580.0 and r["pos_order_id"] == o["id"] and r["customer_name"] == "Walk-in" and "order #1" in r["description"]
    assert {ln["status"] for ln in done["lines"]} == {"ready"}                                  # PREP-3: bottled beer, ready at once
    hosp.update_settings(db, ORG, prop["id"], {"charge_lines": []})                         # a later tax change never rewrites a paid bill
    assert orders.get_order(db, ORG, o["id"])["total_kobo"] == 258000
    with pytest.raises(hosp.HospError) as e:
        orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"]})
    assert e.value.status == 409
    with pytest.raises(hosp.HospError):
        orders.settle(db, ORG, USER, o["id"], {"mode": "pay", "method": "cash"})            # not twice
    # the table is free again
    assert new_order(db, prop, table)["number"] == 2


def test_settle_needs_a_valid_method_lines_and_account(env, taken, receipts):
    db, prop, *_ = env
    jollof, star, *_ = kitchen_ready(db, prop)
    o = new_order(db, prop)
    with pytest.raises(hosp.HospError) as e:
        orders.settle(db, ORG, USER, o["id"], {"mode": "pay", "method": "cash"})
    assert e.value.field == "lines"
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"]})
    for body in ({"mode": "x"}, {"mode": "pay"}, {"mode": "pay", "method": "gold"}, {"mode": "room"}):
        with pytest.raises(hosp.HospError):
            orders.settle(db, ORG, USER, o["id"], body)
    assert taken == [] and receipts == []                                                     # nothing happened on any failed attempt
    acct = hosp_account(db, prop)
    with pytest.raises(hosp.HospError) as e:
        orders.settle(db, ORG, USER, o["id"], {"mode": "pay", "method": "bank_transfer"})   # the property has a bank account: pick it
    assert e.value.field == "payment_account_id"
    done = orders.settle(db, ORG, USER, o["id"], {"mode": "pay", "method": "bank_transfer", "payment_account_id": acct["id"], "reference": "TRF123"})
    assert done["status"] == "paid" and receipts[0]["payment_account_label"] == acct["label"] and receipts[0]["reference"] == "TRF123"


def hosp_account(db, prop):
    from app.services import folio_service as folio
    return folio.create_account(db, ORG, USER, prop["id"], {"kind": "bank", "label": "GTB main", "bank_name": "GTBank", "account_name": "Palm Hotel", "account_number": "0123456789"})


def checked_in(db, prop, std, units, name="Ada Obi"):
    r = book(db, prop, std, d(0), d(2), name=name)
    row = next(x for x in db.t["reservations"] if x["id"] == r["id"])
    row.update(status="checked_in", unit_id=units[sorted(units)[0]]["id"], guest_phone="08031234567")
    from app.services import hospitality_roompin_service as _pin                                           # ROOMPIN-1: every test guest has the room PIN 123456
    row["room_pin_hash"] = _pin.hash_pin(row["id"], "123456")
    return row


def test_room_charge_needs_a_checked_in_guest_and_lands_on_the_folio(env, taken, receipts):
    db, prop, std, suite, units = env
    jollof, star, *_ = kitchen_ready(db, prop)
    o = new_order(db, prop)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})
    booked = book(db, prop, std, d(0), d(2))                                                   # confirmed, not in the hotel yet
    with pytest.raises(hosp.HospError) as e:
        orders.settle(db, ORG, USER, o["id"], {"mode": "room", "reservation_id": booked["id"]})
    assert e.value.status == 409 and "checked in" in e.value.message
    assert taken == [] and orders.get_order(db, ORG, o["id"])["status"] == "open"             # refused before anything moved
    guest = checked_in(db, prop, std, units, "Chidi Eze")
    assert [g["guest_name"] for g in orders.in_house(db, ORG, prop["id"])] == ["Chidi Eze"]
    done = orders.settle(db, ORG, USER, o["id"], {"mode": "room", "reservation_id": guest["id"]})
    assert done["status"] == "charged" and done["reservation_id"] == guest["id"] and done["total_kobo"] == 350000
    from app.services import folio_service as folio
    f = folio.get_folio(db, ORG, guest["id"])
    extra = [e for e in f["entries"] if e["kind"] == "extra"]
    assert len(extra) == 1 and extra[0]["amount_kobo"] == 350000 and "order #1" in extra[0]["description"]
    assert receipts == [] and level(db, RICE, KITCHEN) == 2350


# ───────────────────────────── HTTP ─────────────────────────────

def test_routes_and_who_may_do_what(client, taken, receipts):
    db, prop, *_ = client.env
    jollof, star, bread, table = kitchen_ready(db, prop)
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    r = client.post(f"{base}/orders", json={"outlet": "restaurant", "table_id": table["id"]})
    assert r.status_code == 200
    oid = r.json()["data"]["id"]
    assert client.post(f"/api/v1/hospitality/orders/{oid}/lines", json={"menu_item_id": jollof["id"], "quantity": 2}).status_code == 200
    assert client.post(f"/api/v1/hospitality/orders/{oid}/lines", json={"menu_item_id": jollof["id"], "extra": 1}).status_code == 422
    assert client.post(f"/api/v1/hospitality/orders/{oid}/lines", json={"menu_item_id": jollof["id"], "quantity": 100}).status_code == 422
    assert client.post(f"/api/v1/hospitality/orders/{oid}/send").status_code == 200
    kt = client.get(f"{base}/kitchen", params={"place": "kitchen"}).json()["data"]
    assert len(kt) == 1
    lid = kt[0]["lines"][0]["id"]
    assert client.get(f"{base}/kitchen", params={"place": "cellar"}).status_code == 422
    # a cook (permission kitchen) can see tickets and move them on, but cannot take orders or take money
    client.state["org"] = _payload("sales_agent", {"kitchen": True})
    assert client.get(f"{base}/kitchen").status_code == 200
    assert client.post(f"/api/v1/hospitality/order-lines/{lid}/status", json={"status": "preparing"}).status_code == 200
    assert client.post(f"/api/v1/hospitality/order-lines/{lid}/status", json={"status": "bogus"}).status_code == 422
    assert client.get(f"/api/v1/hospitality/orders/{oid}").status_code == 200
    assert client.post(f"{base}/orders", json={"outlet": "bar"}).status_code == 403
    assert client.post(f"/api/v1/hospitality/orders/{oid}/settle", json={"mode": "pay", "method": "cash"}).status_code == 403
    assert client.post(f"/api/v1/hospitality/orders/{oid}/send").status_code == 403
    assert client.get(f"{base}/in-house").status_code == 403
    client.state["org"] = _payload("sales_agent", {})                                          # nobody else gets in
    assert client.get(f"{base}/orders").status_code == 403 and client.get(f"{base}/kitchen").status_code == 403
    client.state["org"] = _payload("sales_agent", {"pos_cashier": True})                       # a cashier takes the money
    r = client.post(f"/api/v1/hospitality/orders/{oid}/settle", json={"mode": "pay", "method": "pos"})
    assert r.status_code == 200 and r.json()["data"]["status"] == "paid" and r.json()["data"]["receipt_number"] == "R-1"
    assert client.get(f"{base}/orders", params={"which": "closed"}).json()["data"][0]["status"] == "paid"
    assert client.get(f"{base}/orders", params={"which": "all"}).status_code == 422
    assert client.post(f"/api/v1/hospitality/orders/{oid}/settle", json={"mode": "pay", "method": "cash"}).status_code == 409
