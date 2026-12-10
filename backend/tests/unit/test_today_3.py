"""TODAY-3: the Today screen shows money for every booking, read in batches, however many there are."""
from app.services import folio_service as folio
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import ORG, USER, TODAY, book, env, fixed_today, d  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts, stay  # noqa: F401


def _many(db, count):
    """Copies of one real booking, each in its own room, so the board has plenty of rows."""
    first = db.t["reservations"][0]
    unit = next(u for u in db.t["units"] if u["id"] == first["unit_id"])
    for i in range(count - 1):
        db.t["units"].append({**unit, "id": f"unit-{i}", "number": f"X{i}", "floor": "2nd floor"})
        db.t["reservations"].append({**first, "id": f"res-{i}", "unit_id": f"unit-{i}"})


def test_batched_bills_match_the_single_bill(env):
    db = env[0]
    r = stay(env)
    folio.add_entry(db, ORG, USER, r["id"], "extra", "Water", 50_000)
    folio.record_payment(db, ORG, USER, r["id"], 300_000, "cash")
    row = db.t["reservations"][0]
    one, many = folio.get_folio(db, ORG, r["id"]), folio.views(db, ORG, [row])[str(row["id"])]
    assert {k: v for k, v in one.items() if k not in ("entries", "payments")} == {k: v for k, v in many.items() if k not in ("entries", "payments")}
    assert [e["id"] for e in one["entries"]] == [e["id"] for e in many["entries"]]


def test_today_has_a_balance_for_every_booking_past_one_hundred(env):
    db = env[0]
    book(db, env[1], env[2], d(0), d(2))
    _many(db, 130)
    board = rs.today_board(db, ORG, env[1]["id"])
    assert len(board["arrivals"]) == 130
    assert all(x["balance_kobo"] == 2_000_000 for x in board["arrivals"])
    assert "2nd floor" in {x["floor"] for x in board["arrivals"]}


def test_a_full_page_falls_back_to_one_booking_at_a_time(env, monkeypatch):
    db = env[0]
    r = stay(env)
    folio.record_payment(db, ORG, USER, r["id"], 100_000, "cash")
    _many(db, 3)
    monkeypatch.setattr(folio, "PAGE_CAP", 1)
    out = folio.views(db, ORG, db.t["reservations"])
    assert out[str(r["id"])]["net_paid_kobo"] == 100_000
    assert out["res-0"]["net_paid_kobo"] == 0


def test_group_name_comes_with_the_arrival(env):
    db = env[0]
    book(db, env[1], env[2], d(0), d(2))
    db.t["reservations"][0]["group_id"] = "g1"
    db.t["booking_groups"] = [{"id": "g1", "org_id": ORG, "name": "Delta Oil"}]
    assert rs.today_board(db, ORG, env[1]["id"])["arrivals"][0]["group_name"] == "Delta Oil"
