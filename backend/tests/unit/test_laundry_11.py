"""LAUNDRY-11: saving who an item is for, and showing it to the booking page."""
from app.services import laundry_order_service as orders
from app.services import laundry_service as svc
from tests.unit.test_laundry_1 import ORG, db  # noqa: F401


def test_who_an_item_is_for_is_saved_and_shown(db):  # noqa: F811
    rows = [dict(r) for r in svc.get_setup(db, ORG)["services"]]
    by = {r["name"]: r for r in rows}
    by["Agbada"]["for_who"] = "men"
    by["Head tie"]["for_who"] = "children"          # not a choice: kept as everyone
    saved = {s["name"]: s for s in svc.save_services(db, ORG, rows)}
    assert saved["Agbada"]["for_who"] == "men" and saved["Head tie"].get("for_who") is None
    db.table("laundry_settings").update({"is_live": True}).eq("org_id", ORG).execute()
    shown = {s["name"]: s for s in orders.page(db, "opsra-laundry")["services"]}
    assert shown["Agbada"]["for_who"] == "men" and shown["Trouser"].get("for_who") is None
