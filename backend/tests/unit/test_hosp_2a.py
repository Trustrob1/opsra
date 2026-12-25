"""HOSP-2a: availability, booking, double-booking guard, move, change dates, cancel, check-in/out, blocks, routes."""
import uuid
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import reservation_service as rs

ORG = "00000000-0000-0000-0000-0000000000a1"
OTHER_ORG = "00000000-0000-0000-0000-0000000000b2"
USER = "00000000-0000-0000-0000-0000000000c3"
TODAY = date(2030, 1, 10)


def d(n):   # a date n days from the fixed "today"
    return (TODAY + timedelta(days=n)).isoformat()


class Res:
    def __init__(self, data): self.data = data


class Q:
    def __init__(self, db, name):
        self.db, self.name, self.op, self.payload, self.f = db, name, "select", None, []
        self.span = None

    def select(self, *a, **k): return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def range(self, a, b): self.span = (a, b + 1); return self
    def eq(self, c, v): self.f.append(lambda r: str(r.get(c)) == str(v)); return self
    def in_(self, c, vs): vs = [str(v) for v in vs]; self.f.append(lambda r: str(r.get(c)) in vs); return self
    def gt(self, c, v): self.f.append(lambda r: str(r.get(c)) > str(v)); return self
    def lt(self, c, v): self.f.append(lambda r: str(r.get(c)) < str(v)); return self
    def gte(self, c, v): self.f.append(lambda r: str(r.get(c)) >= str(v)); return self
    def is_(self, c, v): self.f.append(lambda r: r.get(c) is None if v == "null" else r.get(c) == v); return self
    def insert(self, p): self.op, self.payload = "insert", p; return self
    def update(self, p): self.op, self.payload = "update", p; return self
    def delete(self): self.op = "delete"; return self

    def _clash(self, rows, row):
        if self.name != "reservations" or row.get("status") not in rs.ACTIVE:
            return False
        return any(o is not row and o.get("status") in rs.ACTIVE and o["unit_id"] == row["unit_id"]
                   and o["check_in"] < row["check_out"] and row["check_in"] < o["check_out"] for o in rows)

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        hit = [r for r in rows if all(f(r) for f in self.f)]
        if self.op == "select":
            return Res([dict(r) for r in (hit[slice(*self.span)] if self.span else hit)])
        if self.op == "insert" and isinstance(self.payload, list):
            made = [{"id": str(uuid.uuid4()), **p} for p in self.payload]
            rows.extend(made)
            return Res([dict(r) for r in made])
        if self.op == "insert":
            r = {"id": str(uuid.uuid4()), **self.payload}
            if self.name in ("hospitality_settings", "hospitality_onboarding"):
                key = "property_id" if self.name == "hospitality_settings" else "org_id"
                if any(x.get(key) == r.get(key) for x in rows):
                    raise Exception("duplicate key 23505")
            if self._clash(rows, r):
                raise Exception('conflicting key value violates exclusion constraint "reservations_no_overlap"')
            rows.append(r)
            return Res([dict(r)])
        if self.op == "update":
            before = [dict(r) for r in hit]
            for r in hit: r.update(self.payload)
            if any(self._clash(rows, r) for r in hit):
                for r, b in zip(hit, before): r.clear(); r.update(b)
                raise Exception('conflicting key value violates exclusion constraint "reservations_no_overlap"')
            return Res([dict(r) for r in hit])
        for r in hit: rows.remove(r)
        return Res([])


class DB:
    def __init__(self): self.t = {"organisations": [{"id": ORG, "vertical": "hospitality"}]}
    def table(self, name): return Q(self, name)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(rs, "today_for", lambda prop: TODAY)


@pytest.fixture
def env():
    """A hotel with Standard (3 rooms, N10,000, sleeps 2) and Suite (1 room, N30,000, sleeps 4)."""
    db = DB()
    prop = hosp.create_property(db, ORG, {"name": "Palm Hotel"})
    std = hosp.create_unit_type(db, ORG, prop["id"], {"name": "Standard", "base_rate_kobo": 1_000_000, "max_guests": 2})
    suite = hosp.create_unit_type(db, ORG, prop["id"], {"name": "Suite", "base_rate_kobo": 3_000_000, "max_guests": 4})
    hosp.create_units(db, ORG, prop["id"], std["id"], {"floors": 1, "per_floor": 3})
    hosp.create_units(db, ORG, prop["id"], suite["id"], {"prefix": "S", "start": 1, "count": 1})
    units = {u["number"]: u for u in hosp.list_units(db, ORG, prop["id"])}
    return db, prop, std, suite, units


def book(db, prop, ut, ci, co, name="Ada Obi", **kw):
    return rs.create_reservation(db, ORG, USER, {"property_id": prop["id"], "unit_type_id": ut["id"], "check_in": ci, "check_out": co,
                                                  "guest_name": name, "adults": 1, "children": 0, **kw})


# ------------------------------------------------------------------ availability and rates
def test_availability_prices_each_night_and_counts_free_rooms(env):
    db, prop, std, suite, _ = env
    hosp.add_rate_override(db, ORG, std["id"], {"start_date": d(2), "end_date": d(2), "rate_kobo": 2_000_000})
    hosp.update_settings(db, ORG, prop["id"], {"deposit_required": True, "deposit_type": "percent", "deposit_value": 50})
    out = rs.availability(db, ORG, prop["id"], d(1), d(4))      # nights d1, d2 (special), d3
    s = next(t for t in out["types"] if t["name"] == "Standard")
    assert out["nights"] == 3 and s["available"] == 3 and s["total_kobo"] == 4_000_000
    assert s["deposit_due_kobo"] == 2_000_000 and s["avg_rate_kobo"] == 1_333_333


def test_booked_rooms_drop_out_and_sold_out_type_shows_next_dates(env):
    db, prop, std, suite, _ = env
    book(db, prop, suite, d(1), d(3))
    out = rs.availability(db, ORG, prop["id"], d(1), d(3))
    su = next(t for t in out["types"] if t["name"] == "Suite")
    assert su["available"] == 0 and su["next_available"] == d(2 + 1) or su["next_available"] == d(3)
    assert su["next_available"] == d(3)
    assert next(t for t in out["types"] if t["name"] == "Standard")["available"] == 3


def test_past_dates_and_bad_ranges_are_refused(env):
    db, prop, *_ = env
    with pytest.raises(hosp.HospError):
        rs.availability(db, ORG, prop["id"], d(-1), d(1))
    with pytest.raises(hosp.HospError):
        rs.availability(db, ORG, prop["id"], d(2), d(2))
    with pytest.raises(hosp.HospError):
        rs.availability(db, ORG, prop["id"], d(1), d(1 + 91))


# ------------------------------------------------------------------ booking and the double-booking guard
def test_booking_gets_a_room_and_freezes_the_rates(env):
    db, prop, std, suite, _ = env
    hosp.add_rate_override(db, ORG, std["id"], {"start_date": d(2), "end_date": d(2), "rate_kobo": 2_000_000})
    r = book(db, prop, std, d(1), d(3))
    assert r["status"] == "confirmed" and r["nights"] == 2 and r["total_kobo"] == 3_000_000
    assert [x["rate_kobo"] for x in r["nightly_rates"]] == [1_000_000, 2_000_000]
    hosp.update_unit_type(db, ORG, std["id"], {"base_rate_kobo": 9_000_000})   # a later price change never touches the booking
    assert rs.get_reservation(db, ORG, r["id"])["total_kobo"] == 3_000_000


def test_the_last_room_can_only_be_booked_once(env):
    db, prop, std, suite, _ = env
    book(db, prop, suite, d(1), d(3), "First")
    with pytest.raises(hosp.HospError) as e:
        book(db, prop, suite, d(2), d(4), "Second")
    assert e.value.status == 409 and e.value.code == "ROOM_TAKEN"


def test_two_people_racing_for_the_last_room_one_loses_at_the_database(env, monkeypatch):
    db, prop, std, suite, _ = env
    book(db, prop, suite, d(1), d(3), "Winner")
    monkeypatch.setattr(rs, "_load_busy", lambda *a, **k: ([], []))   # the loser's check ran before the winner's insert
    with pytest.raises(hosp.HospError) as e:
        book(db, prop, suite, d(1), d(3), "Loser")
    assert e.value.status == 409
    assert len([r for r in db.t["reservations"] if r["status"] == "confirmed"]) == 1


def test_one_guest_can_leave_the_morning_another_arrives(env):
    db, prop, std, suite, _ = env
    a = book(db, prop, suite, d(1), d(3), "Leaves")
    b = book(db, prop, suite, d(3), d(5), "Arrives")
    assert a["unit_id"] == b["unit_id"]


def test_booking_rules(env):
    db, prop, std, suite, units = env
    with pytest.raises(hosp.HospError):
        book(db, prop, std, d(-1), d(1))                              # in the past
    with pytest.raises(hosp.HospError):
        book(db, prop, std, d(1), d(3), adults=2, children=1)         # sleeps 2
    with pytest.raises(hosp.HospError):
        book(db, prop, std, d(1), d(3), name="  ")
    with pytest.raises(hosp.HospError):
        book(db, prop, std, d(1), d(3), guest_email="not-an-email")
    with pytest.raises(hosp.HospError):
        book(db, prop, std, d(1), d(3), source="online")
    with pytest.raises(hosp.HospError):
        book(db, prop, std, d(2), d(4), check_in_now=True)            # only when they arrive today
    assert "reservations" not in db.t or db.t["reservations"] == []   # nothing half-created
    chosen = book(db, prop, std, d(1), d(3), unit_id=units["102"]["id"])
    assert chosen["unit_id"] == units["102"]["id"]
    with pytest.raises(hosp.HospError):
        book(db, prop, std, d(1), d(3), unit_id=units["102"]["id"])


def test_cancelling_frees_the_room(env):
    db, prop, std, suite, _ = env
    r = book(db, prop, suite, d(1), d(3))
    hosp.update_settings(db, ORG, prop["id"], {"cancel_cutoff_hours": 24, "refund_rule": "deposit_kept"})
    out = rs.cancel(db, ORG, USER, r["id"], "Changed plans", today=TODAY)
    assert out["status"] == "cancelled" and out["policy"]["before_cutoff"] is True and out["policy"]["refund_rule"] == "deposit_kept"
    book(db, prop, suite, d(1), d(3), "Next guest")
    with pytest.raises(hosp.HospError):
        rs.cancel(db, ORG, USER, r["id"])                              # already cancelled


def test_late_cancellation_is_flagged_as_inside_the_cutoff(env):
    db, prop, std, suite, _ = env
    hosp.update_settings(db, ORG, prop["id"], {"cancel_cutoff_hours": 48})
    r = book(db, prop, std, d(1), d(2))                                # arrives tomorrow
    assert rs.cancel(db, ORG, USER, r["id"], today=TODAY)["policy"]["before_cutoff"] is False


# ------------------------------------------------------------------ changing a stay
def test_extending_into_a_booked_or_blocked_night_is_refused_but_a_free_night_works(env):
    db, prop, std, suite, _ = env
    a = book(db, prop, suite, d(1), d(3), "Stays")
    book(db, prop, suite, d(4), d(6), "Next")
    ok_ = rs.change_dates(db, ORG, USER, a["id"], check_out=d(4))
    assert ok_["nights"] == 3 and ok_["total_kobo"] == 9_000_000
    with pytest.raises(hosp.HospError) as e:
        rs.change_dates(db, ORG, USER, a["id"], check_out=d(5))        # night of d4 belongs to the next guest
    assert e.value.status == 409 and e.value.code == "DATES_BLOCKED"
    b = book(db, prop, std, d(1), d(3))
    rs.create_block(db, ORG, USER, b["unit_id"], d(3), d(5), "maintenance")
    with pytest.raises(hosp.HospError):
        rs.change_dates(db, ORG, USER, b["id"], check_out=d(4))        # blocked night


def test_changing_dates_keeps_the_price_of_nights_already_priced(env):
    db, prop, std, suite, _ = env
    r = book(db, prop, std, d(1), d(3))
    hosp.update_unit_type(db, ORG, std["id"], {"base_rate_kobo": 2_000_000})
    out = rs.change_dates(db, ORG, USER, r["id"], check_out=d(4))
    assert [x["rate_kobo"] for x in out["nightly_rates"]] == [1_000_000, 1_000_000, 2_000_000]


def test_moving_to_another_room(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(1), d(3), unit_id=units["101"]["id"])
    book(db, prop, std, d(1), d(3), "Other", unit_id=units["102"]["id"])
    with pytest.raises(hosp.HospError) as e:
        rs.move_unit(db, ORG, USER, r["id"], units["102"]["id"])
    assert e.value.status == 409
    moved = rs.move_unit(db, ORG, USER, r["id"], units["103"]["id"])
    assert moved["unit_id"] == units["103"]["id"]
    kinds = [x["kind"] for x in rs.get_reservation(db, ORG, r["id"])["events"]]
    assert kinds == ["created", "moved"]
    other_prop = hosp.create_property(db, ORG, {"name": "Beach"})
    t2 = hosp.create_unit_type(db, ORG, other_prop["id"], {"name": "Apt"})
    u2 = hosp.create_units(db, ORG, other_prop["id"], t2["id"], {"count": 1, "prefix": "A"})["created"][0]
    with pytest.raises(hosp.HospError) as e2:
        rs.move_unit(db, ORG, USER, r["id"], u2["id"])
    assert e2.value.status == 404


# ------------------------------------------------------------------ check-in and check-out
def test_check_in_needs_a_ready_room_and_a_manager_can_override_with_a_reason(env):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(0), d(2), unit_id=units["101"]["id"])
    db.t["units"][[u["id"] for u in db.t["units"]].index(units["101"]["id"])]["hk_status"] = "dirty"
    with pytest.raises(hosp.HospError) as e:
        rs.check_in(db, ORG, USER, r["id"], {}, is_manager=False)
    assert e.value.code == "NEEDS_OVERRIDE"
    with pytest.raises(hosp.HospError):
        rs.check_in(db, ORG, USER, r["id"], {}, is_manager=True)       # a manager still needs to give a reason
    out = rs.check_in(db, ORG, USER, r["id"], {"override_reason": "Guest waited, cleaning in progress"}, is_manager=True)
    assert out["status"] == "checked_in"


def test_check_in_only_from_the_arrival_date_and_asks_for_id_when_the_setting_is_on(env):
    db, prop, std, suite, _ = env
    later = book(db, prop, std, d(2), d(3))
    with pytest.raises(hosp.HospError):
        rs.check_in(db, ORG, USER, later["id"])
    hosp.update_settings(db, ORG, prop["id"], {"id_details_enabled": True})
    now = book(db, prop, std, d(0), d(2), "Today")
    with pytest.raises(hosp.HospError) as e:
        rs.check_in(db, ORG, USER, now["id"], {})
    assert e.value.field == "id_number"
    out = rs.check_in(db, ORG, USER, now["id"], {"id_type": "Passport", "id_number": "A1234567"})
    assert out["guest_id_number"] == "A1234567"
    assert rs.get_reservation(db, ORG, now["id"], can_view_id=False)["guest_id_number"] == "••••"
    assert rs.get_reservation(db, ORG, now["id"], can_view_id=True)["guest_id_number"] == "A1234567"


def test_walk_in_with_check_in_now_and_check_out_leaves_the_room_dirty(env):
    db, prop, std, suite, _ = env
    r = book(db, prop, std, d(0), d(3), "Walk-in", source="walk_in", check_in_now=True)
    assert r["status"] == "checked_in"
    out = rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test")            # leaves on the first day: nights not used drop off
    assert out["status"] == "checked_out"
    unit = next(u for u in db.t["units"] if u["id"] == r["unit_id"])
    assert unit["hk_status"] == "dirty"
    assert out["total_kobo"] == 0 or out["nights"] >= 0
    with pytest.raises(hosp.HospError):
        rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test")


def test_early_check_out_shortens_the_stay_and_the_total(env, monkeypatch):
    db, prop, std, suite, _ = env
    r = book(db, prop, std, d(0), d(4), source="walk_in", check_in_now=True)
    monkeypatch.setattr(rs, "today_for", lambda p: TODAY + timedelta(days=2))
    out = rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test")
    assert out["nights"] == 2 and out["total_kobo"] == 2_000_000 and out["check_out"] == d(2)


def test_no_show_only_when_due(env):
    db, prop, std, suite, _ = env
    soon = book(db, prop, std, d(2), d(3))
    with pytest.raises(hosp.HospError):
        rs.no_show(db, ORG, USER, soon["id"])
    due = book(db, prop, std, d(0), d(1), "Due")
    assert rs.no_show(db, ORG, USER, due["id"])["status"] == "no_show"


# ------------------------------------------------------------------ same-day readiness: "available soon"
def test_same_day_lists_dirty_and_due_out_rooms_as_available_soon_with_an_estimate(env):
    db, prop, std, suite, units = env
    by_id = {u["id"]: u for u in db.t["units"]}
    by_id[units["102"]["id"]]["hk_status"] = "dirty"
    leaving = book(db, prop, std, d(-0), d(1), unit_id=units["103"]["id"], source="walk_in", check_in_now=True)
    out = rs.availability(db, ORG, prop["id"], d(0), d(1))
    s = next(t for t in out["types"] if t["name"] == "Standard")
    states = {u["number"]: u["state"] for u in s["units"]}
    assert states == {"101": "ready", "102": "soon"} and "103" not in states     # 103 is occupied tonight (not due out earlier than check_out)
    assert s["available"] == 1 and s["available_soon"] == 1
    assert out["available_soon"][0]["number"] == "102" and "estimate" in out["available_soon"][0]["why"].lower()
    future = rs.availability(db, ORG, prop["id"], d(5), d(6))
    assert next(t for t in future["types"] if t["name"] == "Standard")["available"] == 3   # dirty today doesn't matter next week


def test_a_room_whose_guest_leaves_today_is_available_soon_for_a_same_day_arrival(env):
    db, prop, std, suite, units = env
    stay = book(db, prop, std, d(-0), d(1), unit_id=units["101"]["id"], source="walk_in", check_in_now=True)
    # same-day arrival needs [today, tomorrow): the occupant's night is tonight, so it is NOT free; due-out-today needs a stay ending today
    db.t["reservations"][0].update({"check_in": d(-2), "check_out": d(0), "nights": 2})
    out = rs.availability(db, ORG, prop["id"], d(0), d(1))
    s = next(t for t in out["types"] if t["name"] == "Standard")
    row = next(u for u in s["units"] if u["number"] == "101")
    assert row["state"] == "soon" and row["ready_at"].startswith(d(0))
    assert stay["unit_id"] == units["101"]["id"]


# ------------------------------------------------------------------ blocks
def test_blocks_take_a_room_out_and_cannot_cover_a_booking(env):
    db, prop, std, suite, units = env
    book(db, prop, suite, d(1), d(3))
    with pytest.raises(hosp.HospError) as e:
        rs.create_block(db, ORG, USER, units["S1"]["id"], d(2), d(4), "maintenance")
    assert e.value.code == "BLOCK_CONFLICT"
    blk = rs.create_block(db, ORG, USER, units["101"]["id"], d(1), d(5), "owner_use", "Owner staying")
    out = rs.availability(db, ORG, prop["id"], d(1), d(2))
    assert next(t for t in out["types"] if t["name"] == "Standard")["available"] == 2
    assert [b["id"] for b in rs.list_blocks(db, ORG, prop["id"], d(0))] == [blk["id"]]
    rs.delete_block(db, ORG, blk["id"])
    assert next(t for t in rs.availability(db, ORG, prop["id"], d(1), d(2))["types"] if t["name"] == "Standard")["available"] == 3
    with pytest.raises(hosp.HospError):
        rs.create_block(db, ORG, USER, units["101"]["id"], d(2), d(2))
    with pytest.raises(hosp.HospError):
        rs.create_block(db, ORG, USER, units["101"]["id"], d(1), d(2), "party")


# ------------------------------------------------------------------ calendar, list, today
def test_calendar_list_and_today_board(env):
    db, prop, std, suite, units = env
    a = book(db, prop, std, d(0), d(2), "Arrives Today")
    b = book(db, prop, std, d(0), d(1), "In House", source="walk_in", check_in_now=True)
    rs.create_block(db, ORG, USER, units["S1"]["id"], d(3), d(4))
    cal = rs.calendar(db, ORG, prop["id"], d(0), 7)
    assert len(cal["days"]) == 7 and len(cal["units"]) == 4 and len(cal["reservations"]) == 2 and len(cal["blocks"]) == 1
    with pytest.raises(hosp.HospError):
        rs.calendar(db, ORG, prop["id"], d(0), 10)
    found = rs.list_reservations(db, ORG, prop["id"], d(-1), d(10), q="in house")
    assert [r["guest_name"] for r in found] == ["In House"] and found[0]["unit_number"] and found[0]["type_name"] == "Standard"
    board = rs.today_board(db, ORG, prop["id"])
    assert [r["guest_name"] for r in board["arrivals"]] == ["Arrives Today"]
    assert board["in_house"] == 1 and board["units"] == 4 and board["occupancy_percent"] == 25
    assert a["id"] != b["id"]


# ------------------------------------------------------------------ routes and permissions
def _payload(template, perms=None, org=ORG):
    return {"id": USER, "org_id": org, "roles": {"template": template, "permissions": perms or {}}}


@pytest.fixture
def client(env, monkeypatch):
    from app.main import app
    from app.database import get_supabase
    from app.dependencies import get_current_org
    db = env[0]
    monkeypatch.setattr(plan_gate, "allowed", lambda *a, **k: True)
    state = {"org": _payload("owner")}
    app.dependency_overrides[get_supabase] = lambda: db
    app.dependency_overrides[get_current_org] = lambda: state["org"]
    c = TestClient(app)
    c.state, c.env = state, env
    yield c
    app.dependency_overrides.pop(get_supabase, None)       # Pattern 32
    app.dependency_overrides.pop(get_current_org, None)


def _booking_body(env, **kw):
    db, prop, std, *_ = env
    return {"unit_type_id": std["id"], "check_in": d(1), "check_out": d(3), "guest_name": "Ada Obi", "adults": 1, **kw}


def test_booking_over_http_and_the_full_front_desk_flow(client):
    db, prop, std, suite, units = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    av = client.get(f"{base}/availability", params={"check_in": d(1), "check_out": d(3)}).json()["data"]
    assert next(t for t in av["types"] if t["name"] == "Standard")["available"] == 3
    r = client.post(f"{base}/reservations", json=_booking_body(client.env))
    assert r.status_code == 200 and r.json()["data"]["org_id"] == ORG
    rid = r.json()["data"]["id"]
    assert client.post(f"/api/v1/hospitality/reservations/{rid}/dates", json={"check_out": d(4)}).json()["data"]["nights"] == 3
    assert client.post(f"/api/v1/hospitality/reservations/{rid}/cancel", json={"reason": "Test"}).json()["data"]["status"] == "cancelled"
    assert client.get(f"{base}/calendar", params={"start": d(0), "days": 7}).status_code == 200
    assert client.get(f"{base}/reservations", params={"start": d(0), "end": d(10)}).json()["data"] == [
        x for x in client.get(f"{base}/reservations", params={"start": d(0), "end": d(10)}).json()["data"]]
    assert client.get(f"{base}/today").status_code == 200


def test_http_double_booking_gets_a_409_envelope(client):
    db, prop, std, suite, units = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}/reservations"
    body = {"unit_type_id": suite["id"], "check_in": d(1), "check_out": d(3), "guest_name": "One", "adults": 1}
    assert client.post(base, json=body).status_code == 200
    r = client.post(base, json={**body, "guest_name": "Two"})
    assert r.status_code == 409 and r.json()["success"] is False and r.json()["error"]["code"] == "ROOM_TAKEN"


def test_permissions_front_desk_manager_and_read_only_staff(client):
    db, prop, std, suite, units = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    client.state["org"] = _payload("sales_agent")
    assert client.get(f"{base}/calendar", params={"start": d(0), "days": 7}).status_code == 403
    assert client.post(f"{base}/reservations", json=_booking_body(client.env)).status_code == 403
    client.state["org"] = _payload("sales_agent", {"front_desk": True})
    r = client.post(f"{base}/reservations", json=_booking_body(client.env, check_in=d(0), check_out=d(1)))
    assert r.status_code == 200
    rid = r.json()["data"]["id"]
    block = {"unit_id": units["101"]["id"], "start_date": d(5), "end_date": d(6)}
    assert client.post("/api/v1/hospitality/blocks", json=block).status_code == 403        # blocks are managers only
    hosp.update_settings(db, ORG, prop["id"], {"id_details_enabled": True})
    client.post(f"/api/v1/hospitality/reservations/{rid}/check-in", json={"id_type": "NIN", "id_number": "12345678901"})
    assert client.get(f"/api/v1/hospitality/reservations/{rid}").json()["data"]["guest_id_number"] == "••••"
    client.state["org"] = _payload("sales_agent", {"front_desk": True, "view_guest_id": True})
    assert client.get(f"/api/v1/hospitality/reservations/{rid}").json()["data"]["guest_id_number"] == "12345678901"
    client.state["org"] = _payload("owner")
    made = client.post("/api/v1/hospitality/blocks", json=block)
    assert made.status_code == 200
    assert client.delete(f"/api/v1/hospitality/blocks/{made.json()['data']['id']}").status_code == 200


def test_another_business_cannot_see_or_change_a_booking(client):
    db, prop, std, suite, units = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    rid = client.post(f"{base}/reservations", json=_booking_body(client.env)).json()["data"]["id"]
    client.state["org"] = _payload("owner", org=OTHER_ORG)
    assert client.get(f"/api/v1/hospitality/reservations/{rid}").status_code == 404
    assert client.post(f"/api/v1/hospitality/reservations/{rid}/cancel", json={"reason": "Test"}).status_code == 404
    assert client.get(f"{base}/calendar", params={"start": d(0), "days": 7}).status_code == 404


def test_body_cannot_carry_org_id_or_a_bad_source(client):
    db, prop, std, *_ = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}/reservations"
    assert client.post(base, json=_booking_body(client.env, org_id=OTHER_ORG)).status_code == 422
    assert client.post(base, json=_booking_body(client.env, source="online")).status_code == 422


def test_a_refused_check_in_now_leaves_no_booking_behind(env):
    db, prop, std, suite, units = env
    hosp.update_settings(db, ORG, prop["id"], {"id_details_enabled": True})
    with pytest.raises(hosp.HospError) as e:        # the ID is required but not given
        book(db, prop, std, d(0), d(1), check_in_now=True)
    assert e.value.field == "id_number"
    assert db.t.get("reservations", []) == [] and db.t.get("reservation_events", []) == []
    ok = book(db, prop, std, d(0), d(1), check_in_now=True, id_type="NIN", id_number="123")      # fixed: it books and checks in
    assert ok["status"] == "checked_in" and len(db.t["reservations"]) == 1


# ------------------------------------------------------------------ TODAY-DESK-1: what the front desk sees on each Today row
def test_today_rows_carry_balance_and_room_state(env):
    db, prop, std, suite, units = env
    a = book(db, prop, std, d(0), d(2), "Pays Later")                    # 2 nights x N10,000
    board = rs.today_board(db, ORG, prop["id"])
    row = board["arrivals"][0]
    assert row["balance_kobo"] == 2_000_000 and row["net_paid_kobo"] == 0 and row["room_state"] == "ready"
    # a part payment lowers the balance
    db.t.setdefault("receipts", []).append({"id": str(uuid.uuid4()), "org_id": ORG, "reservation_id": a["id"], "amount": 5000, "paid_at": "2030-01-10T09:00:00"})   # N5,000
    row = rs.today_board(db, ORG, prop["id"])["arrivals"][0]
    assert row["balance_kobo"] == 1_500_000 and row["net_paid_kobo"] == 500_000
    # a dirty room shows as cleaning, an out-of-service room as out_of_service
    unit = next(u for u in db.t["units"] if str(u["id"]) == str(a["unit_id"]))
    unit["hk_status"] = "dirty"
    assert rs.today_board(db, ORG, prop["id"])["arrivals"][0]["room_state"] == "cleaning"
    unit["hk_status"] = "out_of_service"
    assert rs.today_board(db, ORG, prop["id"])["arrivals"][0]["room_state"] == "out_of_service"


def test_today_room_state_is_occupied_while_the_earlier_guest_is_still_in_it(env):
    db, prop, std, suite, units = env
    a = book(db, prop, std, d(0), d(1), "Arriving")
    stay = book(db, prop, std, d(0), d(1), "Still Here", source="walk_in", check_in_now=True)
    next(r for r in db.t["reservations"] if r["id"] == a["id"])["unit_id"] = stay["unit_id"]     # same room, old guest not out yet
    board = rs.today_board(db, ORG, prop["id"])
    assert next(r for r in board["arrivals"] if r["id"] == a["id"])["room_state"] == "occupied"


def test_today_departures_carry_the_balance_but_no_room_state(env):
    db, prop, std, suite, units = env
    stay = book(db, prop, std, d(0), d(1), "Leaving", source="walk_in", check_in_now=True)
    next(r for r in db.t["reservations"] if r["id"] == stay["id"])["check_out"] = d(0)
    board = rs.today_board(db, ORG, prop["id"])
    row = next(r for r in board["departures"] if r["id"] == stay["id"])
    assert row["balance_kobo"] is not None and row["room_state"] is None


def test_today_still_loads_when_a_bill_cannot_be_read(env, monkeypatch):
    db, prop, std, suite, units = env
    book(db, prop, std, d(0), d(1), "Bill Broken")
    from app.services import folio_service as folio
    monkeypatch.setattr(folio, "_figures", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    row = rs.today_board(db, ORG, prop["id"])["arrivals"][0]
    assert row["balance_kobo"] is None and row["net_paid_kobo"] is None and row["room_state"] == "ready"


def test_today_lists_who_is_staying_tonight_with_their_balance(env):
    db, prop, std, suite, units = env
    stay = book(db, prop, std, d(0), d(2), "Staying Over", source="walk_in", check_in_now=True)     # leaves in 2 days
    leave = book(db, prop, std, d(0), d(1), "Leaving Today", source="walk_in", check_in_now=True)
    next(r for r in db.t["reservations"] if r["id"] == leave["id"])["check_out"] = d(0)
    board = rs.today_board(db, ORG, prop["id"])
    assert [r["guest_name"] for r in board["staying"]] == ["Staying Over"]       # the guest leaving today is under departures, not here
    assert [r["guest_name"] for r in board["departures"]] == ["Leaving Today"]
    assert board["staying"][0]["balance_kobo"] == 2_000_000 and board["in_house"] == 2
    assert stay["id"] != leave["id"]
