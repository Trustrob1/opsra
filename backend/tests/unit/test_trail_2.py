"""TRAIL-2: Sales by sales point on the Orders history: a card per point, how much of it was rung up from another point's till,
and a filter for those orders. Nothing changes for a hotel without sales points."""
from app.services import order_pages_service as pages
from app.services import restaurant_service as rest
from tests.unit.test_hosp_2a import ORG, USER, DB, client, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, level, kitchen_ready  # noqa: F401
from tests.unit.test_pos_1 import ADA, NGOZI, scene
from tests.unit.test_pos_2 import seed


def pts(db, prop):
    jollof, star, restaurant, roof, r1 = scene(db, prop)
    rest.update_section(db, ORG, roof["id"], {"staff_mode": "chosen", "staff_ids": [NGOZI], "sold_from_ids": [restaurant["id"]]})
    return restaurant, roof


def test_cards_split_own_and_rung_up_from_another_point(env):
    db, prop, *_ = env
    restaurant, roof = pts(db, prop)
    seed(db, prop, 2, status="paid", total=5000, section=restaurant["id"], start=10, opened_by=ADA, lines=("served",), section_name="Restaurant")
    seed(db, prop, 1, status="paid", total=8000, section=roof["id"], start=20, opened_by=NGOZI, lines=("served",), section_name="Rooftop")
    seed(db, prop, 2, status="paid", total=3000, section=roof["id"], start=30, opened_by=ADA, lines=("served",), section_name="Rooftop")      # Ada rang up the Rooftop
    seed(db, prop, 1, status="void", total=0, section=roof["id"], start=40, opened_by=ADA, lines=("void",), section_name="Rooftop")
    got = pages.history_page(db, ORG, prop["id"])
    cards = {c["name"]: c for c in got["by_point"]}
    assert cards["Restaurant"]["total_kobo"] == 10000 and cards["Restaurant"]["orders"] == 2 and cards["Restaurant"]["elsewhere_kobo"] == 0
    r = cards["Rooftop"]
    assert r["total_kobo"] == 14000 and r["orders"] == 3 and r["elsewhere_kobo"] == 6000 and r["elsewhere_orders"] == 2 and r["elsewhere_from"] == ["Restaurant"]
    assert {i["rung_up_from"] for i in got["items"] if i["id"].startswith("paid-3")} == {"Restaurant"}


def test_the_cards_ignore_the_point_filter_but_the_list_follows_it(env):
    db, prop, *_ = env
    restaurant, roof = pts(db, prop)
    seed(db, prop, 2, status="paid", total=5000, section=restaurant["id"], start=10, opened_by=ADA, lines=("served",), section_name="Restaurant")
    seed(db, prop, 2, status="paid", total=3000, section=roof["id"], start=30, opened_by=ADA, lines=("served",), section_name="Rooftop")
    one = pages.history_page(db, ORG, prop["id"], point_id=roof["id"])
    assert one["total"] == 2 and len(one["by_point"]) == 2                       # the other card is still there
    via = pages.history_page(db, ORG, prop["id"], via="elsewhere")
    assert via["total"] == 2 and all(i["rung_up_from"] == "Restaurant" for i in via["items"]) and via["total_kobo"] == 6000
    assert pages.history_page(db, ORG, prop["id"], via="elsewhere", point_id=restaurant["id"])["total"] == 0


def test_a_hotel_without_sales_points_gets_no_cards(env):
    db, prop, *_ = env
    seed(db, prop, 2, status="paid", total=5000, start=10, lines=("served",))
    got = pages.history_page(db, ORG, prop["id"])
    assert got["by_point"] == [] and got["total"] == 2 and all(i["rung_up_from"] is None for i in got["items"])


def test_route_accepts_the_filter(env, client):
    db, prop, *_ = env
    restaurant, roof = pts(db, prop)
    seed(db, prop, 1, status="paid", total=3000, section=roof["id"], start=30, opened_by=ADA, lines=("served",), section_name="Rooftop")
    r = client.get(f"/api/v1/hospitality/properties/{prop['id']}/order-history?page=1&via=elsewhere")
    assert r.status_code == 200 and r.json()["data"]["total"] == 1 and r.json()["data"]["by_point"]
    assert client.get(f"/api/v1/hospitality/properties/{prop['id']}/order-history?page=1&via=nope").status_code == 422
