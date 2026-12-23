"""SHORT-STAY-REV-1: what a short stay is charged counts as revenue, on the day it starts, less any discount."""
from app.services import hospitality_dashboard_service as dash
from app.services import hospitality_recon_service as recon
from app.services import hospitality_report_service as report
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, DB


def _world():
    db = DB()
    prop = hosp.create_property(db, ORG, {"name": "One"})
    today = recon.today()
    db.table("units").insert({"id": "u1", "org_id": ORG, "property_id": prop["id"], "number": "1", "is_active": True}).execute()
    for rid, status, total in (("s1", "checked_out", 1_000_000), ("s2", "checked_in", 500_000), ("s3", "cancelled", 900_000)):
        db.table("reservations").insert({"id": rid, "org_id": ORG, "property_id": prop["id"], "unit_id": "u1", "kind": "hours", "status": status,
                                         "source": "walk_in", "check_in": today.isoformat(), "check_out": today.isoformat(),
                                         "total_kobo": total, "nights": 0, "nightly_rates": []}).execute()
    db.table("folio_entries").insert({"id": "d1", "org_id": ORG, "reservation_id": "s1", "kind": "discount", "amount_kobo": 200_000}).execute()
    return db, prop["id"], today


def test_home_revenue_includes_short_stays():
    db, pid, today = _world()
    out = dash._revenue(db, ORG, pid, today, [])
    rows = {r["key"]: r["amount_kobo"] for r in out["departments"]}
    assert rows["short_stays"] == 1_300_000 and out["total_kobo"] == 1_300_000


def test_hotel_report_includes_them_but_not_in_the_daily_rate():
    db, pid, today = _world()
    out = report.report(db, ORG, pid, today, today)
    assert out["revenue"]["total_kobo"] == 1_300_000
    assert {d["key"]: d["amount_kobo"] for d in out["revenue"]["departments"]}["short_stays"] == 1_300_000
    assert out["rooms"]["adr_kobo"] == 0 and out["rooms"]["sold_nights"] == 0 and out["rooms"]["short_stays"] == 2
    assert out["rooms"]["by_day"][0]["revenue_kobo"] == 1_300_000
    assert out["rooms"]["by_source"][0]["revenue_kobo"] == 1_300_000
