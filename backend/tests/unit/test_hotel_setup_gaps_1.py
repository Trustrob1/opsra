"""HOTEL-SETUP-GAPS-1: set-up asks about the rest of the hotel settings, and "Finish setting up" guides supplies and ingredients."""
import pytest

from app.services import hospitality_service as hosp
from app.services import hotel_finish_service as finish
from app.services import hotel_setup_plan_service as svc
from app.services import short_stay_service as short
from tests.unit.test_hotel_setup_plan_1 import FULL, OWNER, Db, _fakes

MANAGER = {"id": "u2", "org_id": "o1", "roles": {"template": "custom", "permissions": {"manage_property_settings": True}}}
CLERK = {"id": "u3", "org_id": "o1", "roles": {"template": "custom", "permissions": {}}}


def test_a_list_saved_before_has_the_standard_answers():
    b = svc.clean_plan(FULL)["branches"][0]
    assert b["charges"] is False and b["short_stay"] is False and b["kitchen_screen"] is True
    assert b["cancel_hours"] == 24 and b["part_type"] == "" and b["guest_id"] == "" and b["stayover_days"] == 0


def test_yes_without_a_figure_is_asked_for():
    plan = svc.clean_plan({**FULL, "branches": [{**FULL["branches"][0], "charges": True, "short_stay": True, "part_type": "percent"}]})
    texts = [p["text"] for s in svc.check(plan)["sections"] for p in s["problems"]]
    assert len([t for t in texts if "choose No" in t or "part payment" in t.lower()]) == 3


def test_the_answers_become_hotel_settings_and_a_short_stay_price(monkeypatch):
    _fakes(monkeypatch)
    made = []
    monkeypatch.setattr(short, "_plans", lambda *a: [])
    monkeypatch.setattr(short, "create_plan", lambda db, org, pid, body: made.append(("plan", body)) or {"id": "sp1"})
    monkeypatch.setattr(short, "set_prices", lambda db, org, plan, rows: made.append(("prices", rows)))
    monkeypatch.setattr(short, "save_settings", lambda db, org, pid, body: made.append(("settings", body)))
    monkeypatch.setattr(svc, "_make_deposits", lambda db, org, user, pid, types, at, report, hours=0: made.append(("caution", hours)))
    branch = {**FULL["branches"][0], "charges": True, "vat_pct": 7.5, "charges_inclusive": True, "short_stay": True, "ss_hours": 3,
              "ss_price_kobo": 1_000_000, "ss_extra_kobo": 200_000, "ss_caution_kobo": 500_000, "part_type": "first_night",
              "cancel_hours": 48, "refund_rule": "no_refund", "kitchen_screen": False, "guest_id": "photo", "stayover_days": 2}
    db = Db(organisations=[{"id": "o1", "name": "Palm Court", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", {**FULL, "branches": [branch]})
    out = svc.apply_plan(db, "o1", OWNER)
    assert out["failed"] == [] and out["created"]["Short stay prices"] == 1
    s = db.rows["hospitality_settings"][0]
    assert s["charge_lines"] == [{"name": "VAT", "percent": 7.5, "applies_to": "all", "inclusive": True}]
    assert s["deposit_required"] and s["deposit_type"] == "first_night" and s["cancel_cutoff_hours"] == 48 and s["refund_rule"] == "no_refund"
    assert s["kitchen_screen"] is False and s["id_photo_enabled"] and s["stayover_every_days"] == 2
    got = dict(made)
    assert got["plan"] == {"name": "3 hours", "mode": "fixed", "hours": 3} and got["caution"] == 500_000
    assert got["prices"] and all(r["price_kobo"] == 1_000_000 for r in got["prices"])
    assert got["settings"] == {"short_stay_enabled": True, "ss_extra_hour_kobo": 200_000}


# ───────────────────────────── finish setting up ─────────────────────────────

@pytest.fixture
def hotel(monkeypatch):
    settings = {"p1": {"kitchen_stock_location_id": "k1", "hk_stock_location_id": "l1", "hk_default_supplies": []},
                "p2": {"kitchen_stock_location_id": None, "hk_stock_location_id": None, "hk_default_supplies": []}}
    places = [{"id": "l1", "name": "Linen room", "property_id": "p1"}, {"id": "l2", "name": "Linen room", "property_id": "p2"}]
    supplies = [{"product_id": "soap", "label": "Bath soap", "variant": "", "on_hand": 40}]
    made = []
    monkeypatch.setattr(finish.hosp, "get_settings", lambda db, org, pid: settings[str(pid)])
    monkeypatch.setattr(finish.hosp, "update_settings", lambda db, org, pid, body: settings[str(pid)].update(body))
    monkeypatch.setattr(finish.hosp, "list_properties", lambda db, org: [{"id": "p1", "name": "Annex"}, {"id": "p2", "name": "Refinery Road"}])
    monkeypatch.setattr(finish.branch_access, "allowed", lambda db, user: None)
    monkeypatch.setattr(finish.folio, "list_accounts", lambda *a: [{"kind": "bank", "active": True}])
    monkeypatch.setattr(finish.hs.stock, "list_locations", lambda db, org: places)
    monkeypatch.setattr(finish.hs, "_rows_all", lambda db, org: [])
    monkeypatch.setattr(finish.hk, "list_supplies", lambda db, org, pid: supplies)
    monkeypatch.setattr(finish.hk, "create_supply", lambda db, org, u, pid, body: made.append(("new", body)) or {"product_id": "slip"})
    monkeypatch.setattr(finish.hk, "receive_supply", lambda db, org, u, pid, body: made.append(("receive", body)))
    monkeypatch.setattr(finish.menu, "update_item", lambda db, org, item, body: made.append(("recipe", item, body["recipe"])))
    db = Db(organisations=[{"id": "o1", "approval_status": "approved"}],
            hotel_setup_plans=[{"org_id": "o1", "result": {"created": True}}],
            menu_items=[{"id": "m1", "org_id": "o1", "property_id": "p1", "name": "Jollof rice", "outlet": "restaurant"},
                        {"id": "m2", "org_id": "o1", "property_id": "p1", "name": "Fried rice", "outlet": "restaurant"},
                        {"id": "m3", "org_id": "o1", "property_id": "p1", "name": "Beer", "outlet": "bar"},
                        {"id": "m4", "org_id": "o1", "property_id": "p2", "name": "Snooker", "outlet": "games"}],
            recipe_lines=[])
    return db, settings, made


def _todo(db, user, opening_open=False):
    row = finish.open_row(db, "o1", user)
    return {t["key"]: t for t in finish.todo(db, "o1", user, row, [], [], opening_open)}


def test_a_manager_sees_the_list_with_no_time_limit_and_a_clerk_does_not(hotel):
    db = hotel[0]
    todo = _todo(db, MANAGER)
    assert todo["recipes"]["text"] == "Kitchen stock goes down when a dish is sold. 2 left, next: Fried rice. Annex."
    assert todo["supplies"]["text"].endswith("Annex and Refinery Road.") and todo["online"]["optional"]
    assert "guests" not in todo                                    # guests already staying stays with the owner, 30 days
    assert finish.open_row(db, "o1", CLERK) is None
    with pytest.raises(hosp.HospError):
        finish.recipes(db, "o1", CLERK)


def test_a_hotel_with_no_kitchen_is_never_asked_for_ingredients(hotel):
    db, settings, _ = hotel
    settings["p1"]["kitchen_stock_location_id"] = None
    assert "recipes" not in _todo(db, OWNER)


def test_supplies_make_only_what_is_new_and_never_add_to_a_count(hotel):
    db, settings, made = hotel
    finish.save_supplies(db, "o1", MANAGER, {"property_id": "p1", "location_id": "l1", "also": ["p2"], "lines": [
        {"product_id": "soap", "per": "2", "have": "99"}, {"name": "Slippers", "per": "1", "have": "10"}]})
    assert made == [("new", {"name": "Slippers", "quantity": 10})]
    want = [{"product_id": "soap", "variant": "", "quantity": 2}, {"product_id": "slip", "variant": "", "quantity": 1}]
    assert settings["p1"]["hk_default_supplies"] == want
    assert settings["p2"]["hk_default_supplies"] == want and settings["p2"]["hk_stock_location_id"] == "l2"
    assert _todo(db, OWNER)["supplies"]["done"]


def test_a_wrong_number_makes_nothing_and_a_hotel_can_say_it_keeps_no_count(hotel):
    db, settings, made = hotel
    with pytest.raises(hosp.HospError):
        finish.save_supplies(db, "o1", OWNER, {"property_id": "p1", "location_id": "l1", "lines": [{"name": "Slippers", "per": "1"}, {"product_id": "soap", "per": ""}]})
    assert made == [] and settings["p1"]["hk_default_supplies"] == []
    finish.save_supplies(db, "o1", OWNER, {"property_id": "p1", "none": True, "also": ["p2"]})
    assert _todo(db, OWNER)["supplies"]["done"]


def test_dishes_are_done_one_at_a_time(hotel):
    db, _, made = hotel
    assert [d["name"] for d in finish.recipes(db, "o1", OWNER)["dishes"]] == ["Fried rice", "Jollof rice"]
    finish.save_recipe(db, "o1", OWNER, {"dish": "fried rice", "nothing": True})
    finish.save_recipe(db, "o1", OWNER, {"dish": "jollof rice", "lines": [{"product_id": "rice", "quantity": "150", "unit": "g"}]})
    assert made == [("recipe", "m1", [{"product_id": "rice", "quantity": "150", "unit": "g"}])]
    db.rows["recipe_lines"].append({"org_id": "o1", "menu_item_id": "m1", "product_id": "rice"})
    assert finish.recipes(db, "o1", OWNER)["dishes"] == [] and _todo(db, OWNER)["recipes"]["done"]


# ───────────────────────────── FINISH-GROUPS-1 ─────────────────────────────

def test_only_the_compulsory_groups_count_and_extras_are_optional(hotel):
    todo = _todo(hotel[0], OWNER)
    assert {k for k, t in todo.items() if not t["optional"]} == {"setup", "bank"}
    assert all(todo[k]["group"] == "optional" for k in ("recipes", "supplies", "online", "qr", "hr", "accounting", "low"))


def test_stock_counts_are_due_within_the_window(hotel):
    db = hotel[0]
    row = finish.open_row(db, "o1", OWNER)
    row["opening_opened_at"] = "2000-01-01T00:00:00+00:00"
    out = finish.todo(db, "o1", OWNER, row, [{"id": "p1", "name": "Annex", "items": 3, "counted": False}], [], True)
    count = next(t for t in out if t["key"] == "count:p1")
    assert count["group"] == "soon" and count["text"] == "Nothing is counted there yet. 1 day left."


def test_extras_follow_the_plan(hotel, monkeypatch):
    monkeypatch.setattr(finish.plans, "state", lambda db, org: {"features": {"hospitality", "inventory"}})
    assert {k for k, t in _todo(hotel[0], OWNER).items() if t["optional"]} == {"recipes", "low"}


def test_the_list_can_be_put_away_and_brought_back(hotel):
    db = hotel[0]
    assert finish.set_hidden(db, "o1", MANAGER, True) == {"hidden": True}
    assert finish.hidden(finish.open_row(db, "o1", OWNER))
    finish.set_hidden(db, "o1", OWNER, False)
    assert not finish.hidden(finish.open_row(db, "o1", OWNER))
    with pytest.raises(hosp.HospError):
        finish.set_hidden(db, "o1", CLERK, True)


def test_done_lines_can_be_edited(hotel):
    todo = _todo(hotel[0], OWNER)
    assert todo["setup"]["action"] == "Edit" and todo["setup"]["target"] == "signup"      # SETUP-REOPEN-1
    assert all(t["action"] == "Edit" and t["target"] for t in todo.values() if t["done"])


def test_a_dish_already_done_can_be_opened_and_changed(hotel):
    db, _settings, made = hotel
    db.rows["recipe_lines"].append({"org_id": "o1", "menu_item_id": "m1", "product_id": "rice", "quantity": 150})
    dishes = {d["name"]: d for d in finish.recipes(db, "o1", OWNER, True)["dishes"]}
    assert dishes["Jollof rice"]["lines"][0]["quantity"] == "150"
    assert dishes["Fried rice"]["lines"] == []
    finish.save_recipe(db, "o1", OWNER, {"dish": "jollof rice", "edit": True, "lines": [{"product_id": "rice", "quantity": "200", "unit": "g"}]})
    assert made[-1][2] == [{"product_id": "rice", "quantity": "200", "unit": "g"}]
    finish.save_recipe(db, "o1", OWNER, {"dish": "jollof rice", "edit": True, "nothing": True})
    assert made[-1][2] == []


def test_a_place_in_use_cannot_be_removed_and_another_can(monkeypatch):
    from app.services import hotel_finish_service as fs
    places = [{"id": "bar", "name": "Bar", "property_id": "p1", "is_active": True},
              {"id": "linen", "name": "Linen room", "property_id": "p1", "is_active": True}]
    changed, saved = [], []
    monkeypatch.setattr(fs, "_need", lambda *a: {})
    monkeypatch.setattr(fs, "_mine", lambda *a: [{"id": "p1"}])
    monkeypatch.setattr(fs.hosp, "list_properties", lambda *a: [{"id": "p1"}])
    monkeypatch.setattr(fs.hosp, "get_settings", lambda *a: {"bar_stock_location_id": "bar", "hk_stock_location_id": "linen"})
    monkeypatch.setattr(fs.hosp, "update_settings", lambda d, o, p, body: saved.append(body))
    monkeypatch.setattr(fs.hs.stock, "list_locations", lambda *a, **k: places)
    monkeypatch.setattr(fs.hs.stock, "update_location", lambda d, o, i, body: changed.append((i, body)))
    with pytest.raises(fs.hosp.HospError):
        fs.remove_place(None, "o", {}, "p1", "bar")
    assert not changed
    fs.remove_place(None, "o", {}, "p1", "linen")
    assert changed == [("linen", {"is_active": False})] and saved == [{"hk_stock_location_id": None}]
    with pytest.raises(fs.hosp.HospError):
        fs.remove_place(None, "o", {}, "p1", "someone-elses")


# ───────────────────────────── SETUP-EXTRAS-1 ─────────────────────────────

def test_finishing_a_guided_window_ticks_its_line(hotel):
    db = hotel[0]
    before = _todo(db, OWNER)
    assert all(before[k]["target"] == "guide" and not before[k]["done"] for k in ("qr", "hr", "accounting", "low"))
    finish.mark_extra(db, "o1", MANAGER, "hr")
    assert finish.mark_extra(db, "o1", OWNER, "low") == {"done": ["hr", "low"]}
    after = _todo(db, OWNER)
    assert after["hr"]["done"] and after["hr"]["action"] == "Edit" and after["low"]["done"] and not after["qr"]["done"]
    for bad_user, key in ((CLERK, "hr"), (OWNER, "online")):
        with pytest.raises(hosp.HospError):
            finish.mark_extra(db, "o1", bad_user, key)


def test_stock_is_listed_before_selling_prices(hotel):
    db = hotel[0]
    out = finish.todo(db, "o1", OWNER, finish.open_row(db, "o1", OWNER), [{"id": "p1", "name": "Annex", "items": 3, "counted": False}],
                      [{"name": "Trophy", "priced": False, "not_sold": False}], True)
    keys = [t["key"] for t in out]
    assert keys.index("count:p1") < keys.index("prices")
    assert {t["group"] for t in out if t["key"] in ("count:p1", "prices")} == {"soon"}
