"""LAUNDRY-9: the every-Nth booking-page order reward."""
from app.services import laundry_discount_service as discounts
from app.services import laundry_order_service as orders
from app.services import laundry_service as svc
from tests.unit.test_laundry_2 import ORG, body, db, sid  # noqa: F401 - db is a fixture

PHONE = "08012345678"


def switch_on(db, every=3, cap=3000):
    svc.set_live(db, ORG, True)
    db.table("laundry_settings").update({"reward_on": True, "reward_every": every, "reward_percent": 15,
                                         "reward_cap": cap}).eq("org_id", ORG).execute()
    return db.rows("laundry_settings")[0]["slug"]


def place(db, slug, n, qty=10):
    orders.place(db, slug, body(db, [{"service_id": sid(db, "Trouser"), "qty": qty}], client_key=f"key-{n:016d}"))
    return max(db.rows("laundry_orders"), key=lambda o: o["number"])


def finish(db, order):
    db.table("laundry_orders").update({"status": "delivered", "payment_status": "paid"}).eq("id", order["id"]).execute()


def test_third_order_is_rewarded_once_then_counting_restarts(db):
    slug = switch_on(db)
    for n in (1, 2):
        o = place(db, slug, n)
        assert o["discount"] == 0
        finish(db, o)
    third = place(db, slug, 3)
    assert third["discount"] == 1500 and third["discount_label"].startswith("Reward")
    assert place(db, slug, 4)["discount"] == 0          # the open order holds the reward
    finish(db, third)
    assert place(db, slug, 5)["discount"] == 0          # needs two more plain orders


def test_cap_and_unfinished_or_staff_orders_do_not_count(db):
    slug = switch_on(db, cap=500)
    first, second = place(db, slug, 1), place(db, slug, 2)
    assert place(db, slug, 3)["discount"] == 0          # nothing delivered yet
    finish(db, first)
    finish(db, second)
    assert place(db, slug, 4)["discount"] == 500


def test_phone_orders_get_no_reward_and_off_means_none(db):
    slug = switch_on(db, every=2)
    finish(db, place(db, slug, 1))
    settings = db.rows("laundry_settings")[0]
    phone = db.rows("laundry_orders")[0]["customer_phone"]
    assert discounts.rules_for(db, ORG, settings, phone, None) == []
    assert discounts.rules_for(db, ORG, {**settings, "reward_on": False}, phone, None, online=True) == []
    assert discounts.reward_state(db, ORG, settings, phone)["more"] == 0
