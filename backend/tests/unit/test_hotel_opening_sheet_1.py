"""SETUP-COUNT-XL-1: the count sheet of one branch, filled in and read back. Nothing is saved by reading."""
import io

import pytest
from openpyxl import Workbook, load_workbook

from app.services import hospitality_service as hosp
from app.services import hotel_opening_sheet_service as xl

BRANCH = {"id": "p1", "name": "Annex", "saved": [], "groups": [
    {"key": "sell", "places": [{"id": "bar", "name": "Bar"}], "items": [
        {"product_id": "i1", "name": "Trophy", "unit": "pcs", "places": ["bar"], "store": True, "sheet_qty": "40"},
        {"product_id": "i2", "name": "Water", "unit": "pcs", "places": ["bar"], "store": False, "sheet_qty": ""}]}]}


@pytest.fixture(autouse=True)
def hotel(monkeypatch):
    monkeypatch.setattr(xl.stock, "_need_open", lambda db, org, user: {"result": {}})
    monkeypatch.setattr(xl.stock, "_branches", lambda db, org, recorded, saved: [BRANCH])


def _sheet():
    name, data = xl.sheet(None, "o1", {}, "p1")
    assert name == "stock-count-annex.xlsx"
    return load_workbook(io.BytesIO(data))


def _read(wb, pid="p1"):
    out = io.BytesIO()
    wb.save(out)
    return xl.read(None, "o1", {}, pid, out.getvalue(), "count.xlsx")


def test_the_sheet_lists_the_items_and_places_and_reads_back():
    wb = _sheet()
    ws = wb.active
    assert [c.value for c in ws[1]] == ["Item", "Counted in", "Bar", "Spare in the store", "ID p1"]
    assert [c.value for c in ws[2]] == ["Trophy", "pieces", 40, None, "i1"]
    assert [c.value for c in ws[3]] == ["Water", "pieces", None, "-", "i2"]
    ws["D2"] = 12
    ws["C3"] = "about 8"
    ws.append(["Fanta", "pieces", 3, None, None])
    got = _read(wb)
    assert got["counts"] == {"i1": {"bar": "40", "store": "12"}, "i2": {"bar": ""}}
    assert got["filled"] == 1 and got["flagged"] == [["i2", "bar"]]
    assert len(got["issues"]) == 2 and "about 8" in got["issues"][0] and got["issues"][1].startswith("Fanta")


def test_changing_a_count_never_turns_a_bad_cell_into_none(monkeypatch):
    branch = {"id": "p1", "name": "Annex", "groups": [], "saved": [{"key": "sell", "places": [{"id": "bar", "name": "Bar"}], "items": [
        {"product_id": "i1", "name": "Trophy", "unit": "pcs", "places": ["bar"], "store": False, "sheet_qty": "", "saved": {"bar": "9"}}]}]}
    monkeypatch.setattr(xl.stock, "_branches", lambda db, org, recorded, saved: [branch])
    wb = load_workbook(io.BytesIO(xl.sheet(None, "o1", {}, "p1", True)[1]))
    assert wb.active["C2"].value == 9
    wb.active["C2"] = "nine"
    out = io.BytesIO()
    wb.save(out)
    got = xl.read(None, "o1", {}, "p1", out.getvalue(), "count.xlsx", True)
    assert got["counts"] == {"i1": {}} and got["flagged"] == [["i1", "bar"]]


def test_a_wrong_file_is_refused():
    wb = _sheet()
    wb.active["E1"] = "ID p9"
    with pytest.raises(hosp.HospError):
        _read(wb)
    other = Workbook()
    other.active.append(["Name", "Price"])
    with pytest.raises(hosp.HospError):
        _read(other)
    with pytest.raises(hosp.HospError):
        _read(_sheet(), "p9")
