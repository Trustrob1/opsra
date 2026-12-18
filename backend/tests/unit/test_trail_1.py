"""TRAIL-1: where one order went (who did what and when, where it counted, which stock moved) and the 'rung up from' note on a Lounge order."""
from app.services import order_trail_service as trail
from app.services import orders_service as orders
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, level, kitchen_ready  # noqa: F401
from tests.unit.test_pos_1 import ADA, NGOZI, ROOF, order_with, scene, who


def rooftop_order(db, prop, star, restaurant, roof, r1):
    """Ada (the Restaurant's open cashier) rings up a Rooftop order; the Rooftop is Ngozi's, and lists the Restaurant."""
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI], "sold_from_ids": [restaurant["id"]]})
    o = order_with(db, prop, r1, [(star, 2)], guest_name="Mr. Bello")
    for r in db.t["pos_orders"]:
        if r["id"] == o["id"]:
            r["opened_by"] = ADA
    return o


def test_the_trail_names_who_did_what_and_where_it_counted(env, taken):
    db, prop, *_ = env
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    o = rooftop_order(db, prop, star, restaurant, roof, r1)
    orders.send(db, ORG, USER, o["id"])
    for ln in db.t["pos_order_lines"]:
        if ln["order_id"] == o["id"]:
            ln.update({"status": "ready", "ready_at": "2099-01-01T20:21:00+00:00", "ready_by": NGOZI})
    db.t.setdefault("stock_locations", []).append({"id": ROOF, "org_id": ORG, "name": "Rooftop bar"})
    db.t.setdefault("stock_moves", []).append({"org_id": ORG, "item_id": f"si-{BEER}", "location_id": ROOF, "d_on_hand": -2, "kind": "adjust",
                                               "reason": f"Other: Restaurant order #{o['number']}, R1", "created_at": "2099-01-01T20:14:00+00:00"})
    t = trail.trail(db, ORG, o["id"])
    kinds = [e["kind"] for e in t["events"]]
    assert kinds[0] == "opened" and "sent" in kinds and kinds[-1] == "ready"
    opened = t["events"][0]
    assert opened["by"] == "Ada" and "Rooftop" in opened["title"] and "from the Restaurant till" in opened["detail"] and "Mr. Bello" in opened["detail"]
    assert [e for e in t["events"] if e["kind"] == "ready"][0]["by"] == "Ngozi"
    assert t["counted"]["sale_for"] == "Rooftop" and t["counted"]["rung_up_from"] == "Restaurant"
    assert t["stock_used"] == [{"item": "Star beer", "place": "Rooftop bar", "quantity": 2}] and t["counted"]["stock_from"] == ["Rooftop bar"]


def test_stock_of_another_order_number_is_not_mixed_in(env, taken):
    db, prop, *_ = env
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    o = rooftop_order(db, prop, star, restaurant, roof, r1)
    db.t.setdefault("stock_moves", []).extend([
        {"org_id": ORG, "item_id": f"si-{BEER}", "location_id": ROOF, "d_on_hand": -9, "reason": f"Other: Restaurant order #{o['number']}0", "created_at": "2099-01-01T00:00:00+00:00"},
        {"org_id": ORG, "item_id": f"si-{BEER}", "location_id": ROOF, "d_on_hand": 5, "reason": f"Other: Restaurant order #{o['number']}", "created_at": "2099-01-01T00:00:00+00:00"}])
    assert trail.trail(db, ORG, o["id"])["stock_used"] == []          # #10 is not #1, and a put-back is not "used"


def test_rung_up_from_is_only_set_for_another_points_order(env):
    db, prop, *_ = env
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    o = rooftop_order(db, prop, star, restaurant, roof, r1)
    row = next(r for r in db.t["pos_orders"] if r["id"] == o["id"])
    assert sp.opened_from(db, ORG, prop["id"], row) == "Restaurant"
    row["opened_by"] = NGOZI                                          # Ngozi is chosen at the Rooftop: her own point
    assert sp.opened_from(db, ORG, prop["id"], row) is None
    assert orders.get_order(db, ORG, o["id"])["rung_up_from"] is None
    row["opened_by"] = ADA
    assert orders.get_order(db, ORG, o["id"])["rung_up_from"] == "Restaurant"


def test_a_hotel_without_chosen_staff_points_sees_nothing_new(env):
    db, prop, *_ = env
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    o = order_with(db, prop, r1, [(star, 1)])
    row = next(r for r in db.t["pos_orders"] if r["id"] == o["id"])
    row["opened_by"] = ADA
    assert sp.opened_from(db, ORG, prop["id"], row) is None
    assert orders.get_order(db, ORG, o["id"])["rung_up_from"] is None


def test_route_is_for_cashiers_and_managers_only(env, client, taken):
    db, prop, *_ = env
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    o = rooftop_order(db, prop, star, restaurant, roof, r1)
    client.state["org"] = who(NGOZI, pos_waiter=True)
    assert client.get(f"/api/v1/hospitality/orders/{o['id']}/trail").status_code == 403
    client.state["org"] = _payload("owner")
    r = client.get(f"/api/v1/hospitality/orders/{o['id']}/trail")
    assert r.status_code == 200 and r.json()["data"]["order"]["number"] == o["number"]
