"""ASK-HOTEL-1: Ask Opsra answers hotel owners and managers from the hotel's records."""
import asyncio
import json
from types import SimpleNamespace as NS

import pytest

from app.services import ask_hotel_service as ask
from app.services import branch_access
from app.services import hospitality_recon_service as recon
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, TODAY, USER, book, d, env  # noqa: F401  (fixtures are reused)

OWNER = {"org_id": ORG, "id": USER, "roles": {"template": "owner", "permissions": {}}}
DESK = {"org_id": ORG, "id": "desk", "roles": {"template": "staff", "permissions": {"front_desk": True}}}


@pytest.fixture
def hotel(env, monkeypatch):
    db, one, std, suite, units = env
    db.t["organisations"] = [{"id": ORG, "vertical": "hospitality"}]
    db.t["users"] = [{"id": USER, "org_id": ORG, "full_name": "Ada Owner"}]
    two = hosp.create_property(db, ORG, {"name": "Palm Hotel 2"})
    monkeypatch.setattr(recon, "today", lambda: TODAY)
    monkeypatch.setattr(rs, "today_for", lambda p: TODAY)
    monkeypatch.setattr(branch_access, "allowed", lambda db_, u: frozenset({str(two["id"])}) if u.get("id") == "limited" else None)
    stay = book(db, one, std, d(0), d(2), name="Bola Ade")
    db.t["receipts"] = [{"id": "r1", "org_id": ORG, "amount": 5000, "method": "cash", "reservation_id": stay["id"], "paid_at": f"{d(0)}T10:00:00+00:00", "recorded_by": USER}]
    db.t["expenses"] = [{"id": "e1", "org_id": ORG, "amount": 1500, "spent_on": d(0), "description": "Diesel", "category_name": "Power", "status": "paid"}]
    return db, one, two


def ask_for(db, name, org=OWNER, **args):
    return json.loads(ask.run(db, org, name, args))


@pytest.mark.parametrize("name", list(ask.LOOKUPS))
def test_every_lookup_reads_without_errors(hotel, name):
    db, *_ = hotel
    out = ask_for(db, name)
    assert "error" not in out
    assert "could not be read" not in json.dumps(out), out


def test_takings_money_received_and_spending(hotel):
    db, *_ = hotel
    assert ask_for(db, "takings")["money_received_by_payment_method"]["by_method"] == {"cash": "₦5,000"}
    assert ask_for(db, "spending_and_profit")["expenses"]["total"] == "₦1,500"
    assert ask_for(db, "staff")["payments_taken_by"]["Ada Owner"]["amount"] == "₦5,000"


def test_an_unpaid_guest_is_listed(hotel):
    db, *_ = hotel
    db.t["reservations"][0]["status"] = "checked_in"
    owed = ask_for(db, "money_owed")["guest_bills_unpaid"]
    assert owed["items"][0]["guest"] == "Bola Ade" and owed["total_owed"] != "₦0"


def test_a_branch_can_be_named_and_limits_are_kept(hotel):
    db, one, two = hotel
    assert ask_for(db, "rooms_now", branch="palm hotel 2")["branches_covered"] == ["Palm Hotel 2"]
    limited = {**OWNER, "id": "limited", "roles": {"template": "ops_manager", "permissions": {}}}
    out = ask_for(db, "takings", org=limited, branch="Palm Hotel")
    assert out["branches_covered"] == ["Palm Hotel 2"] and out["money_received_by_payment_method"]["by_method"] == {}
    assert "expenses" not in ask_for(db, "spending_and_profit", org=limited)


def test_only_a_hotel_manager_is_served(hotel):
    db, *_ = hotel
    assert ask.applies(db, OWNER) and not ask.applies(db, DESK)
    assert ask_for(db, "takings", org=DESK) == {"error": "not available"}
    db.t["organisations"][0]["vertical"] = "general"
    assert not ask.applies(db, OWNER)


def test_sales_stock_requests_faults_and_cancellations_are_reported(hotel):
    db, one, two = hotel
    pid = str(one["id"])
    at = f"{d(0)}T12:00:00+00:00"
    db.t["pos_orders"] = [{"id": "o1", "org_id": ORG, "property_id": pid, "number": "1", "status": "paid", "settled_at": at, "opened_at": at, "opened_by": USER, "total_kobo": 200000, "section_name": "Lounge"}]
    db.t["pos_order_lines"] = [{"id": "l1", "org_id": ORG, "order_id": "o1", "name": "Malt", "outlet": "bar", "price_kobo": 100000, "quantity": 2, "status": "served"},
                               {"id": "l2", "org_id": ORG, "order_id": "o1", "name": "Coke", "outlet": "bar", "price_kobo": 50000, "quantity": 1, "status": "void", "voided_at": at, "voided_by": USER, "void_reason": "wrong item"}]
    db.t["menu_items"] = [{"id": "m1", "org_id": ORG, "property_id": pid, "name": "Malt", "is_active": True}, {"id": "m2", "org_id": ORG, "property_id": pid, "name": "Fanta", "is_active": True}]
    db.t["hotel_guest_requests"] = [{"id": "g1", "org_id": ORG, "property_id": pid, "title": "Laundry", "status": "new", "total_kobo": 300000, "created_at": at}]
    db.t["hk_issues"] = [{"id": "h1", "org_id": ORG, "property_id": pid, "title": "AC not cooling", "status": "open", "created_at": at}]
    got = ask_for(db, "sales", branch="Palm Hotel")
    assert got["best_sellers"][0] == {"item": "Malt", "type": got["best_sellers"][0]["type"], "sold": 2, "amount": "₦2,000"}
    assert got["on_the_menu_but_not_sold"]["items"] == ["Fanta"]
    void = ask_for(db, "cancellations_and_voids")["cancelled_order_items"]["items"]
    assert void == [{"item": "Coke", "quantity": 1, "value": "₦500", "order": "1", "reason": "wrong item", "by": "Ada Owner"}]
    db.t["folio_entries"] = [{"id": "f1", "org_id": ORG, "reservation_id": db.t["reservations"][0]["id"], "kind": "discount", "description": "Loyal guest", "amount_kobo": 100000, "created_at": at, "created_by": USER}]
    assert ask_for(db, "cancellations_and_voids")["discounts_and_free_nights"]["total"] == "₦1,000"
    ops = ask_for(db, "operations")
    assert ops["guest_and_laundry_requests"]["not_finished"]["count"] == 1 and ops["room_faults"]["items"][0]["problem"] == "AC not cooling"


def test_the_model_calls_a_lookup_and_then_answers(hotel):
    db, *_ = hotel
    seen = []
    use = NS(type="tool_use", id="t1", name="takings", input={}, model_dump=lambda: {"type": "tool_use", "id": "t1", "name": "takings", "input": {}})

    class Messages:
        async def create(self, **kw):
            seen.append(kw)
            content = [use] if len(seen) == 1 else [NS(type="text", text="You received ₦5,000.")]
            return NS(content=content, usage=NS(input_tokens=1, output_tokens=2))
    used = []
    out = asyncio.run(ask.answer(db, OWNER, NS(beta=NS(tools=NS(messages=Messages()))), "m", 100, "sys", [{"role": "user", "content": "takings?"}], lambda i, o: used.append((i, o))))
    assert out == "You received ₦5,000." and len(used) == 2
    result = seen[1]["messages"][-1]["content"][0]
    assert result["tool_use_id"] == "t1" and "₦5,000" in result["content"]


from tests.unit.test_add_item_1 import campari, hotel as stocked_hotel  # noqa: E402,F401


def test_stock_answers_from_real_items(stocked_hotel, monkeypatch):
    db, one, two, _ = stocked_hotel
    db.t["organisations"] = [{"id": ORG, "vertical": "hospitality"}]
    campari(db, one, two)
    out = json.loads(ask.run(db, OWNER, "stock", {}))
    assert "could not be read" not in json.dumps(out), out
    first = out["branches"][0]["levels"]["all_items"][0]
    assert first["item"] == "Big Campari" and first["main_store"] and first["where_sold_or_used"]
