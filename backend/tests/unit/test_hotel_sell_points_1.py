"""HOTEL-SELL-POINTS-1: where each branch sells and the prices that differ there, asked at set-up and created with the hotel."""
from app.services import hotel_setup_plan_service as svc
from tests.unit.test_hotel_setup_plan_1 import Db, OWNER, _fakes, _section

PLAN = {
    "hotel": {"name": "Annex", "kind": "hotel"},
    "branches": [{"id": "b1", "discount_limit_pct": 0, "room_types": [{"name": "Std", "count": 2, "price_kobo": 1000}],
                  "stock_point": "Front desk",
                  "points": [{"name": "Front desk"},
                             {"name": "Lounge", "stock": "own", "staff_mode": "chosen", "staff": ["Ada@x.com", "gone@x.com"]}]}],
    "menu": [{"name": "Water", "price_kobo": 50000, "outlet": "bar"}, {"name": "Yam", "price_kobo": 500000, "outlet": "restaurant"}],
    "place_prices": [{"branch": "b1", "point": "Lounge", "item": "Water", "price_kobo": 80000},
                     {"branch": "b1", "point": "Lounge", "item": "Yam", "price_kobo": 1, "not_sold": True},
                     {"branch": "b1", "point": "Lounge", "item": "Gone", "price_kobo": 100},
                     {"branch": "b1", "point": "Pool", "item": "Water", "price_kobo": 100},
                     {"branch": "b1", "point": "Front desk", "item": "Water", "price_kobo": None}],
    "stock": [{"name": "Water", "kind": "drink"}],
    "staff": [{"name": "Ada", "email": "ada@x.com", "job": "Front desk"}],
}


def test_only_real_places_items_and_people_are_kept():
    plan = svc.clean_plan(PLAN)
    lounge = plan["branches"][0]["points"][1]
    assert lounge["staff"] == ["ada@x.com"] and lounge["stock"] == "own"
    assert [(r["point"], r["item"], r["price_kobo"], r["not_sold"]) for r in plan["place_prices"]] == [
        ("Lounge", "Water", 80000, False), ("Lounge", "Yam", None, True)]
    assert svc.clean_plan(plan) == plan
    check = svc.check(plan)
    assert check["can_create"] and check["totals"]["points"] == 2
    assert _section(check, "points")["status"] == "ready" and _section(check, "place_prices")["count"] == 2


def test_the_stock_point_is_never_separate_and_old_drafts_have_none():
    plan = svc.clean_plan({"branches": [{"stock_point": "Nowhere", "points": [{"name": "Bar", "stock": "own"}, {"name": "bar"}]}]})
    branch = plan["branches"][0]
    assert branch["stock_point"] == "Bar" and branch["points"] == [{"name": "Bar", "stock": "main", "staff_mode": "all", "staff": []}]
    old = svc.clean_plan({"hotel": {"name": "H"}})
    assert old["branches"][0]["points"] == [] and old["place_prices"] == []
    assert _section(svc.check(old), "points")["status"] == "empty"


def test_chosen_staff_with_nobody_chosen_is_asked_for():
    plan = svc.clean_plan({**PLAN, "staff": []})
    assert [p["text"] for p in _section(svc.check(plan), "points")["problems"]] == [
        "Lounge: choose who sells there, or let all staff sell."]


def test_places_prices_and_the_drinks_place_are_made_once(monkeypatch):
    from app.services import sales_points_service as sales
    _fakes(monkeypatch)
    # the fake database has no role join, so the list of people who can sell is given here
    monkeypatch.setattr(sales, "staff", lambda db, org_id: [{"id": str(u["id"]), "name": u["full_name"], "job": "front_desk"} for u in db.rows.get("users", [])])
    db = Db(organisations=[{"id": "o1", "name": "Annex", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", PLAN)
    out = svc.apply_plan(db, "o1", OWNER)
    assert out["failed"] == [], out["failed"]
    assert out["created"]["Sales points"] == 2 and out["created"]["Prices at a place"] == 2
    names = sorted(loc["name"] for loc in db.rows["stock_locations"])
    assert names == ["Front desk", "Kitchen", "Linen room", "Lounge stock", "Main store"]
    points = {p["name"]: p for p in db.rows["hotel_sections"]}
    assert points["Front desk"]["drinks_source"] == "main" and points["Lounge"]["drinks_source"] == "own"
    ada = next(u for u in db.rows["users"] if u["email"] == "ada@x.com")
    assert points["Lounge"]["staff_mode"] == "chosen" and points["Lounge"]["staff_ids"] == [ada["id"]]
    items = {m["id"]: m["name"] for m in db.rows["menu_items"]}
    prices = sorted((items[r["menu_item_id"]], r["price_kobo"], r["not_sold"]) for r in db.rows["menu_section_prices"])
    assert prices == [("Water", 80000, False), ("Yam", None, True)]
    main = next(loc["id"] for loc in db.rows["stock_locations"] if loc["name"] == "Front desk")
    assert db.rows["hospitality_settings"][0]["bar_stock_location_id"] == main
    db.rows["menu_section_prices"][0]["price_kobo"] = 90000            # changed on the Menu afterwards
    counts = {k: len(v) for k, v in db.rows.items()}
    again = svc.apply_plan(db, "o1", OWNER)
    assert again["created_total"] == 0 and again["failed"] == []
    assert {k: len(v) for k, v in db.rows.items()} == counts
    assert db.rows["menu_section_prices"][0]["price_kobo"] == 90000


def test_each_branch_gets_its_own_drinks_place(monkeypatch):
    _fakes(monkeypatch)
    one = {**PLAN["branches"][0], "name": "North", "points": [{"name": "Front desk"}]}
    two = {**PLAN["branches"][0], "id": "b2", "name": "South", "points": [{"name": "Kitchen"}], "stock_point": "Kitchen"}
    db = Db(organisations=[{"id": "o1", "name": "Annex", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", {**PLAN, "branches": [one, two], "place_prices": []})
    out = svc.apply_plan(db, "o1", OWNER)
    assert out["failed"] == [], out["failed"]
    bars = sorted(loc["name"] for loc in db.rows["stock_locations"] if loc.get("role") == "bar")
    assert bars == ["Front desk", "Kitchen drinks - South"]      # as with "Bar": the first branch keeps the plain name


def test_someone_who_cannot_be_added_leaves_the_point_open_with_a_note(monkeypatch):
    _fakes(monkeypatch)
    db = Db(organisations=[{"id": "o1", "name": "Annex", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", PLAN)
    out = svc.apply_plan(db, "o1", OWNER)
    assert out["failed"] == []
    assert {p["name"]: p["staff_mode"] for p in db.rows["hotel_sections"]}["Lounge"] == "all"
    assert any("All staff can sell there for now" in n for n in out["notes"])
