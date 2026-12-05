"""HOSP-8b: room photos on the board and a 14-day occupancy forecast on the Overview."""
from app.services import hospitality_board_service as board
from app.services import hospitality_dashboard_service as dash
from tests.unit.test_hosp_2a import ORG, env, fixed_today, book, d, TODAY  # noqa: F401


def test_each_room_shows_its_types_first_photo_else_the_hotels_own(env):
    db, prop, std, suite, units = env
    rows = db.t.setdefault("hotel_media", [])
    rows += [{"org_id": ORG, "property_id": prop["id"], "unit_type_id": std["id"], "kind": "photo", "url": "https://x/std2.jpg", "position": 2},
             {"org_id": ORG, "property_id": prop["id"], "unit_type_id": std["id"], "kind": "photo", "url": "https://x/std1.jpg", "position": 1},
             {"org_id": ORG, "property_id": prop["id"], "unit_type_id": None, "kind": "photo", "url": "https://x/hotel.jpg", "position": 1}]
    got = {r["number"]: r["photo"] for r in board.board(db, ORG, prop["id"])["rooms"]}
    assert got["101"] == "https://x/std1.jpg" and got["S1"] == "https://x/hotel.jpg"


def test_the_board_works_with_no_photos_at_all(env):
    db, prop, *_ = env
    assert all(r["photo"] is None for r in board.board(db, ORG, prop["id"])["rooms"])


def test_the_forecast_counts_rooms_taken_each_night_and_frees_the_checkout_day(env):
    db, prop, std, suite, units = env
    book(db, prop, std, d(1), d(3))
    book(db, prop, suite, d(2), d(4))
    out = dash.dashboard(db, ORG, prop["id"], TODAY)["forecast"]
    assert len(out) == 14 and out[0]["occupied"] == 0
    assert [x["occupied"] for x in out[:5]] == [0, 1, 2, 1, 0]
    assert out[2]["pct"] == round(100 * 2 / 4)
