"""ONLINE-GROUP-1: a guest books several rooms online and pays once, or each guest pays their own room."""
from datetime import datetime, timedelta, timezone

import pytest

from app.services import folio_service as folio
from app.services import hospitality_online_group_service as og
from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today, d, DB  # noqa: F401
from tests.unit.test_hosp_3 import fake_receipts, guest  # noqa: F401  (fake_receipts is autouse)


@pytest.fixture
def grp(env, monkeypatch):
    db, prop, std, suite, units = env
    monkeypatch.setattr(online, "_secret", lambda db_, org: "")
    monkeypatch.setattr(plan_gate, "allowed", lambda db_, org, key: True)
    monkeypatch.setattr(online, "public_base", lambda: "https://app.test")
    told, mails = [], []
    monkeypatch.setattr(online, "_tell_manager", lambda db_, org, text, ref=None, *a, **k: told.append(text))
    monkeypatch.setattr(online, "_email", lambda to, biz, subj, lines: mails.append((to, subj, " ".join(lines))) or True)

    def no_paystack(*a, **k):
        raise AssertionError("Paystack must not be called for a bank transfer")
    monkeypatch.setattr(online, "_paystack_paid", no_paystack)
    monkeypatch.setattr(online, "_paystack_refund", no_paystack)
    monkeypatch.setattr(online, "_init_paystack", no_paystack)
    acct = folio.create_account(db, ORG, USER, prop["id"], {"kind": "bank", "label": "GTB 6789", "bank_name": "GTBank", "account_name": "Palm Hotel Ltd",
                                                            "account_number": "0123456789"})
    hosp.update_settings(db, ORG, prop["id"], {"deposit_required": True, "deposit_type": "percent", "deposit_value": 50})
    online.update_online(db, ORG, prop["id"], {"slug": "palm-hotel", "enabled": True, "bank_transfer": True, "bank_account_id": acct["id"],
                                               "multi_room": True, "max_rooms": 5, "each_guest_pays": True})
    return db, prop, std, suite, told, mails


def gbody(std, suite, **kw):
    return {"check_in": d(1), "check_out": d(3), "rooms": [{"room_type": str(std["id"]), "adults": 1, "guest_name": "Tunde Bello"},
                                                             {"room_type": str(std["id"]), "adults": 2},
                                                             {"room_type": str(suite["id"]), "adults": 2, "guest_email": "ada@example.com"}],
            "who_pays": "booker", "name": "Ngozi Eze", "phone": "08030000001", "email": "ngozi@example.com", "method": "bank_transfer", **kw}


def pay_of(db, **match):
    return [p for p in db.t["hotel_online_payments"] if all(p.get(k) == v for k, v in match.items())]


# ------------------------------------------------------------------ settings
def test_the_settings_say_whether_several_rooms_are_allowed(env):
    db, prop, *_ = env
    got = online.get_online(db, ORG, prop["id"])
    assert got["multi_room"] is False and got["max_rooms"] == 5 and got["group_hold_hours"] == 48 and got["guest_remove_room"] is True
    got = online.update_online(db, ORG, prop["id"], {"multi_room": True, "max_rooms": 8, "each_guest_pays": True, "group_hold_hours": 72, "guest_remove_room": False})
    assert (got["multi_room"], got["max_rooms"], got["each_guest_pays"], got["group_hold_hours"], got["guest_remove_room"]) == (True, 8, True, 72, False)
    with pytest.raises(hosp.HospError):
        online.update_online(db, ORG, prop["id"], {"max_rooms": 1})


def test_a_hotel_with_several_rooms_off_refuses_a_group(grp):
    db, prop, std, suite, *_ = grp
    online.update_online(db, ORG, prop["id"], {"multi_room": False})
    with pytest.raises(hosp.HospError) as e:
        og.hold_group(db, "palm-hotel", gbody(std, suite))
    assert e.value.code == "NOT_AVAILABLE"
    assert online.public_property(db, "palm-hotel")["group"]["enabled"] is False


def test_too_many_rooms_or_not_enough_free_are_refused(grp):
    db, prop, std, suite, *_ = grp
    online.update_online(db, ORG, prop["id"], {"max_rooms": 2})
    with pytest.raises(hosp.HospError) as e:
        og.hold_group(db, "palm-hotel", gbody(std, suite))
    assert e.value.code == "TOO_MANY_ROOMS" and "2 rooms" in e.value.message
    online.update_online(db, ORG, prop["id"], {"max_rooms": 5})
    four = gbody(std, suite)
    four["rooms"] = [{"room_type": str(std["id"]), "adults": 1}] * 4                  # only 3 Standard rooms exist
    with pytest.raises(hosp.HospError) as e:
        og.hold_group(db, "palm-hotel", four)
    assert e.value.code == "SOLD_OUT"
    assert not db.t.get("booking_groups")                                             # nothing half-made is left behind


# ------------------------------------------------------------------ the booker pays once
def test_one_transfer_covers_every_room_and_confirms_them_together(grp):
    db, prop, std, suite, told, mails = grp
    h = og.hold_group(db, "palm-hotel", gbody(std, suite))
    assert h["group"] and h["who_pays"] == "booker" and len(h["rooms"]) == 3
    assert h["amount_kobo"] == 1_000_000 * 2 + 3_000_000 and h["bank"]["reference"].startswith("BK-")
    rooms = db.t["reservations"]
    assert [r["status"] for r in rooms] == ["held"] * 3 and len({r["group_id"] for r in rooms}) == 1
    pays = db.t["hotel_online_payments"]
    assert len(pays) == 1 and pays[0]["group_id"] == rooms[0]["group_id"] and sum(pays[0]["split"].values()) == h["amount_kobo"]
    assert any("are held" in m[1] for m in mails)
    v = og.view(db, h["token"])
    assert v["who_pays"] == "booker" and v["live_rooms"] == 3 and v["payment"]["status"] == "pending" and v["payment"]["bank"]["reference"] == h["bank"]["reference"]
    assert [r["guest_name"] for r in v["rooms"]] == ["Tunde Bello", "Ngozi Eze", "Ngozi Eze"]      # a blank name is the booker
    og.claim_paid(db, h["token"], None, None)
    assert db.t["hotel_online_payments"][0]["guest_paid_at"]
    online.confirm_transfer(db, ORG, USER, pays[0]["id"])
    assert [r["status"] for r in db.t["reservations"]] == ["confirmed"] * 3
    v = og.view(db, h["token"])
    assert v["paid_kobo"] == h["amount_kobo"] and v["payment"]["status"] == "paid"
    for r in db.t["reservations"]:                                                       # each room has its own share on its own bill
        assert folio._view(db, ORG, r)["net_paid_kobo"] == pays[0]["split"][str(r["id"])]


def test_an_unpaid_group_is_released_together_when_the_hold_runs_out(grp):
    db, prop, std, suite, *_ = grp
    og.hold_group(db, "palm-hotel", gbody(std, suite))
    db.t["hotel_online_payments"][0]["hold_expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    out = online.sweep(db)
    assert out["expired"] == 1
    assert [r["status"] for r in db.t["reservations"]] == ["cancelled"] * 3


def test_a_group_counts_as_one_open_transfer_hold(grp):
    db, prop, std, suite, *_ = grp
    og.hold_group(db, "palm-hotel", gbody(std, suite))
    online.hold(db, "palm-hotel", guest(suite, method="bank_transfer", ci=5, co=6))              # second hold: allowed (the limit is two)
    with pytest.raises(hosp.HospError) as e:
        online.hold(db, "palm-hotel", guest(suite, method="bank_transfer", ci=8, co=9))
    assert e.value.code == "TOO_MANY_HOLDS"


def test_the_booker_cancels_everything_before_anyone_paid(grp):
    db, prop, std, suite, *_ = grp
    h = og.hold_group(db, "palm-hotel", gbody(std, suite))
    out = og.cancel_group(db, h["token"])
    assert out["cancelled"] and [r["status"] for r in db.t["reservations"]] == ["cancelled"] * 3
    assert db.t["hotel_online_payments"][0]["status"] == "cancelled"


def test_dropping_one_paid_room_refunds_only_that_room(grp):
    db, prop, std, suite, told, _ = grp
    h = og.hold_group(db, "palm-hotel", gbody(std, suite))
    online.confirm_transfer(db, ORG, USER, db.t["hotel_online_payments"][0]["id"])
    out = og.remove_room(db, h["token"], 3)                                                 # the suite
    assert out["cancelled"] and out["refund_kobo"] == 3_000_000 and out["refund"] == "refund_due"
    assert [r["status"] for r in db.t["reservations"]] == ["confirmed", "confirmed", "cancelled"]
    assert any("3,000,000" in t or "30,000" in t for t in told)
    v = og.view(db, h["token"])
    assert v["live_rooms"] == 2 and v["paid_kobo"] == 2_000_000


def test_the_hotel_can_switch_off_dropping_a_single_room(grp):
    db, prop, std, suite, *_ = grp
    h = og.hold_group(db, "palm-hotel", gbody(std, suite))
    online.confirm_transfer(db, ORG, USER, db.t["hotel_online_payments"][0]["id"])
    online.update_online(db, ORG, prop["id"], {"guest_remove_room": False})
    with pytest.raises(hosp.HospError):
        og.remove_room(db, h["token"], 1)
    assert og.view(db, h["token"])["rooms"][0]["can_remove"] is False
    assert og.cancel_group(db, h["token"])["cancelled"]                                     # the whole booking can still be cancelled


# ------------------------------------------------------------------ each guest pays
def test_each_guest_pays_their_own_room_and_only_unpaid_rooms_are_released(grp):
    db, prop, std, suite, told, mails = grp
    h = og.hold_group(db, "palm-hotel", gbody(std, suite, who_pays="guests"))
    assert h["who_pays"] == "guests" and len(db.t["hotel_online_payments"]) == 3 and all(not p.get("group_id") for p in db.t["hotel_online_payments"])
    assert len({r["link"] for r in h["rooms"]}) == 3
    assert any(m[0] == "ada@example.com" for m in mails)                                    # a guest with their own email gets their own link
    first = db.t["hotel_online_payments"][0]
    token = h["rooms"][0]["link"].rsplit("/", 1)[1]
    assert online.view(db, token)["payment"]["bank"]["reference"] == first["reference"]       # the room's own link shows its own payment
    online.claim_paid(db, token, None, None)
    online.confirm_transfer(db, ORG, USER, first["id"])
    assert [r["status"] for r in db.t["reservations"]] == ["confirmed", "held", "held"]
    v = og.view(db, h["token"])
    assert v["rooms"][0]["status"] == "confirmed" and v["rooms"][1]["payment"]["status"] == "pending"
    for p in db.t["hotel_online_payments"]:
        p["hold_expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat() if p["status"] == "pending" else p["hold_expires_at"]
    online.sweep(db)
    assert [r["status"] for r in db.t["reservations"]] == ["confirmed", "cancelled", "cancelled"]


def test_each_guest_pays_is_refused_when_the_hotel_has_not_allowed_it(grp):
    db, prop, std, suite, *_ = grp
    online.update_online(db, ORG, prop["id"], {"each_guest_pays": False})
    with pytest.raises(hosp.HospError):
        og.hold_group(db, "palm-hotel", gbody(std, suite, who_pays="guests"))


def test_a_room_page_says_it_belongs_to_a_group(grp):
    db, prop, std, suite, *_ = grp
    h = og.hold_group(db, "palm-hotel", gbody(std, suite))
    page = online.view(db, h["rooms"][0]["link"].rsplit("/", 1)[1])
    assert page["group"]["rooms"] == 3 and page["group"]["booker"] == "Ngozi Eze"
