"""LAUNDRY-4: discounts, the report, bank details and automatic WhatsApp updates."""
from datetime import timedelta
from unittest.mock import patch

import pytest

from app.services import laundry_admin_service as board
from app.services import laundry_discount_service as discounts
from app.services import laundry_message_service as messages
from app.services import laundry_order_service as orders
from app.services import laundry_report_service as reports
from app.services import laundry_service as svc
from tests.unit.test_laundry_2 import ORG, body, db, sid  # noqa: F401  (db is a fixture)

PAY = {"bank_name": "GTBank", "bank_account_name": "Opsra Laundry", "bank_account_number": "0123 456 789",
       "messages": ["received", "picked_up", "ready"]}


def offers(db, **over):
    data = {"promos": [{"code": "welcome10", "kind": "percent", "value": 10}], "first_order_on": False,
            "first_order_percent": 0, "bulk_on": False, "bulk_min": 0, "bulk_percent": 0}
    return discounts.save(db, ORG, {**data, **over})


def order_of(db, out):
    return db.table("laundry_orders").select("*").eq("public_token", out["token"]).execute().data[0]


def test_promo_comes_off_items_only(db):
    offers(db)
    out = orders.place(db, "opsra-laundry", body(db, promo_code=" Welcome10 "))
    o = order_of(db, out)
    assert o["items_total"] == 3300 and o["discount"] == 330 and o["speed_fee"] == 1650
    assert o["total"] == 4620 and o["discount_code"] == "WELCOME10"
    assert discounts.get(db, ORG)["promos"][0]["used"] == 1


def test_bad_or_ended_promo_is_refused(db):
    offers(db, promos=[{"code": "OLD", "kind": "amount", "value": 100, "ends_on": "2020-01-01"}])
    for code in ("OLD", "NOPE"):
        with pytest.raises(svc.LaundryError) as e:
            orders.place(db, "opsra-laundry", body(db, promo_code=code))
        assert e.value.field == "promo_code"


def test_only_the_best_one_applies_and_first_order_is_once(db):
    offers(db, first_order_on=True, first_order_percent=20)
    a = order_of(db, orders.place(db, "opsra-laundry", body(db, promo_code="WELCOME10")))
    assert a["discount"] == 660 and a["discount_label"].startswith("First order") and a["discount_code"] is None
    b = order_of(db, orders.place(db, "opsra-laundry", body(db, client_key="secondorderkey0001")))
    assert b["discount"] == 0


def test_bulk_follows_the_count(db):
    offers(db, promos=[], bulk_on=True, bulk_min=3000, bulk_percent=5)
    o = order_of(db, orders.place(db, "opsra-laundry", body(db)))
    assert o["discount"] == 165
    line = db.table("laundry_order_lines").select("*").eq("order_id", o["id"]).execute().data[0]
    board.save_items(db, ORG, o["id"], [{"id": line["id"], "qty": 2}], [])       # now under the bulk amount
    after = board._get(db, ORG, o["id"])
    assert after["discount"] == 0 and after["total"] == 2200 + 1100


def test_staff_discount_needs_a_reason_and_can_be_removed(db):
    offers(db)
    o = order_of(db, orders.place(db, "opsra-laundry", body(db, promo_code="WELCOME10")))
    with pytest.raises(svc.LaundryError):
        discounts.set_staff(db, ORG, o["id"], "amount", 500, "", None)
    discounts.set_staff(db, ORG, o["id"], "amount", "500", "Late pickup", None)
    after = board._get(db, ORG, o["id"])
    assert after["staff_discount"] == 500 and after["total"] == 4120
    discounts.set_staff(db, ORG, o["id"], "amount", 99999, "Complaint", None)    # never below the fees
    assert board._get(db, ORG, o["id"])["total"] == 1650
    discounts.set_staff(db, ORG, o["id"], None, None, None, None)
    assert board._get(db, ORG, o["id"])["total"] == 4620
    board.set_payment(db, ORG, o["id"], True, "Cash")
    with pytest.raises(svc.LaundryError):
        discounts.set_staff(db, ORG, o["id"], "amount", 100, "Too late", None)


def test_report_counts_money_orders_and_what_is_owed(db):
    offers(db)
    a = order_of(db, orders.place(db, "opsra-laundry", body(db, promo_code="WELCOME10")))
    b = order_of(db, orders.place(db, "opsra-laundry", body(db, client_key="secondorderkey0001")))
    db.table("laundry_orders").update({"created_at": reports.datetime.now(reports.timezone.utc).isoformat()}).eq("org_id", ORG).execute()
    board.set_payment(db, ORG, a["id"], True, "Transfer")
    board.set_status(db, ORG, b["id"], "picked_up", None)
    r = reports.report(db, ORG, "month")
    assert r["received"] == 4620 and r["orders"] == 2 and r["discounts"] == 330
    assert r["unpaid"] == 4950 and r["unpaid_orders"] == 1
    assert r["methods"] == [{"name": "Transfer", "amount": 4620}] and r["items"][0] == {"name": "Trouser", "qty": 6}
    with pytest.raises(svc.LaundryError):
        reports.report(db, ORG, "custom", "2026-02-01", "2026-01-01")


def test_bank_details_show_only_while_money_is_owed(db):
    with pytest.raises(svc.LaundryError):
        messages.save(db, ORG, {**PAY, "bank_account_number": "123"})
    messages.save(db, ORG, PAY)
    o = order_of(db, orders.place(db, "opsra-laundry", body(db)))
    assert orders.track(db, o["public_token"])["bank"]["account_number"] == "0123456789"
    board.set_payment(db, ORG, o["id"], True, "Transfer")
    assert orders.track(db, o["public_token"])["bank"] is None


def test_whatsapp_goes_only_when_approved_and_only_once(db):
    messages.save(db, ORG, PAY)
    o = order_of(db, orders.place(db, "opsra-laundry", body(db)))
    creds = ("app.services.whatsapp_service._get_org_wa_credentials", ("phone", "token", "waba"))
    with patch(creds[0], return_value=creds[1]), patch("app.services.whatsapp_service._call_meta_send") as send:
        assert messages.send(db, ORG, o["id"], "received") is False             # no approved template yet
        db.table("whatsapp_templates").insert({"org_id": ORG, "name": "laundry_order_received", "meta_status": "approved"}).execute()
        assert messages.send(db, ORG, o["id"], "received") is True
        assert messages.send(db, ORG, o["id"], "received") is False             # already sent
        assert messages.send(db, ORG, o["id"], "out") is False                  # switched off
        assert send.call_count == 1
        payload = send.call_args.args[1]
        assert payload["to"] == "2348012345678"
        assert [p["text"] for p in payload["template"]["components"][0]["parameters"]][:2] == ["Ada", "L-0001"]


def test_templates_are_sent_to_meta_once(db):
    messages.save(db, ORG, PAY)
    with patch("app.services.whatsapp_service._get_org_wa_credentials", return_value=("p", "t", "w")), \
         patch("app.services.whatsapp_service._submit_template_to_meta", return_value="m1") as meta, \
         patch("app.services.whatsapp_service.write_audit_log"):
        out = messages.submit(db, ORG, None)
        messages.submit(db, ORG, None)
    assert meta.call_count == 3 and out["failed"] == []
    assert [m["state"] for m in out["messages"]] == ["waiting", "waiting", "waiting", "not_sent", "not_sent"]
