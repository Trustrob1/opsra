"""GUEST-BAL-1: Accounts > Reports > Guest balances (the same figures as the desk's Top-ups tab, laid out like the other report sheets)."""
from types import SimpleNamespace

import pytest

from app.services import hospitality_online_service as online
from app.services import invoice_service as inv
from app.services import report_export_service as export
from app.services import report_sheet_service as sheets
from tests.unit.test_hosp_2a import ORG, USER, d  # noqa: F401
from tests.unit.test_online_group_1 import grp, gbody, og  # noqa: F401
from tests.unit.test_hosp_2a import env, fixed_today, DB  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts, guest  # noqa: F401
from tests.unit.test_online_topup_1 import stay, topups  # noqa: F401
from tests.unit.test_topup_panel_1 import _ask, pan

MANAGER = {"org_id": ORG, "user_id": USER, "template": "owner", "roles": []}


@pytest.fixture
def sheet_env(monkeypatch):
    today = pan._today()
    monkeypatch.setattr(sheets, "period", lambda db, org, a, b: SimpleNamespace(first=a or today, last=b or today, today=lambda: today))
    monkeypatch.setattr(sheets, "_business", lambda db, org: "Test Hotel")
    monkeypatch.setattr(sheets, "need_reports", lambda ctx: None)
    return today


def _by_id(sheet, ident):
    return next(s for s in sheet["sections"] if s["id"] == ident)


def test_sheet_has_the_four_cards_and_sections_and_the_not_income_note(stay, sheet_env):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 5000000)
    online.confirm_transfer(db, ORG, USER, topups(db)[0]["id"])
    s = sheets.guest_balances(db, MANAGER, sheet_env, sheet_env, "")
    assert [c["label"] for c in s["cards"]] == ["Received", "Used on services", "Held for guests now", "To return"]
    assert s["cards"][0]["value"] == {"k": 5000000} and s["cards"][0]["sub"] == "1 top-up"
    assert [x["id"] for x in s["sections"]] == ["by-day", "paid-into", "held", "returned"]
    assert "not hotel income" in s["note"] and s["title"].startswith("Guest balances")
    day = _by_id(s, "by-day")
    assert day["total"] == {"k": 5000000} and day["total_mid"] == {"k": 0} and len(day["rows"]) == 1
    assert s["options"]["properties"][0]["id"] == str(prop["id"])


def test_held_section_lists_guests_in_the_house_and_unspent_return_is_marked_owed(stay, sheet_env):
    db, prop, r, tok, *_ = stay
    _ask(db, tok, 50000000)
    online.confirm_transfer(db, ORG, USER, topups(db)[0]["id"])
    next(x for x in db.t["reservations"] if x["id"] == r["id"])["status"] = "checked_in"
    s = sheets.guest_balances(db, MANAGER, sheet_env, sheet_env, "")
    held = _by_id(s, "held")
    assert len(held["rows"]) == 1 and held["rows"][0]["mid"] == {"k": 50000000}
    assert held["total"] == s["cards"][2]["value"] and s["cards"][2]["sub"] == "1 guest in the hotel"
    assert s["cards"][1]["value"]["k"] + held["total"]["k"] == 50000000       # used + still held = added
    assert _by_id(s, "returned")["rows"][1]["label"] == "Still to return to guests"


def test_an_empty_period_still_gives_a_sheet_and_exports_carry_the_note(stay, sheet_env):
    db, prop, *_ = stay
    s = sheets.guest_balances(db, MANAGER, sheet_env, sheet_env, "")
    assert s["cards"][0]["value"] == {"k": 0} and _by_id(s, "by-day")["rows"] == []
    assert "not hotel income" in export.to_html(s)


def test_only_a_manager_can_open_it(stay):
    db, *_ = stay
    with pytest.raises(inv.InvoiceError):
        sheets.guest_balances(db, {"org_id": ORG, "user_id": USER, "template": "front_desk", "roles": []}, None, None, "")


def test_the_route_and_export_kind_exist():
    from app.routers import accounts_reports as ar
    paths = {r.path for r in ar.router.routes}
    assert "/accounts/reports/guest-balances" in paths
    kinds = ar.get_export.__annotations__["kind"]
    assert "guest-balances" in str(kinds)
