"""HOTEL-OPENING-STOCK-1: quantities are kept at set-up and recorded only after approval, once confirmed."""
from app.services import hotel_approval_service as approval
from app.services import hotel_opening_stock_service as svc
from app.services import hotel_setup_plan_service as plan
from app.services import hotel_setup_sheet_service as sheets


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
    assert head == "Item,Kind,Counted in,Opening qty"


def test_a_waiting_hotel_cannot_record_opening_stock():
    assert not approval.is_setup_call("/api/v1/hospitality/opening/stock")


def test_an_item_with_stock_is_not_added_twice(monkeypatch):
    calls = []
    monkeypatch.setattr(svc, "_need_open", lambda *a: {})
    monkeypatch.setattr(svc, "status", lambda *a: {"branches": []})
    monkeypatch.setattr(svc.rs, "_property", lambda *a: {"id": "p1"})
    monkeypatch.setattr(svc.hs, "_rows_all", lambda *a: [{"id": "rice", "title": "Rice"}, {"id": "oil", "title": "Oil"}])
    monkeypatch.setattr(svc, "_stocked", lambda *a: {"oil"})
    kept = {}
    monkeypatch.setattr(svc, "_keep", lambda db, org, row, extra: kept.update(extra))
    monkeypatch.setattr(svc.hs, "receive_item", lambda db, org, user, pid, body: calls.append(body))
    line = {"property_id": "p1", "qty": "1,200", "unit": "pcs"}
    out = svc.save(None, "o1", {"id": "u1"}, [{**line, "product_id": "rice"}, {**line, "product_id": "rice"},
                                               {**line, "product_id": "oil"}, {**line, "product_id": "rice", "qty": "0"}])
    assert out["saved"] == 1 and out["failed"] == []
    assert calls == [{"product_id": "rice", "quantity": "1200", "unit": "pcs", "note": "Opening stock", "to_store": True}]

    assert kept == {svc.RECORDED: ["p1:rice"]}
    monkeypatch.setattr(svc, "_need_open", lambda *a: {"result": kept})       # later, even if the rice has run out
    assert svc.save(None, "o1", {"id": "u1"}, [{**line, "product_id": "rice"}])["saved"] == 0
