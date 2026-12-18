"""COMPARE-LOC-1: the stock overview now carries a unit (pcs / g / ml) for the hotel's own supplies and None for ordinary
products, so the Compare locations screen can show kg and L. Nothing else in the overview changes."""
from app.services import inventory_service as stock


def test_unit_only_for_internal_supplies():
    assert stock._supply_unit({"custom_fields": {"internal_supply": True, "unit": "g"}}) == "g"
    assert stock._supply_unit({"custom_fields": {"internal_supply": True, "unit": "ml"}}) == "ml"
    assert stock._supply_unit({"custom_fields": {"internal_supply": True, "unit": "pcs"}}) == "pcs"


def test_ordinary_products_have_no_unit():
    assert stock._supply_unit({}) is None
    assert stock._supply_unit({"custom_fields": None}) is None
    assert stock._supply_unit({"custom_fields": {"unit": "g"}}) is None                       # not marked as a supply
    assert stock._supply_unit({"custom_fields": {"internal_supply": True, "unit": "kg"}}) is None   # only base units are stored
    assert stock._supply_unit({"custom_fields": "junk"}) is None
