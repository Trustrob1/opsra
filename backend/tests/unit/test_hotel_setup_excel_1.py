"""HOTEL-SETUP-EXCEL-1: selling prices and place prices by spreadsheet, "my list", and updating a hotel that is waiting."""
import io

import pytest
from openpyxl import load_workbook

from app.services import hotel_setup_plan_service as svc
from app.services import hotel_setup_sheet_service as sheets
from tests.unit.test_hotel_setup_plan_1 import Db, OWNER, _fakes

PLAN = {
    "hotel": {"name": "Annex", "kind": "hotel"},
    "branches": [{"id": "b1", "discount_limit_pct": 0, "room_types": [{"name": "Std", "count": 2, "price_kobo": 1000}],
                  "stock_point": "Front desk", "points": [{"name": "Front desk"}, {"name": "Lounge"}]}],
    "menu": [{"name": "Water", "price_kobo": 50000, "outlet": "bar"}, {"name": "Yam", "price_kobo": 500000, "outlet": "restaurant"}],
    "place_prices": [{"branch": "b1", "point": "Lounge", "item": "Water", "price_kobo": 80000},
                     {"branch": "b1", "point": "Lounge", "item": "Yam", "not_sold": True}],
    "stock": [{"name": "Malt", "kind": "drink", "sell_price_kobo": 80000}, {"name": "Rice", "kind": "ingredient", "unit": "g", "sell_price_kobo": 5}],
}


def _cells(data: bytes) -> list:
    ws = load_workbook(io.BytesIO(data)).worksheets[0]
    return [["" if v is None else str(v) for v in row] for row in ws.iter_rows(values_only=True)]


def test_a_selling_price_is_kept_only_for_drinks_and_shop_items():
    plan = svc.clean_plan(PLAN)
    assert [s.get("sell_price_kobo") for s in plan["stock"]] == [80000, None]


def test_my_list_has_what_was_listed_and_a_column_for_each_place():
    plan = svc.clean_plan(PLAN)
    menu = _cells(sheets.template_xlsx("menu", plan, mine=True))
    assert menu[0] == ["Item", "Price", "Sold in", "Group", "Front desk price", "Lounge price"]
    assert menu[1] == ["Water", "500", "Bar", "", "", "800"]
    assert menu[2][-1] == "no"
    stock = _cells(sheets.template_xlsx("stock", plan, mine=True))
    assert stock[0][:5] == ["Item", "Kind", "Counted in", "Opening qty", "Selling price"]
    assert stock[1][:5] == ["Malt", "Drink", "pcs", "", "800"]
    assert _cells(sheets.template_xlsx("menu"))[0] == ["Item", "Price", "Sold in", "Group"]


def test_my_list_reads_back_to_the_same_prices():
    plan = svc.clean_plan(PLAN)
    out = sheets.read_file("menu", sheets.template_xlsx("menu", plan, mine=True), "menu.xlsx", plan)
    assert out["notes"] == []
    assert [(m["name"], m["price_kobo"]) for m in out["rows"]] == [("Water", 50000), ("Yam", 500000)]
    assert [(r["item"], r["point"], r["price_kobo"], r["not_sold"]) for r in out["place_prices"]] == [
        ("Water", "Lounge", 80000, False), ("Yam", "Lounge", None, True)]
    stock = sheets.read_file("stock", sheets.template_xlsx("stock", plan, mine=True), "stock.xlsx", plan)
    assert stock["rows"][0]["sell_price_kobo"] == 80000 and stock["notes"] == []


def test_a_word_for_a_price_and_an_unknown_place_are_said():
    plan = svc.clean_plan(PLAN)
    data = b"Item,Price,Lounge price,Pool price\nMalt,700,eight hundred,100\n"
    out = sheets.read_file("menu", data, "m.csv", plan)
    assert out["place_prices"] == []
    assert any("Pool price" in n for n in out["notes"]) and any("eight hundred" in n for n in out["notes"])


def test_two_branches_name_their_columns():
    two = svc.clean_plan({**PLAN, "branches": [{**PLAN["branches"][0], "name": "North"}, {**PLAN["branches"][0], "id": "b2", "name": "South"}]})
    heads = [h for h, _, _ in sheets.place_columns(two)]
    assert heads == ["Front desk price (North)", "Lounge price (North)", "Front desk price (South)", "Lounge price (South)"]
    out = sheets.read_file("menu", b"Item,Price,Lounge price (South)\nWater,500,900\n", "m.csv", two)
    assert [(r["branch"], r["price_kobo"]) for r in out["place_prices"]] == [("b2", 90000)]


def test_a_waiting_hotel_shows_what_changed_and_is_updated_without_removing(monkeypatch):
    _fakes(monkeypatch)
    db = Db(organisations=[{"id": "o1", "name": "Annex", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", PLAN)
    assert svc.changes(db, "o1") == {"applies": False, "changes": []}
    svc.apply_plan(db, "o1", OWNER)
    assert sorted(m["name"] for m in db.rows["menu_items"]) == ["Malt", "Water", "Yam"]
    assert svc.changes(db, "o1") == {"applies": True, "changes": []}

    plan = svc.get_plan(db, "o1")["plan"]
    plan["menu"] = [{"name": "Water", "price_kobo": 60000, "outlet": "bar"}, {"name": "Tea", "price_kobo": 100000, "outlet": "bar"}]
    plan["place_prices"] = [{"branch": "b1", "point": "Lounge", "item": "Water", "price_kobo": 90000}]
    plan["stock"] = plan["stock"] + [{"name": "Coke", "kind": "drink"}]
    svc.save_plan(db, "o1", "u1", plan)
    found = svc.changes(db, "o1")["changes"]
    assert sorted((c["kind"], c["item"], c["new_kobo"]) for c in found) == [
        ("new", "Tea", 100000), ("place", "Water", 90000), ("price", "Water", 60000), ("stock", "Coke", None)]

    out = svc.update_hotel(db, "o1", OWNER)
    assert (out["updated"], out["left"], out["failed"]) == (4, 0, []), out
    items = {m["name"]: m for m in db.rows["menu_items"]}
    assert sorted(items) == ["Malt", "Tea", "Water", "Yam"] and items["Water"]["price_kobo"] == 60000     # Yam stays
    lounge = next(p["id"] for p in db.rows["hotel_sections"] if p["name"] == "Lounge")
    at = next(r for r in db.rows["menu_section_prices"] if r["menu_item_id"] == items["Water"]["id"] and r["section_id"] == lounge)
    assert at["price_kobo"] == 90000
    assert svc.changes(db, "o1")["changes"] == []


def test_an_approved_hotel_is_not_updated_from_the_list(monkeypatch):
    _fakes(monkeypatch)
    db = Db(organisations=[{"id": "o1", "name": "Annex", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", PLAN)
    svc.apply_plan(db, "o1", OWNER)
    db.rows["organisations"][0]["approval_status"] = "approved"
    assert svc.changes(db, "o1") == {"applies": False, "changes": []}
    with pytest.raises(Exception):
        svc.update_hotel(db, "o1", OWNER)


def test_later_rooms_staff_bank_and_a_new_branch_are_listed_and_added_once(monkeypatch):
    _fakes(monkeypatch)
    db = Db(organisations=[{"id": "o1", "name": "Annex", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", PLAN)
    svc.apply_plan(db, "o1", OWNER)
    plan = svc.get_plan(db, "o1")["plan"]
    plan["branches"][0]["room_types"][0]["count"] = 5
    plan["branches"][0].update(bank_name="GTB", account_number="0123456789", account_name="Annex", check_in_time="15:00")
    plan["branches"][0]["name"] = "Annex"      # the first branch is named once there are two
    plan["branches"].append({"id": "b2", "name": "Second", "discount_limit_pct": 0, "room_types": [{"name": "Std", "count": 1, "price_kobo": 1000}]})
    plan["staff"] = [{"name": "Bola", "email": "bola@x.com", "job": "Front desk", "branch": "b1"}]
    svc.save_plan(db, "o1", "u1", plan)
    kinds = sorted(c["kind"] for c in svc.changes(db, "o1")["changes"])
    assert kinds == ["bank", "branch", "rooms", "rules", "staff"]
    out = svc.update_hotel(db, "o1", OWNER)
    assert out["failed"] == [] and out["left"] == 0, (out, svc.changes(db, "o1"))
    first = svc.get_plan(db, "o1")["plan"]["branches"][0]["property_id"]
    assert sum(1 for u in db.rows["units"] if u["property_id"] == first) == 5
    again = {k: len(v) for k, v in db.rows.items()}
    svc.update_hotel(db, "o1", OWNER)
    assert {k: len(v) for k, v in db.rows.items()} == again
