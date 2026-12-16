"""LIVE-1: Live orders - every order not served yet, with its stage, wait time and late flag."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import hospitality_service as hosp
from app.services import live_orders_service as lo
from app.services import sales_points_service as sp
from tests.unit.test_hosp_2a import ORG, USER, client, env  # noqa: F401  (fixtures are reused)

NOW = datetime(2027, 1, 12, 14, 30, tzinfo=timezone.utc)
_n = [0]


def at(mins):
    return (NOW - timedelta(minutes=mins)).isoformat()


def order(db, prop, number, table="T1", outlet="restaurant", status="open", section=None, by=None):
    _n[0] += 1
    oid = f"o{_n[0]}"
    db.t.setdefault("pos_orders", []).append({"id": oid, "org_id": ORG, "property_id": str(prop["id"]), "number": number, "outlet": outlet, "table_name": table,
                                              "status": status, "section_id": section, "opened_by": by})
    return oid


def line(db, oid, name, status, sent=None, outlet="kitchen", qty=1):
    _n[0] += 1
    db.t.setdefault("pos_order_lines", []).append({"id": f"l{_n[0]}", "org_id": ORG, "order_id": oid, "name": name, "quantity": qty, "outlet": outlet, "status": status,
                                                   "sent_at": at(sent) if sent is not None else None, "created_at": at(sent or 0)})


def get(db, prop, place="all", acc=sp.ALL):
    return lo.live(db, ORG, prop["id"], place, acc, NOW)


@pytest.fixture(autouse=True)
def clean(env):
    db, prop, *_ = env
    for t in ("pos_orders", "pos_order_lines"):
        db.t[t] = []
    return db, prop


def test_nothing_live_is_an_empty_board(clean):
    db, prop = clean
    r = get(db, prop)
    assert r["orders"] == [] and r["counts"]["live"] == 0 and r["late_minutes"] == {"kitchen": 15, "bar": 15}


def test_stage_is_the_earliest_item_still_to_serve(clean):
    db, prop = clean
    a = order(db, prop, "A1")
    line(db, a, "Jollof", "ready", 9)
    line(db, a, "Fish", "preparing", 9)
    line(db, a, "Salad", "served", 9)
    b = order(db, prop, "B1")
    line(db, b, "Soup", "sent", 3)
    c = order(db, prop, "C1")
    line(db, c, "Rice", "ready", 2)
    r = get(db, prop)
    st = {o["number"]: o["stage"] for o in r["orders"]}
    assert st == {"A1": "preparing", "B1": "in_kitchen", "C1": "ready"}
    assert r["counts"] | {} == {**r["counts"]} and r["counts"]["in_kitchen"] == 1 and r["counts"]["preparing"] == 1 and r["counts"]["ready"] == 1


def test_oldest_first_with_wait_minutes(clean):
    db, prop = clean
    for num, m in (("N1", 4), ("N2", 12), ("N3", 8)):
        line(db, order(db, prop, num), "x", "sent", m)
    r = get(db, prop)
    assert [o["number"] for o in r["orders"]] == ["N2", "N3", "N1"]
    assert [o["wait_minutes"] for o in r["orders"]] == [12, 8, 4]
    assert r["counts"]["average_wait"] == 8


def test_late_uses_the_late_time_of_each_place(clean):
    db, prop = clean
    hosp.update_settings(db, ORG, prop["id"], {"late_minutes_bar": 5, "late_minutes_kitchen": 20})
    k = order(db, prop, "K1")
    line(db, k, "Stew", "preparing", 18)                                   # kitchen: 18 < 20, not late
    b = order(db, prop, "B1", outlet="bar")
    line(db, b, "Beer", "sent", 6, outlet="bar")                           # bar: 6 >= 5, late
    r = get(db, prop)
    late = {o["number"]: o["late"] for o in r["orders"]}
    assert late == {"K1": False, "B1": True} and r["counts"]["late"] == 1 and r["late_minutes"] == {"kitchen": 20, "bar": 5}


def test_a_ready_item_still_waiting_to_be_carried_counts_as_waiting(clean):
    db, prop = clean
    line(db, order(db, prop, "R1"), "Rice", "ready", 16)
    assert get(db, prop)["orders"][0]["late"] is True


def test_place_filter_keeps_only_that_places_items_and_stage(clean):
    db, prop = clean
    o = order(db, prop, "M1")
    line(db, o, "Rice", "sent", 10)
    line(db, o, "Beer", "ready", 10, outlet="bar")
    assert get(db, prop, "bar")["orders"][0]["stage"] == "ready"
    assert get(db, prop, "kitchen")["orders"][0]["stage"] == "in_kitchen"
    both = get(db, prop)["orders"][0]
    assert both["places"] == ["bar", "kitchen"] and both["stage"] == "in_kitchen" and len(both["lines"]) == 2


def test_detail_lines_include_served_items(clean):
    db, prop = clean
    o = order(db, prop, "D1")
    line(db, o, "Rice", "served", 10)
    line(db, o, "Fish", "preparing", 10)
    assert {x["name"]: x["status"] for x in get(db, prop)["orders"][0]["lines"]} == {"Rice": "served", "Fish": "preparing"}


def test_hidden_when_fully_served_cancelled_or_not_sent(clean):
    db, prop = clean
    line(db, order(db, prop, "S1"), "Rice", "served", 30)
    line(db, order(db, prop, "V1", status="void"), "Rice", "sent", 30)
    line(db, order(db, prop, "Dr1"), "Rice", "new", None)
    line(db, order(db, prop, "X1"), "Rice", "void", 30)
    assert get(db, prop)["orders"] == []


def test_other_hotels_and_other_sales_points_are_not_shown(clean):
    db, prop = clean
    line(db, order(db, prop, "P1", section="sec-a"), "Rice", "sent", 5)
    line(db, order(db, prop, "P2", section="sec-b"), "Rice", "sent", 5)
    other = order(db, prop, "Z9")
    next(x for x in db.t["pos_orders"] if x["id"] == other)["property_id"] = "another-property"
    line(db, other, "Rice", "sent", 5)
    r = get(db, prop, "all", sp.Access(frozenset({"sec-a"}), True))
    assert [o["number"] for o in r["orders"]] == ["P1"]


def test_items_carry_their_note_and_own_station(clean):
    """KITCHEN-MERGE-1: the board shows the cook's note and knows which own bar or kitchen makes each item."""
    db, prop = clean
    db.t["hotel_sections"] = [{"id": "pool", "org_id": ORG, "property_id": str(prop["id"]), "name": "Pool", "is_active": True,
                               "drinks_source": "own", "bar_location_id": "loc-pool", "food_source": "main"}]
    o = order(db, prop, "N1", section="pool")
    line(db, o, "Star beer", "sent", 4, outlet="bar")
    line(db, o, "Fish", "sent", 4)
    next(x for x in db.t["pos_order_lines"] if x["name"] == "Fish")["note"] = "No pepper"
    ls = {x["name"]: x for x in get(db, prop)["orders"][0]["lines"]}
    assert ls["Fish"]["note"] == "No pepper" and ls["Fish"]["point_id"] is None
    assert ls["Star beer"]["point_id"] == "pool"


def test_one_own_station_or_the_main_one(clean):
    db, prop = clean
    db.t["hotel_sections"] = [{"id": "pool", "org_id": ORG, "property_id": str(prop["id"]), "name": "Pool", "is_active": True,
                               "drinks_source": "own", "bar_location_id": "loc-pool", "food_source": "main"}]
    line(db, order(db, prop, "P1", section="pool"), "Star beer", "sent", 4, outlet="bar")
    line(db, order(db, prop, "M1"), "Gulder", "preparing", 6, outlet="bar")
    pool = lo.live(db, ORG, prop["id"], "bar", sp.ALL, NOW, "pool")
    main = lo.live(db, ORG, prop["id"], "bar", sp.ALL, NOW, "main")
    both = lo.live(db, ORG, prop["id"], "bar", sp.ALL, NOW, None)
    assert [o["number"] for o in pool["orders"]] == ["P1"] and pool["counts"]["in_kitchen"] == 1
    assert [o["number"] for o in main["orders"]] == ["M1"] and main["counts"]["preparing"] == 1
    assert len(both["orders"]) == 2


def test_bad_place_is_refused(clean):
    db, prop = clean
    with pytest.raises(hosp.HospError):
        get(db, prop, "garden")


def test_late_time_is_a_setting_with_limits(clean):
    db, prop = clean
    assert hosp.get_settings(db, ORG, prop["id"])["late_minutes_kitchen"] == 15
    with pytest.raises(hosp.HospError):
        hosp.update_settings(db, ORG, prop["id"], {"late_minutes_bar": 0})
    with pytest.raises(hosp.HospError):
        hosp.update_settings(db, ORG, prop["id"], {"late_minutes_kitchen": 999})
    assert hosp.update_settings(db, ORG, prop["id"], {"late_minutes_bar": 8})["late_minutes_bar"] == 8


def test_who_may_open_live_orders_over_http(client):
    from tests.unit.test_hosp_2a import _payload
    db, prop, *_ = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}/live-orders"
    line(db, order(db, prop, "H1"), "Rice", "sent", 5)
    for who in ({"kitchen": True}, {"order_taker": True}, {"pos_cashier": True}):
        client.state["org"] = _payload("sales_agent", who)
        r = client.get(base)
        assert r.status_code == 200 and r.json()["data"]["counts"]["live"] == 1
    client.state["org"] = _payload("sales_agent", {})
    assert client.get(base).status_code == 403
    client.state["org"] = _payload("owner")
    assert client.get(base + "?place=bar").json()["data"]["counts"]["live"] == 0
    assert client.get(base + "?place=garden").status_code == 422
