"""PREP-2: a target to keep ready each day ("To make today"), which dishes use a prepared item, the yield check and ingredients used in
the record, and archiving a prepared item. Fixtures are reused from test_kitchen_1."""
import pytest

from app.services import hospitality_service as hosp
from app.services import kitchen_service as ks
from app.services import restaurant_service as rest
from tests.unit.test_kitchen_1 import (  # noqa: F401  (fixtures are reused)
    ORG, USER, TOM, PEP, RICE, DB, Res, client, env, fixed_today, fake_stock, kitchen, level, stew,
)


def test_make_today_needs_a_target_and_asks_for_whole_batches(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)                                                   # yields 20, low at 8, nothing made yet
    row = ks.list_prepared(db, ORG, prop["id"])[0]
    assert row["keep_ready"] is None and row["make_today"] is None          # no target, nothing suggested
    ks.save_prepared(db, ORG, USER, prop["id"], {"name": "Stew base", "yield_qty": 20, "keep_ready": 50, "low_at": 8,
                                                 "lines": [{"product_id": TOM, "quantity": 5, "unit": "kg"}, {"product_id": PEP, "quantity": 2, "unit": "kg"}]},
                     prep_id=made["id"])
    row = ks.list_prepared(db, ORG, prop["id"])[0]
    assert row["keep_ready"] == 50 and row["keep_ready_label"] == "50 portions"
    assert row["make_today"] == {"batches": 3, "to": 50, "to_label": "50 portions"}      # 0 left, 50 wanted, 20 a batch: 3 batches
    ks.make(db, ORG, USER, prop["id"], made["id"], {"batches": 1, "quantity": 20})
    row = ks.list_prepared(db, ORG, prop["id"])[0]
    assert row["on_hand"] == 20 and row["make_today"] == {"batches": 2, "to": 50, "to_label": "50 portions"}   # under half the target
    db.t["prep_items"][0]["keep_ready"] = 30
    assert ks.list_prepared(db, ORG, prop["id"])[0]["make_today"] is None   # 20 is not under half of 30 and not low


def test_used_in_lists_dishes_and_other_prepared_items(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)
    rest.create_item(db, ORG, prop["id"], {"name": "Stew and rice", "price_kobo": 450_000, "recipe": [
        {"product_id": made["product_id"], "quantity": 1, "unit": "pcs"}, {"product_id": RICE, "quantity": 200, "unit": "g"}]})
    stew(db, prop, name="Egusi base", lines=[{"product_id": made["product_id"], "quantity": 2, "unit": "portion"}])
    used = next(r for r in ks.list_prepared(db, ORG, prop["id"]) if r["name"] == "Stew base")["used_in"]
    assert used == [{"name": "Egusi base", "quantity": 2, "kind": "prepared"}, {"name": "Stew and rice", "quantity": 1, "kind": "dish"}]
    assert next(r for r in ks.list_prepared(db, ORG, prop["id"]) if r["name"] == "Egusi base")["used_in"] == []


def test_yield_check_and_ingredients_are_recorded(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)
    out = ks.make(db, ORG, USER, prop["id"], made["id"], {"batches": 1, "quantity": 17, "note": "  Pot was   smaller "})
    assert out["expected_label"] == "20 portions" and out["difference"] == -3
    log = ks.history(db, ORG, prop["id"], 31)["rows"][0]
    assert log["check"] == "3 portions fewer than expected" and log["check_tone"] == "warn" and log["note"] == "Pot was smaller"
    assert log["used"] == "5 kg tomatoes, 2 kg pepper"
    for pid in (TOM, PEP):
        level(db, pid)[1]["on_hand"] += 10000
    ks.make(db, ORG, USER, prop["id"], made["id"], {"batches": 1, "quantity": 20})
    assert "check" not in ks.history(db, ORG, prop["id"], 31)["rows"][0]            # exactly what was expected: nothing to flag
    for pid in (TOM, PEP):
        level(db, pid)[1]["on_hand"] += 10000
    ks.make(db, ORG, USER, prop["id"], made["id"], {"batches": 1, "quantity": 21})
    assert ks.history(db, ORG, prop["id"], 31)["rows"][0]["check"] == "1 portion more than expected"


def test_old_log_rows_without_the_new_fields_still_show(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)
    ks.make(db, ORG, USER, prop["id"], made["id"], {"quantity": 20})
    for k in ("expected_qty", "used", "note"):
        db.t["prep_log"][0].pop(k, None)
    row = ks.history(db, ORG, prop["id"], 31)["rows"][0]
    assert row["action"] == "made" and "check" not in row and "used" not in row


def test_archive_is_refused_while_in_use_and_then_drops_out(env):
    db, prop, *_ = env
    kitchen(db, prop)
    made = stew(db, prop)
    rest.create_item(db, ORG, prop["id"], {"name": "Stew and rice", "price_kobo": 450_000, "recipe": [
        {"product_id": made["product_id"], "quantity": 1, "unit": "pcs"}]})
    with pytest.raises(hosp.HospError) as e:
        ks.archive_prepared(db, ORG, USER, prop["id"], made["id"])
    assert "Stew and rice" in e.value.message
    dish = next(d for d in rest.list_menu(db, ORG, prop["id"]))
    rest.update_item(db, ORG, dish["id"], {"recipe": []})
    out = ks.archive_prepared(db, ORG, USER, prop["id"], made["id"])
    assert out["archived"] is True and ks.list_prepared(db, ORG, prop["id"]) == []


def test_routes_new_fields_and_who_may_archive(client):
    db, prop, *_ = client.env
    kitchen(db, prop)
    base = f"/api/v1/hospitality/properties/{prop['id']}/kitchen/prep"
    body = {"name": "Stew base", "unit": "portion", "yield_qty": 20, "keep_ready": 40,
            "lines": [{"product_id": TOM, "quantity": 5, "unit": "kg"}]}
    r = client.post(base, json=body)
    assert r.status_code == 200, r.text
    pid = r.json()["data"]["id"]
    r = client.get(base)
    assert r.json()["data"][0]["keep_ready"] == 40
    r = client.post(f"{base}/{pid}/make", json={"batches": 1, "quantity": 18, "note": "x" * 201})
    assert r.status_code == 422                                              # note is capped
    r = client.post(f"{base}/{pid}/make", json={"batches": 1, "quantity": 18, "note": "short pot"})
    assert r.status_code == 200 and r.json()["data"]["difference"] == -2
    assert client.post(f"{base}/{pid}/archive").status_code == 200
