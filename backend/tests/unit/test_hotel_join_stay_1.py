"""JOIN-STAY-1: a guest in the room moves their other booked night into the stay they are in."""
import pytest

from app.services import booking_flow_service as bf
from app.services import folio_service as folio
from app.services import hospitality_service as hosp
from app.services import join_stay_service as joins
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import (  # noqa: F401
    ORG, USER, DB, TODAY, Q, book, client, d, env, fixed_today, _payload,
)
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401

PHONE = "08030000001"


def martin(env, pay=True, name="Martins"):
    """Checked in last night, leaving today; booked again for tomorrow night. The room is free tonight."""
    db, prop, std, suite, units = env
    a = book(db, prop, std, d(0), d(1), name=name, guest_phone=PHONE)
    b = book(db, prop, std, d(2), d(3), name=name, guest_phone=PHONE)
    # move the first stay one night back so it started yesterday and ends today
    row = next(r for r in db.t["reservations"] if r["id"] == a["id"])
    row.update({"check_in": d(-1), "check_out": d(0), "status": "checked_in",
                "nightly_rates": [{"date": d(-1), "rate_kobo": 1_000_000}]})
    other = next(r for r in db.t["reservations"] if r["id"] == b["id"])
    other.update({"check_in": d(1), "check_out": d(2), "unit_id": row["unit_id"],
                  "nightly_rates": [{"date": d(1), "rate_kobo": 1_000_000}]})
    if pay:
        folio.record_payment(db, ORG, USER, a["id"], 1_000_000, "cash")
        folio.record_payment(db, ORG, USER, b["id"], 1_000_000, "pos")
    return db, a["id"], b["id"]


def row(db, rid):
    return next(r for r in db.t["reservations"] if r["id"] == rid)


def money(db):
    return sorted((r["id"], r["amount"]) for r in db.t.get("receipts", []))


def test_the_offer_shows_one_stay_one_bill_and_writes_nothing(env):
    db, a, b = martin(env)
    before = [dict(r) for r in db.t["reservations"]]
    o = joins.offer(db, ORG, a)["offer"]
    assert o["booking_id"] == b and o["booked_from"] == d(1) and o["add_from"] == d(0) and o["add_to"] == d(1) and o["moves"]
    assert o["room_free"] and o["present"]["extra_kobo"] == 0 and o["rooms"] == [] and o["blocked"] is None
    assert o["paid_kobo"] == 1_000_000 and o["stay_paid_kobo"] == 1_000_000 and o["balance_kobo"] == 0
    assert db.t["reservations"] == before


def test_joining_makes_one_stay_with_both_payments_and_no_checkout(env):
    db, a, b = martin(env)
    had = money(db)
    out = joins.join(db, ORG, USER, a, b)
    stay = row(db, a)
    assert stay["status"] == "checked_in" and stay["check_out"] == d(1) and stay["nights"] == 2 and stay["total_kobo"] == 2_000_000
    assert [x["date"] for x in stay["nightly_rates"]] == [d(-1), d(0)] and out["unit_id"] == stay["unit_id"]
    assert money(db) == had and {r["reservation_id"] for r in db.t["receipts"]} == {a}
    f = folio.get_folio(db, ORG, a)
    assert f["charges_kobo"] == 2_000_000 and f["net_paid_kobo"] == 2_000_000 and f["balance_kobo"] == 0
    old = folio.get_folio(db, ORG, b)
    assert row(db, b)["status"] == "cancelled" and row(db, b)["cancel_reason"] == joins.JOINED
    assert old["paid_kobo"] == 0 and old["held_kobo"] == 0 and old["charges_kobo"] == 0      # nothing to give back on the closed one
    assert joins.offer(db, ORG, a)["offer"] is None
    units = [u for u in db.t["units"] if u["id"] == stay["unit_id"]]
    assert units[0].get("hk_status") != "dirty"


def test_a_second_press_does_nothing(env):
    db, a, b = martin(env)
    joins.join(db, ORG, USER, a, b)
    with pytest.raises(hosp.HospError):
        joins.join(db, ORG, USER, a, b)
    assert row(db, a)["nights"] == 2 and row(db, a)["total_kobo"] == 2_000_000


def test_undo_puts_both_bookings_and_their_money_back(env):
    db, a, b = martin(env)
    was_a, was_b, had = dict(row(db, a)), dict(row(db, b)), {r["id"]: r["reservation_id"] for r in db.t["receipts"]}
    joins.join(db, ORG, USER, a, b)
    assert joins.offer(db, ORG, a)["undo"]["booked_from"] == d(1)
    joins.undo(db, ORG, USER, a)
    for now, was in ((row(db, a), was_a), (row(db, b), was_b)):
        for k in ("status", "check_in", "check_out", "nights", "total_kobo", "nightly_rates", "unit_id", "cancel_reason"):
            assert now.get(k) == was.get(k), k
    assert {r["id"]: r["reservation_id"] for r in db.t["receipts"]} == had
    assert joins.offer(db, ORG, a)["undo"] is None
    with pytest.raises(hosp.HospError):
        joins.undo(db, ORG, USER, a)


def test_no_undo_once_the_stay_has_changed(env):
    db, a, b = martin(env)
    joins.join(db, ORG, USER, a, b)
    rs.change_dates(db, ORG, USER, a, d(-1), d(3))
    assert joins.offer(db, ORG, a)["undo"] is None
    with pytest.raises(hosp.HospError):
        joins.undo(db, ORG, USER, a)


def test_a_different_price_needs_a_manager_who_picks_new_or_old(env):
    db, a, b = martin(env)
    hosp.add_rate_override(db, ORG, env[2]["id"], {"start_date": d(0), "end_date": d(0), "rate_kobo": 1_500_000})
    assert joins.offer(db, ORG, a)["offer"]["present"]["extra_kobo"] == 500_000
    for kw in ({}, {"price": "new"}):
        with pytest.raises(hosp.HospError) as e:
            joins.join(db, ORG, USER, a, b, **kw)
        assert e.value.code == "NEEDS_APPROVAL"
    with pytest.raises(hosp.HospError):
        joins.join(db, ORG, USER, a, b, is_manager=True)
    assert row(db, b)["status"] != "cancelled" and row(db, a)["nights"] == 1
    joins.join(db, ORG, USER, a, b, price="new", is_manager=True)
    f = folio.get_folio(db, ORG, a)
    assert f["charges_kobo"] == 2_500_000 and f["balance_kobo"] == 500_000


def test_a_manager_can_keep_the_price_already_paid(env):
    db, a, b = martin(env)
    hosp.add_rate_override(db, ORG, env[2]["id"], {"start_date": d(0), "end_date": d(0), "rate_kobo": 1_500_000})
    joins.join(db, ORG, USER, a, b, price="old", is_manager=True)
    assert row(db, a)["total_kobo"] == 2_000_000 and folio.get_folio(db, ORG, a)["balance_kobo"] == 0


def test_asking_a_manager_tells_them_and_changes_nothing(env, monkeypatch):
    db, a, b = martin(env)
    sent = []
    monkeypatch.setattr(bf, "_notify_managers", lambda *args: sent.append(args))
    assert joins.ask(db, ORG, USER, a) == {"asked": True}
    assert len(sent) == 1 and row(db, b)["status"] != "cancelled" and row(db, a)["nights"] == 1


def test_room_taken_tonight_offers_other_rooms_and_moves_the_guest(env):
    db, a, b = martin(env)
    taken = row(db, a)["unit_id"]
    other = book(db, env[1], env[2], d(0), d(1), name="Someone Else")
    row(db, other["id"])["unit_id"] = taken
    o = joins.offer(db, ORG, a)["offer"]
    assert not o["room_free"] and o["present"] is None and o["rooms"] and all(r["unit_id"] != taken for r in o["rooms"])
    with pytest.raises(hosp.HospError) as e:
        joins.join(db, ORG, USER, a, b)
    assert e.value.code == "DATES_BLOCKED"
    target = o["rooms"][0]["unit_id"]
    if o["rooms"][0]["extra_kobo"] == 0:
        joins.join(db, ORG, USER, a, b, unit_id=target)
        assert row(db, a)["unit_id"] == target
        assert next(u for u in db.t["units"] if u["id"] == taken)["hk_status"] == "dirty"


@pytest.mark.parametrize("table,extra", [
    ("hotel_cautions", {"status": "held"}), ("hotel_refund_requests", {"status": "open"}), ("comp_requests", {"status": "pending"}),
    ("discount_requests", {"status": "pending"}), ("hotel_online_payments", {"status": "pending"}),
    ("folio_entries", {"is_comp": True, "voided_at": None, "kind": "discount", "amount_kobo": 1}),
])
def test_anything_waiting_on_the_other_booking_stops_the_join(env, table, extra):
    db, a, b = martin(env, pay=False)
    db.t.setdefault(table, []).append({"id": "x1", "org_id": ORG, "reservation_id": b, **extra})
    assert joins.offer(db, ORG, a)["offer"]["blocked"]
    with pytest.raises(hosp.HospError):
        joins.join(db, ORG, USER, a, b)
    assert row(db, b)["status"] != "cancelled"


def test_bill_lines_and_orders_go_with_the_night(env):
    db, a, b = martin(env, pay=False)
    folio.add_entry(db, ORG, USER, b, "extra", "Laundry", 150_000)
    db.t.setdefault("pos_orders", []).append({"id": "o1", "org_id": ORG, "reservation_id": b})
    joins.join(db, ORG, USER, a, b)
    assert db.t["pos_orders"][0]["reservation_id"] == a
    assert folio.get_folio(db, ORG, a)["extras_kobo"] == 150_000
    joins.undo(db, ORG, USER, a)
    assert db.t["pos_orders"][0]["reservation_id"] == b and folio.get_folio(db, ORG, b)["extras_kobo"] == 150_000


@pytest.mark.parametrize("change", [{"guest_phone": "08099999999"}, {"group_id": "g1"}, {"kind": "hours"}, {"open_ended": True},
                                    {"long_stay": True}, {"status": "cancelled"}])
def test_only_the_same_guests_ordinary_booking_is_offered(env, change):
    db, a, b = martin(env, pay=False)
    row(db, b).update(change)
    assert joins.offer(db, ORG, a)["offer"] is None


def test_only_a_guest_who_is_in_the_room(env):
    db, a, b = martin(env, pay=False)
    row(db, a)["status"] = "confirmed"
    assert joins.offer(db, ORG, a)["offer"] is None


def test_a_failure_half_way_leaves_both_bookings_as_they_were(env, monkeypatch):
    db, a, b = martin(env)
    had = {r["id"]: r["reservation_id"] for r in db.t["receipts"]}
    real = joins._move

    def boom(dbx, org, table, f, t, moved):
        real(dbx, org, table, f, t, moved)
        if table == "folio_entries":
            raise Exception("network")
    monkeypatch.setattr(joins, "_move", boom)
    with pytest.raises(hosp.HospError):
        joins.join(db, ORG, USER, a, b)
    assert row(db, a)["nights"] == 1 and row(db, a)["total_kobo"] == 1_000_000 and row(db, b)["status"] != "cancelled"
    assert {r["id"]: r["reservation_id"] for r in db.t["receipts"]} == had


def test_routes_and_permissions(client):
    db, a, b = martin(client.env)
    url = f"/api/v1/hospitality/reservations/{a}/next-night"
    client.state["org"] = _payload("sales_agent")
    assert client.get(url).status_code == 403
    client.state["org"] = _payload("sales_agent", {"front_desk": True})
    assert client.get(url).json()["data"]["offer"]["booking_id"] == b
    assert client.post(url, json={"booking_id": b, "extra": 1}).status_code == 422
    hosp.add_rate_override(db, ORG, client.env[2]["id"], {"start_date": d(0), "end_date": d(0), "rate_kobo": 1_500_000})
    r = client.post(url, json={"booking_id": b, "price": "new"})          # the desk can't approve a price
    assert r.status_code == 403 and row(db, b)["status"] != "cancelled"
    client.state["org"] = _payload("owner")
    assert client.post(url, json={"booking_id": b, "price": "old"}).status_code == 200
    client.state["org"] = _payload("sales_agent", {"front_desk": True})
    assert client.post(f"{url}/undo").status_code == 403
    client.state["org"] = _payload("owner")
    assert client.post(f"{url}/undo").status_code == 200 and row(db, a)["nights"] == 1
