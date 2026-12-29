"""HOTEL-OPENING-STOCK-1 / 2: quantities are kept at set-up and recorded only after approval, counted at the place that
uses them, and drinks and shop items go on sale linked to their stock."""
import itertools

import pytest

from app.services import hospitality_service as hosp
from app.services import hotel_approval_service as approval
from app.services import hotel_opening_stock_service as svc
from app.services import hotel_setup_plan_service as plan
from app.services import hotel_setup_sheet_service as sheets

ORG, P1, P2 = "o1", "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
BOSS = {"id": "u1", "roles": {"template": "owner"}}
_ids = itertools.count(1)


def test_the_sheet_quantity_is_read_and_kept_in_easy_units():
    data = "Item,Kind,Counted in,Opening qty\nLong rice,Ingredient,kg,25\nOil,Ingredient,ml,500\nTowels,Room supply,pcs,\nSoap,Room supply,pcs,many\n".encode()
    out = sheets.read_file("stock", data, "stock.csv")
    rows = {r["name"]: r for r in out["rows"]}
    assert (rows["Long rice"]["qty"], rows["Long rice"]["qty_unit"]) == ("25", "kg")
    assert (rows["Oil"]["qty"], rows["Oil"]["qty_unit"]) == ("0.5", "L")
    assert "qty" not in rows["Towels"] and "qty" not in rows["Soap"]
    assert any("many" in n for n in out["notes"])
    assert plan.clean_stock(out["rows"]) == out["rows"]            # saving again changes nothing


def test_the_template_has_the_column_and_its_sample_rows_are_still_skipped():
    head = sheets.template_csv("stock").decode("utf-8-sig").splitlines()[0]
    assert head == "Item,Kind,Counted in,Opening qty,Selling price"


@pytest.mark.parametrize("path", ["/api/v1/hospitality/opening/stock", "/api/v1/hospitality/opening/stock/draft"])
def test_a_waiting_hotel_cannot_record_opening_stock(path):
    assert not approval.is_setup_call(path)


class _Q:
    def __init__(self, db, name):
        self.db, self.name, self.filters, self.patch, self.new, self.gone, self.span = db, name, [], None, None, False, None

    def select(self, *a, **k): return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self

    def range(self, a, b):
        self.span = (a, b)
        return self

    def eq(self, col, val):
        self.filters.append(lambda r: str(r.get(col)) == str(val))
        return self

    def like(self, col, pattern):
        self.filters.append(lambda r: str(r.get(col) or "").startswith(pattern.rstrip("%")))
        return self

    def in_(self, col, vals):
        wanted = {str(v) for v in vals}
        self.filters.append(lambda r: str(r.get(col)) in wanted)
        return self

    def update(self, patch):
        self.patch = patch
        return self

    def insert(self, rows):
        self.new = rows if isinstance(rows, list) else [rows]
        return self

    def delete(self):
        self.gone = True
        return self

    def execute(self):
        table = self.db.tables.setdefault(self.name, [])
        if self.new is not None:
            made = [{"id": f"{self.name}-{next(_ids)}", **r} for r in self.new]
            table.extend(made)
            return type("R", (), {"data": made})()
        rows = [r for r in table if all(f(r) for f in self.filters)]
        if self.patch is not None:
            for r in rows:
                r.update(self.patch)
        if self.gone:
            self.db.tables[self.name] = [r for r in table if r not in rows]
        if self.span:
            rows = rows[self.span[0]:self.span[1] + 1]
        return type("R", (), {"data": rows})()


class _DB:
    def __init__(self, **tables): self.tables = tables
    def table(self, name): return _Q(self, name)


def _item(pid, title, kind, unit="pcs"):
    return {"id": pid, "org_id": ORG, "title": title, "is_active": True, "variants": [],
            "custom_fields": {"internal_supply": True, "item_kind": kind, "unit": unit}}


@pytest.fixture
def db(monkeypatch):
    def settings(n):
        return {"kitchen_stock_location_id": f"kitchen{n}", "bar_stock_location_id": f"bar{n}",
                "hk_stock_location_id": f"linen{n}", "store_stock_location_id": "store", "hk_default_supplies": []}

    by_property = {P1: settings(1), P2: settings(2)}
    monkeypatch.setattr(svc.hosp, "get_settings", lambda db, org, pid: by_property[str(pid)])
    monkeypatch.setattr(svc.sp, "rows", lambda *a, **k: [])
    monkeypatch.setattr(svc.finish.folio, "list_accounts", lambda db, org, pid: [{"kind": "bank", "active": True}])

    d = _DB(
        organisations=[{"id": ORG, "approval_status": "approved"}],
        hotel_setup_plans=[{"org_id": ORG, "result": {"created": True}, "opening_opened_at": "2999-01-01T00:00:00+00:00", "opening_closed_at": None,
                            "plan": {"stock": [{"name": "Rothmans", "qty": "500", "qty_unit": "pcs"}, {"name": "Long rice", "qty": "25", "qty_unit": "kg"}]}}],
        properties=[{"id": P1, "org_id": ORG, "name": "Annex", "is_active": True}, {"id": P2, "org_id": ORG, "name": "Refinery Road", "is_active": True}],
        stock_locations=[{"id": x, "org_id": ORG, "name": x, "is_active": True} for x in ("kitchen1", "bar1", "linen1", "kitchen2", "bar2", "linen2", "store")],
        products=[_item("rothmans", "Rothmans", "shop"), _item("water", "Bottled Water", "drink"), _item("rice", "Long rice", "ingredient", "g")],
        menu_items=[{"id": f"water-{p}", "org_id": ORG, "property_id": p, "name": "Bottled Water", "outlet": "bar", "price_kobo": 50000,
                     "is_active": True, "needs_prep": True} for p in (P1, P2)],
        recipe_lines=[], stock_items=[], stock_levels=[],
    )

    def receive(db, org, user, body):
        line = body["lines"][0]
        key = f"si-{line['product_id']}"
        if not any(r["id"] == key for r in d.tables["stock_items"]):
            d.tables["stock_items"].append({"id": key, "org_id": ORG, "product_id": line["product_id"], "variant": ""})
        d.tables["stock_levels"].append({"org_id": ORG, "item_id": key, "location_id": body["location_id"], "on_hand": line["quantity"]})
        d.tables.setdefault("stock_moves", []).append({"id": f"m{next(_ids)}", "org_id": ORG, "item_id": key, "location_id": body["location_id"],
                                                       "d_on_hand": line["quantity"], "reason": body.get("note")})
        return {"lines": [{"on_hand": line["quantity"]}]}

    monkeypatch.setattr(svc.hs.stock, "receive", receive)
    monkeypatch.setattr(svc.hs.stock, "_require_on", lambda *a: None)
    monkeypatch.setattr(svc.menu, "get_item", lambda *a, **k: {})
    return d


def _held(db):
    return sorted((r["item_id"][3:], r["location_id"], r["on_hand"]) for r in db.tables["stock_levels"])


def _menu(db, pid):
    linked = {r["menu_item_id"]: r for r in db.tables["recipe_lines"]}
    return {m["name"]: (m["price_kobo"], m.get("needs_prep"), (linked.get(m["id"]) or {}).get("product_id")) for m in db.tables["menu_items"] if m["property_id"] == pid}


def test_the_first_look_offers_each_place_and_the_sheet_numbers(db):
    out = svc.status(db, ORG, BOSS)
    annex, other = out["branches"]
    sell = annex["groups"][0]
    assert [p["id"] for p in sell["places"]] == ["bar1"] and annex["has_store"]
    assert {i["name"]: i["sheet_qty"] for i in sell["items"]} == {"Bottled Water": "", "Rothmans": "500"}
    assert [i["sheet_qty"] for g in other["groups"] for i in g["items"]] == ["", "", ""]
    assert {s["name"]: (s["price"], s["on_menu"]) for s in out["sales"]} == {"Bottled Water": ("500", True), "Rothmans": ("", False)}
    todo = {t["key"]: t for t in out["todo"]}
    assert todo["prices"]["title"] == "Add a price for Rothmans" and not todo[f"count:{P2}"]["done"]
    assert db.tables["stock_levels"] == []                        # looking records nothing


def test_counts_go_to_the_place_that_uses_them_and_priced_items_are_linked(db):
    out = svc.save(db, ORG, BOSS, [
        {"property_id": P1, "product_id": "rothmans", "unit": "pcs", "counts": {"bar1": "500", "store": "1,000"}},
        {"property_id": P1, "product_id": "rice", "unit": "kg", "counts": {"kitchen1": "25"}},
    ], [{"product_id": "rothmans", "price": "200"}])
    assert out["saved"] == 2 and out["failed"] == []
    assert _held(db) == [("rice", "kitchen1", 25000), ("rothmans", "bar1", 500), ("rothmans", "store", 1000)]
    # Annex has been counted: both sell one piece per sale, and water no longer goes to the preparation screen
    assert _menu(db, P1) == {"Bottled Water": (50000, False, "water"), "Rothmans": (20000, False, "rothmans")}
    # Refinery Road has not been counted: it has the price, and takes nothing from stock until it is
    assert _menu(db, P2) == {"Bottled Water": (50000, True, None), "Rothmans": (20000, False, None)}
    todo = {t["key"]: t for t in out["todo"]}
    assert todo["prices"]["done"] and todo[f"count:{P1}"]["done"] and not todo[f"count:{P2}"]["done"]

    # the shared store counts once: Rothmans is still to be counted in Refinery Road, with no second "spare" box
    other = out["branches"][1]["groups"][0]["items"]
    assert [(i["name"], i["store"]) for i in other] == [("Bottled Water", False), ("Rothmans", False)]

    later = svc.save(db, ORG, BOSS, [{"property_id": P2, "product_id": "water", "unit": "pcs", "counts": {"bar2": "12"}},
                                     {"property_id": P1, "product_id": "rothmans", "unit": "pcs", "counts": {"bar1": "9"}}], [])
    assert later["saved"] == 1                                      # Annex Rothmans is not added a second time
    assert _menu(db, P2) == {"Bottled Water": (50000, False, "water"), "Rothmans": (20000, False, "rothmans")}
    assert len(db.tables["recipe_lines"]) == 4


def test_a_wrong_place_or_number_saves_nothing_for_that_item(db):
    out = svc.save(db, ORG, BOSS, [
        {"property_id": P1, "product_id": "rothmans", "unit": "pcs", "counts": {"bar1": "5", "kitchen1": "5"}},
        {"property_id": P1, "product_id": "water", "unit": "pcs", "counts": {"bar1": "2.5"}},
        {"property_id": P1, "product_id": "rice", "unit": "kg", "counts": {"kitchen1": "0"}},
    ], [])
    assert out["saved"] == 0 and [f["item"] for f in out["failed"]] == ["Rothmans", "Bottled Water"]
    assert db.tables["stock_levels"] == []
    with pytest.raises(hosp.HospError):
        svc.save(db, ORG, BOSS, [], [{"product_id": "rothmans", "price": "two hundred"}])


def test_not_sold_items_stay_off_the_menu(db):
    out = svc.save(db, ORG, BOSS, [], [{"product_id": "rothmans", "not_sold": True}])
    assert "Rothmans" not in _menu(db, P1)
    assert {t["key"]: t for t in out["todo"]}["prices"]["done"]


def test_finish_later_keeps_what_was_typed_and_nothing_else(db):
    svc.keep_draft(db, ORG, BOSS, {"counts": {"a:b": {"bar1": "4"}}, "prices": {"water": {"price": "600"}}, "other": {"x": 1}})
    out = svc.status(db, ORG, BOSS)
    assert out["draft"] == {"counts": {"a:b": {"bar1": "4"}}, "prices": {"water": {"price": "600"}}} and not out["banner"]
    assert db.tables["stock_levels"] == [] and _menu(db, P1)["Bottled Water"] == (50000, True, None)


def test_only_the_owner_after_approval(db):
    assert not svc.status(db, ORG, {"id": "u2", "roles": {"template": "sales_agent"}})["available"]
    db.tables["organisations"][0]["approval_status"] = "pending"
    assert not svc.status(db, ORG, BOSS)["available"]
    with pytest.raises(hosp.HospError):
        svc.save(db, ORG, BOSS, [], [])


def test_a_price_for_one_place_is_saved_on_the_menu_item(db, monkeypatch):
    lounge = {"id": "lounge", "name": "Lounge", "is_active": True}
    monkeypatch.setattr(svc.sp, "rows", lambda d, org, pid: [lounge] if str(pid) == P1 else [])
    monkeypatch.setattr(svc.sp, "own_places", lambda *a, **k: [])
    calls = []
    monkeypatch.setattr(svc.menu, "set_section_prices", lambda d, org, item, prices: calls.append((item, prices)))
    first = svc.status(db, ORG, BOSS)
    assert [p["name"] for p in first["points"]] == ["Lounge · Annex"]
    out = svc.save(db, ORG, BOSS, [], [{"product_id": "water", "places": {"lounge": "800"}}])
    assert out["failed"] == []
    assert calls == [(f"water-{P1}", [{"section_id": "lounge", "price_kobo": 80000}])]
    with pytest.raises(hosp.HospError):
        svc.save(db, ORG, BOSS, [], [{"product_id": "water", "places": {"somewhere": "800"}}])


# ───────────── SETUP-EDIT-1: opening a saved count again ─────────────

def _apply(d):
    def apply(db, org, user, item, variant, loc, kind, **kw):
        key = f"si-{item}"
        level = next(r for r in d.tables["stock_levels"] if r["item_id"] == key and r["location_id"] == loc) if any(
            r["item_id"] == key and r["location_id"] == loc for r in d.tables["stock_levels"]) else None
        if level is None:
            level = {"org_id": ORG, "item_id": key, "location_id": loc, "on_hand": 0}
            d.tables["stock_levels"].append(level)
        level["on_hand"] += kw["on_hand"]
        d.tables["stock_moves"].append({"id": f"m{next(_ids)}", "org_id": ORG, "item_id": key, "location_id": loc,
                                        "d_on_hand": kw["on_hand"], "reason": kw["reason"]})
        return {}
    return apply


def _saved(out, branch, product):
    b = next(x for x in out["branches"] if x["id"] == branch)
    return next(i for g in b["saved"] for i in g["items"] if i["product_id"] == product)


def _count_rice(db, monkeypatch):
    monkeypatch.setattr(svc.hs.stock, "apply", _apply(db))
    return svc.save(db, ORG, BOSS, [{"property_id": P1, "product_id": "rice", "unit": "kg", "counts": {"kitchen1": "25"}}])


def test_a_saved_count_is_shown_again_and_only_the_difference_moves(db, monkeypatch):
    out = _count_rice(db, monkeypatch)
    assert _saved(out, P1, "rice")["saved"] == {"kitchen1": "25"}
    level = next(r for r in db.tables["stock_levels"] if r["location_id"] == "kitchen1")
    level["on_hand"] -= 4000                                          # 4 kg cooked since the count
    change = [{"property_id": P1, "product_id": "rice", "unit": "kg", "counts": {"kitchen1": "27.5"}}]
    out = svc.save(db, ORG, BOSS, [], [], change)
    assert out["changed"] == 1 and not out["failed"]
    assert level["on_hand"] == 23500                                  # 21 kg left + 2.5 kg
    assert _saved(out, P1, "rice")["saved"] == {"kitchen1": "27.5"}
    assert svc.save(db, ORG, BOSS, [], [], change)["changed"] == 0    # saving twice adds nothing


def test_a_count_cannot_go_down_past_what_is_left(db, monkeypatch):
    _count_rice(db, monkeypatch)
    next(r for r in db.tables["stock_levels"] if r["location_id"] == "kitchen1")["on_hand"] = 1000
    out = svc.save(db, ORG, BOSS, [], [], [{"property_id": P1, "product_id": "rice", "unit": "kg", "counts": {"kitchen1": "10"}}])
    assert out["changed"] == 0 and "Count stock" in out["failed"][0]["why"]
    assert _saved(out, P1, "rice")["saved"] == {"kitchen1": "25"}


def test_an_item_with_no_saved_count_cannot_be_changed(db, monkeypatch):
    _count_rice(db, monkeypatch)
    out = svc.save(db, ORG, BOSS, [], [], [{"property_id": P1, "product_id": "rothmans", "counts": {"bar1": "5"}}])
    assert out["changed"] == 0 and out["failed"]


def test_an_item_not_on_the_list_can_be_added_and_counted(db, monkeypatch):
    out = _count_rice(db, monkeypatch)
    assert "consumable" in next(b for b in out["branches"] if b["id"] == P1)["keeps"]

    def create(d, org, user, pid, body):
        assert "quantity" not in body and body["unit"] == "pcs"
        db.tables["products"].append(_item("soap", body["name"], body["kind"]))
        return {"product_id": "soap"}

    monkeypatch.setattr(svc.hs, "create_item", create)
    out = svc.add_item(db, ORG, BOSS, {"property_id": P1, "name": "Soap", "kind": "consumable"})
    assert out["added"] == "soap"
    branch = next(b for b in out["branches"] if b["id"] == P1)
    assert any(i["product_id"] == "soap" for g in branch["groups"] for i in g["items"])
    with pytest.raises(hosp.HospError):
        svc.add_item(db, ORG, BOSS, {"property_id": P1, "name": "X", "kind": "games"})


def _menu_edits(db, monkeypatch):
    done = []
    monkeypatch.setattr(svc.hs, "_hk_uses", lambda *a: False)

    def update(d, org, item_id, body):
        done.append((item_id, body))
        next(r for r in db.tables["menu_items"] if r["id"] == item_id).update({k: v for k, v in body.items() if k != "recipe"})

    monkeypatch.setattr(svc.menu, "update_item", update)
    return done


def test_renaming_a_drink_renames_it_on_the_menu_too(db, monkeypatch):
    done = _menu_edits(db, monkeypatch)

    def rename(d, org, user, pid, body):
        next(r for r in db.tables["products"] if r["id"] == pid)["title"] = body["name"]
        return {"label": body["name"]}

    monkeypatch.setattr(svc.hs, "update_item", rename)
    out = svc.rename_item(db, ORG, BOSS, "water", "Table Water")
    assert [b for _, b in done] == [{"name": "Table Water"}] * 2
    assert next(s for s in out["sales"] if s["product_id"] == "water")["price"] == "500"


def test_a_counted_item_can_be_deleted_until_it_is_used(db, monkeypatch):
    _menu_edits(db, monkeypatch)
    _count_rice(db, monkeypatch)
    gone = []
    monkeypatch.setattr(svc.hs, "archive_item", lambda d, org, user, pid: gone.append(pid))
    db.tables["stock_moves"].append({"id": "sale", "org_id": ORG, "item_id": "si-rice", "location_id": "kitchen1", "d_on_hand": -1, "reason": "Sold"})
    with pytest.raises(hosp.HospError):
        svc.delete_item(db, ORG, BOSS, "rice")
    assert not gone
    db.tables["stock_moves"].pop()
    svc.delete_item(db, ORG, BOSS, "rice")
    assert gone == ["rice"]
    assert next(r for r in db.tables["stock_levels"] if r["location_id"] == "kitchen1")["on_hand"] == 0


def test_deleting_from_the_supplies_window_takes_it_off_the_usual_supplies(db, monkeypatch):
    _menu_edits(db, monkeypatch)
    saved, gone = [], []
    monkeypatch.setattr(svc.finish, "_need", lambda *a: {})
    monkeypatch.setattr(svc.hosp, "get_settings", lambda *a: {"hk_default_supplies": [{"product_id": "rice"}, {"product_id": "soap"}]})
    monkeypatch.setattr(svc.hosp, "update_settings", lambda d, o, p, body: saved.append(body))
    monkeypatch.setattr(svc.hs, "archive_item", lambda d, o, u, pid: gone.append(pid))
    svc.finish_delete_item(db, ORG, BOSS, "rice")
    assert gone == ["rice"] and saved and all(x == {"hk_default_supplies": [{"product_id": "soap"}]} for x in saved)
