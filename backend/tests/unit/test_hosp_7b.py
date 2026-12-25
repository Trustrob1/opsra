"""HOSP-7b: reconciliation (sales vs stock per place and day) and the hotel dashboard."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import hospitality_dashboard_service as dash
from app.services import hospitality_recon_service as recon
from app.services import orders_service as orders
from tests.unit.test_hosp_2a import ORG, USER, client, env, fixed_today, _payload, book, d  # noqa: F401
from tests.unit.test_hosp_5b import move, costed, ago  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, kitchen_ready, level, new_order, checked_in  # noqa: F401


@pytest.fixture
def bar(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 100, BAR)
    costed(db, BEER, "500.00")
    return db, prop


def test_the_bar_sold_31_but_stock_fell_36(bar):
    db, prop = bar
    move(db, BEER, BAR, "adjust", -31, 69, "Other: Restaurant order #1, Table 2", days=0)
    move(db, BEER, BAR, "adjust", -5, 64, "Other", days=0)                              # taken out by hand, no reason that explains it
    move(db, BEER, BAR, "adjust", -9, 55, "Other: Restaurant order #0", days=1)         # yesterday: not in today's figures
    r = recon.reconcile(db, ORG, prop["id"])
    bar_place = next(p for p in r["places"] if p["kind"] == "drink")
    row = bar_place["items"][0]
    assert (row["sold"], row["fell"], row["unexplained"], row["status"]) == (31, 36, 5, "check")
    assert row["value"] == 2500 and row["unexplained_label"] == "5 pcs" and bar_place["to_check"] == 1 and r["flags"] == 1
    y = recon.reconcile(db, ORG, prop["id"], recon.today() - timedelta(days=1))
    assert y["places"][0]["items"][0]["status"] == "ok" and y["flags"] == 0
    text = recon.needs_decision(db, ORG, prop["id"], 3)[0]["text"]
    assert text == "Today: Bar sold 31 of Star beer but stock fell by 36." or "sold 31 pcs" in text and "fell by 36 pcs" in text


def test_recorded_reasons_explain_stock_that_left_but_count_shortages_do_not(bar):
    db, prop = bar
    move(db, BEER, BAR, "adjust", -3, 97, "Damaged: Wastage, order #4: dropped", days=0)       # wastage: explained
    move(db, BEER, BAR, "adjust", -2, 95, "Lost or stolen", days=0)                              # recorded loss: explained
    move(db, BEER, BAR, "adjust", -10, 85, "Other: Mini-bar restock, room 204", days=0)          # mini-bars: explained
    move(db, BEER, BAR, "transfer_out", -4, 81, None, days=0)                                    # moved to another place: explained
    move(db, BEER, BAR, "adjust", -3, 78, "Stock count: Count of 2026-12-03", days=0)           # found short at a count: not explained
    move(db, BEER, BAR, "adjust", 6, 84, "Found", days=0)                                        # a gain never hides a loss
    row = recon.reconcile(db, ORG, prop["id"])["places"][0]["items"][0]
    assert row["fell"] == 22 and row["unexplained"] == 3 and row["sold"] == 0
    plain = recon.reconcile(db, ORG, prop["id"], with_cost=False)["places"][0]["items"][0]
    assert "value" not in plain


def test_items_sold_with_no_recipe_are_listed(env, taken):
    db, prop, *_ = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    o = new_order(db, prop, table)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": bread["id"], "quantity": 2})        # no recipe: stock never moves
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})
    orders.send(db, ORG, USER, o["id"])
    for ln in db.t["pos_order_lines"]:                                                           # the fake database does not stamp sent_at the same way
        ln["sent_at"] = datetime.now(timezone.utc).isoformat()
    r = recon.reconcile(db, ORG, prop["id"])
    assert [(m["name"], m["quantity"]) for m in r["no_recipe"]] == [("Bread basket", 2)]
    assert r["no_recipe"][0]["revenue_kobo"] == 200000
    assert any(x["kind"] == "no_recipe" and "no recipe" in x["text"] for x in recon.needs_decision(db, ORG, prop["id"]))
    orders.void_order(db, ORG, USER, o["id"], "guest left")
    assert recon.reconcile(db, ORG, prop["id"])["no_recipe"] == []                               # a cancelled order is not a sale


def test_dashboard_numbers_and_money_only_for_managers(env, taken, receipts):
    db, prop, std, suite, units = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    guest = checked_in(db, prop, std, units, "Chidi Eze")
    guest["nightly_rates"] = [{"date": recon.today().isoformat(), "rate_kobo": 5000000}]
    guest["check_in"], guest["check_out"] = recon.today().isoformat(), (recon.today() + timedelta(days=2)).isoformat()
    g = book(db, prop, std, d(0), d(1), name="Grace Eze")                                         # arriving today, confirmed
    next(x for x in db.t["reservations"] if x["id"] == g["id"]).update(check_in=recon.today().isoformat(), check_out=(recon.today() + timedelta(days=1)).isoformat())
    o = new_order(db, prop, table)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"], "quantity": 2})
    orders.settle(db, ORG, USER, o["id"], {"mode": "room", "reservation_id": guest["id"]})
    done = next(x for x in db.t["pos_orders"] if x["id"] == o["id"])
    done["settled_at"] = datetime.now(timezone.utc).isoformat()
    out = dash.dashboard(db, ORG, prop["id"])
    assert out["units"] == len(units) and out["in_house"] == 1 and out["rooms"]["occupied"] == 1
    assert out["occupancy_pct"] == round(100 / len(units)) and out["arrivals_count"] >= 1
    assert "Grace Eze" in [a["guest_name"] for a in out["arrivals"]]
    dep = {r["key"]: r["amount_kobo"] for r in out["revenue"]["departments"]}
    assert dep["rooms"] == 5000000 and dep["restaurant"] == 350000 and dep["bar"] == 240000
    assert out["revenue"]["total_kobo"] == 5000000 + 350000 + 240000
    plain = dash.dashboard(db, ORG, prop["id"], with_money=False)
    assert "revenue" not in plain and plain["in_house"] == 1


def test_dashboard_lists_what_needs_a_decision(bar):
    db, prop = bar
    db.t.setdefault("units", [])
    move(db, BEER, BAR, "adjust", -4, 96, "Other", days=0)
    db.t.setdefault("minibar_checks", []).append({"id": "c1", "org_id": ORG, "property_id": prop["id"], "unit_id": "u1", "total_kobo": 150000, "billed": False, "checked_at": ago(0), "lines": []})
    out = dash.dashboard(db, ORG, prop["id"])
    kinds = [n["kind"] for n in out["needs_decision"]]
    assert "stock" in kinds and "minibar" in kinds
    assert out["stock"]["out"] == 0


def test_routes_and_permissions(client, taken):
    db, prop, *_ = client.env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 10, BAR)
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    r = client.get(f"{base}/dashboard")
    assert r.status_code == 200 and "revenue" in r.json()["data"]
    assert client.get(f"{base}/dashboard", params={"day": "not-a-date"}).status_code == 422
    assert client.get(f"{base}/reconciliation").status_code == 200
    client.state["org"] = _payload("sales_agent", {})
    assert client.get(f"{base}/reconciliation").status_code == 403
    client.state["org"] = _payload("sales_agent", {"storekeeper": True})
    assert client.get(f"{base}/reconciliation").status_code == 200


def test_setting_opening_stock_is_not_a_loss_and_the_alert_names_the_place(bar):
    db, prop = bar
    move(db, BEER, BAR, "import", -2, 98, "Stock record, close of 24 December", days=0)
    assert recon.reconcile(db, ORG, prop["id"])["flags"] == 0
    move(db, BEER, BAR, "adjust", -1, 97, "Other", days=0)
    db.t["stock_locations"] = [r for r in db.t.get("stock_locations", []) if str(r["id"]) != str(BAR)] + [{"id": BAR, "org_id": ORG, "name": "Front desk - Homes"}]
    text = recon.needs_decision(db, ORG, prop["id"], days=1)[0]["text"]
    assert "left Front desk - Homes with no reason recorded" in text
