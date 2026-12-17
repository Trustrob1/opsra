"""HISTORY-LIST-1: the History page's two views over one place + dates filter.
By product: opening / received / sold / adjusted / moved / closing / available per product and size, from the stored
balances (a real "adds up" check), stock on a date, one place, search, sort, paging, cost value for managers only, CSV.
Activity: every movement newest first, filters, a rep not seeing customer names. The two routes."""
from __future__ import annotations

from datetime import date
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.services import history_list_service as hl
from app.services import inventory_service as stock
from app.services import product_history_service as ph
from tests.funnel_fake_db import FakeDB

ORG = "11111111-1111-1111-1111-111111111111"
OTHER = "22222222-2222-2222-2222-222222222222"
USER = "33333333-3333-3333-3333-333333333333"
CLOUD = "66666666-6666-6666-6666-666666666666"
PILLOW = "66666666-6666-6666-6666-666666666667"
THEIRS = "99999999-9999-9999-9999-999999999999"
LAGOS = "aaaaaaaa-0000-0000-0000-000000000001"
LEKKI = "aaaaaaaa-0000-0000-0000-000000000002"
IA = "bbbbbbbb-0000-0000-0000-000000000001"     # Cloud Mattress (one size)
IB = "bbbbbbbb-0000-0000-0000-000000000002"     # Royal Pillow, Pair
IC = "bbbbbbbb-0000-0000-0000-000000000003"     # Bed Frame, never moved, nothing on the shelf
INV = "cccccccc-0000-0000-0000-000000000001"
TODAY = date(2026, 12, 17)


def _moves():
    """Chronological, ids rise with time. Item A at Lagos + Lekki, item B at Lagos."""
    state, out = {}, []

    def mv(ts, item, loc, kind, on=0, held=0, sold=0, **kw):
        k = (item, loc)
        o, h, s = state.get(k, (0, 0, 0))
        o, h, s = o + on, h + held, s + sold
        state[k] = (o, h, s)
        out.append({"id": f"m{len(out) + 1:03d}", "org_id": ORG, "item_id": item, "location_id": loc, "kind": kind,
                    "d_on_hand": on, "d_held": held, "d_sold": sold, "on_hand_after": o, "held_after": h,
                    "sold_after": s, "created_at": ts, "created_by": USER, **kw})

    mv("2026-11-25T09:12:00+00:00", IA, LAGOS, "import", on=56)
    mv("2026-11-30T08:30:00+00:00", IA, LAGOS, "receive", on=60)
    mv("2026-12-01T10:05:00+00:00", IA, LAGOS, "transfer_out", on=-20)
    mv("2026-12-01T10:05:30+00:00", IA, LEKKI, "transfer_in", on=20)
    mv("2026-12-02T09:00:00+00:00", IB, LAGOS, "import", on=10)
    mv("2026-12-04T15:41:00+00:00", IA, LEKKI, "hold", held=2, invoice_id=INV)
    mv("2026-12-04T16:03:00+00:00", IA, LEKKI, "paid", held=-2, sold=2, invoice_id=INV)
    mv("2026-12-05T11:15:00+00:00", IA, LEKKI, "deliver", on=-2, sold=-2, invoice_id=INV)
    mv("2026-12-10T10:00:00+00:00", IB, LAGOS, "adjust", on=-4, reason="Damaged")
    mv("2026-12-13T10:30:00+00:00", IA, LEKKI, "return", on=1)
    mv("2026-12-15T15:44:00+00:00", IA, LAGOS, "adjust", on=-2, reason="Damaged")
    mv("2026-12-16T23:30:00+00:00", IA, LEKKI, "hold", held=3, invoice_id=INV)     # 00:30 on the 17th, Nigerian time
    return out, state


def _db(cost_a=41500, cost_b=8000, mutate=None):
    moves, state = _moves()
    if mutate:
        mutate(moves)
    levels = [{"org_id": ORG, "item_id": i, "location_id": l, "on_hand": v[0], "held": v[1], "sold_pending": v[2]}
              for (i, l), v in state.items()]
    levels.append({"org_id": ORG, "item_id": IC, "location_id": LAGOS, "on_hand": 0, "held": 0, "sold_pending": 0})
    return FakeDB(
        users=[{"id": USER, "org_id": ORG, "full_name": "Ada Manager", "email": "ada@x.com"}],
        products=[{"id": CLOUD, "org_id": ORG, "title": "Cloud Mattress", "is_active": True},
                  {"id": PILLOW, "org_id": ORG, "title": "Royal Pillow", "is_active": True},
                  {"id": THEIRS, "org_id": OTHER, "title": "Theirs", "is_active": True}],
        stock_locations=[{"id": LAGOS, "org_id": ORG, "name": "Lagos Warehouse", "is_active": True, "is_default": True},
                         {"id": LEKKI, "org_id": ORG, "name": "Lekki Showroom", "is_active": True, "is_default": False}],
        stock_items=[{"id": IA, "org_id": ORG, "product_id": CLOUD, "variant": "", "sku": "CM-1", "cost_price": cost_a, "reorder_level": 5},
                     {"id": IB, "org_id": ORG, "product_id": PILLOW, "variant": "Pair", "sku": "RP-1", "cost_price": cost_b, "reorder_level": 8},
                     {"id": IC, "org_id": ORG, "product_id": CLOUD, "variant": "Queen", "sku": "CM-Q", "cost_price": None, "reorder_level": 0}],
        stock_levels=levels, stock_moves=moves,
        invoices=[{"id": INV, "org_id": ORG, "number": "INV-0049", "customer_name": "Ada Okafor"}],
    )


@pytest.fixture(autouse=True)
def _today():
    with patch.object(ph, "today", return_value=TODAY), patch("app.services.plan_gate_service.allowed", return_value=True):
        yield


def _list(db=None, **kw):
    kw.setdefault("manager", True)
    kw.setdefault("date_from", "2026-12-01")
    kw.setdefault("date_to", "2026-12-17")
    return hl.by_product(db or _db(), ORG, **kw)


def _by(d):
    return {(r["title"], r["size"]): r for r in d["rows"]}


# ───────────────────────────── by product ─────────────────────────────

def test_period_opening_closing_and_what_moved_add_up():
    d = _list()
    r = _by(d)
    a = r[("Cloud Mattress", "")]
    assert (a["opening"], a["received"], a["sold"], a["adjusted"], a["moved"], a["closing"], a["available"]) == (116, 1, 2, -2, 0, 113, 110)
    assert a["adds_up"] is True and a["status"] == "OK"
    b = r[("Royal Pillow", "Pair")]
    assert (b["opening"], b["received"], b["adjusted"], b["closing"], b["available"]) == (0, 10, -4, 6, 6)
    assert b["status"] == "Low"                    # 6 left, reorder level 8
    assert ("Cloud Mattress", "Queen") not in r    # nothing on the shelf and nothing moved: not listed
    t = d["totals"]
    assert (t["opening"], t["received"], t["sold"], t["adjusted"], t["moved"], t["closing"], t["available"], t["products"]) == (116, 11, 2, -6, 0, 119, 116, 2)
    assert t["adds_up"] is True


def test_a_period_before_anything_moved_shows_the_shelf_unchanged():
    d = _list(date_from="2026-12-16", date_to="2026-12-16")
    a = _by(d)[("Cloud Mattress", "")]
    assert a["opening"] == a["closing"] == 113 and a["received"] == a["sold"] == a["adjusted"] == 0
    assert a["available"] == 113                    # the 3-unit hold is after midnight on the 17th


def test_nigerian_day_boundary_puts_the_late_hold_on_the_17th():
    d = _list(date_from="2026-12-17", date_to="2026-12-17")
    assert _by(d)[("Cloud Mattress", "")]["available"] == 110


def test_one_place_only():
    d = _list(location_id=LEKKI)
    r = _by(d)
    a = r[("Cloud Mattress", "")]
    assert (a["opening"], a["closing"], a["available"], a["moved"], a["sold"], a["received"]) == (0, 19, 16, 20, 2, 1)
    assert ("Royal Pillow", "Pair") not in r and d["location"] == "Lekki Showroom"


def test_stock_on_a_date():
    d = _list(as_of="2026-12-04", date_from=None, date_to=None)
    r = _by(d)
    a = r[("Cloud Mattress", "")]
    assert (a["closing"], a["available"]) == (116, 114)      # 96 at Lagos + 20 at Lekki, 2 sold awaiting delivery
    assert r[("Royal Pillow", "Pair")]["closing"] == 10      # the damage on the 10th had not happened yet
    assert d["period"]["as_of"] == "2026-12-04"
    assert _list(as_of="2026-12-31", date_from=None, date_to=None)["period"]["as_of"] == "2026-12-17"   # never in the future


def test_adds_up_catches_a_balance_that_does_not_match_its_change():
    def tamper(moves):
        next(m for m in moves if m["kind"] == "adjust" and m["item_id"] == IA)["d_on_hand"] = -9
    a = _by(_list(_db(mutate=tamper)))[("Cloud Mattress", "")]
    assert a["adds_up"] is False
    assert _list(_db(mutate=tamper))["totals"]["adds_up"] is False


def test_search_sort_and_paging():
    assert [r["title"] for r in _list(q="pillow")["rows"]] == ["Royal Pillow"]
    assert [r["title"] for r in _list(q="cm-1")["rows"]] == ["Cloud Mattress"]               # by SKU
    assert [r["title"] for r in _list(sort="most")["rows"]] == ["Cloud Mattress", "Royal Pillow"]
    assert [r["title"] for r in _list(sort="lowest")["rows"]] == ["Royal Pillow", "Cloud Mattress"]
    assert [r["title"] for r in _list(sort="drop")["rows"]][0] == "Cloud Mattress"            # 116 -> 113 fell; the pillow went up
    d = _list(page_size=10, page=5)
    assert d["page"] == 1 and d["pages"] == 1 and d["total_rows"] == 2


def test_cost_value_only_for_managers():
    m = _list()
    assert _by(m)[("Cloud Mattress", "")]["value"] == 113 * 41500
    assert m["totals"]["value"] == 113 * 41500 + 6 * 8000
    s = _list(manager=False)
    assert all("value" not in r for r in s["rows"]) and "value" not in s["totals"] and s["value_note"] is None
    nocost = _list(_db(cost_a=None))
    assert _by(nocost)[("Cloud Mattress", "")]["value"] is None and nocost["totals"]["missing_cost"] == 1


def test_validation_and_org_checks():
    with pytest.raises(stock.StockError) as e:
        _list(page_size=7)
    assert e.value.status == 422
    with pytest.raises(stock.StockError):
        _list(sort="bad")
    with pytest.raises(stock.StockError) as e:
        _list(date_from="2026-12-10", date_to="2026-12-01")
    assert e.value.status == 422
    with pytest.raises(stock.StockError) as e:
        _list(location_id="dddddddd-0000-0000-0000-000000000009")
    assert e.value.status == 404
    with pytest.raises(stock.StockError):
        _list(date_from="not-a-date")
    with patch.object(hl, "MAX_MOVES", 3), pytest.raises(stock.StockError) as e:
        _list()
    assert "shorter" in e.value.message.lower() or "shorter" in str(e.value).lower()


def test_csv_is_complete_and_safe():
    d = _list(all_rows=True)
    text = hl.to_csv(d, True)
    lines = text.strip().splitlines()
    assert lines[1].startswith("Product,Size,Opening") and "Value at cost" in lines[1]
    assert len(lines) == 4 and "Cloud Mattress,One size,116,1,2,-2,0,113,110,OK" in lines[2]
    assert "Value at cost" not in hl.to_csv(_list(manager=False, all_rows=True), False)


# ───────────────────────────── activity ─────────────────────────────

def _feed(db=None, **kw):
    kw.setdefault("manager", True)
    kw.setdefault("date_from", "2026-12-01")
    kw.setdefault("date_to", "2026-12-17")
    return hl.activity(db or _db(), ORG, **kw)


def test_activity_is_every_move_newest_first_with_product_names():
    d = _feed()
    assert len(d["rows"]) == 10 and d["rows"][0]["kind"] == "hold" and d["rows"][0]["date"] == "2026-12-17"
    assert d["rows"][0]["title"] == "Cloud Mattress" and d["rows"][0]["location"] == "Lekki Showroom"
    dates = [r["created_at"] for r in d["rows"]]
    assert dates == sorted(dates, reverse=True)
    pillow = next(r for r in d["rows"] if r["title"] == "Royal Pillow" and r["kind"] == "adjust")
    assert pillow["variant"] == "Pair" and pillow["change"] == -4 and pillow["on_hand_after"] == 6 and pillow["by"] == "Ada Manager"


def test_activity_filters():
    assert {r["kind"] for r in _feed(kind="sales")["rows"]} == {"hold", "paid", "deliver"} and len(_feed(kind="sales")["rows"]) == 4
    assert len(_feed(location_id=LEKKI)["rows"]) == 6
    assert {r["title"] for r in _feed(q="pillow")["rows"]} == {"Royal Pillow"} and len(_feed(q="pillow")["rows"]) == 2
    assert _feed(q="nothing-like-this")["rows"] == []
    assert len(_feed(date_from="2026-12-05", date_to="2026-12-05")["rows"]) == 1
    with pytest.raises(stock.StockError):
        _feed(kind="bad")
    with pytest.raises(stock.StockError):
        _feed(page_size=7)


def test_activity_rep_does_not_see_customers():
    sale = next(r for r in _feed(kind="sales")["rows"] if r["kind"] == "deliver")
    assert sale["customer"] == "Ada Okafor"
    sale = next(r for r in _feed(kind="sales", hide_customers=True)["rows"] if r["kind"] == "deliver")
    assert sale["customer"] is None and "unit_price" not in sale


# ───────────────────────────── the routes ─────────────────────────────

def _client(db, template="owner"):
    from app.routers import inventory as r
    from app.database import get_supabase
    from app.dependencies import get_current_org
    app = FastAPI()
    app.include_router(r.router, prefix="/api/v1")
    user = {"id": USER, "org_id": ORG, "roles": {"template": template}}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: user
    return TestClient(app)


def test_route_list_json_csv_and_errors():
    c = _client(_db())
    r = c.get("/api/v1/inventory/history-list?date_from=2026-12-01&date_to=2026-12-17")
    d = r.json()["data"]
    assert r.status_code == 200 and d["totals"]["closing"] == 119 and d["rows"][0]["value"] is not None
    r = c.get("/api/v1/inventory/history-list?as_of=2026-12-04&sort=most")
    assert r.status_code == 200 and r.json()["data"]["rows"][0]["closing"] == 116
    r = c.get("/api/v1/inventory/history-list?format=csv&date_from=2026-12-01&date_to=2026-12-17")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv") and r.content.startswith(b"\xef\xbb\xbf")
    assert "history-2026-12-01-to-2026-12-17.csv" in r.headers["content-disposition"]
    assert c.get("/api/v1/inventory/history-list?page_size=7").status_code == 422
    assert c.get("/api/v1/inventory/history-list?sort=bad").status_code == 422
    assert c.get(f"/api/v1/inventory/history-list?location_id={THEIRS}").status_code == 404
    with patch("app.services.plan_gate_service.allowed", return_value=False):
        assert _client(_db()).get("/api/v1/inventory/history-list").status_code in (402, 403)


def test_route_list_staff_see_quantities_but_no_cost():
    staff = _client(_db(), "sales_agent")
    d = staff.get("/api/v1/inventory/history-list?date_from=2026-12-01&date_to=2026-12-17").json()["data"]
    assert d["rows"] and all("value" not in r for r in d["rows"]) and "value" not in d["totals"]


def test_route_feed_and_rep_scope():
    c = _client(_db())
    r = c.get("/api/v1/inventory/history-feed?date_from=2026-12-01&date_to=2026-12-17&kind=sales")
    assert r.status_code == 200 and len(r.json()["data"]["rows"]) == 4
    assert c.get("/api/v1/inventory/history-feed?kind=bad").status_code == 422
    assert c.get("/api/v1/inventory/history-feed?page_size=7").status_code == 422
    staff = _client(_db(), "sales_agent")
    with patch("app.services.stock_scope.own_uid", return_value=USER):
        rows = staff.get("/api/v1/inventory/history-feed?date_from=2026-12-01&date_to=2026-12-17&kind=sales").json()["data"]["rows"]
    assert rows and all(x["customer"] is None for x in rows)
