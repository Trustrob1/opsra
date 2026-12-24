"""SHOP-1: shop goods are their own type: kept and sold where drinks are, but never counted as drinks."""
from app.services import hospitality_stock_service as hs
from app.services import product_category_service as pcats
from app.services import sales_points_service as sp


def test_shop_is_a_type_kept_with_the_drinks():
    assert "shop" in hs.KINDS
    assert hs.KIND_SETTING["shop"] == hs.KIND_SETTING["drink"]
    assert hs.meta({"custom_fields": {"item_kind": "shop", "unit": "pcs"}})["kind"] == "shop"
    assert pcats.SYSTEM_CATS["shop"] == ("shop_items", "Shop items")


def test_a_point_with_its_own_drinks_place_keeps_its_shop_goods_there():
    own = sp.station_places({"drinks_source": "own", "bar_location_id": "L1", "food_source": "main"})
    assert own == {"drink": "L1", "shop": "L1"}
    assert sp.station_places({"drinks_source": "main", "food_source": "main"}) == {}
