"""POS-2: open orders and All orders a page at a time, counted and totalled over everything; stock cost and low level."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_service as hs
from app.services import order_pages_service as pages
from app.services import orders_service as orders
from app.services import sales_points_service as sp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, level, kitchen_ready  # noqa: F401
from tests.unit.test_pos_1 import NGOZI, scene, order_with, who, staff_row  # noqa: F401


def seed(db, prop, n, status="open", total=0, hours=1, section=None, lines=("new",), start=1000, **extra):
    """n orders written straight into the tables, so the page maths can be checked on a big list."""
    for i in range(n):
        oid = f"{status}-{start + i}"
        db.t.setdefault("pos_orders", []).append({"id": oid, "org_id": ORG, "property_id": str(prop["id"]), "number": start + i, "outlet": "restaurant", "status": status,
                                                   "total_kobo": total, "section_id": section, "section_name": None, "opened_at": (datetime.now(timezone.utc) - timedelta(hours=hours, minutes=i % 50)).isoformat(), **extra})
        for j, st in enumerate(lines):
            db.t.setdefault("pos_order_lines", []).append({"id": f"{oid}-{j}", "org_id": ORG, "order_id": oid, "name": "Dish", "quantity": 2, "price_kobo": 500, "amount_kobo": 1000, "status": st})


def test_state_of():
    assert pages.state_of([]) == "empty" and pages.state_of([{"status": "void"}]) == "empty"
    assert pages.state_of([{"status": "new"}, {"status": "ready"}]) == "ready"
    assert pages.state_of([{"status": "new"}, {"status": "sent"}]) == "new"
    assert pages.state_of([{"status": "served"}, {"status": "served"}]) == "pay"
    assert pages.state_of([{"status": "served"}, {"status": "preparing"}]) == "kitchen"


def test_open_orders_are_paged_counted_and_sorted_by_what_needs_doing(env):
    db, prop, *_ = env
    seed(db, prop, 30, lines=("sent",), start=100)
    seed(db, prop, 5, lines=("ready",), start=200)
    seed(db, prop, 4, lines=("new",), start=300)
    seed(db, prop, 2, lines=("served",), start=400)
    seed(db, prop, 3, status="paid", total=1000, start=900)
    first = pages.open_page(db, ORG, prop["id"], page=1, page_size=20)
    assert first["total"] == 41 and len(first["items"]) == 20
    assert first["counts"] == {"all": 41, "ready": 5, "pay": 2, "new": 4, "kitchen": 30, "empty": 0}
    assert [i["state"] for i in first["items"][:12]] == ["ready"] * 5 + ["pay"] * 2 + ["new"] * 4 + ["kitchen"]
    third = pages.open_page(db, ORG, prop["id"], page=3, page_size=20)
    assert len(third["items"]) == 1 and third["page"] == 3
    assert pages.open_page(db, ORG, prop["id"], page=99, page_size=20)["page"] == 3        # past the end: the last page
    ready = pages.open_page(db, ORG, prop["id"], state="ready")
    assert ready["total"] == 5 and ready["counts"]["all"] == 41
    assert [i["number"] for i in pages.open_page(db, ORG, prop["id"], q="#203")["items"]] == [203]


def test_nothing_is_lost_past_a_thousand_orders(env):
    db, prop, *_ = env
    seed(db, prop, 1230, lines=("served",), start=1)
    out = pages.open_page(db, ORG, prop["id"], page=62)
    assert out["total"] == 1230 and len(out["items"]) == 10
    hist = pages.history_page(db, ORG, prop["id"], page_size=25)
    assert hist["total"] == 1230 and len(hist["items"]) == 25
    assert hist["total_kobo"] == 1230 * 1000                              # every order counted, not just the page


def test_sales_point_rules_apply_to_pages(env, taken):
    db, prop, *_ = env
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    order_with(db, prop, r1, [(star, 1)])
    order_with(db, prop, None, [(star, 1)], section_id=restaurant["id"])
    staff_row(db, "c3333333-3333-4333-8333-333333333333", "Bisi", pos_cashier=True)
    from app.services import restaurant_service as rest
    rest.update_section(db, ORG, restaurant["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    acc = sp.access(db, who(NGOZI, pos_cashier=True), prop["id"])
    seen = pages.open_page(db, ORG, prop["id"], acc)
    assert {i["section_id"] for i in seen["items"]} == {restaurant["id"]} and seen["counts"]["all"] == 1
    assert pages.open_page(db, ORG, prop["id"], acc, point_id=roof["id"])["total"] == 0
    hist = pages.history_page(db, ORG, prop["id"], acc)
    assert hist["total"] == 1 and hist["items"][0]["section_id"] == restaurant["id"]
    every = pages.open_page(db, ORG, prop["id"], point_id=roof["id"])
    assert every["total"] == 1 and every["tables_in_use"] == [r1["id"]]


def test_history_filters_search_totals_and_days(env):
    db, prop, *_ = env
    staff_row(db, NGOZI, "Ngozi Obi", pos_cashier=True)
    seed(db, prop, 3, status="paid", total=5000, start=10, opened_by=NGOZI, lines=("served",))
    seed(db, prop, 2, status="charged", total=7000, start=20, room_number="204", lines=("served",))
    seed(db, prop, 1, status="void", total=0, start=30, lines=("void",))
    seed(db, prop, 1, status="paid", total=9000, start=40, hours=24 * 40, lines=("served",))
    all7 = pages.history_page(db, ORG, prop["id"])
    assert all7["total"] == 6 and all7["total_kobo"] == 3 * 5000 + 2 * 7000
    assert sum(d["count"] for d in all7["days"].values()) == 6
    assert pages.history_page(db, ORG, prop["id"], days=0)["total"] == 7
    assert pages.history_page(db, ORG, prop["id"], status="paid")["total"] == 3
    assert pages.history_page(db, ORG, prop["id"], status="room")["total"] == 2
    assert pages.history_page(db, ORG, prop["id"], status="cancelled")["total"] == 1
    assert pages.history_page(db, ORG, prop["id"], q="room 204")["total"] == 2
    found = pages.history_page(db, ORG, prop["id"], q="ngozi")
    assert found["total"] == 3 and found["items"][0]["taken_by"] == "Ngozi Obi" and found["items"][0]["items"] == ["2 × Dish"]
    out = pages.history_page(db, ORG, prop["id"], page=2, page_size=2, export=True)
    assert len(out["items"]) == 6                                               # a download has every matching order
    with pytest.raises(hosp.HospError):
        pages.history_page(db, ORG, prop["id"], status="nope")


def test_stock_list_has_cost_worth_and_low(env, taken):
    db, prop, *_ = env
    scene(db, prop)
    beer = next(i for i in db.t["stock_items"] if i["product_id"] == BEER)
    beer["cost_price"] = "800"
    rows = {r["product_id"]: r for r in hs.list_items(db, ORG, prop["id"], with_cost=True)}
    assert rows[BEER]["cost_each"] == 800 and rows[BEER]["value"] == 800 * rows[BEER]["on_hand"]
    assert rows[BEER]["low"] is False and rows[BEER]["low_at"] is None
    beer["reorder_level"] = 100
    assert next(r for r in hs.list_items(db, ORG, prop["id"]) if r["product_id"] == BEER)["low"] is True
    assert "cost_each" not in hs.list_items(db, ORG, prop["id"])[0]


def test_pages_over_http(client):
    db, prop, *_ = client.env
    seed(db, prop, 3, lines=("ready",))
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    opened = client.get(f"{base}/orders?page=1&page_size=2").json()["data"]
    assert opened["total"] == 3 and len(opened["items"]) == 2 and opened["counts"]["ready"] == 3
    hist = client.get(f"{base}/order-history?page=1&days=0&status=open").json()["data"]
    assert hist["total"] == 3 and hist["page_size"] == 25
    assert len(client.get(f"{base}/orders").json()["data"]) == 3                 # without a page: the old shape


def test_only_an_order_with_nothing_on_it_can_be_deleted(client, taken):
    db, prop, *_ = client.env
    jollof, star, bread, t1 = kitchen_ready(db, prop)
    empty = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "restaurant", "table_id": t1["id"]})
    base = "/api/v1/hospitality/orders"
    client.state["org"] = _payload("sales_agent", {"kitchen": True})
    assert client.delete(f"{base}/{empty['id']}").status_code == 403
    client.state["org"] = _payload("sales_agent", {"pos_cashier": True})
    assert client.delete(f"{base}/{empty['id']}").status_code == 200
    assert not [o for o in db.t["pos_orders"] if o["id"] == empty["id"]]
    assert db.t["audit_logs"][-1]["action"] == "pos_order.deleted"
    full = order_with(db, prop, t1, [(jollof, 1)])                      # the table is free again
    with pytest.raises(hosp.HospError):
        orders.delete_order(db, ORG, USER, full["id"])
    orders.send(db, ORG, USER, full["id"])
    orders.void_order(db, ORG, USER, full["id"], "guest left")          # cancelled after sending: the record stays
    with pytest.raises(hosp.HospError):
        orders.delete_order(db, ORG, USER, full["id"])
    paid = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "restaurant"})
    db.t["pos_orders"][-1]["status"] = "paid"
    with pytest.raises(hosp.HospError):
        orders.delete_order(db, ORG, USER, paid["id"])


def test_an_order_taker_takes_sends_and_serves_but_never_touches_money(client, taken):
    db, prop, *_ = client.env
    jollof, star, bread, t1 = kitchen_ready(db, prop)
    staff_row(db, USER, "Ngozi", order_taker=True)
    client.state["org"] = _payload("sales_agent", {"order_taker": True})
    base, p = "/api/v1/hospitality/orders", f"/api/v1/hospitality/properties/{prop['id']}"
    made = client.post(f"{p}/orders", json={"outlet": "restaurant", "table_id": t1["id"]})
    assert made.status_code == 200
    oid = made.json()["data"]["id"]
    line = client.post(f"{base}/{oid}/lines", json={"menu_item_id": jollof["id"], "quantity": 2}).json()["data"]["lines"][0]
    noted = client.patch(f"/api/v1/hospitality/order-lines/{line['id']}", json={"note": "No pepper"}).json()["data"]["lines"][0]
    assert noted["note"] == "No pepper" and noted["quantity"] == 2 and noted["made_at"] == "Main kitchen"
    assert client.patch(f"/api/v1/hospitality/order-lines/{line['id']}", json={}).status_code == 422
    assert client.post(f"{base}/{oid}/send").status_code == 200
    assert client.patch(f"/api/v1/hospitality/order-lines/{line['id']}", json={"note": "late"}).status_code != 200
    status = f"/api/v1/hospitality/order-lines/{line['id']}/status"
    assert client.post(status, json={"status": "ready"}).status_code == 403          # the kitchen says when it is ready
    assert client.post(status, json={"status": "served"}).status_code == 403         # not before it is ready
    for url, body in [(f"{base}/{oid}/settle", {"mode": "pay", "method": "cash"}), (f"{base}/{oid}/void", {"reason": "left"}),
                      (f"/api/v1/hospitality/order-lines/{line['id']}/void", {"reason": "left"})]:
        assert client.post(url, json=body).status_code == 403, url
    assert client.get(f"{p}/order-history").status_code == 403
    assert client.get(f"{p}/kitchen").status_code == 403
    orders.set_line_status(db, ORG, USER, line["id"], "ready")
    mine = client.get(f"{p}/my-orders").json()["data"]
    assert [o["state"] for o in mine] == ["ready"] and mine[0]["lines"][0]["note"] == "No pepper" and mine[0]["table_name"] == t1["name"]
    tables = client.get(f"{p}/floor").json()["data"]["tables"]
    assert next(t for t in tables if t["id"] == t1["id"])["order"]["taken_by"] == "Ngozi"
    assert client.post(status, json={"status": "served"}).status_code == 200


def test_an_order_taker_deletes_only_an_empty_order_of_their_own(client, taken):
    db, prop, *_ = client.env
    kitchen_ready(db, prop)
    other = orders.open_order(db, ORG, NGOZI, prop["id"], {"outlet": "restaurant"})
    own = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "restaurant"})
    client.state["org"] = _payload("sales_agent", {"order_taker": True})
    assert client.delete(f"/api/v1/hospitality/orders/{other['id']}").status_code == 403
    assert client.delete(f"/api/v1/hospitality/orders/{own['id']}").status_code == 200
