"""HOSP-7c: the hotel report (occupancy, ADR, RevPAR, revenue by department and section, top dishes, stock, wastage, cleaning), PDF and email."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import reservation_service as rs
from app.services import hospitality_recon_service as recon
from app.services import hospitality_report_service as hr
from app.services import orders_service as orders
from tests.unit.test_hosp_2a import ORG, USER, client, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_5b import move, costed  # noqa: F401
from tests.unit.test_hosp_6a import BAR, BEER, fake_stock, places, stock_item  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, kitchen_ready, new_order, checked_in  # noqa: F401


def iso(n):
    return (recon.today() + timedelta(days=n)).isoformat()


def stay(db, prop, std, units, nights, rate=1_000_000, source="walk_in"):
    """A guest checked in `nights` ago, nights at `rate` each, all inside the last 7 days."""
    g = checked_in(db, prop, std, units, "Chidi Eze")
    g.update(check_in=iso(-nights + 1), check_out=iso(1), nights=nights, source=source, status="checked_in",
             nightly_rates=[{"date": iso(-i), "rate_kobo": rate} for i in range(nights)])
    return g


def test_occupancy_adr_and_revpar(env):
    db, prop, std, suite, units = env
    stay(db, prop, std, units, 3)
    out = hr.report(db, ORG, prop["id"], recon.today() - timedelta(days=6), recon.today())
    r = out["rooms"]
    assert r["units"] == 4 and r["available_nights"] == 28 and r["sold_nights"] == 3 and r["revenue_kobo"] == 3_000_000
    assert r["occupancy_pct"] == round(100 * 3 / 28, 1) and r["adr_kobo"] == 1_000_000 and r["revpar_kobo"] == round(3_000_000 / 28)
    assert [x["sold"] for x in r["by_day"]][-3:] == [1, 1, 1] and r["by_day"][0]["sold"] == 0 and len(r["by_day"]) == 7
    assert r["by_source"][0]["label"] == "Walk-in" and r["by_source"][0]["nights"] == 3
    assert out["revenue"]["departments"][0]["amount_kobo"] == 3_000_000


def test_rooms_taken_out_of_sale_are_not_counted_as_empty(env):
    db, prop, std, suite, units = env
    stay(db, prop, std, units, 1)
    sid = units["S1"]["id"]
    db.t.setdefault("unit_blocks", []).append({"id": "b1", "org_id": ORG, "unit_id": sid, "start_date": iso(-3), "end_date": iso(-1)})      # 2 nights
    r = hr.report(db, ORG, prop["id"], recon.today() - timedelta(days=6), recon.today())["rooms"]
    assert r["available_nights"] == 26


def test_only_guests_who_checked_in_count(env):
    db, prop, std, suite, units = env
    g = stay(db, prop, std, units, 2)
    g["status"] = "confirmed"
    assert hr.report(db, ORG, prop["id"], recon.today() - timedelta(days=6), recon.today())["rooms"]["sold_nights"] == 0


def test_sales_by_department_section_and_top_dishes(env, taken, receipts):
    db, prop, std, suite, units = env
    jollof, star, bread, table = kitchen_ready(db, prop)
    next(m for m in db.t["menu_items"] if m["id"] == jollof["id"])["category"] = "Mains"
    guest = stay(db, prop, std, units, 1)
    o = new_order(db, prop, table)
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": star["id"], "quantity": 2})
    orders.settle(db, ORG, USER, o["id"], {"mode": "room", "reservation_id": guest["id"]})
    next(x for x in db.t["pos_orders"] if x["id"] == o["id"])["settled_at"] = datetime.now(timezone.utc).isoformat()
    out = hr.report(db, ORG, prop["id"], recon.today(), recon.today())
    dep = {d["key"]: d["amount_kobo"] for d in out["revenue"]["departments"]}
    assert dep["restaurant"] == 350000 and dep["bar"] == 240000 and out["revenue"]["total_kobo"] == dep["rooms"] + 350000 + 240000
    sec = {(s["outlet"], s["section"]): s for s in out["revenue"]["sections"]}
    assert sec[("Restaurant", "Mains")]["amount_kobo"] == 350000 and sec[("Restaurant", "Mains")]["quantity"] == 1
    assert out["top_dishes"][0]["quantity"] == 2 and out["top_dishes"][0]["amount_kobo"] == 240000
    assert [s["amount_kobo"] for s in out["revenue"]["sections"]] == sorted((s["amount_kobo"] for s in out["revenue"]["sections"]), reverse=True)


def test_wastage_stock_value_and_cleaning_times(env, fake_stock):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 100, BAR)
    costed(db, BEER, "500.00")
    move(db, BEER, BAR, "adjust", -3, 97, "Damaged: broken", days=0)
    move(db, BEER, BAR, "adjust", -9, 88, "Damaged: broken", days=20)                         # outside the period
    now = datetime.now(timezone.utc)
    for mins in (30, 50):
        db.t.setdefault("hk_tasks", []).append({"id": f"t{mins}", "org_id": ORG, "property_id": prop["id"], "status": "done",
                                                 "started_at": (now - timedelta(minutes=mins)).isoformat(), "finished_at": now.isoformat()})
    out = hr.report(db, ORG, prop["id"], recon.today() - timedelta(days=6), recon.today())
    assert out["wastage"]["events"] == 1 and out["wastage"]["total"] == 1500.0 and out["wastage"]["items"][0]["label"] == "Star beer"
    assert out["stock"]["value"] == 50000.0                                                     # 100 on the shelf at 500 each (the move log does not change the level in this fake)
    assert out["cleaning"] == {"done": 2, "avg_minutes": 40, "fastest_minutes": 30, "slowest_minutes": 50}


def test_period_rules():
    today = recon.today()
    assert hr.check_period(None, None) == (today - timedelta(days=6), today)
    with pytest.raises(Exception):
        hr.check_period(today, today - timedelta(days=1))
    with pytest.raises(Exception):
        hr.check_period(today - timedelta(days=92), today)
    assert hr.check_period(today - timedelta(days=91), today)[0] == today - timedelta(days=91)


def test_pdf_page_escapes_names_and_shows_the_numbers(env):
    db, prop, std, suite, units = env
    stay(db, prop, std, units, 3)
    out = hr.report(db, ORG, prop["id"], recon.today() - timedelta(days=6), recon.today())
    out["top_dishes"] = [{"name": "<script>alert(1)</script>", "outlet": "Bar", "quantity": 2, "amount_kobo": 100}]
    html = hr.hotel_html(out, {"business_name": "Palm <Hotel>"})
    assert "<script>" not in html and "&lt;script&gt;" in html and "Palm &lt;Hotel&gt;" in html
    assert "10.7%" in html and "30,000.00" in html


def test_email_goes_to_the_report_recipients(env, monkeypatch):
    from app.services import invoice_service as inv
    from app.services import report_email_service as mail
    db, prop, std, suite, units = env
    stay(db, prop, std, units, 3)
    sent = {}
    monkeypatch.setattr(inv, "get_settings", lambda db_, org: {"business_name": "Palm"})
    monkeypatch.setattr(mail, "recipients", lambda db_, org, st=None: ["owner@palm.ng"])
    monkeypatch.setattr(mail, "_send_raw", lambda to, biz_, subject, body, text, files: sent.update(to=to, subject=subject, text=text, files=files) or len(to))
    monkeypatch.setattr(hr, "hotel_pdf", lambda data, st: (b"%PDF", "hotel-report.pdf"))
    assert hr.email(db, ORG, prop["id"], None, None) == ["owner@palm.ng"]
    assert sent["files"] == [("hotel-report.pdf", b"%PDF")] and "occupancy" in sent["text"] and sent["subject"] == "Palm: hotel report"
    monkeypatch.setattr(mail, "recipients", lambda db_, org, st=None: [])
    with pytest.raises(Exception):
        hr.email(db, ORG, prop["id"], None, None)


def test_routes_are_for_managers(client):
    db, prop, *_ = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}/report"
    r = client.get(base)
    assert r.status_code == 200 and r.json()["data"]["rooms"]["units"] == 4
    assert client.get(base, params={"start": "2026-01-01", "end": "2026-12-31"}).status_code == 422
    assert client.get(base, params={"format": "xml"}).status_code == 422
    client.state["org"] = _payload("sales_agent", {})
    assert client.get(base).status_code == 403
    assert client.post(base + "/email", json={}).status_code == 403


# ---------------------------------------------------------------- ROOMS-OOS-1
def _week(db, prop):
    return hr.report(db, ORG, prop["id"], recon.today() - timedelta(days=6), recon.today())["rooms"]


def test_a_room_out_of_service_now_is_not_counted_even_without_dates(env):
    db, prop, std, suite, units = env
    next(u for u in db.t["units"] if u["id"] == units["S1"]["id"])["hk_status"] = "out_of_service"
    assert _week(db, prop)["available_nights"] == 27                                  # today only


def test_overdue_repair_counts_every_day_since_the_date_it_was_due_back(env):
    db, prop, std, suite, units = env
    sid = units["S1"]["id"]
    db.t.setdefault("unit_blocks", []).append({"id": "b1", "org_id": ORG, "unit_id": sid, "start_date": iso(-5), "end_date": iso(-3)})
    next(u for u in db.t["units"] if u["id"] == sid)["hk_status"] = "out_of_service"
    assert _week(db, prop)["available_nights"] == 28 - 6                              # 5 days ago up to today


def test_a_night_that_was_sold_is_never_taken_away(env):
    db, prop, std, suite, units = env
    g = stay(db, prop, std, units, 2)
    db.t.setdefault("unit_blocks", []).append({"id": "b1", "org_id": ORG, "unit_id": g["unit_id"], "start_date": iso(-6), "end_date": iso(1)})
    r = _week(db, prop)
    assert r["available_nights"] == 28 - 7 + r["sold_nights"] and r["occupancy_pct"] <= 100


def test_a_finished_repair_keeps_the_days_the_room_was_out(env):
    db, prop, std, suite, units = env
    sid = units["S1"]["id"]
    db.t.setdefault("unit_blocks", []).append({"id": "b1", "org_id": ORG, "unit_id": sid, "start_date": iso(-4), "end_date": iso(3)})
    rs.end_block(db, ORG, "b1", recon.today())
    assert db.t["unit_blocks"][0]["end_date"] == iso(0) and _week(db, prop)["available_nights"] == 24
