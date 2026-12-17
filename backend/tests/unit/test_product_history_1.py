"""PRODUCT-HISTORY-1: one product's full stock history - opening/closing and what moved (adds up), the stock on any date,
the daily chart series, filters (dates, place, kind), paging with the running balance, cost values only for people who
may see cost prices, a rep not seeing other people's customers, CSV, validation, the route."""
from __future__ import annotations

from datetime import date
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.services import inventory_service as stock
from app.services import product_history_service as ph
from tests.funnel_fake_db import FakeDB

ORG = "11111111-1111-1111-1111-111111111111"
OTHER = "22222222-2222-2222-2222-222222222222"
USER = "33333333-3333-3333-3333-333333333333"
PROD = "66666666-6666-6666-6666-666666666666"
THEIRS = "99999999-9999-9999-9999-999999999999"
LAGOS = "aaaaaaaa-0000-0000-0000-000000000001"
LEKKI = "aaaaaaaa-0000-0000-0000-000000000002"
ITEM = "bbbbbbbb-0000-0000-0000-000000000001"
INV_A = "cccccccc-0000-0000-0000-000000000001"
INV_B = "cccccccc-0000-0000-0000-000000000002"
TODAY = date(2026, 12, 17)


def _moves():
    """The story: stock in at Lagos, a count, a delivery, a move to Lekki, a sale (held, paid, delivered), a return,
    damage, and a new invoice held just after midnight Nigerian time on the 17th (23:30 UTC on the 16th)."""
    state, out = {}, []

    def mv(ts, loc, kind, on=0, held=0, sold=0, **kw):
        k = (ITEM, loc)
        o, h, s = state.get(k, (0, 0, 0))
        o, h, s = o + on, h + held, s + sold
        state[k] = (o, h, s)
        out.append({"id": f"m{len(out) + 1:03d}", "org_id": ORG, "item_id": ITEM, "location_id": loc, "kind": kind,
                    "d_on_hand": on, "d_held": held, "d_sold": sold, "on_hand_after": o, "held_after": h,
                    "sold_after": s, "transit_after": 0, "created_at": ts, "created_by": USER, **kw})

    mv("2026-11-25T09:12:00+00:00", LAGOS, "import", on=56, reason="Starting stock")
    mv("2026-11-26T12:49:00+00:00", LAGOS, "adjust", on=-39, reason="Stock count", ref="COUNT-1")
    mv("2026-11-26T12:49:30+00:00", LEKKI, "adjust", on=2, reason="Stock count", ref="COUNT-1")
    mv("2026-11-30T08:30:00+00:00", LAGOS, "receive", on=60, unit_cost=41500, ref="PO-7")
    mv("2026-12-01T10:05:00+00:00", LAGOS, "transfer_out", on=-20, ref="TR-4")
    mv("2026-12-01T10:05:30+00:00", LEKKI, "transfer_in", on=20, ref="TR-4")
    mv("2026-12-04T15:41:00+00:00", LEKKI, "hold", held=2, invoice_id=INV_A)
    mv("2026-12-04T16:03:00+00:00", LEKKI, "paid", held=-2, sold=2, invoice_id=INV_A)
    mv("2026-12-05T11:15:00+00:00", LEKKI, "deliver", on=-2, sold=-2, invoice_id=INV_A)
    mv("2026-12-13T10:30:00+00:00", LEKKI, "return", on=1, reason="=1+1 wrong size")
    mv("2026-12-15T15:44:00+00:00", LAGOS, "adjust", on=-2, reason="Damaged")
    mv("2026-12-16T23:30:00+00:00", LEKKI, "hold", held=3, invoice_id=INV_B)
    return out


def _db(cost=41500):
    return FakeDB(
        users=[{"id": USER, "org_id": ORG, "full_name": "Ada Manager", "email": "ada@x.com"}],
        products=[{"id": PROD, "org_id": ORG, "title": "Cloud Mattress", "is_active": True, "variants": []},
                  {"id": THEIRS, "org_id": OTHER, "title": "Theirs", "is_active": True, "variants": []}],
        stock_locations=[{"id": LAGOS, "org_id": ORG, "name": "Lagos Warehouse", "is_active": True, "is_default": True},
                         {"id": LEKKI, "org_id": ORG, "name": "Lekki Showroom", "is_active": True, "is_default": False}],
        stock_items=[{"id": ITEM, "org_id": ORG, "product_id": PROD, "variant": "", "sku": "SKU-1", "barcode": "123",
                      "cost_price": cost, "reorder_level": 5}],
        stock_moves=_moves(),
        invoices=[{"id": INV_A, "org_id": ORG, "number": "INV-0049", "customer_name": "Ada Okafor"},
                  {"id": INV_B, "org_id": ORG, "number": "INV-0058", "customer_name": "Chukwudi Eze"}],
    )


@pytest.fixture(autouse=True)
def _today():
    with patch.object(ph, "today", return_value=TODAY):
        yield


def _hist(db=None, **kw):
    return ph.product_history(db or _db(), ORG, PROD, manager=kw.pop("manager", True), **kw)


def test_whole_story_adds_up():
    h = _hist(page_size=100)
    s = h["summary"]
    assert h["period"]["from"] == "2026-11-25" and h["period"]["to"] == "2026-12-17"
    assert s["opening"] == 0 and s["closing"] == 76
    assert (s["received"], s["sold"], s["returned"], s["adjusted"], s["moved"]) == (116, 2, 1, -39, 0)
    assert s["adds_up"] is True and s["counts"] == {"received": 2, "sold": 1, "adjusted": 3}


def test_stock_on_a_date_and_today():
    a = _hist(as_of="2026-12-04")["as_of"]
    assert (a["on_hand"], a["reserved"], a["available"]) == (79, 2, 77)
    names = {l["name"]: l for l in a["locations"]}
    assert names["Lagos Warehouse"]["on_hand"] == 57 and names["Lekki Showroom"]["on_hand"] == 22
    assert names["Lekki Showroom"]["reserved"] == 2
    assert a["today_on_hand"] == 76 and a["today_available"] == 73
    assert a["value"] == 79 * 41500
    early = _hist(as_of="2026-11-25")["as_of"]
    assert early["on_hand"] == 56
    assert _hist(as_of="2026-01-01")["as_of"]["date"] == "2026-11-25"     # before the first record: the first day


def test_period_opening_is_the_balance_the_day_before():
    h = _hist(date_from="2026-12-05")
    s = h["summary"]
    assert s["opening"] == 79 and s["closing"] == 76
    assert (s["received"], s["sold"], s["returned"], s["adjusted"]) == (0, 2, 1, -2) and s["adds_up"] is True
    assert s["opening_value"] == 79 * 41500 and s["closing_value"] == 76 * 41500
    assert h["total_rows"] == 4          # deliver, return, damage, hold


def test_one_location():
    s = _hist(location_id=LEKKI)["summary"]
    assert s["closing"] == 21 and s["moved"] == 20 and s["sold"] == 2 and s["returned"] == 1 and s["adjusted"] == 2
    assert s["adds_up"] is True


def test_nigerian_day_boundary():
    h = _hist(page_size=10)
    newest = h["rows"][0]
    assert newest["kind"] == "hold" and newest["date"] == "2026-12-17" and newest["time"] == "00:30"
    assert newest["reserved_after"] == 3 and newest["available_after"] == 73 and newest["invoice_number"] == "INV-0058"
    assert _hist(as_of="2026-12-16")["as_of"]["reserved"] == 0


def test_series_is_a_daily_balance():
    sr = _hist()["series"]
    assert sr[0] == {"date": "2026-11-25", "on_hand": 56} and sr[-1] == {"date": "2026-12-17", "on_hand": 76}
    assert len(sr) == 23
    by = {p["date"]: p["on_hand"] for p in sr}
    assert by["2026-11-26"] == 19 and by["2026-11-30"] == 79 and by["2026-12-05"] == 77


def test_kind_filter_paging_and_running_balance():
    sales = _hist(kind="sales", page_size=100)
    assert [r["kind"] for r in sales["rows"]] == ["hold", "deliver", "paid", "hold"] and sales["total_rows"] == 4
    p1, p2 = _hist(page=1, page_size=10), _hist(page=2, page_size=10)
    assert p1["pages"] == 2 and len(p1["rows"]) == 10 and len(p2["rows"]) == 2 and p2["page"] == 2
    assert p2["rows"][-1]["kind"] == "import" and p2["rows"][-1]["on_hand_after"] == 56
    assert _hist(page=99, page_size=10)["page"] == 2                                  # past the end: the last page
    assert [r["kind"] for r in _hist(kind="move", page_size=100)["rows"]] == ["transfer_in", "transfer_out"]


def test_cost_only_for_people_who_may_see_it():
    mgr, staff = _hist(), _hist(manager=False)
    assert mgr["product"]["cost_price"] == 41500 and mgr["as_of"]["value"] == 76 * 41500
    assert any(r.get("unit_cost") == 41500 for r in mgr["rows"])
    assert "cost_price" not in staff["product"] and "value" not in staff["as_of"] and "closing_value" not in staff["summary"]
    assert all("unit_cost" not in r for r in staff["rows"])
    assert _hist(_db(cost=None))["summary"]["missing_cost_units"] == 76


def test_a_rep_does_not_see_customer_names():
    assert _hist(page_size=100)["rows"][0]["customer"] == "Chukwudi Eze"
    assert _hist(page_size=100, hide_customers=True)["rows"][0]["customer"] is None


def test_csv_is_safe_and_complete():
    h = _hist(all_rows=True)
    text = ph.to_csv(h, True)
    lines = text.strip().splitlines()
    assert lines[0].endswith("Unit cost") and len(lines) == 13
    assert "'=1+1 wrong size" in text and ",=1+1" not in text          # a formula is not run by Excel
    assert "Unit cost" not in ph.to_csv(_hist(manager=False, all_rows=True), False).splitlines()[0]


def test_validation_and_org_checks():
    for kw, code in [({"kind": "nope"}, "VALIDATION_ERROR"), ({"page_size": 7}, "VALIDATION_ERROR"),
                     ({"date_from": "2026-12-20", "date_to": "2026-12-01"}, "VALIDATION_ERROR"),
                     ({"date_from": "17/12/2026"}, "VALIDATION_ERROR"), ({"location_id": "x"}, "NOT_FOUND")]:
        with pytest.raises(stock.StockError) as e:
            _hist(**kw)
        assert e.value.code == code
    with pytest.raises(stock.StockError) as e:
        ph.product_history(_db(), ORG, THEIRS)                                          # another business's product
    assert e.value.code == "NOT_FOUND"
    nothing = ph.product_history(FakeDB(products=[{"id": PROD, "org_id": ORG, "title": "New", "is_active": True, "variants": []},
                                                  ], stock_items=[], stock_moves=[], stock_locations=[], users=[], invoices=[]),
                                 ORG, PROD)
    assert nothing["rows"] == [] and nothing["summary"]["closing"] == 0 and nothing["summary"]["adds_up"] is True


# ───────────────────────────── the route ─────────────────────────────

@pytest.fixture(autouse=True)
def _plan_allows():
    with patch("app.services.plan_gate_service.allowed", return_value=True):
        yield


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


def test_route_json_csv_and_errors():
    c = _client(_db())
    r = c.get(f"/api/v1/inventory/product-history?product_id={PROD}&page_size=25")
    d = r.json()["data"]
    assert r.status_code == 200 and d["summary"]["closing"] == 76 and d["product"]["title"] == "Cloud Mattress"
    assert d["product"]["cost_price"] == 41500
    r = c.get(f"/api/v1/inventory/product-history?product_id={PROD}&format=csv")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert r.content.startswith(b"\xef\xbb\xbf") and "attachment" in r.headers["content-disposition"]
    assert c.get(f"/api/v1/inventory/product-history?product_id={PROD}&page_size=7").status_code == 422
    assert c.get(f"/api/v1/inventory/product-history?product_id={THEIRS}").status_code == 404
    assert c.get("/api/v1/inventory/product-history").status_code == 422          # product_id is required
    assert c.get(f"/api/v1/inventory/product-history?product_id={PROD}&kind=bad").status_code == 422


def test_route_staff_without_cost_and_plan_gate():
    staff = _client(_db(), "sales_agent")
    with patch("app.services.stock_scope.own_uid", return_value=USER):
        d = staff.get(f"/api/v1/inventory/product-history?product_id={PROD}").json()["data"]
    assert "cost_price" not in d["product"] and d["rows"][0]["customer"] is None
    with patch("app.services.plan_gate_service.allowed", return_value=False):
        assert _client(_db()).get(f"/api/v1/inventory/product-history?product_id={PROD}").status_code in (402, 403)
