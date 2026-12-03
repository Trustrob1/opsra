"""HOSP-8a: the room board / in-house list and its dashboard links."""
from datetime import timedelta

import pytest

from app.services import hospitality_board_service as board
from app.services import hospitality_dashboard_service as dash
from app.services import hospitality_recon_service as recon
from tests.unit.test_hosp_2a import ORG, USER, client, env, fixed_today, _payload, book, d  # noqa: F401
from tests.unit.test_hosp_6a import fake_stock  # noqa: F401
from tests.unit.test_hosp_6b import checked_in  # noqa: F401


def iso(n):
    return (recon.today() + timedelta(days=n)).isoformat()


def row(db, made):
    return next(x for x in db.t["reservations"] if x["id"] == made["id"])


@pytest.fixture
def hotel(env):
    """Chidi in 101 (checked in, 2 more nights, a booking after him), Grace arriving into 102, Tola leaving 103, S1 empty and clean."""
    db, prop, std, suite, units = env
    nums = sorted(units)
    chidi = checked_in(db, prop, std, units, "Chidi Eze")
    chidi.update(check_in=iso(-1), check_out=iso(2), nights=3, total_kobo=3_000_000, adults=2, children=1, guest_phone="0803 555 0142", notes="Needs a cot")
    g = row(db, book(db, prop, std, d(10), d(11), name="Grace Obi"))
    g.update(unit_id=units[nums[1]]["id"], check_in=iso(0), check_out=iso(1), status="confirmed")
    t = row(db, book(db, prop, std, d(12), d(13), name="Tola Bright"))
    t.update(unit_id=units[nums[2]]["id"], check_in=iso(-1), check_out=iso(0), status="checked_in", total_kobo=1_000_000)
    f = row(db, book(db, prop, std, d(20), d(21), name="Femi Ade"))
    f.update(unit_id=chidi["unit_id"], check_in=iso(3), check_out=iso(5), nights=2, status="confirmed")
    return db, prop, units, nums


def test_every_room_shows_who_is_in_it_and_what_is_next(hotel):
    db, prop, units, nums = hotel
    out = board.board(db, ORG, prop["id"])
    by = {r["number"]: r for r in out["rooms"]}
    assert len(out["rooms"]) == len(units) and [r["number"] for r in out["rooms"]][:3] == nums[:3]
    a = by[nums[0]]
    assert a["status"] == "occupied" and a["guest"]["name"] == "Chidi Eze" and a["guest"]["night_no"] == 2
    assert (a["guest"]["adults"], a["guest"]["children"], a["guest"]["phone"], a["guest"]["notes"]) == (2, 1, "0803 555 0142", "Needs a cot")
    assert a["guest"]["balance_kobo"] == 3_000_000 and a["next"]["name"] == "Femi Ade"
    assert by[nums[1]]["status"] == "arriving" and by[nums[1]]["guest"]["name"] == "Grace Obi"
    assert by[nums[2]]["status"] == "leaving" and by[nums[2]]["guest"]["leaving_today"] is True
    s1 = by["S1"]
    assert s1["status"] == "vacant" and s1["guest"] is None and s1["next"] is None
    assert out["counts"]["occupied"] == 1 and out["counts"]["leaving"] == 1 and out["counts"]["arriving"] == 1 and out["counts"]["all"] == len(units)


def test_housekeeping_state_shows_on_empty_rooms(hotel):
    db, prop, units, nums = hotel
    next(u for u in db.t["units"] if u["number"] == "S1")["hk_status"] = "dirty"
    assert {r["number"]: r["status"] for r in board.board(db, ORG, prop["id"])["rooms"]}["S1"] == "dirty"


def test_owing_counts_only_guests_in_house(hotel):
    db, prop, *_ = hotel
    o = board.board(db, ORG, prop["id"])["owing"]
    assert o == {"count": 2, "total_kobo": 4_000_000}                                      # Chidi and Tola; Grace has not arrived


def test_dashboard_gets_room_tiles_leaving_and_the_owing_line(hotel):
    db, prop, units, nums = hotel
    out = dash.dashboard(db, ORG, prop["id"])
    assert len(out["room_tiles"]) == len(units) and out["room_tiles"][0]["status"] == "occupied"
    assert [(x["room"], x["guest_name"], x["owes"]) for x in out["leaving"]] == [(nums[2], "Tola Bright", True)]
    assert out["owing"]["count"] == 2 and out["owing"]["total_kobo"] == 4_000_000
    line = next(n for n in out["needs_decision"] if n["kind"] == "owing")
    assert "2 guests" in line["text"] and "40,000" in line["text"]
    plain = dash.dashboard(db, ORG, prop["id"], with_money=False)
    assert plain["owing"]["total_kobo"] is None and plain["leaving"][0]["balance_kobo"] is None
    assert "40,000" not in next(n for n in plain["needs_decision"] if n["kind"] == "owing")["text"]


def test_board_route(client, hotel):
    db, prop, *_ = client.env
    r = client.get(f"/api/v1/hospitality/properties/{prop['id']}/board")
    assert r.status_code == 200 and len(r.json()["data"]["rooms"]) >= 4
    assert client.get(f"/api/v1/hospitality/properties/{prop['id']}/board", params={"day": "nope"}).status_code == 422
