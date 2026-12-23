"""STOCK-IMPORT-1: spreadsheet import of hotel stock (read, check, commit, template) and low-stock levels by group."""
import io

import pytest

from app.services import hospitality_service as hosp
from app.services import hospitality_stock_import_service as himp
from app.services import hospitality_stock_levels_service as hlv
from app.services import hospitality_stock_service as hs
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, USER, DB, client, env, fixed_today, _payload,
)

KITCHEN, BAR, STORE = ("a1111111-1111-4111-8111-111111111111", "a2222222-2222-4222-8222-222222222222", "a3333333-3333-4333-8333-333333333333")


@pytest.fixture(autouse=True)
def fake_stock(monkeypatch):
    calls = {"receive": [], "levels": []}
    monkeypatch.setattr(hs.stock, "_require_on", lambda db, org: {})
    monkeypatch.setattr(hs.stock, "_location", lambda db, org, lid: {"id": str(lid), "name": "Place"})
    monkeypatch.setattr(hs.stock, "receive", lambda db, org, user, body: calls["receive"].append(body) or {"lines": [{"on_hand": 1}]})

    def fake_update(db, org, body, user_id=None):
        calls["levels"].append(body)
        rows = db.t.setdefault("stock_items", [])
        row = next((r for r in rows if r["product_id"] == body["product_id"]), None)
        if not row:
            row = {"id": f"si-{body['product_id']}", "org_id": ORG, "product_id": body["product_id"], "variant": ""}
            rows.append(row)
        if "reorder_level" in body:
            row["reorder_level"] = body.get("reorder_level")
        if "cost_price" in body:
            row["cost_price"] = body.get("cost_price")
        return row
    monkeypatch.setattr(hs.stock, "update_item", fake_update)
    return calls


def places(db, prop):
    hosp.update_settings(db, ORG, prop["id"], {"kitchen_stock_location_id": KITCHEN, "bar_stock_location_id": BAR, "hk_stock_location_id": STORE})


def row(n=2, **kw):
    base = {"n": n, "type": "", "name": "", "unit": "", "qty": "", "cost": "", "pack_name": "", "pack_size": "", "low": "", "category": "", "sell": "", "sell_at": "", "ingredients": ""}
    base.update(kw)
    return base


def by_n(res):
    return {x["n"]: x for x in res["rows"]}


# ───────────────────────────── reading the file ─────────────────────────────

def test_csv_is_read_with_flexible_headings_and_sample_rows_are_dropped():
    text = ("Type;Item name;Unit;Opening stock;Cost\r\n"
            "Ingredient;EXAMPLE Rice;kg;5;100\r\n"
            "Drink;Star beer;pcs;24;850\r\n"
            ";;;;\r\n"
            "Room supply;Bath towel;;10;\r\n")
    rows = himp.read_file(text.encode("utf-8"), "stock.csv")
    assert [r["name"] for r in rows] == ["Star beer", "Bath towel"]
    assert rows[0]["qty"] == "24" and rows[0]["cost"] == "850" and rows[0]["n"] == 3 and rows[1]["n"] == 5


def test_file_problems_are_plain_sentences():
    for data, name in ((b"", "a.csv"), (b"Name\nRice\n", "a.csv"), (b"Type,Name\n", "a.csv"), (b"x", "a.pdf")):
        with pytest.raises(hosp.HospError) as e:
            himp.read_file(data, name)
        assert e.value.field == "file" and e.value.message
    many = "Type,Name\n" + "".join(f"Drink,Item {i}\n" for i in range(501))
    with pytest.raises(hosp.HospError) as e:
        himp.read_file(many.encode(), "big.csv")
    assert "500" in e.value.message


def test_the_template_opens_and_has_the_columns_and_samples():
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(himp.template_xlsx({"ingredient": "Kitchen", "drink": "Bar", "consumable": None})))
    assert wb.sheetnames == ["Items", "How to fill in"]
    ws = wb["Items"]
    assert [c.value for c in ws[1]] == himp.HEADERS
    assert ws["B2"].value.startswith("EXAMPLE")
    notes = [c[0].value for c in wb["How to fill in"].iter_rows()]
    assert any("not chosen yet" in str(n) for n in notes)
    # the template itself reads back as zero items (the samples are skipped), not as an error that hides the real reason
    with pytest.raises(hosp.HospError) as e:
        himp.read_file(himp.template_csv(), "t.csv")
    assert "sample" in e.value.message
    csv_text = himp.template_csv().decode("utf-8-sig")
    assert csv_text.splitlines()[0] == ",".join(himp.HEADERS)


# ───────────────────────────── checking rows ─────────────────────────────

def test_a_good_row_is_ok_and_units_convert(env):
    db, prop, *_ = env
    places(db, prop)
    res = himp.check(db, ORG, prop["id"], [row(2, type="Ingredient", name="Rice", unit="kg", qty="120", cost="1,450"),
                                           row(3, type="drink", name="Star beer", unit="pcs", qty="240", cost="₦850", pack_name="crate", pack_size="12", low="48", category="Beer"),
                                           row(4, type="Room supply", name="Bath towel", qty="90")], with_plan=True)
    r = by_n(res)
    assert r[2]["status"] == "ok" and r[2]["plan"]["qty"] == 120000 and r[2]["plan"]["base"] == "g" and str(r[2]["plan"]["cost"]) == "1.45"
    assert r[2]["what"] == "Create ingredient, starting stock 120 kg"
    assert r[3]["status"] == "ok" and r[3]["plan"]["packf"] == {"pack_size": 12, "pack_name": "crate"} and r[3]["plan"]["low"] == 48
    assert r[4]["status"] == "check" and r[4]["messages"][0]["text"].startswith("Counted in is blank")   # pieces assumed, said out loud
    assert res["counts"] == {"rows": 3, "ok": 2, "check": 1, "fix": 0, "importable": 3}


def test_each_kind_of_mistake_gets_its_own_plain_message(env):
    db, prop, *_ = env
    places(db, prop)
    rows = [row(2, type="Dish", name="Jollof"), row(3, type="Spa treatment", name="Chin chin"), row(4, type="Drink", name=""),
            row(5, type="Drink", name="Fanta", unit="kg"), row(6, type="Drink", name="Chapman", unit="pcs", qty="1.5"),
            row(7, type="Drink", name="Sprite", unit="pcs", cost="65,00"), row(8, type="Drink", name="Cola", unit="pcs", qty="-3"),
            row(9, type="Drink", name="Water", unit="bottles", low="abc"), row(10, type="Drink", name="Juice", pack_size="1", unit="pcs")]
    r = by_n(himp.check(db, ORG, prop["id"], rows))
    texts = {n: " ".join(m["text"] for m in r[n]["messages"]) for n in r}
    assert "Sell price is needed for a dish" in texts[2] and "Type must be" in texts[3] and "Name is blank" in texts[4]
    assert r[5]["status"] == "ok"                                    # kg for a drink is accepted as a weight; the item is simply counted in grams
    assert r[6]["status"] == "fix" and "Opening quantity" in texts[6]
    assert "decimal comma" in texts[7] and r[8]["status"] == "fix" and "Low-stock level" in texts[9] and "at least 2" in texts[10]
    assert all(r[n]["what"] == "Not imported until fixed" for n in (2, 3, 4, 6, 7, 8, 9, 10))


def test_a_name_twice_in_the_file_and_an_unset_stock_place_are_fixes(env):
    db, prop, *_ = env
    hosp.update_settings(db, ORG, prop["id"], {"kitchen_stock_location_id": KITCHEN})        # no bar place
    r = by_n(himp.check(db, ORG, prop["id"], [row(2, type="Ingredient", name="Rice"), row(3, type="Ingredient", name="rice"), row(4, type="Drink", name="Beer")]))
    assert r[2]["status"] in ("ok", "check") and r[3]["status"] == "fix" and "Same name as row 2" in r[3]["messages"][0]["text"]
    assert r[4]["status"] == "fix" and "bar stock is kept" in r[4]["messages"][0]["text"]


def test_items_that_already_exist_add_stock_but_never_change_type(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    hs.create_item(db, ORG, USER, prop["id"], {"name": "Palm oil", "kind": "ingredient", "unit": "ml"})
    r = by_n(himp.check(db, ORG, prop["id"], [row(2, type="Ingredient", name="palm oil", unit="L", qty="20")], with_plan=True))
    assert r[2]["status"] == "check" and "will add 20 L" in r[2]["messages"][0]["text"] and r[2]["plan"]["action"] == "stock" and r[2]["plan"]["qty"] == 20000
    wrong = by_n(himp.check(db, ORG, prop["id"], [row(3, type="Drink", name="Palm oil", unit="ml", qty="5")]))
    assert wrong[3]["status"] == "fix" and "already exists as an ingredient" in wrong[3]["messages"][0]["text"]
    none = by_n(himp.check(db, ORG, prop["id"], [row(4, type="Ingredient", name="Palm oil ", unit="ml")], with_plan=True))
    assert none[4]["plan"]["action"] == "skip" and none[4]["what"] == "Skipped: already there"       # exists, nothing to add


# ───────────────────────────── saving ─────────────────────────────

def test_commit_creates_items_saves_opening_stock_once_per_place_and_skips_fixes(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    rows = [row(2, type="Ingredient", name="Rice", unit="kg", qty="5", cost="1200", low="1", category="Grains"),
            row(3, type="Ingredient", name="Beans", unit="kg", qty="2"),
            row(4, type="Drink", name="Star beer", unit="pcs", qty="24", cost="850", pack_name="crate", pack_size="12", category="Beer"),
            row(5, type="Drink", name="Water", unit="pcs"),                       # no quantity: made, no stock entry
            row(6, type="Dish", name="Jollof")]                                  # needs a fix: skipped
    out = himp.commit(db, ORG, USER, prop["id"], rows, file_name="stock.xlsx")
    assert out == {"created": 4, "stocked": 0, "updated": 0, "menu": 0, "skipped": 1}
    titles = {p["title"]: p for p in db.t["products"]}
    assert set(titles) == {"Rice", "Beans", "Star beer", "Water"}
    assert titles["Star beer"]["custom_fields"]["pack_size"] == 12 and titles["Star beer"]["custom_fields"]["item_kind"] == "drink"
    assert titles["Rice"]["custom_fields"]["internal_supply"] is True and titles["Rice"]["catalog_visible"] is False
    receives = fake_stock["receive"]
    assert len(receives) == 2                                                    # one entry for the kitchen, one for the bar
    kitchen = next(c for c in receives if c["location_id"] == KITCHEN)
    assert kitchen["note"].startswith("Starting stock") and len(kitchen["lines"]) == 2
    assert {l["quantity"] for l in kitchen["lines"]} == {5000, 2000} and any(l.get("unit_cost") == "1.20" for l in kitchen["lines"])
    bar = next(c for c in receives if c["location_id"] == BAR)
    assert [l["quantity"] for l in bar["lines"]] == [24]
    assert [c["reorder_level"] for c in fake_stock["levels"]] == [1000]          # Rice's own low-stock level, in grams
    cats = {c["name"]: c for c in db.t["product_categories"]}
    assert "Grains" in cats and "Beer" in cats and cats["Grains"]["not_for_sale"] is True
    assert titles["Rice"]["category_id"] == cats["Grains"]["id"] and titles["Star beer"]["category_id"] == cats["Beer"]["id"]
    assert titles["Beans"].get("category_id") not in (None, cats["Grains"]["id"])  # no category given: the built-in one for its type
    assert db.t["hospitality_stock_imports"][0]["created"] == 4 and db.t["hospitality_stock_imports"][0]["skipped"] == 1


def test_a_second_upload_never_makes_a_second_item(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    rows = [row(2, type="Ingredient", name="Rice", unit="kg", qty="5")]
    assert himp.commit(db, ORG, USER, prop["id"], rows)["created"] == 1
    again = himp.commit(db, ORG, USER, prop["id"], rows)
    assert again["created"] == 0 and again["stocked"] == 1                       # the same name adds stock (the preview said so)
    assert [p["title"] for p in db.t["products"]] == ["Rice"]
    assert fake_stock["receive"][-1]["note"].startswith("Stock added")


def test_existing_items_take_their_level_and_category_only_when_asked(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    himp.commit(db, ORG, USER, prop["id"], [row(2, type="Drink", name="Fanta", unit="pcs", qty="10")])
    fake_stock["levels"].clear()
    himp.commit(db, ORG, USER, prop["id"], [row(2, type="Drink", name="Fanta", unit="pcs", low="12", category="Soft drinks")])
    assert fake_stock["levels"] == []                                            # default: the file does not touch an item's settings
    out = himp.commit(db, ORG, USER, prop["id"], [row(2, type="Drink", name="Fanta", unit="pcs", low="12", category="Soft drinks")], {"update_levels": True})
    assert out["updated"] == 1 and fake_stock["levels"][-1]["reorder_level"] == 12
    fanta = next(p for p in db.t["products"] if p["title"] == "Fanta")
    assert next(c for c in db.t["product_categories"] if c["name"] == "Soft drinks")["id"] == fanta["category_id"]


def test_commit_refuses_a_long_batch(env):
    db, prop, *_ = env
    places(db, prop)
    with pytest.raises(hosp.HospError):
        himp.commit(db, ORG, USER, prop["id"], [row(i, type="Drink", name=f"D{i}") for i in range(101)])


# ───────────────────────────── low-stock levels by group ─────────────────────────────

def add_item(db, prop, name, kind, unit, category=None, own=None):
    made = hs.create_item(db, ORG, USER, prop["id"], {"name": name, "kind": kind, "unit": unit, "category": category})
    if own is not None:
        db.t.setdefault("stock_items", []).append({"id": f"si-{made['product_id']}", "org_id": ORG, "product_id": made["product_id"], "variant": "", "reorder_level": own})
    return made["product_id"]


def listing(db, prop):
    return {i["label"]: i for i in hs.list_items(db, ORG, prop["id"], with_cost=True)}


def test_nothing_changes_until_a_group_level_is_set(env):
    db, prop, *_ = env
    places(db, prop)
    add_item(db, prop, "Star beer", "drink", "pcs", "Beer")
    i = listing(db, prop)["Star beer"]
    assert i["low_eff"] is None and i["low_from"] is None and i["category"] == "Beer"       # no number anywhere, so only "out" warns (as before)


def test_the_most_specific_level_wins_and_items_keep_their_own(env):
    db, prop, *_ = env
    places(db, prop)
    beer = add_item(db, prop, "Star beer", "drink", "pcs", "Beer")
    gin = add_item(db, prop, "Gin", "drink", "pcs", "Spirits", own=2)
    water = add_item(db, prop, "Water", "drink", "pcs")
    rice = add_item(db, prop, "Rice", "ingredient", "g")
    cats = {c["name"]: c["id"] for c in db.t["product_categories"]}
    hlv.set_level(db, ORG, {"scope": "kind", "key": "drink", "unit": "pcs", "level": "24"})
    hlv.set_level(db, ORG, {"scope": "category", "key": cats["Beer"], "unit": "pcs", "level": "48"})
    hlv.set_level(db, ORG, {"scope": "kind", "key": "ingredient", "unit": "g", "level": "5", "level_unit": "kg"})
    got = listing(db, prop)
    assert (got["Star beer"]["low_eff"], got["Star beer"]["low_from"], got["Star beer"]["low_group"]) == (48, "category", "Beer")
    assert (got["Water"]["low_eff"], got["Water"]["low_from"], got["Water"]["low_group"]) == (24, "kind", "All bar drinks")
    assert (got["Gin"]["low_eff"], got["Gin"]["low_from"], got["Gin"]["low_at"]) == (2, "item", 2)       # its own number beats the group's 24
    assert (got["Gin"]["group_level"], got["Gin"]["low_group"]) == (24, "All bar drinks")                # and it still shows what it would follow
    assert (got["Rice"]["low_eff"], got["Rice"]["low_eff_label"]) == (5000, "5 kg")
    assert got["Star beer"]["low_at"] is None                                                           # the item's own number stays blank
    assert beer and gin and water and rice


def test_low_uses_the_group_level_and_a_unit_with_no_level_is_unaffected(env, monkeypatch):
    db, prop, *_ = env
    places(db, prop)
    pid = add_item(db, prop, "Star beer", "drink", "pcs")
    hlv.set_level(db, ORG, {"scope": "kind", "key": "drink", "unit": "pcs", "level": "24"})
    hlv.set_level(db, ORG, {"scope": "kind", "key": "drink", "unit": "ml", "level": "1", "level_unit": "l"})    # a different unit does not apply
    monkeypatch.setattr(hs, "available_map", lambda db_, org, loc, ids: {str(pid): 20})
    assert listing(db, prop)["Star beer"]["low"] is True
    monkeypatch.setattr(hs, "available_map", lambda db_, org, loc, ids: {str(pid): 30})
    assert listing(db, prop)["Star beer"]["low"] is False


def test_setting_and_clearing_a_level_and_its_rules(env):
    db, prop, *_ = env
    hlv.set_level(db, ORG, {"scope": "kind", "key": "drink", "unit": "pcs", "level": "24"})
    hlv.set_level(db, ORG, {"scope": "kind", "key": "drink", "unit": "pcs", "level": "30"})
    assert [r["level"] for r in db.t["stock_group_levels"]] == [30]               # updated, not doubled
    hlv.set_level(db, ORG, {"scope": "kind", "key": "drink", "unit": "pcs", "level": ""})
    assert db.t["stock_group_levels"] == []
    for bad in ({"scope": "kind", "key": "snack", "unit": "pcs", "level": "1"}, {"scope": "kind", "key": "drink", "unit": "kg", "level": "1"},
                {"scope": "category", "key": "no-such", "unit": "pcs", "level": "1"}, {"scope": "shelf", "key": "x", "unit": "pcs", "level": "1"},
                {"scope": "kind", "key": "drink", "unit": "pcs", "level": "1.5"}, {"scope": "kind", "key": "drink", "unit": "pcs", "level": "x"}):
        with pytest.raises(hosp.HospError):
            hlv.set_level(db, ORG, bad)


def test_the_built_in_category_of_a_kind_is_the_kind(env):
    db, prop, *_ = env
    places(db, prop)
    add_item(db, prop, "Star beer", "drink", "pcs")
    sys_id = next(c["id"] for c in db.t["product_categories"] if c.get("system_key") == "drinks")
    out = hlv.set_level(db, ORG, {"scope": "category", "key": sys_id, "unit": "pcs", "level": "10"})
    assert out["scope"] == "kind" and out["key"] == "drink"


def test_the_panel_counts_items_and_own_numbers(env):
    db, prop, *_ = env
    places(db, prop)
    add_item(db, prop, "Star beer", "drink", "pcs", "Beer", own=10)
    add_item(db, prop, "Gulder", "drink", "pcs", "Beer")
    add_item(db, prop, "Rice", "ingredient", "g")
    cats = {c["name"]: c["id"] for c in db.t["product_categories"]}
    hlv.set_level(db, ORG, {"scope": "kind", "key": "drink", "unit": "pcs", "level": "24"})
    p = hlv.panel(db, ORG, prop["id"])
    drinks = next(k for k in p["kinds"] if k["key"] == "drink")
    assert drinks["label"] == "All bar drinks" and drinks["groups"] == [{"unit": "pcs", "level": 24, "items": 2, "own": 1}]
    assert next(k for k in p["kinds"] if k["key"] == "consumable")["groups"] == []
    beer = next(c for c in p["categories"] if c["name"] == "Beer")
    assert beer["id"] == cats["Beer"] and beer["groups"] == [{"unit": "pcs", "level": None, "effective": 24, "from": "kind", "items": 2, "own": 1}]
    assert all(c["name"] != "Bar stock" for c in p["categories"])                 # the built-in category is the kind row, not listed twice


def test_one_number_for_chosen_items_and_back_to_the_group(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    a, b = add_item(db, prop, "Star beer", "drink", "pcs"), add_item(db, prop, "Gulder", "drink", "pcs")
    rice = add_item(db, prop, "Rice", "ingredient", "g")
    out = hlv.set_items_low(db, ORG, USER, {"product_ids": [a, b], "level": "24"})
    assert out == {"changed": 2, "level": 24, "unit": "pcs"}
    assert {c["reorder_level"] for c in fake_stock["levels"]} == {24}
    with pytest.raises(hosp.HospError) as e:
        hlv.set_items_low(db, ORG, USER, {"product_ids": [a, rice], "level": "5"})
    assert "counted differently" in e.value.message
    back = hlv.set_items_low(db, ORG, USER, {"product_ids": [a, rice], "level": ""})      # blank works across units: it just clears
    assert back["changed"] == 2 and fake_stock["levels"][-1]["reorder_level"] is None
    with pytest.raises(hosp.HospError):
        hlv.set_items_low(db, ORG, USER, {"product_ids": ["99999999-9999-4999-8999-999999999999"], "level": "1"})


# ───────────────────────────── over HTTP ─────────────────────────────

def test_the_routes_read_check_commit_and_set_levels(client, fake_stock):
    db, prop, *_ = client.env
    places(db, prop)
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    csv_bytes = "Type,Name,Counted in,Opening quantity\nDrink,Star beer,pcs,24\nDish,Jollof,,\n".encode()
    r = client.post(f"{base}/stock-import/read", files={"file": ("stock.csv", csv_bytes, "text/csv")})
    assert r.status_code == 200, r.text
    rows = r.json()["data"]["rows"]
    assert [x["name"] for x in rows] == ["Star beer", "Jollof"]
    chk = client.post(f"{base}/stock-import/check", json={"rows": rows}).json()["data"]
    assert chk["counts"]["ok"] == 1 and chk["counts"]["fix"] == 1 and "plan" not in chk["rows"][0]       # the plan stays on the server
    done = client.post(f"{base}/stock-import/commit", json={"rows": rows, "file_name": "stock.csv"}).json()["data"]
    assert done["created"] == 1 and done["skipped"] == 1
    assert client.get(f"{base}/stock-import/template").headers["content-type"].startswith("application/vnd.openxmlformats")
    assert client.get(f"{base}/stock-import/template", params={"format": "csv"}).headers["content-type"].startswith("text/csv")
    put = client.put(f"{base}/stock-levels", json={"scope": "kind", "key": "drink", "unit": "pcs", "level": 24})
    assert put.status_code == 200 and client.get(f"{base}/stock-levels").json()["data"]["kinds"][1]["groups"][0]["level"] == 24
    pid = db.t["products"][0]["id"]
    assert client.post("/api/v1/hospitality/stock-items/low-level", json={"product_ids": [pid], "level": 6}).json()["data"]["changed"] == 1
    bad = client.post(f"{base}/stock-import/read", files={"file": ("a.pdf", b"x", "application/pdf")})
    assert bad.status_code == 422
    client.state["org"] = _payload("front_desk")
    assert client.get(f"{base}/stock-levels").status_code == 403 and client.post(f"{base}/stock-import/check", json={"rows": rows}).status_code == 403


# ───────────────────────────── STOCK-IMPORT-2: dishes, things to sell, selling prices ─────────────────────────────

def test_price_and_ingredient_parsing():
    assert himp._price("3,500") == 350000 and himp._price("₦650.50") == 65050 and himp._price("") is None
    for bad in ("6,50", "abc", "-5", "99999999"):
        with pytest.raises(ValueError):
            himp._price(bad)
    items = {"rice, long grain": {"base": "g", "label": "Rice, long grain"}, "egg": {"base": "pcs", "label": "Egg"}, "oil": {"base": "ml", "label": "Oil"}}
    lines, bad = himp._parse_ingredients("Rice, long grain 200 g; Egg 2; Oil: 50ml\n1.5 l oil", items)
    assert [(x["key"], x["qty"]) for x in lines] == [("rice, long grain", 200), ("egg", 2), ("oil", 50)]
    assert any("listed twice" in b for b in bad)
    _, bad = himp._parse_ingredients("Rice 2 kg; Salt 5 g; Oil 50; Egg 1,5; Egg lots", items)
    assert any("not in your stock list" in b for b in bad) and any("counted in millilitres" in b for b in bad) and any("decimals" in b for b in bad)
    assert any("write the ingredient" in b for b in bad)
    _, bad = himp._parse_ingredients("Rise 200 g", items)
    assert "Did you mean" in bad[0] or "not in your stock list" in bad[0]


def test_dish_check_uses_stock_in_the_file_and_in_the_hotel(env):
    db, prop, *_ = env
    places(db, prop)
    hs.create_item(db, ORG, USER, prop["id"], {"name": "Palm oil", "kind": "ingredient", "unit": "ml"})
    rows = [row(2, type="Dish", name="Jollof rice", sell="3500", sell_at="Restaurant", category="Mains", ingredients="Rice 200 g; Palm oil 50 ml"),
            row(3, type="Ingredient", name="Rice", unit="kg", qty="5"),
            row(4, type="Dish", name="Soup", sell="2000", ingredients="Okra 100 g"),
            row(5, type="Dish", name="Plain", sell="", ingredients=""),
            row(6, type="Dish", name="Fried egg", sell="800", unit="pcs", qty="3")]
    res = himp.check(db, ORG, prop["id"], rows, with_plan=True)
    r = by_n(res)
    assert r[2]["status"] == "ok" and r[2]["plan"]["action"] == "dish" and r[2]["plan"]["price_kobo"] == 350000
    assert [(x["key"], x["qty"]) for x in r[2]["plan"]["lines"]] == [("rice", 200), ("palm oil", 50)]
    assert r[2]["what"] == "Add to the Restaurant menu at ₦3,500.00, 2 ingredients"
    assert r[4]["status"] == "fix" and "not in your stock list" in r[4]["messages"][0]["text"]
    assert r[5]["status"] == "fix" and any("Sell price is needed" in m["text"] for m in r[5]["messages"])
    assert r[6]["status"] == "check" and any("no stock of its own" in m["text"] for m in r[6]["messages"]) and r[6]["plan"]["action"] == "dish"
    assert res["counts"]["importable"] == 3


def test_a_dish_cannot_use_a_file_row_that_needs_a_fix(env):
    db, prop, *_ = env
    places(db, prop)
    r = by_n(himp.check(db, ORG, prop["id"], [row(2, type="Ingredient", name="Rice", unit="bad"), row(3, type="Dish", name="Jollof", sell="100", ingredients="Rice 100 g")]))
    assert r[2]["status"] == "fix" and r[3]["status"] == "fix"


def test_selling_price_rules_on_stock_rows(env):
    db, prop, *_ = env
    places(db, prop)
    rows = [row(2, type="Drink", name="Star", unit="pcs", qty="10", cost="900", sell="1500"),
            row(3, type="Other sellable", name="Water", qty="5", sell="500", sell_at="Restaurant"),
            row(4, type="Other sellable", name="Biscuit", qty="5"),
            row(5, type="Other sellable", name="Cheese", unit="kg", sell="100"),
            row(6, type="Ingredient", name="Flour", unit="kg", sell="100"),
            row(7, type="Room supply", name="Soap", unit="pcs", sell="100"),
            row(8, type="Drink", name="Cheap", unit="pcs", cost="900", sell="500"),
            row(9, type="Other sellable", name="Peanuts", sell="300", sell_at="Bar"),
            row(10, type="Drink", name="Fanta", unit="pcs", sell="400", sell_at="Lounge")]
    r = by_n(himp.check(db, ORG, prop["id"], rows, with_plan=True))
    assert r[2]["status"] == "ok" and r[2]["plan"]["menu"] == {"name": "Star", "outlet": "bar", "price_kobo": 150000}
    assert r[3]["plan"]["kind"] == "ingredient" and r[3]["plan"]["menu"]["outlet"] == "restaurant" and r[3]["plan"]["base"] == "pcs"
    assert r[4]["status"] == "fix" and "Sell price is needed" in r[4]["messages"][0]["text"]
    assert r[5]["status"] == "fix" and "counted in pieces" in r[5]["messages"][0]["text"]
    assert r[6]["status"] == "check" and "Make it a Dish" in r[6]["messages"][0]["text"] and r[6]["plan"]["menu"] is None
    assert r[7]["status"] == "check" and "not sold from the menu" in r[7]["messages"][0]["text"]
    assert r[8]["status"] == "check" and any("lower than what one piece cost" in m["text"] for m in r[8]["messages"]) and r[8]["plan"]["menu"]
    assert r[9]["plan"]["kind"] == "drink" and r[9]["plan"]["menu"]["outlet"] == "bar"
    assert r[10]["status"] == "fix" and "Sell at must be" in r[10]["messages"][0]["text"]


def test_commit_makes_stock_menu_items_and_dishes_with_recipes(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    rows = [row(2, type="Dish", name="Jollof rice", sell="3500", category="Mains", ingredients="Rice 200 g; Egg 1"),
            row(3, type="Ingredient", name="Rice", unit="kg", qty="5", cost="1200"),
            row(4, type="Ingredient", name="Egg", unit="pcs", qty="30", sell="300"),
            row(5, type="Drink", name="Star beer", unit="pcs", qty="24", sell="1500"),
            row(6, type="Other sellable", name="Bottled water", qty="10", sell="500", sell_at="Restaurant"),
            row(7, type="Dish", name="Ghost dish", sell="100", ingredients="Unicorn 1 g")]
    out = himp.commit(db, ORG, USER, prop["id"], rows, file_name="menu.xlsx")
    assert out == {"created": 4, "stocked": 0, "updated": 0, "menu": 4, "skipped": 1}
    menu = {m["name"]: m for m in db.t["menu_items"]}
    assert set(menu) == {"Jollof rice", "Egg", "Star beer", "Bottled water"}
    assert menu["Jollof rice"]["outlet"] == "restaurant" and menu["Jollof rice"]["price_kobo"] == 350000 and menu["Jollof rice"]["category"] == "Mains"
    assert menu["Star beer"]["outlet"] == "bar" and menu["Star beer"]["needs_prep"] is False
    pid = {p["title"]: p["id"] for p in db.t["products"]}
    rec = {(l["menu_item_id"], l["product_id"]): l["quantity"] for l in db.t["recipe_lines"]}
    assert rec[(menu["Jollof rice"]["id"], pid["Rice"])] == 200 and rec[(menu["Jollof rice"]["id"], pid["Egg"])] == 1
    assert rec[(menu["Star beer"]["id"], pid["Star beer"])] == 1 and rec[(menu["Bottled water"]["id"], pid["Bottled water"])] == 1


def test_a_dish_in_a_later_chunk_uses_stock_saved_in_an_earlier_one(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    himp.commit(db, ORG, USER, prop["id"], [row(2, type="Ingredient", name="Rice", unit="kg", qty="5")])
    out = himp.commit(db, ORG, USER, prop["id"], [row(3, type="Dish", name="Plain rice", sell="1000", ingredients="Rice 150 g")])
    assert out["menu"] == 1 and out["skipped"] == 0
    again = himp.commit(db, ORG, USER, prop["id"], [row(3, type="Dish", name="plain rice", sell="1000", ingredients="Rice 150 g")])
    assert again["menu"] == 0 and again["skipped"] == 1            # already on the menu: never made twice


def test_existing_item_with_a_price_goes_on_the_menu_once(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    hs.create_item(db, ORG, USER, prop["id"], {"name": "Cola", "kind": "drink", "unit": "pcs"})
    out = himp.commit(db, ORG, USER, prop["id"], [row(2, type="Drink", name="Cola", unit="pcs", sell="400")])
    assert out["menu"] == 1 and out["created"] == 0 and out["skipped"] == 0
    assert himp.commit(db, ORG, USER, prop["id"], [row(2, type="Drink", name="Cola", unit="pcs", sell="400")])["menu"] == 0


def test_template_has_the_new_columns_and_example_rows():
    from openpyxl import load_workbook
    ws = load_workbook(io.BytesIO(himp.template_xlsx({"ingredient": "Kitchen"})))["Items"]
    head = [c.value for c in ws[1]]
    assert head[-3:] == ["Sell price", "Sell at", "Ingredients"] and ws.max_row == 1 + len(himp.EXAMPLES)
    assert all(len(r) == len(himp.HEADERS) for r in himp.EXAMPLES)
    rows = himp.read_file(himp.template_csv().replace(b"EXAMPLE ", b""), "t.csv")
    assert {r["type"] for r in rows} == {"Ingredient", "Drink", "Room supply", "Other sellable", "Dish"}


# ───────────────────────────── STOCK-IMPORT-4: download what you have, edit, upload again ─────────────────────────────

def _seed(db, prop, fake_stock):
    places(db, prop)
    rows = [row(2, type="Ingredient", name="Rice", unit="kg", qty="5", cost="1450", low="1", category="Grains", pack_name="bag", pack_size="25"),
            row(3, type="Drink", name="Star beer", unit="pcs", qty="24", cost="850", sell="1500", low="6", category="Beer"),
            row(4, type="Room supply", name="Bath towel", unit="pcs", qty="10", cost="3200"),
            row(5, type="Ingredient", name="Egg", unit="pcs", qty="30"),
            row(6, type="Dish", name="Jollof rice", sell="3500", category="Mains", ingredients="Rice 200 g; Egg 1")]
    out = himp.commit(db, ORG, USER, prop["id"], rows)
    assert out["created"] == 4 and out["menu"] == 2
    for body in fake_stock["receive"]:          # the fake receive keeps no cost: store it as the real one does
        for ln in body.get("lines") or []:
            if ln.get("unit_cost") is not None:
                hs.stock.update_item(db, ORG, {"product_id": ln["product_id"], "variant": "", "cost_price": ln["unit_cost"]})
    return out


def _download(db, prop):
    return himp.read_file(himp.export_csv(db, ORG, prop["id"]), "my-items.csv")


def test_download_has_every_item_with_an_id_in_friendly_units(env, fake_stock):
    db, prop, *_ = env
    _seed(db, prop, fake_stock)
    rows = {r["name"]: r for r in _download(db, prop)}
    assert set(rows) == {"Rice", "Star beer", "Bath towel", "Egg", "Jollof rice"}
    rice = rows["Rice"]
    assert (rice["type"], rice["unit"], rice["cost"], rice["pack_name"], rice["pack_size"], rice["low"], rice["category"]) == ("Ingredient", "kg", "1450", "bag", "25", "1", "Grains")
    assert rows["Star beer"]["sell"] == "1500" and rows["Star beer"]["sell_at"] == "Bar" and rows["Star beer"]["low"] == "6"
    dish = rows["Jollof rice"]
    assert dish["type"] == "Dish" and dish["sell"] == "3500" and dish["sell_at"] == "Restaurant" and dish["category"] == "Mains"
    assert dish["ingredients"] == "Rice 200 g; Egg 1 pcs" or dish["ingredients"] == "Egg 1 pcs; Rice 200 g"
    assert all(r["id"] for r in rows.values()) and rice["qty"] == ""               # opening quantity is blank: an upload never adds stock


def test_uploading_the_download_unchanged_changes_nothing(env, fake_stock):
    db, prop, *_ = env
    _seed(db, prop, fake_stock)
    res = himp.check(db, ORG, prop["id"], _download(db, prop), with_plan=True)
    assert res["counts"]["fix"] == 0 and res["counts"]["importable"] == 0
    assert {x["what"] for x in res["rows"]} == {"No changes"} and all(x["status"] == "ok" for x in res["rows"])
    before = len(fake_stock["receive"])
    out = himp.commit(db, ORG, USER, prop["id"], _download(db, prop))
    assert out["created"] == 0 and out["updated"] == 0 and out["menu"] == 0 and len(fake_stock["receive"]) == before


def test_edit_rows_update_items_and_menu_without_touching_stock(env, fake_stock):
    db, prop, *_ = env
    _seed(db, prop, fake_stock)
    before = len(fake_stock["receive"])
    rows = {r["name"]: r for r in _download(db, prop)}
    rows["Rice"].update(name="Rice, long grain", cost="1600", low="2", category="Dry goods", qty="999")
    rows["Star beer"].update(sell="1800", sell_at="Restaurant", pack_name="crate", pack_size="12")
    rows["Jollof rice"].update(sell="4000", ingredients="Rice 250 g; Egg 2")
    res = himp.check(db, ORG, prop["id"], list(rows.values()), with_plan=True)
    by = {x["name"]: x for x in res["rows"]}
    assert by["Rice, long grain"]["what"] == "Update: rename to “Rice, long grain”, cost ₦1,600.00 per kg, low-stock level 2 kg, category Dry goods"
    assert by["Rice, long grain"]["status"] == "check" and "does not change stock" in by["Rice, long grain"]["messages"][0]["text"]
    assert "sell price ₦1,800.00 at the Restaurant" in by["Star beer"]["what"] and "pack of 12 (crate)" in by["Star beer"]["what"]
    assert by["Jollof rice"]["what"] == "Update: price ₦4,000.00, ingredients (2)"
    assert by["Bath towel"]["what"] == "No changes" and res["counts"]["importable"] == 3
    out = himp.commit(db, ORG, USER, prop["id"], list(rows.values()))
    assert out["updated"] == 3 and out["created"] == 0 and out["menu"] == 0 and out["skipped"] == 2
    assert len(fake_stock["receive"]) == before                                    # stock untouched
    prods = {p["title"]: p for p in db.t["products"]}
    rice = prods["Rice, long grain"]
    assert rice["custom_fields"]["pack_size"] == 25000 and "Rice" not in prods
    assert next(x for x in db.t["stock_items"] if x["product_id"] == rice["id"])["cost_price"] == "1.60"
    assert next(x for x in db.t["stock_items"] if x["product_id"] == rice["id"])["reorder_level"] == 2000
    assert prods["Star beer"]["custom_fields"]["pack_size"] == 12
    menu = {m["name"]: m for m in db.t["menu_items"]}
    assert menu["Star beer"]["price_kobo"] == 180000 and menu["Star beer"]["outlet"] == "restaurant"
    assert menu["Jollof rice"]["price_kobo"] == 400000
    rec = {l["product_id"]: l["quantity"] for l in db.t["recipe_lines"] if l["menu_item_id"] == menu["Jollof rice"]["id"]}
    assert rec[rice["id"]] == 250 and rec[prods["Egg"]["id"]] == 2


def test_edit_rows_refuse_what_cannot_change(env, fake_stock):
    db, prop, *_ = env
    _seed(db, prop, fake_stock)
    rows = {r["name"]: r for r in _download(db, prop)}
    rows["Rice"]["type"] = "Drink"
    rows["Egg"]["unit"] = "kg"
    rows["Star beer"]["name"] = "Bath towel"                                        # taken by another item
    rows["Ghost"] = dict(rows["Bath towel"], name="Ghost", id="00000000-0000-4000-8000-000000000000")
    rows["Jollof rice"]["ingredients"] = "Unicorn 1 g"
    order = ["Rice", "Egg", "Star beer", "Ghost", "Jollof rice"]
    r = by_n(himp.check(db, ORG, prop["id"], [dict(rows[k], n=i + 2) for i, k in enumerate(order)]))
    text = {k: " ".join(m["text"] for m in r[i + 2]["messages"]) for i, k in enumerate(order)}
    rows["Rice"]["type"] = "Drink"
    assert "Counted in can't be changed" in text["Egg"]
    assert "already have an item called" in text["Star beer"]
    assert "not one of your items" in text["Ghost"] and "not in your stock list" in text["Jollof rice"]
    assert all(r[i + 2]["status"] == "fix" for i, k in enumerate(order))


def test_new_rows_and_edit_rows_work_in_one_file(env, fake_stock):
    db, prop, *_ = env
    _seed(db, prop, fake_stock)
    rows = _download(db, prop)
    rows.append(row(len(rows) + 2, type="Drink", name="Cola", unit="pcs", qty="12", sell="400"))
    out = himp.commit(db, ORG, USER, prop["id"], rows)
    assert out["created"] == 1 and out["menu"] == 1 and out["updated"] == 0
    assert "Cola" in {m["name"] for m in db.t["menu_items"]}


def test_an_item_sold_as_itself_that_has_no_menu_entry_can_be_given_one(env, fake_stock):
    db, prop, *_ = env
    _seed(db, prop, fake_stock)
    rows = {r["name"]: r for r in _download(db, prop)}
    rows["Egg"]["sell"] = "300"
    out = himp.commit(db, ORG, USER, prop["id"], [rows["Egg"]])
    assert out["updated"] == 1 and out["menu"] == 1 and {m["name"] for m in db.t["menu_items"]} >= {"Egg"}


def test_download_routes_and_workbook(env, fake_stock):
    from openpyxl import load_workbook
    db, prop, *_ = env
    _seed(db, prop, fake_stock)
    wb = load_workbook(io.BytesIO(himp.export_xlsx(db, ORG, prop["id"])))
    ws = wb["Items"]
    assert [c.value for c in ws[1]][-3:] == ["Ingredients", "Current stock (info only)", "ID"] and ws.max_row == 6
    assert "How to edit" in wb.sheetnames
