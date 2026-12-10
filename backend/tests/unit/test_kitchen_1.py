"""KITCHEN-1: prepared bases and cooked batches, food cost per dish, throwing food away. The one-step stock move itself is the
database function kitchen_make (checked against the database); here a stand-in does the same sums."""
from datetime import timedelta

import pytest

from app.services import hospitality_recon_service as recon
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_report_service as hsr
from app.services import hospitality_stock_service as hs
from app.services import kitchen_service as ks
from app.services import restaurant_service as rest
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, DB, Res, client, env, fixed_today, _payload,
)
from tests.unit.test_hosp_6a import KITCHEN, places, stock_item

TOM, PEP, RICE = "c1111111-1111-4111-8111-111111111111", "c2222222-2222-4222-8222-222222222222", "c3333333-3333-4333-8333-333333333333"


def level(db, pid):
    item = next(i for i in db.t["stock_items"] if i["product_id"] == pid)
    rows = [x for x in db.t.setdefault("stock_levels", []) if x["item_id"] == item["id"]]
    return item, (rows[0] if rows else None)


def move(db, pid, qty, kind, reason, cost=None):
    item, row = level(db, pid) if any(i["product_id"] == pid for i in db.t.setdefault("stock_items", [])) else (None, None)
    if item is None:
        item = {"id": f"si-{pid}", "org_id": ORG, "product_id": pid, "variant": ""}
        db.t["stock_items"].append(item)
    if row is None:
        row = {"org_id": ORG, "item_id": item["id"], "location_id": KITCHEN, "on_hand": 0, "held": 0, "sold_pending": 0}
        db.t.setdefault("stock_levels", []).append(row)
    assert row["on_hand"] + qty >= 0
    row["on_hand"] += qty
    if cost is not None:
        item["cost_price"] = cost
    db.t.setdefault("stock_moves", []).append({"id": f"m{len(db.t.get('stock_moves', []))}", "org_id": ORG, "item_id": item["id"], "kind": kind,
                                               "d_on_hand": qty, "reason": reason, "unit_cost": item.get("cost_price"),
                                               "created_at": "2099-01-01T08:00:00+00:00"})
    return item


@pytest.fixture(autouse=True)
def fake_stock(monkeypatch):
    monkeypatch.setattr(hs.stock, "_require_on", lambda db, org: {})
    monkeypatch.setattr(hs.stock, "_location", lambda db, org, lid: {"id": str(lid), "name": "Place"})
    monkeypatch.setattr(hs.stock, "refresh_product", lambda db, org, pid: None)

    def update_item(db, org, body):
        item = next((i for i in db.t.setdefault("stock_items", []) if i["product_id"] == body["product_id"]), None)
        if item is None:
            item = {"id": f"si-{body['product_id']}", "org_id": ORG, "product_id": body["product_id"], "variant": ""}
            db.t["stock_items"].append(item)
        item["reorder_level"] = body.get("reorder_level")
    monkeypatch.setattr(hs.stock, "update_item", update_item)
    monkeypatch.setattr(hs.stock, "adjust", lambda db, org, user, body: move(db, body["product_id"], -body["quantity"], "adjust",
                                                                             "Damaged: " + body["note"]))

    def rpc(self, name, p):
        assert name == "kitchen_make"
        db = self
        total = 0
        for line in p["p_lines"]:
            item = move(db, line["product_id"], -line["quantity"], "adjust", "Used in prep: " + p["p_label"])
            total += float(item.get("cost_price") or 0) * line["quantity"]
        move(db, p["p_product"], p["p_quantity"], "receive", "Made in prep: " + p["p_label"], total / p["p_quantity"])

        class Call:
            def execute(self_inner):
                return Res({"total_cost": total, "unit_cost": total / p["p_quantity"], "on_hand": p["p_quantity"]})
        return Call()
    monkeypatch.setattr(DB, "rpc", rpc, raising=False)


def kitchen(db, prop):
    places(db, prop)
    for pid, name, qty, cost in ((TOM, "Tomatoes", 9000, 1.6), (PEP, "Pepper", 3000, 2.5), (RICE, "Rice", 38000, 1.5)):
        stock_item(db, pid, name, "ingredient", "g", qty, KITCHEN)
        level(db, pid)[0]["cost_price"] = cost


def stew(db, prop, **kw):
    return ks.save_prepared(db, ORG, USER, prop["id"], {"name": "Stew base", "style": "base", "unit": "portion", "yield_qty": 20, "keeps_days": 3,
                                                        "low_at": 8, "lines": [{"product_id": TOM, "quantity": 5, "unit": "kg"},
                                                                               {"product_id": PEP, "quantity": 2, "unit": "kg"}], **kw})


def test_set_up_make_and_cost_a_dish(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)
    row = ks.list_prepared(db, ORG, prop["id"], with_cost=True)[0]
    assert row["on_hand"] == 0 and row["status"] == "low" and row["yield_label"] == "20 portions"
    assert row["cost_each"] == pytest.approx((8000 + 5000) / 20)          # costed from the recipe before it is first made

    out = ks.make(db, ORG, USER, prop["id"], made["id"], {"batches": 1, "quantity": 20, "unit": "portion"})
    assert out["made_label"] == "20 portions" and out["use_by"] == (recon.today() + timedelta(days=3)).isoformat()
    assert level(db, TOM)[1]["on_hand"] == 4000 and level(db, PEP)[1]["on_hand"] == 1000 and level(db, made["product_id"])[1]["on_hand"] == 20
    assert db.t["prep_log"][0]["total_cost"] == "13000.0"
    row = ks.list_prepared(db, ORG, prop["id"], with_cost=True)[0]
    assert row["on_hand_label"] == "20 portions" and row["status"] == "ok" and row["cost_each"] == pytest.approx(650)
    cooks = ks.list_prepared(db, ORG, prop["id"])[0]
    assert "cost_each" not in cooks and all("cost" not in x for x in cooks["lines"])

    rest.create_item(db, ORG, prop["id"], {"name": "Stew and rice", "price_kobo": 450_000, "recipe": [
        {"product_id": made["product_id"], "quantity": 1, "unit": "pcs"}, {"product_id": RICE, "quantity": 200, "unit": "g"}]})
    dish = rest.list_menu(db, ORG, prop["id"], with_cost=True)[0]
    assert dish["food_cost_kobo"] == 95_000 and dish["cost_missing"] == []
    assert dish["recipe"][0]["prepared"] and dish["recipe"][0]["quantity_label"] == "1 portion"
    assert "food_cost_kobo" not in rest.list_menu(db, ORG, prop["id"])[0]
    level(db, RICE)[0]["cost_price"] = None
    dish = rest.list_menu(db, ORG, prop["id"], with_cost=True)[0]
    assert dish["food_cost_kobo"] is None and dish["cost_missing"] == ["Rice"]


def test_short_stock_blocks_the_batch(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)
    with pytest.raises(hosp.HospError) as e:
        ks.make(db, ORG, USER, prop["id"], made["id"], {"batches": 2, "quantity": 40})
    assert "Tomatoes" in e.value.message and "Pepper" in e.value.message
    assert level(db, TOM)[1]["on_hand"] == 9000 and not db.t.get("prep_log")


def test_throw_away_and_the_record(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)
    ks.make(db, ORG, USER, prop["id"], made["id"], {"quantity": 20})
    db.t["stock_batches"][0]["expiry_date"] = (recon.today() - timedelta(days=1)).isoformat()
    row = ks.list_prepared(db, ORG, prop["id"])[0]
    assert row["status"] == "past" and row["expired_qty"] == 20
    with pytest.raises(hosp.HospError):
        ks.throw_away(db, ORG, USER, prop["id"], made["id"], {"quantity": 21, "reason": "past_date"})
    with pytest.raises(hosp.HospError):
        ks.throw_away(db, ORG, USER, prop["id"], made["id"], {"quantity": 1, "reason": "other"})
    out = ks.throw_away(db, ORG, USER, prop["id"], made["id"], {"quantity": 2, "reason": "past_date"})
    assert out["on_hand"] == 18 and db.t["stock_batches"][0]["qty_remaining"] == 18
    log = ks.history(db, ORG, prop["id"], 31, with_cost=True)
    gone = next(r for r in log["rows"] if r["action"] == "thrown")
    assert gone["what"] == "Thrown away, past date" and gone["quantity_label"] == "2 portions" and gone["value"] == 1300.0
    assert log["made_value"] == 13000.0 and log["thrown_value"] == 1300.0
    assert [r["action"] for r in log["rows"]].count("thrown") == 1          # what went into the pot is not waste
    assert "value" not in ks.history(db, ORG, prop["id"])["rows"][0]


def test_prep_use_is_explained_stock(env):
    assert hsr.bucket({"kind": "adjust", "reason": "Used in prep: Stew base", "d_on_hand": -5}) == "used_prep"
    assert hsr.bucket({"kind": "receive", "reason": "Made in prep: Stew base", "d_on_hand": 20}) == "made"
    assert "used_prep" in recon.EXPLAINED


def test_rules_when_setting_up(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)
    with pytest.raises(hosp.HospError):                       # nothing to make it from
        stew(db, prop, name="Empty", lines=[])
    with pytest.raises(hosp.HospError):                       # itself
        ks.save_prepared(db, ORG, USER, prop["id"], {"name": "Stew base", "yield_qty": 20,
                                                     "lines": [{"product_id": made["product_id"], "quantity": 1}]}, prep_id=made["id"])
    egusi = stew(db, prop, name="Egusi base", lines=[{"product_id": made["product_id"], "quantity": 2, "unit": "portion"}])
    with pytest.raises(hosp.HospError):                       # a circle
        ks.save_prepared(db, ORG, USER, prop["id"], {"name": "Stew base", "yield_qty": 20,
                                                     "lines": [{"product_id": egusi["product_id"], "quantity": 1}]}, prep_id=made["id"])
    with pytest.raises(hosp.HospError) as e:                  # still used by Stew base
        hs.archive_item(db, ORG, USER, TOM)
    assert "Stew base" in e.value.message


def test_routes_and_who_sees_money(client):
    db, prop, *_ = client.env
    kitchen(db, prop)
    base = f"/api/v1/hospitality/properties/{prop['id']}/kitchen"
    body = {"name": "Stew base", "yield_qty": 20, "lines": [{"product_id": TOM, "quantity": 5, "unit": "kg"}]}
    prep = client.post(f"{base}/prep", json=body).json()["data"]
    assert client.post(f"{base}/prep/{prep['id']}/make", json={"quantity": 20}).status_code == 200
    assert client.get(f"{base}/prep").json()["data"][0]["cost_each"] == 400.0
    client.state["org"] = _payload("sales_agent", {"kitchen": True})
    assert "cost_each" not in client.get(f"{base}/prep").json()["data"][0]
    assert "value" not in client.get(f"{base}/prep-log").json()["data"]["rows"][0]
    assert client.post(f"{base}/prep", json={**body, "name": "Other"}).status_code == 403
    assert client.post(f"{base}/prep/{prep['id']}/throw", json={"quantity": 1, "reason": "burnt"}).status_code == 200
    client.state["org"] = _payload("sales_agent", {})
    assert client.get(f"{base}/prep").status_code == 403
