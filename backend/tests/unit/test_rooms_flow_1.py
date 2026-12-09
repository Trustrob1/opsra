"""ROOMS-FLOW-1: total rooms and floors on a property, rooms created from typed names, longer room names."""
import pytest

from app.services import hospitality_service as svc
from tests.unit.test_hosp_1 import ORG, db  # noqa: F401  (db is a pytest fixture)


def _setup(db):
    p = svc.create_property(db, ORG, {"name": "Palm Hotel", "kind": "hotel"})
    t = svc.create_unit_type(db, ORG, p["id"], {"name": "Deluxe", "max_guests": 2, "base_rate_kobo": 6500000})
    return p, t


def test_total_rooms_and_floors_are_saved_and_cleaned(db):
    p, _ = _setup(db)
    out = svc.update_property(db, ORG, p["id"], {"total_rooms": 40, "floors": ["Ground floor", " 1st floor ", "ground floor", ""]})
    assert out["total_rooms"] == 40
    assert out["floors"] == ["Ground floor", "1st floor"]
    assert svc.list_properties(db, ORG)[0]["total_rooms"] == 40


def test_total_rooms_can_be_cleared_and_is_bounded(db):
    p, _ = _setup(db)
    svc.update_property(db, ORG, p["id"], {"total_rooms": 10})
    assert svc.update_property(db, ORG, p["id"], {"total_rooms": None})["total_rooms"] is None
    for bad in ({"total_rooms": -1}, {"total_rooms": 99999}, {"floors": "ground"}, {"floors": ["x"] * 61}):
        with pytest.raises(svc.HospError):
            svc.update_property(db, ORG, p["id"], bad)


def test_rooms_can_be_created_from_text_names(db):
    p, t = _setup(db)
    out = svc.create_units(db, ORG, p["id"], t["id"], {"names": ["Garden View", " Lagoon  Suite ", "garden view", ""], "floor": "1st floor"})
    assert [u["number"] for u in out["created"]] == ["Garden View", "Lagoon Suite"]
    assert all(u["floor"] == "1st floor" for u in out["created"])
    again = svc.create_units(db, ORG, p["id"], t["id"], {"names": ["Garden View", "Palm Court"]})
    assert [u["number"] for u in again["created"]] == ["Palm Court"] and again["skipped"] == ["Garden View"]


def test_room_names_are_validated(db):
    p, t = _setup(db)
    for bad in ([], ["", "  "], ["x" * 41], "Garden"):
        with pytest.raises(svc.HospError):
            svc.create_units(db, ORG, p["id"], t["id"], {"names": bad})


def test_a_room_can_be_renamed_to_a_longer_name(db):
    p, t = _setup(db)
    u = svc.create_units(db, ORG, p["id"], t["id"], {"count": 1, "prefix": "R"})["created"][0]
    assert svc.update_unit(db, ORG, u["id"], {"number": "Executive Suite with Terrace"})["number"] == "Executive Suite with Terrace"
    with pytest.raises(svc.HospError):
        svc.update_unit(db, ORG, u["id"], {"number": "y" * 41})
