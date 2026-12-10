"""POS-1: sales points - who may sell where, which bar or kitchen gets each line, a point's own stock, and moving stock to it."""
import uuid

import pytest

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_report_service as hsr
from app.services import hospitality_stock_service as hs
from app.services import orders_service as orders
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, _payload  # noqa: F401  (fixtures are reused)
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, level, kitchen_ready  # noqa: F401

ROOF = "a4444444-4444-4444-8444-444444444444"
NGOZI, ADA = "c1111111-1111-4111-8111-111111111111", "c2222222-2222-4222-8222-222222222222"


def who(user_id=NGOZI, template="staff", **perms):
    return {"org_id": ORG, "id": user_id, "roles": {"template": template, "permissions": perms}}


def staff_row(db, user_id, name, **perms):
    db.t.setdefault("users", []).append({"id": user_id, "org_id": ORG, "full_name": name, "is_active": True,
                                         "roles": {"template": "staff", "permissions": perms}})


def scene(db, prop, beer_up=5):
    """T1 has no point; Restaurant uses the main bar; Rooftop has its own bar with its own beer."""
    jollof, star, bread, t1 = kitchen_ready(db, prop)
    db.t["stock_levels"].append({"org_id": ORG, "item_id": f"si-{BEER}", "location_id": ROOF, "on_hand": beer_up, "held": 0, "sold_pending": 0})
    staff_row(db, NGOZI, "Ngozi", pos_cashier=True)
    staff_row(db, ADA, "Ada", front_desk=True)
    lounge = rest.create_section(db, ORG, prop["id"], {"name": "Restaurant"})
    roof = rest.create_section(db, ORG, prop["id"], {"name": "Rooftop", "drinks_source": "own", "bar_location_id": ROOF})
    r1 = rest.create_table(db, ORG, prop["id"], {"name": "R1", "section_id": roof["id"]})
    return jollof, star, lounge, roof, r1


def order_with(db, prop, table, items, **extra):
    o = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "restaurant", **({"table_id": table["id"]} if table else {}), **extra})
    for item, q in items:
        o = orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": item["id"], "quantity": q})
    return o


def test_own_bar_takes_its_own_drinks_and_gets_its_own_tickets(env, taken):
    db, prop, *_ = env
    jollof, star, _lounge, roof, r1 = scene(db, prop)
    o = order_with(db, prop, r1, [(jollof, 1), (star, 2)])
    orders.send(db, ORG, USER, o["id"])
    assert level(db, BEER, BAR) == 24 and level(db, BEER, ROOF) == 3            # from the rooftop's own bar
    assert level(db, RICE, KITCHEN) < 2500                                       # food still from the main kitchen
    assert orders.kitchen(db, ORG, prop["id"], "bar") == []                      # the main bar sees nothing
    own = orders.kitchen(db, ORG, prop["id"], "bar", roof["id"])
    assert [ln["name"] for ln in own[0]["lines"]] == ["Star beer"] and own[0]["section_name"] == "Rooftop"
    food = orders.kitchen(db, ORG, prop["id"], "kitchen")
    assert food[0]["section_name"] == "Rooftop" and "taken_by" in food[0]


def test_other_points_use_the_main_bar(env, taken):
    db, prop, *_ = env
    _j, star, restaurant, _roof, _r1 = scene(db, prop)
    o = order_with(db, prop, None, [(star, 2)], section_id=restaurant["id"])
    orders.send(db, ORG, USER, o["id"])
    assert level(db, BEER, BAR) == 22 and level(db, BEER, ROOF) == 5
    assert len(orders.kitchen(db, ORG, prop["id"], "bar")) == 1


def test_portions_come_from_the_points_own_bar(env, taken):
    db, prop, *_ = env
    _j, star, restaurant, roof, r1 = scene(db, prop, beer_up=1)
    menu = {m["name"]: m for m in rest.list_menu(db, ORG, prop["id"], section_id=roof["id"])}
    assert menu["Star beer"]["portions"] == 1
    assert {m["name"]: m for m in rest.list_menu(db, ORG, prop["id"], section_id=restaurant["id"])}["Star beer"]["portions"] == 24
    with pytest.raises(hosp.HospError) as e:
        order_with(db, prop, r1, [(star, 2)])
    assert e.value.code == "STOCK_SHORT"


def test_wasted_drinks_come_out_of_the_own_bar(env, taken):
    db, prop, *_ = env
    _j, star, _restaurant, _roof, r1 = scene(db, prop)
    o = order_with(db, prop, r1, [(star, 1)])
    orders.send(db, ORG, USER, o["id"])
    orders.void_order(db, ORG, USER, o["id"], "Dropped")
    assert level(db, BEER, ROOF) == 4 and level(db, BEER, BAR) == 24


def test_who_sees_which_points(env):
    db, prop, *_ = env
    *_x, restaurant, roof, _r1 = scene(db, prop)
    manager = who(template="owner")
    assert sp.access(db, who(front_desk=True), prop["id"]) == sp.ALL             # nobody is chosen yet
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    mine = sp.access(db, who(NGOZI, pos_cashier=True), prop["id"])
    assert mine.can(roof["id"]) and not mine.can(restaurant["id"]) and not mine.can(None) and not mine.rooms
    other = sp.access(db, who(ADA, front_desk=True), prop["id"])
    assert other.can(restaurant["id"]) and not other.can(roof["id"]) and other.can(None) and other.rooms
    assert sp.access(db, manager, prop["id"]) == sp.ALL
    shown = sp.overview(db, who(NGOZI, pos_cashier=True), prop["id"])
    assert [p["name"] for p in shown["points"]] == ["Rooftop"] and "staff" not in shown and "staff_ids" not in shown["points"][0]
    assert [s["name"] for s in shown["stations"]] == ["Main kitchen", "Rooftop bar"]
    full = sp.overview(db, manager, prop["id"])
    assert [s["name"] for s in full["stations"]] == ["Main kitchen", "Main bar", "Rooftop bar"]
    assert {u["name"] for u in full["staff"]} == {"Ada", "Ngozi"}


def test_a_chosen_person_only_sees_and_opens_their_own_orders(env, taken):
    db, prop, *_ = env
    jollof, _s, restaurant, roof, r1 = scene(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI]})
    up = order_with(db, prop, r1, [(jollof, 1)])
    down = order_with(db, prop, None, [(jollof, 1)], section_id=restaurant["id"])
    orders.send(db, ORG, USER, up["id"])
    orders.send(db, ORG, USER, down["id"])
    mine = sp.access(db, who(NGOZI, pos_cashier=True), prop["id"])
    assert [o["id"] for o in orders.list_orders(db, ORG, prop["id"], "open", mine)] == [up["id"]]
    assert [t["order_id"] for t in orders.kitchen(db, ORG, prop["id"], "kitchen", None, mine)] == [up["id"]]
    with pytest.raises(hosp.HospError) as e:
        sp.need(mine, orders._order(db, ORG, down["id"]))
    assert e.value.http_status == 403 if hasattr(e.value, "http_status") else e.value.code == "FORBIDDEN"
    with pytest.raises(hosp.HospError):
        sp.new_order_check(db, ORG, prop["id"], mine, {"outlet": "restaurant", "section_id": restaurant["id"]})
    with pytest.raises(hosp.HospError):
        sp.new_order_check(db, ORG, prop["id"], mine, {"outlet": "room_service"})
    sp.new_order_check(db, ORG, prop["id"], mine, {"outlet": "restaurant", "table_id": r1["id"]})


def test_set_up_rules(env):
    db, prop, *_ = env
    *_x, restaurant, roof, _r1 = scene(db, prop)
    for body in ({"drinks_source": "own"},                                        # no stock place
                 {"drinks_source": "own", "bar_location_id": BAR},               # the main bar's place
                 {"drinks_source": "own", "bar_location_id": ROOF},              # another point's place
                 {"staff_mode": "chosen"},                                        # nobody chosen
                 {"staff_ids": [str(uuid.uuid4())]}):                             # a stranger
        with pytest.raises(hosp.HospError):
            rest.update_section(db, ORG, restaurant["id"], body)
    rest.update_section(db, ORG, roof["id"], {"drinks_source": "main"})
    assert sp.overview(db, who(template="owner"), prop["id"])["points"][1]["drinks_source"] == "main"


def test_room_orders_go_where_set_up_says(env, taken):
    db, prop, *_ = env
    _j, star, restaurant, roof, _r1 = scene(db, prop)
    points = sp.rows(db, ORG, prop["id"])
    room = {"outlet": "room_service", "section_id": None}
    assert sp.station_for(room, "bar", points, hosp.get_settings(db, ORG, prop["id"])) is None
    owner = who(template="owner")
    with pytest.raises(hosp.HospError):
        sp.set_room_orders(db, owner, prop["id"], {"drinks_point_id": restaurant["id"]})   # no own bar
    sp.set_room_orders(db, owner, prop["id"], {"drinks_point_id": roof["id"]})
    s = hosp.get_settings(db, ORG, prop["id"])
    assert sp.station_for(room, "bar", points, s) == str(roof["id"]) and sp.station_for(room, "restaurant", points, s) is None


def test_stock_of_a_points_own_bar(env, fake_stock):
    db, prop, *_ = env
    *_x, restaurant, roof, _r1 = scene(db, prop)
    own = hs.list_items(db, ORG, prop["id"], point_id=roof["id"])
    assert [(i["label"], i["on_hand"]) for i in own] == [("Star beer", 5)]
    hs.receive_item(db, ORG, USER, prop["id"], {"product_id": BEER, "quantity": 6, "point_id": roof["id"]})
    assert fake_stock[-1]["location_id"] == ROOF
    with pytest.raises(hosp.HospError):
        hs.receive_item(db, ORG, USER, prop["id"], {"product_id": RICE, "quantity": 1, "point_id": roof["id"]})
    with pytest.raises(hosp.HospError):
        hs.list_items(db, ORG, prop["id"], point_id=restaurant["id"])
    report = hsr.stock_value(db, ORG, prop["id"])
    assert sorted((r["on_hand"], r["place"]) for r in report["items"] if r["product_id"] == BEER) == [(5, "Rooftop bar"), (24, None)]


def test_move_stock_to_a_points_bar(env, monkeypatch):
    db, prop, *_ = env
    *_x, restaurant, roof, _r1 = scene(db, prop)
    from app.services import stock_transfer_service as transfers
    seen = []
    monkeypatch.setattr(transfers, "send", lambda d, o, u, body: seen.append(body) or {"id": "t1", "lines": [{"id": "l1"}]})
    monkeypatch.setattr(transfers, "receive", lambda d, o, u, tid, lines: seen.append((tid, lines)))
    db.t["stock_batches"] = [{"id": "b1", "org_id": ORG, "product_id": BEER, "location_id": BAR, "qty_remaining": 10, "expiry_date": "2027-05-01"}]
    out = sp.move_stock(db, ORG, USER, prop["id"], roof["id"], BEER, 4)
    assert out["moved"] == 4 and seen[0]["from_location_id"] == BAR and seen[0]["to_location_id"] == ROOF
    assert seen[1] == ("t1", [{"line_id": "l1", "quantity": 4}])
    assert sorted((b["location_id"], b["qty_remaining"]) for b in db.t["stock_batches"]) == [(BAR, 6), (ROOF, 4)]
    sp.move_stock(db, ORG, USER, prop["id"], roof["id"], BEER, 1, back=True)
    assert seen[2]["from_location_id"] == ROOF
    with pytest.raises(hosp.HospError):
        sp.move_stock(db, ORG, USER, prop["id"], restaurant["id"], BEER, 1)


def test_over_http_set_up_and_a_chosen_cashier(client, taken):
    db, prop, *_ = client.env
    jollof, _s, restaurant, roof, r1 = scene(db, prop)
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    me = _payload("staff", {"pos_cashier": True})
    db.t["users"].append({"id": USER, "org_id": ORG, "full_name": "Tunde", "is_active": True, "roles": me["roles"]})
    r = client.patch(f"/api/v1/hospitality/sections/{roof['id']}", json={"staff_mode": "chosen", "staff_ids": [USER]})
    assert r.status_code == 200, r.text
    assert client.put(f"{base}/room-orders", json={"drinks_point_id": roof["id"], "food_point_id": None}).status_code == 200
    down = order_with(db, prop, None, [(jollof, 1)], section_id=restaurant["id"])
    client.state["org"] = me
    data = client.get(f"{base}/sales-points").json()["data"]
    assert [p["name"] for p in data["points"]] == ["Rooftop"] and data["restricted"] is True
    assert client.get(f"/api/v1/hospitality/orders/{down['id']}").status_code == 403
    assert client.post(f"/api/v1/hospitality/orders/{down['id']}/send").status_code == 403
    assert client.post(f"{base}/orders", json={"outlet": "restaurant", "section_id": restaurant["id"]}).status_code == 403
    mine = client.post(f"{base}/orders", json={"outlet": "restaurant", "table_id": r1["id"]})
    assert mine.status_code == 200 and mine.json()["data"]["section_name"] == "Rooftop"
    assert [o["id"] for o in client.get(f"{base}/orders").json()["data"]] == [mine.json()["data"]["id"]]
    assert client.get(f"{base}/kitchen", params={"place": "bar", "point_id": roof["id"]}).status_code == 200
    assert client.get(f"{base}/order-history").status_code == 200 and client.get(f"{base}/guest-orders").status_code == 200
    assert client.get(f"{base}/pending").status_code == 200
    assert client.put(f"{base}/room-orders", json={}).status_code == 403
