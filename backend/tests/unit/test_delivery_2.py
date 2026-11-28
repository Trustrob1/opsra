"""DELIVERY-2: the driver's own deliveries, proof of delivery photo, and the owner's morning summary."""
from __future__ import annotations

from datetime import timedelta

import pytest

from tests.unit.test_invoices_1 import LEAD, ORG, USER, _plan_allows  # noqa: F401
from tests.unit.test_stock_2 import (  # noqa: F401
    BED, OWNER, REP, _client, _draft, _lines, _lv, _no_side_effects, _pay, _sdb,
)
from tests.unit.test_stock_4 import IM, RITA
from app.services import delivery_service as dl
from app.services import inventory_service as stock
from app.services import invoice_service as inv

DRV_ID = "77777777-0000-0000-0000-000000000001"
DRIVER = {"id": DRV_ID, "org_id": ORG, "full_name": "Dayo Rider", "roles": {"template": "sales_agent"}}
OTHER = {"id": "77777777-0000-0000-0000-000000000002", "org_id": ORG, "roles": {"template": "sales_agent"}}


class Bucket:
    def __init__(self, store):
        self.store = store

    def upload(self, path, file, file_options=None):
        self.store[path] = file

    def remove(self, paths):
        for p in paths:
            self.store.pop(p, None)

    def create_signed_url(self, path, expires):
        assert path in self.store
        return {"signedURL": f"https://files.test/{path}?token=x&e={expires}"}


class Storage:
    def __init__(self):
        self.files = {}

    def from_(self, name):
        assert name == dl.PROOF_BUCKET
        return Bucket(self.files)


def _db(pod=True):
    db, main, lagos = _sdb()
    for t in ("notifications", "stock_move_requests", "deliveries"):
        db.tables.setdefault(t, [])
    db.tables["users"].append({"id": DRV_ID, "org_id": ORG, "full_name": "Dayo Rider", "whatsapp_number": "0801", "is_active": True})
    db.storage = Storage()
    for lv in db.tables.get("stock_levels", []):   # room for several orders
        lv["on_hand"] = 100
    stock.save_settings(db, ORG, USER, {"pay_on_delivery": pod})
    return db, main


def _day(n=0):
    return (dl._today() + timedelta(days=n)).isoformat()


def _trip(db, paid=True, day=0, driver=True):
    d = inv.issue(db, ORG, REP, _draft(db, user=REP)["id"])
    if paid:
        _pay(db, d, d["total"])
    body = {"invoice_id": d["id"], "scheduled_date": _day(day)}
    if driver:
        body["driver_user_id"] = DRV_ID
    return d, dl.schedule(db, OWNER, body)


def test_driver_sees_and_works_only_their_trips():
    db, main = _db()
    d, t = _trip(db)
    _, later = _trip(db, day=2)
    m = dl.mine(db, DRIVER)
    assert [r["id"] for r in m["today"]] == [t["id"]] and [r["id"] for r in m["later"]] == [later["id"]]
    assert dl.mine(db, OTHER) == {"today": [], "later": [], "done": []}
    with pytest.raises(dl.StockError) as e:
        dl.set_out(db, OTHER, t["id"])
    assert e.value.status == 403
    assert dl.set_out(db, DRIVER, t["id"])["status"] == "out"
    r = dl.mark_delivered(db, DRIVER, t["id"], "Mrs Ade")       # paid: the driver takes it off stock
    assert r["status"] == "delivered" and r["stock_done"]
    assert _lv(db, BED, "Queen", main)["on_hand"] == 98 and _lv(db, BED, "Queen", main)["sold_pending"] == 2   # the later trip still waits
    assert [x["id"] for x in dl.mine(db, DRIVER)["done"]] == [t["id"]]
    with pytest.raises(dl.StockError):                           # a driver still can't cancel or reschedule
        dl.cancel(db, DRIVER, later["id"])
    assert dl.mark_failed(db, DRIVER, later["id"], "Gate locked")["status"] == "failed"


def test_driver_marks_unpaid_collect_trip():
    db, main = _db()
    d, t = _trip(db, paid=False)
    r = dl.mark_delivered(db, DRIVER, t["id"])
    assert r["status"] == "delivered" and not r["stock_done"] and r["balance"] > 0


def test_proof_photo_private_and_scoped():
    db, main = _db()
    d, t = _trip(db)
    with pytest.raises(dl.StockError) as e:
        dl.save_proof(db, DRIVER, t["id"], b"%PDF", "application/pdf")
    assert e.value.field == "file"
    with pytest.raises(dl.StockError):
        dl.save_proof(db, DRIVER, t["id"], b"x" * (dl.PROOF_MAX + 1), "image/jpeg")
    with pytest.raises(dl.StockError) as e:
        dl.save_proof(db, OTHER, t["id"], b"jpg", "image/jpeg")
    assert e.value.status == 403
    r = dl.save_proof(db, DRIVER, t["id"], b"jpg1", "image/jpeg")
    assert r["has_proof"] and "proof_path" not in r
    first = next(iter(db.storage.files))
    dl.save_proof(db, DRIVER, t["id"], b"jpg2", "image/png")      # a new photo replaces the old one
    assert first not in db.storage.files and len(db.storage.files) == 1
    assert dl.proof_url(db, OWNER, t["id"])["url"].startswith("https://files.test/")
    assert dl.proof_url(db, RITA, t["id"], own=REP)["url"]       # the rep who sold it
    with pytest.raises(dl.StockError) as e:
        dl.proof_url(db, OTHER, t["id"], own=OTHER["id"])
    assert e.value.status == 403
    board = dl.board(db, ORG)
    assert all("proof_path" not in r for r in board["scheduled"]) and board["scheduled"][0]["has_proof"]


def test_summary_lists_what_needs_attention(monkeypatch):
    db, main = _db()
    _, late = _trip(db)
    db.tables["deliveries"][-1]["scheduled_date"] = _day(-2)
    _, failed = _trip(db)
    dl.mark_failed(db, OWNER, failed["id"], "Customer not reachable")
    _, today = _trip(db, driver=False)
    s = dl.summary(db, ORG)
    assert [r["id"] for r in s["late"]] == [late["id"]]
    assert [r["id"] for r in s["failed"]] == [failed["id"]]
    assert [r["id"] for r in s["today"]] == [today["id"]]
    titles = [t for t, _ in dl._summary_lines(s)]
    assert any("Late" in t for t in titles) and any("Couldn't" in t for t in titles)

    sent = []
    import sys, types
    fake = types.SimpleNamespace(api_key=None, Emails=types.SimpleNamespace(send=lambda m: sent.append(m)))
    monkeypatch.setitem(sys.modules, "resend", fake)
    monkeypatch.setenv("RESEND_API_KEY", "k")
    from app.services import stock_alert_service as alerts
    monkeypatch.setattr(alerts, "_owner_emails", lambda db, org: ["owner@x.ng"])
    stock.save_settings(db, ORG, USER, {"enabled": True})
    assert dl.summary_org(db, ORG)["sent"] == 1 and "attention" in sent[0]["subject"]
    stock.save_settings(db, ORG, USER, {"delivery_summary": False})
    assert dl.summary_org(db, ORG)["sent"] == 0


def test_quiet_day_sends_nothing(monkeypatch):
    db, main = _db()
    monkeypatch.setenv("RESEND_API_KEY", "k")
    stock.save_settings(db, ORG, USER, {"enabled": True})
    assert dl.summary_org(db, ORG) == {"sent": 0, "items": 0}


def test_routes():
    db, main = _db()
    d, t = _trip(db)
    c = _client(db, DRIVER)
    m = c.get("/api/v1/inventory/trips/mine").json()["data"]
    assert [r["id"] for r in m["today"]] == [t["id"]]
    r = c.post(f"/api/v1/inventory/trips/{t['id']}/proof", files={"file": ("p.jpg", b"jpg", "image/jpeg")}).json()["data"]
    assert r["has_proof"]
    assert c.get(f"/api/v1/inventory/trips/{t['id']}/proof").json()["data"]["url"]
    assert c.post(f"/api/v1/inventory/trips/{t['id']}/out").json()["data"]["status"] == "out"
    assert c.post(f"/api/v1/inventory/trips/{t['id']}/delivered", json={"received_by": "Mrs Ade"}).json()["data"]["status"] == "delivered"
    assert _client(db, OTHER).post(f"/api/v1/inventory/trips/{t['id']}/failed", json={"reason": "x"}).status_code == 403
    assert _client(db, DRIVER).post("/api/v1/inventory/trips", json={"invoice_id": d["id"], "scheduled_date": _day()}).status_code == 403
    assert _client(db, IM).put("/api/v1/inventory/settings", json={"delivery_summary": False}).status_code in (200, 403)
