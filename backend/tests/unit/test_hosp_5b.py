"""HOSP-5b: stock value, wastage, where-it-went trail and stocktakes (bar count, kitchen count)."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_report_service as hsr
from app.services import stock_count_service as counts
from tests.unit.test_hosp_2a import ORG, USER, client, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_6b import taken  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item  # noqa: F401


def ago(days):
    return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()


def costed(db, pid, cost):
    next(i for i in db.t["stock_items"] if i["product_id"] == pid)["cost_price"] = cost


def move(db, pid, loc, kind, d, after, reason=None, days=1, cost=None, n=[0]):
    n[0] += 1
    db.t.setdefault("stock_moves", []).append({"id": f"mv{n[0]}", "org_id": ORG, "item_id": f"si-{pid}", "location_id": loc, "kind": kind, "d_on_hand": d,
                                               "on_hand_after": after, "reason": reason, "unit_cost": cost, "created_by": USER, "created_at": ago(days)})


@pytest.fixture
def hotel(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 20, BAR)
    stock_item(db, RICE, "Rice", "ingredient", "g", 5000, KITCHEN)
    stock_item(db, OIL, "Oil", "ingredient", "ml", 800, KITCHEN)
    costed(db, BEER, "500.00")
    costed(db, RICE, "1.20")                       # oil has no cost recorded
    return db, prop


def test_buckets_group_moves_in_plain_words():
    b = hsr.bucket
    assert b({"kind": "receive", "d_on_hand": 120}) == "received"
    assert b({"kind": "adjust", "d_on_hand": -2, "reason": "Damaged: Wastage, order #4: dropped"}) == "wasted"
    assert b({"kind": "adjust", "d_on_hand": -1, "reason": "Lost or stolen"}) == "lost"
    assert b({"kind": "adjust", "d_on_hand": -3, "reason": "Other: Restaurant order #9, Table 2"}) == "used_orders"
    assert b({"kind": "adjust", "d_on_hand": -3, "reason": "Other: Housekeeping, room 204"}) == "used_housekeeping"
    assert b({"kind": "adjust", "d_on_hand": 2, "reason": "Stock count: Count of 2026-12-01"}) == "count"
    assert b({"kind": "adjust", "d_on_hand": 5, "reason": "Found"}) == "other_in"
    assert b({"kind": "transfer_out", "d_on_hand": -5}) == "moved"


def test_stock_value_by_place_and_missing_cost(hotel):
    db, prop = hotel
    out = hsr.stock_value(db, ORG, prop["id"])
    assert out["total"] == 20 * 500 + 5000 * 1.2          # beer + rice; oil has no cost
    assert out["missing_cost"] == 1
    by = {p["kind"]: p for p in out["places"]}
    assert by["drink"]["value"] == 10000 and by["ingredient"]["value"] == 6000 and by["ingredient"]["missing_cost"] == 1
    rice = next(r for r in out["items"] if r["label"] == "Rice")
    assert rice["on_hand_label"] == "5 kg" and rice["value"] == 6000
    plain = hsr.stock_value(db, ORG, prop["id"], with_cost=False)          # staff who may not see money
    assert "total" not in plain and all("value" not in r and "cost_each" not in r for r in plain["items"])


def test_wastage_totals_reasons_and_period(hotel):
    db, prop = hotel
    move(db, BEER, BAR, "adjust", -3, 17, "Damaged: Wastage, order #4: dropped", days=2)
    move(db, BEER, BAR, "adjust", -1, 16, "Lost or stolen", days=5)
    move(db, RICE, KITCHEN, "adjust", -500, 4500, "Damaged: expired", days=10)
    move(db, BEER, BAR, "adjust", -9, 7, "Damaged: long ago", days=90)               # outside 30 days
    move(db, BEER, BAR, "adjust", -2, 5, "Other: Restaurant order #1", days=1)       # normal use is not wastage
    out = hsr.wastage(db, ORG, prop["id"], 30)
    assert out["events"] == 3 and out["total"] == 3 * 500 + 500 + 500 * 1.2
    assert {r["kind"]: r["events"] for r in out["reasons"]} == {"wasted": 2, "lost": 1}
    top = out["items"][0]
    assert top["label"] == "Star beer" and top["quantity"] == 4 and top["times"] == 2 and top["value"] == 2000
    assert out["recent"][0]["why"] == "Wastage, order #4: dropped"
    assert hsr.wastage(db, ORG, prop["id"], 365)["events"] == 4
    plain = hsr.wastage(db, ORG, prop["id"], 30, with_cost=False)
    assert "total" not in plain and all("value" not in i for i in plain["items"]) and all("value" not in r for r in plain["recent"])


def test_trail_shows_where_the_bottles_went(hotel):
    db, prop = hotel
    db.t["stock_levels"][0]["on_hand"] = 48            # beer now
    move(db, BEER, BAR, "receive", 120, 120, None, days=9)
    move(db, BEER, BAR, "adjust", -60, 60, "Other: Restaurant order #3", days=6)
    move(db, BEER, BAR, "adjust", -8, 52, "Damaged: broken", days=4)
    move(db, BEER, BAR, "adjust", -4, 48, "Lost or stolen", days=2)
    t = hsr.trail(db, ORG, prop["id"], BEER, 30)
    assert t["opening"] == 0 and t["now"] == 48
    assert [(s["label"], s["quantity"]) for s in t["came_in"]] == [("Received", 120)]
    assert {(s["kind"], s["quantity"]) for s in t["went_out"]} == {("used_orders", -60), ("wasted", -8), ("lost", -4)}
    assert t["went_out"][0]["kind"] == "used_orders"              # biggest first
    assert len(t["moves"]) == 4 and t["moves"][0]["kind"] == "lost" and t["moves"][0]["change_label"] == "-4 pcs"
    with pytest.raises(hosp.HospError):
        hsr.trail(db, ORG, prop["id"], "00000000-0000-4000-8000-00000000dead")


@pytest.fixture
def count_env(hotel, monkeypatch):
    db, prop = hotel
    for t in ("stock_counts", "stock_count_lines"):
        db.t.setdefault(t, [])
    monkeypatch.setattr(counts.stock, "_require_on", lambda db, org: {})
    monkeypatch.setattr(counts.stock, "_location", lambda db, org, lid: {"id": str(lid), "name": "Bar", "is_active": True})
    seen = []
    monkeypatch.setattr(counts.stock, "adjust_many", lambda db, org, user, body: seen.append(body) or {})
    return db, prop, seen


def test_a_bar_count_reports_what_is_short_and_what_it_costs(count_env):
    db, prop, seen = count_env
    c = hsr.stocktake_start(db, ORG, USER, prop["id"], "drink")
    db.t["stock_counts"][-1]["started_at"] = ago(0)          # the database fills this in
    assert c["kind"] == "drink" and c["total_lines"] == 1 and c["lines"][0]["expected"] == 20
    line = c["lines"][0]["line_id"]
    c = hsr.stocktake_save(db, ORG, prop["id"], c["id"], [{"line_id": line, "counted": 17}])
    assert c["lines"][0]["variance"] == -3 and c["lines"][0]["variance_label"] == "-3 pcs" and c["off"] == 1
    assert c["short_value"] == 1500 and c["over_value"] == 0
    done = hsr.stocktake_finish(db, ORG, USER, prop["id"], c["id"])
    assert done["status"] == "finished" and seen[0]["lines"][0]["quantity"] == 17 and seen[0]["reason"] == "recount"
    assert done["lines"][0]["variance"] == -3 and done["lines"][0]["counted_label"] == "17 pcs"
    assert [x["status"] for x in hsr.stocktake_list(db, ORG, prop["id"])["items"]] == ["finished"]


def test_kitchen_count_takes_kilograms_and_zero_and_stays_in_its_place(count_env):
    db, prop, _ = count_env
    k = hsr.stocktake_start(db, ORG, USER, prop["id"], "ingredient")
    rice = next(l for l in k["lines"] if l["label"] == "Rice")
    oil = next(l for l in k["lines"] if l["label"] == "Oil")
    out = hsr.stocktake_save(db, ORG, prop["id"], k["id"], [{"line_id": rice["line_id"], "counted": "4.5", "unit": "kg"}, {"line_id": oil["line_id"], "counted": 0}])
    r = next(l for l in out["lines"] if l["label"] == "Rice")
    assert r["counted"] == 4500 and r["variance_label"] == "-500 g" and r["variance_value"] == -600
    assert next(l for l in out["lines"] if l["label"] == "Oil")["counted"] == 0
    for bad in ({"counted": "1.5", "unit": "l"}, {"counted": "abc"}, {"counted": -1}, {"counted": "0.0004", "unit": "kg"}):
        with pytest.raises(hosp.HospError):
            hsr.stocktake_save(db, ORG, prop["id"], k["id"], [{"line_id": rice["line_id"], **bad}])
    with pytest.raises(hosp.HospError):                                             # a line that is not on this count
        hsr.stocktake_save(db, ORG, prop["id"], k["id"], [{"line_id": "nope", "counted": 1}])
    with pytest.raises(hosp.HospError):                                             # a second open count at the same place
        hsr.stocktake_start(db, ORG, USER, prop["id"], "ingredient")
    hsr.stocktake_cancel(db, ORG, prop["id"], k["id"])
    assert hsr.stocktake_get(db, ORG, prop["id"], k["id"])["status"] == "cancelled"


def test_a_count_from_another_place_is_not_visible_here(count_env):
    db, prop, _ = count_env
    db.t["stock_counts"].append({"id": "other", "org_id": ORG, "location_id": "ffffffff-ffff-4fff-8fff-ffffffffffff", "status": "open", "started_at": ago(0)})
    with pytest.raises(hosp.HospError):
        hsr.stocktake_get(db, ORG, prop["id"], "other")
    assert hsr.stocktake_list(db, ORG, prop["id"])["items"] == []
    with pytest.raises(hosp.HospError):
        hsr.stocktake_start(db, ORG, USER, prop["id"], "bogus")


def test_report_routes_and_permissions(client, taken, monkeypatch):
    db, prop, *_ = client.env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 20, BAR)
    costed(db, BEER, "500.00")
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    r = client.get(f"{base}/stock-report/value")
    assert r.status_code == 200 and r.json()["data"]["total"] == 10000                    # owner sees money
    assert client.get(f"{base}/stock-report/wastage", params={"days": 7}).status_code == 200
    assert client.get(f"{base}/stock-report/wastage", params={"days": 0}).status_code == 422
    assert client.get(f"{base}/stock-report/trail", params={"product_id": BEER}).json()["data"]["now"] == 20
    assert client.post(f"{base}/stocktakes", json={"kind": "wine"}).status_code == 422
    client.state["org"] = _payload("sales_agent", {})
    for path in ("stock-report/value", "stock-report/wastage", "stocktakes"):
        assert client.get(f"{base}/{path}").status_code == 403
    assert client.post(f"{base}/stocktakes", json={"kind": "drink"}).status_code == 403
    client.state["org"] = _payload("sales_agent", {"storekeeper": True})                   # storekeeper: counts yes, money no
    r = client.get(f"{base}/stock-report/value")
    assert r.status_code == 200 and "total" not in r.json()["data"]
