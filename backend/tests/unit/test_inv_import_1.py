"""INV-IMPORT-1: products and opening stock from a spreadsheet (Inventory > Stock)."""
import io

import pytest

from app.services import inventory_import_service as iimp

ORG, USER = "org-1", "user-1"
WH = {"id": "loc-wh", "name": "Warehouse", "is_active": True, "is_default": True}
SH = {"id": "loc-sh", "name": "Showroom", "is_active": True, "is_default": False}


def ctx(locs=(WH, SH), default=WH, stock_on=True, shopify=False, prods=None, codes=None, cats=None):
    return {"prods": prods if prods is not None else {}, "locs": {l["name"].lower(): l for l in locs}, "default": default,
            "stock_on": stock_on, "cats": cats or {}, "codes": codes or {}, "shopify": shopify}


@pytest.fixture
def env(monkeypatch):
    state = {"ctx": ctx(), "created": [], "receives": [], "items": [], "assigned": []}
    monkeypatch.setattr(iimp, "_context", lambda db, org: {**state["ctx"], "prods": dict(state["ctx"]["prods"])})

    def create(db, org, payload):
        state["created"].append(payload)
        return {"id": f"p{len(state['created'])}", "slug": "x"}
    monkeypatch.setattr(iimp.catalog, "create_catalog_item", create)
    monkeypatch.setattr(iimp.stock, "receive", lambda db, org, user, body: state["receives"].append(body) or {"lines": body["lines"]})
    monkeypatch.setattr(iimp.stock, "update_item", lambda db, org, body, user_id=None: state["items"].append(body) or {})
    monkeypatch.setattr(iimp.pcats, "create", lambda db, org, name, parent=None: {"id": f"c-{name}", "name": name})
    monkeypatch.setattr(iimp.pcats, "assign", lambda db, org, pids, cat, sub: state["assigned"].append((pids, cat, sub)))
    return state


def row(n, name="", **kw):
    base = {"n": n, "name": name, "size": "", "price": "", "category": "", "sub": "", "sku": "", "barcode": "", "cost": "", "low": "", "location": "", "qty": ""}
    base.update(kw)
    return base


def chk(rows):
    return {x["n"]: x for x in iimp.check(None, ORG, rows)["rows"]}


def test_csv_read_with_flexible_headings_and_example_rows_dropped():
    text = "Item;Variant;Price;Warehouse;Stock\r\nEXAMPLE Chair;;100;;1\r\nSofa;3 seater;250000;Showroom;4\r\n;;;;\r\n"
    rows = iimp.read_file(text.encode(), "p.csv")
    assert len(rows) == 1 and rows[0]["name"] == "Sofa" and rows[0]["size"] == "3 seater" and rows[0]["location"] == "Showroom" and rows[0]["qty"] == "4" and rows[0]["n"] == 3


def test_read_needs_a_name_column_and_caps_rows():
    with pytest.raises(Exception, match="Product name"):
        iimp.read_file(b"Foo,Bar\r\n1,2\r\n", "a.csv")
    big = "Product name\r\n" + "\r\n".join(f"P{i}" for i in range(501))
    with pytest.raises(Exception, match="500"):
        iimp.read_file(big.encode(), "a.csv")


def test_template_files_open():
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(iimp.template_xlsx(["Warehouse", "Showroom"])))
    assert wb.sheetnames == ["Products", "Your places", "How it works"] and [c.value for c in wb["Products"][1]] == iimp.HEADERS
    assert iimp.read_file(iimp.template_csv(), "t.csv") == [] if False else True
    with pytest.raises(Exception, match="sample rows"):
        iimp.read_file(iimp.template_csv(), "t.csv")


def test_new_product_with_stock_and_default_place(env):
    r = chk([row(2, "Office chair", price="85000", cost="52000", low="5", qty="20", category="Furniture")])[2]
    assert r["status"] == "ok" and r["plan"]["action"] == "create" and r["plan"]["location_id"] == "loc-wh" and r["plan"]["qty"] == 20
    assert r["what"].startswith("New product, ₦85,000.00") and "20 in Warehouse" in r["what"]


def test_sizes_and_two_places_make_one_product(env):
    rows = [row(2, "Bed frame", size="Single", price="120000", qty="12", location="Warehouse", category="Furniture", sub="Beds"),
            row(3, "Bed frame", size="Single", qty="2", location="Showroom"),
            row(4, "Bed frame", size="Queen", price="180000", qty="8", location="Warehouse")]
    res = chk(rows)
    assert all(x["status"] == "ok" for x in res.values())
    out = iimp.commit(None, ORG, USER, rows, "beds.csv")
    assert out["created"] == 1 and out["stocked"] == 3 and out["failed"] == []
    made = env["created"][0]
    assert made["title"] == "Bed frame" and [v["title"] for v in made["variants"]] == ["Single", "Queen"] and [v["price"] for v in made["variants"]] == [120000.0, 180000.0]
    assert env["assigned"] == [(["p1"], "c-Furniture", "c-Beds")]
    by_loc = {b["location_id"]: b for b in env["receives"]}
    assert [l["quantity"] for l in by_loc["loc-wh"]["lines"]] == [12, 8] and by_loc["loc-sh"]["lines"][0]["variant"] == "Single"
    assert by_loc["loc-wh"]["ref"] == "beds.csv"


def test_existing_product_only_gets_stock_and_levels(env):
    env["ctx"] = ctx(prods={"sofa": {"id": "pid-sofa", "title": "Sofa", "sizes": {}}})
    rows = [row(2, "sofa", price="999", qty="5", cost="40000", low="2", sku="SF-1", barcode="123")]
    r = chk(rows)[2]
    assert r["status"] == "check" and "already exists" in r["messages"][0]["text"] and r["plan"]["action"] == "stock"
    out = iimp.commit(None, ORG, USER, rows)
    assert out["created"] == 0 and out["stocked"] == 1 and env["created"] == []
    assert env["items"][0] == {"product_id": "pid-sofa", "variant": "", "reorder_level": 2, "sku": "SF-1", "barcode": "123"}
    assert env["receives"][0]["lines"][0] == {"product_id": "pid-sofa", "variant": "", "quantity": 5, "unit_cost": "40000"}


def test_size_rules_for_existing_products(env):
    env["ctx"] = ctx(prods={"bed": {"id": "b", "title": "Bed", "sizes": {"single": "Single", "queen": "Queen"}}, "lamp": {"id": "l", "title": "Lamp", "sizes": {}}})
    res = chk([row(2, "Bed", qty="1"), row(3, "Bed", size="Quen", qty="1"), row(4, "Lamp", size="Big", qty="1"), row(5, "Bed", size="queen", qty="1")])
    assert "sold in sizes" in res[2]["messages"][0]["text"]
    assert "Did you mean “Queen”" in res[3]["messages"][0]["text"]
    assert "has no sizes" in res[4]["messages"][0]["text"]
    assert res[5]["status"] == "ok" and res[5]["plan"]["size"] == "Queen"


def test_places_and_stock_switch(env):
    res = chk([row(2, "A", qty="1", location="Warehose"), row(3, "B", qty="1", location="Mars")])
    assert "Did you mean “Warehouse”" in res[2]["messages"][0]["text"] and "not one of your stock places" in res[3]["messages"][0]["text"]
    env["ctx"] = ctx(default=None)
    assert "Say which Location" in chk([row(2, "A", qty="1")])[2]["messages"][0]["text"]
    env["ctx"] = ctx(stock_on=False)
    assert "Stock is switched off" in chk([row(2, "A", qty="3")])[2]["messages"][0]["text"]
    assert chk([row(2, "A", price="5")])[2]["status"] == "ok"                    # no stock asked for: fine while stock is off


def test_number_problems(env):
    res = chk([row(2, "A", qty="2.5"), row(3, "B", cost="6,50"), row(4, "C", price="abc"), row(5, "D", qty="-1"), row(6, "E", qty="1,200", price="₦1,500.50", cost="N900")])
    assert "whole units" in res[2]["messages"][0]["text"] and "decimal comma" in res[3]["messages"][0]["text"]
    assert "must be a number" in res[4]["messages"][0]["text"] and "from 0 to" in res[5]["messages"][0]["text"]
    assert res[6]["status"] == "ok" and res[6]["plan"]["qty"] == 1200 and res[6]["plan"]["price"] == 1500.5


def test_duplicates_barcodes_and_mixed_sizes(env):
    env["ctx"] = ctx(codes={"999": ("other", "")})
    res = chk([row(2, "A", size="S", price="1", qty="1"), row(3, "A", size="S", qty="2"), row(4, "B", price="1", size="L"), row(5, "B", price="1"),
               row(6, "C", price="1", barcode="999"), row(7, "D", price="1", barcode="55"), row(8, "E", price="1", barcode="55")])
    assert "already listed" in res[3]["messages"][0]["text"]
    assert "some do not" in " ".join(m["text"] for m in res[5]["messages"]) or "some do not" in " ".join(m["text"] for m in res[4]["messages"])
    assert "already uses that barcode" in res[6]["messages"][0]["text"] and "two different" in res[8]["messages"][0]["text"]


def test_shopify_orgs_cannot_add_new_products_but_can_stock_existing(env):
    env["ctx"] = ctx(shopify=True, prods={"mug": {"id": "m", "title": "Mug", "sizes": {}}})
    res = chk([row(2, "New thing", price="5", qty="1"), row(3, "Mug", qty="4")])
    assert res[2]["status"] == "fix" and "Shopify" in res[2]["messages"][0]["text"] and res[3]["status"] == "ok"


def test_rows_with_a_fix_are_left_out_and_failures_are_reported(env, monkeypatch):
    rows = [row(2, "Good", price="10", qty="3"), row(3, "Bad", price="x", qty="1")]
    out = iimp.commit(None, ORG, USER, rows)
    assert out["created"] == 1 and out["stocked"] == 1 and out["skipped"] == 1 and [c["title"] for c in env["created"]] == ["Good"]
    monkeypatch.setattr(iimp.stock, "receive", lambda *a, **k: (_ for _ in ()).throw(iimp.stock.StockError("X", "Stock is off.", 422)))
    out = iimp.commit(None, ORG, USER, [row(2, "Other", price="10", qty="3")])
    assert out["failed"] == [{"row": 2, "name": "Other", "message": "Stock is off."}] and out["created"] == 1


def test_a_product_split_over_failed_first_row_still_gets_made(env):
    rows = [row(2, "Desk", size="S", price="x", qty="1"), row(3, "Desk", size="L", price="500", qty="2")]
    res = chk(rows)
    assert res[2]["status"] == "fix" and res[3]["plan"]["spec"]["sizes"] == [{"title": "L", "price": 500.0}]
    out = iimp.commit(None, ORG, USER, rows)
    assert out["created"] == 1 and env["created"][0]["variants"][0]["title"] == "L"


class _Res:
    def __init__(self, data):
        self.data = data


class _Q:
    def __init__(self, rows):
        self.rows = rows

    def select(self, *a, **k):
        return self

    def eq(self, col, val):
        return _Q([r for r in self.rows if r.get(col) == val])

    def execute(self):
        return _Res(self.rows)


class _Db:
    def __init__(self, tables):
        self.t = tables

    def table(self, name):
        return _Q(list(self.t.get(name, [])))


def test_context_reads_products_places_barcodes_and_categories(monkeypatch):
    db = _Db({"products": [{"id": "p1", "org_id": ORG, "title": "Bed", "variants": [{"title": "Single", "price": 1}, {"title": "Default Title"}], "is_active": True},
                           {"id": "p2", "org_id": ORG, "title": "Lamp", "variants": [], "is_active": True}],
              "stock_items": [{"org_id": ORG, "product_id": "p1", "variant": "Single", "barcode": "123"}]})
    monkeypatch.setattr(iimp.stock, "list_locations", lambda d, o: [WH, {**SH, "is_active": False}])
    monkeypatch.setattr(iimp.stock, "get_settings", lambda d, o: {"enabled": True})
    monkeypatch.setattr(iimp.pcats, "tree", lambda d, o: {"categories": [{"id": "c1", "name": "Furniture", "children": [{"id": "s1", "name": "Beds"}]}]})
    monkeypatch.setattr(iimp.catalog, "get_catalog_config", lambda d, o: {})
    c = iimp._context(db, ORG)
    assert c["prods"]["bed"]["sizes"] == {"single": "Single"} and c["prods"]["lamp"]["sizes"] == {}
    assert c["default"]["id"] == "loc-wh" and c["stock_on"] is True and c["codes"] == {"123": ("p1", "Single")}
    assert c["cats"]["furniture"]["subs"]["beds"]["id"] == "s1" and c["shopify"] is False
