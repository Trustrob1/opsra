"""BRANCHES-4a: today at each branch side by side, with totals; cash and what needs a look stay with their own branch."""
from datetime import datetime, timedelta

from app.services import branch_overview_service as overview
from app.services import hospitality_recon_service as recon
from app.services import hospitality_service as hosp
from app.services import invoice_service as inv
from tests.unit.test_hosp_2a import ORG, DB


def _world():
    db = DB()
    one, two = (hosp.create_property(db, ORG, {"name": n}) for n in ("One", "Two"))
    today = recon.today()
    now = datetime.combine(today, datetime.min.time(), tzinfo=inv.LAGOS) + timedelta(hours=12)
    for prop, number in ((one, "1"), (one, "2"), (two, "3")):
        db.table("units").insert({"id": f"u{number}", "org_id": ORG, "property_id": prop["id"], "number": number,
                                  "hk_status": "clean", "is_active": True}).execute()
    db.table("reservations").insert({"id": "s1", "org_id": ORG, "property_id": two["id"], "unit_id": "u3", "kind": "hours",
                                     "status": "checked_in", "check_in": today.isoformat(), "check_out": today.isoformat(),
                                     "start_at": (now - timedelta(hours=3)).isoformat(), "end_at": (now - timedelta(minutes=25)).isoformat(),
                                     "stay_plan": {"grace_minutes": 10}, "guest_name": "Ada", "total_kobo": 0, "nightly_rates": []}).execute()
    db.table("receipts").insert({"id": "p1", "org_id": ORG, "reservation_id": "s1", "method": "cash", "amount": 5000,
                                 "paid_at": now.isoformat()}).execute()
    return db, one, two, now


def test_each_branch_has_its_own_figures_and_the_totals_add_up():
    db, one, two, now = _world()
    out = overview.overview(db, ORG, [one, two], now)
    a, b = out["branches"]
    assert (a["rooms_in_use"], a["rooms_total"], a["short_stays_today"], a["cash_kobo"]) == (0, 2, 0, 0)
    assert (b["rooms_in_use"], b["rooms_total"], b["short_stays_today"], b["cash_kobo"]) == (1, 1, 1, 500000)
    assert out["totals"]["rooms_total"] == 3 and out["totals"]["cash_kobo"] == 500000
    assert b["short_stays_over"] == 1 and b["needs"][0]["text"] == "Room 3 short stay is 25 minutes over time"
    assert a["needs"] == []


def test_only_the_branches_passed_in_are_shown():
    db, one, _two, now = _world()
    out = overview.overview(db, ORG, [one], now)
    assert [x["name"] for x in out["branches"]] == ["One"] and out["totals"]["cash_kobo"] == 0
