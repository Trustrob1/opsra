"""REPORT-NIGHT-1: the 7pm report - today's sales by region, opening and closing stock per product by region."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from tests.unit.test_invoices_1 import ORG, USER, _plan_allows  # noqa: F401
from tests.unit.test_stock_2 import BED, PILLOW, _no_side_effects, _sdb  # noqa: F401
from app.services import inventory_service as stock
from app.services import invoice_service as inv
from app.services import report_email_service as mail


def _db():
    db, main, lagos = _sdb()
    db.tables.setdefault("direct_sales", [])
    for l in db.tables["stock_locations"]:
        l["region"] = "Lagos Sales" if l["id"] == lagos["id"] else "Abuja Sales"
    return db, main, lagos


def _at(hour, day=None):
    return datetime.combine(day or inv.today(), datetime.min.time(), tzinfo=inv.LAGOS) + timedelta(hours=hour)


def test_region_sales_and_late_additions():
    db, main, lagos = _db()
    today = inv.today()
    yday = today - timedelta(days=1)
    db.tables["direct_sales"] += [
        {"org_id": ORG, "sale_date": today.isoformat(), "region": "Lagos Sales", "units": "2", "amount": "900000", "created_at": _at(10).isoformat()},
        {"org_id": ORG, "sale_date": today.isoformat(), "region": "Lagos Sales", "units": "1", "amount": "100000", "created_at": _at(11).isoformat()},
        {"org_id": ORG, "sale_date": today.isoformat(), "region": "Abuja Sales", "units": "1", "amount": "500000", "created_at": _at(12).isoformat()},
        {"org_id": ORG, "sale_date": yday.isoformat(), "region": "Abuja Sales", "units": "1", "amount": "300000", "created_at": _at(20, yday).isoformat()},
        {"org_id": ORG, "sale_date": yday.isoformat(), "region": "Abuja Sales", "units": "4", "amount": "800000", "created_at": _at(15, yday).isoformat()},
    ]
    r = mail.region_sales(db, ORG, today)
    assert r == [{"region": "Lagos", "units": 3, "amount": 1000000.0}, {"region": "Abuja", "units": 1, "amount": 500000.0}]
    late = mail.late_sales(db, ORG, today)
    assert late["count"] == 1 and late["amount"] == 300000


def test_opening_and_closing_worked_back_from_history():
    db, main, lagos = _db()
    before = {(lv["item_id"], lv["location_id"]): lv["on_hand"] for lv in db.tables["stock_levels"]}
    for m in db.tables.get("stock_moves", []):          # starting stock was put in yesterday
        m["created_at"] = _at(9, inv.today() - timedelta(days=1)).astimezone(timezone.utc).isoformat()
    stock.adjust(db, ORG, USER, {"location_id": main["id"], "product_id": BED, "variant": "Queen", "mode": "remove",
                                 "quantity": 2, "reason": "damaged"})
    now = datetime.now(timezone.utc)
    db.tables["stock_moves"][-1]["created_at"] = now.isoformat()     # the fake clock is fixed; this change is today
    d = mail.stock_day(db, ORG, inv.today(), now + timedelta(seconds=5))
    title = "Hybrid Bed"
    open_, close = d["cells"][(title, "Abuja")]
    assert open_ - close == 2
    # a change after the report time is not in the closing count
    later = mail.stock_day(db, ORG, inv.today(), now - timedelta(hours=1))
    assert later["cells"][(title, "Abuja")] == [open_, open_]
    body, text = mail._night_html("Royal Rest", inv.today(), [], {"count": 0}, d)
    assert "Stock: Abuja" in body and "Stock: Lagos" in body and "All regions" in body and "No sales recorded today." in text
    assert mail._stock_csv(d).decode("utf-8-sig").startswith("Region,Location,Product,Size,Opening,Closing,Change")
    assert before   # sanity: the fake had stock


def test_alert_emails_go_to_the_report_emails(monkeypatch):
    db, main, lagos = _db()
    inv.save_settings(db, ORG, {"report_emails": ["info.royalrest@gmail.com"]})
    assert mail.recipients(db, ORG) == ["info.royalrest@gmail.com"]
    from app.services import stock_alert_service as alerts
    sent = []
    import sys, types
    monkeypatch.setitem(sys.modules, "resend", types.SimpleNamespace(api_key=None, Emails=types.SimpleNamespace(send=lambda m: sent.append(m))))
    monkeypatch.setenv("RESEND_API_KEY", "k")
    assert alerts._email(db, ORG, ["Bed: 1 left"], 0) == 1 and sent[0]["to"] == ["info.royalrest@gmail.com"]
