"""LEDGER-1: advances, the four figures, money the hotel still holds, and refunds in day close and the Sales Record."""
from datetime import date, timedelta
from decimal import Decimal

import pytest

from app.services import day_close_service as dc
from app.services import folio_service as folio
from app.services import hospitality_dashboard_service as dash
from app.services import invoice_sales_service as sales
from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hk_fix_1 import ORG, USER, env, fixed_today, stay  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401

REAL_SYNC = sales.sync_receipt          # the fixture above replaces it during a test


def advance(db, r, kobo=20_000_000, method="cash"):
    return folio.record_payment(db, ORG, USER, r["id"], kobo, method, advance=True)["folio"]


def test_an_advance_may_exceed_the_balance_but_an_ordinary_payment_may_not(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    with pytest.raises(HospError):
        folio.record_payment(db, ORG, USER, r["id"], 20_000_000, "cash")
    f = advance(db, r)
    assert f["balance_kobo"] == f["charges_kobo"] - 20_000_000 < 0
    assert f["payments"][0]["description"].startswith("Advance")
    assert "advance_taken" in [e["kind"] for e in db.t["reservation_events"]]


def test_figures_add_up_as_nights_pass_and_things_are_bought(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    advance(db, r)
    folio.add_entry(db, ORG, USER, r["id"], "extra", "Laundry", 500_000)
    row = rs._reservation(db, ORG, r["id"])
    entries, receipts = folio._entries(db, ORG, r["id"]), folio._receipts(db, ORG, r["id"])
    first = date.fromisoformat(row["check_in"])
    for k in range(row["nights"] + 1):
        f = folio._figures(row, entries, receipts, first + timedelta(days=k))
        skip = k + 1 if row["status"] == "checked_in" else k      # TONIGHT-1: tonight counts as used once the guest is in
        ahead = sum(n["rate_kobo"] for n in row["nightly_rates"][skip:])
        assert f["set_aside_kobo"] == ahead
        assert f["used_kobo"] + f["set_aside_kobo"] == f["charges_kobo"]
        assert f["left_kobo"] == f["net_paid_kobo"] - f["used_kobo"]
        assert f["free_kobo"] == -f["balance_kobo"] == f["left_kobo"] - f["set_aside_kobo"]
        assert f["held_kobo"] == 0                      # the stay has not ended


def test_no_advance_after_check_out(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    db.t["reservations"][0]["status"] = "checked_out"
    with pytest.raises(HospError):
        advance(db, r)


def test_check_out_with_money_held_needs_a_manager_and_stays_listed_until_returned(env):  # noqa: F811
    db, prop, std, suite, units = env
    r = stay(env)
    advance(db, r)
    for kw in ({}, {"is_manager": True}, {"override_reason": "will collect"}):
        with pytest.raises(HospError) as e:
            rs.check_out(db, ORG, USER, r["id"], **kw)
        assert e.value.code == "MONEY_HELD"
    assert rs._reservation(db, ORG, r["id"])["status"] == "checked_in"
    rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="guest collects tomorrow")
    held = folio.get_folio(db, ORG, r["id"])["held_kobo"]
    rows = dash._money_to_return(db, ORG, str(prop["id"]), True)
    assert held > 0 and [x["held_kobo"] for x in rows] == [held]
    assert dash._money_to_return(db, ORG, str(prop["id"]), False)[0]["held_kobo"] is None
    folio.refund(db, ORG, USER, r["id"], held, "cash", "unused advance")
    assert folio.get_folio(db, ORG, r["id"])["held_kobo"] == 0
    assert dash._money_to_return(db, ORG, str(prop["id"]), True) == []


def test_a_cancelled_booking_lists_the_money_until_a_manager_keeps_it(env):  # noqa: F811
    db, prop, std, suite, units = env
    r = stay(env)
    advance(db, r, 500_000)
    db.t["reservations"][0]["status"] = "cancelled"
    assert folio.get_folio(db, ORG, r["id"])["held_kobo"] == 500_000
    with pytest.raises(HospError):
        folio.keep_money(db, ORG, USER, r["id"], "x")
    f = folio.keep_money(db, ORG, USER, r["id"], "late cancellation")
    assert f["held_kobo"] == 0 and f["kept_kobo"] == 500_000
    assert dash._money_to_return(db, ORG, str(prop["id"]), True) == []


def test_money_cannot_be_kept_from_a_guest_who_stayed(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    advance(db, r)
    with pytest.raises(HospError):
        folio.keep_money(db, ORG, USER, r["id"], "tip")


def test_a_hotel_refund_takes_a_negative_row_on_the_sales_record(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    f = advance(db, r, 500_000)
    rid = f["payments"][0]["id"]
    db.t["direct_sales"] = [{"org_id": ORG, "receipt_id": rid, "import_source": sales.SOURCE, "amount": 5000.0, "region": "Lagos"}]
    folio.refund(db, ORG, USER, r["id"], 200_000, "cash", "unused advance")
    row = db.t["direct_sales"][-1]
    assert row["amount"] == -2000.0 and row["import_source"] == "hotel_refund" and row["region"] == "Lagos"
    folio.refund(db, ORG, USER, r["id"], 300_000, "cash", "the rest")
    assert sum(x["amount"] for x in db.t["direct_sales"]) == 0


def test_voiding_a_payment_removes_its_reversal_too(env):  # noqa: F811
    db = env[0]
    db.t["direct_sales"] = [{"org_id": ORG, "receipt_id": "rc1", "import_source": sales.SOURCE, "amount": 5000.0},
                            {"org_id": ORG, "receipt_id": "rc1", "import_source": "hotel_refund", "amount": -1000.0}]
    REAL_SYNC(db, ORG, {"id": "rc1", "voided_at": "2026-12-10T10:00:00+01:00"})
    assert db.t["direct_sales"] == []


def test_no_sales_row_means_no_reversal(env):  # noqa: F811
    db = env[0]
    r = stay(env)
    advance(db, r, 500_000)
    folio.refund(db, ORG, USER, r["id"], 200_000, "cash", "unused advance")
    assert not db.t.get("direct_sales")


class _Q:
    def __init__(self, rows):
        self.rows = rows

    def select(self, *a):
        return self

    def eq(self, c, v):
        return _Q([r for r in self.rows if r.get(c) == v])

    def in_(self, c, vs):
        return _Q([r for r in self.rows if r.get(c) in vs])

    def gte(self, c, v):
        return _Q([r for r in self.rows if str(r.get(c)) >= v])

    def lt(self, c, v):
        return _Q([r for r in self.rows if str(r.get(c)) < v])

    def execute(self):
        return type("R", (), {"data": self.rows})


class _D:
    def __init__(self, **t):
        self.t = t

    def table(self, name):
        return _Q(self.t.get(name, []))


def test_day_close_subtracts_hotel_refunds_but_not_voided_or_other_regions():
    def ref(**kw):
        return {"org_id": ORG, "kind": "refund", "reservation_id": "r1", "amount_kobo": 100_000, "method": "cash",
                "created_at": "2026-12-10T10:00:00+01:00", "voided_at": None, **kw}
    db = _D(folio_entries=[ref(), ref(voided_at="x"), ref(reservation_id="r2")],
            receipts=[{"org_id": ORG, "reservation_id": "r1", "region": "Lagos"}, {"org_id": ORG, "reservation_id": "r2", "region": "Abuja"}])
    start, end = dc._bounds(date(2026, 12, 10))
    assert [x["amount"] for x in dc._hotel_refunds(db, ORG, start, end)] == [Decimal(1000), Decimal(1000)]
    assert [x["amount"] for x in dc._hotel_refunds(db, ORG, start, end, "Lagos")] == [Decimal(1000)]
