"""OPSRA-AI-1: today's figures and the staff book check."""
import pytest

from app.services import opsra_ai_service as ai
from tests.unit.test_ask_hotel_1 import DESK, OWNER, hotel  # noqa: F401  (fixtures are reused)
from tests.unit.test_hosp_2a import ORG, USER, d, env  # noqa: F401


def test_today_reads_every_figure(hotel):
    db, *_ = hotel
    out = ai.today_summary(db, OWNER)
    assert out["money"]["cash"] == 500_000 and out["money"]["total"] == 500_000 and out["money"]["yesterday"] == 0
    for key in ("sales", "rooms", "unpaid", "stock"):
        assert out[key] is not None, key


def test_staff_payments_and_a_saved_check(hotel):
    db, *_ = hotel
    got = ai.staff_sales(db, OWNER)
    person = got["staff"][0]
    assert person["name"] == "Ada Owner" and person["recorded"]["cash"] == 500_000 and person["payments"][0]["id"] == "r1"
    saved = ai.save_check(db, OWNER, {"staff_id": USER, "book": {"cash": "4,000", "transfer": ""}, "ticked": ["r1", "nope"]})
    assert saved["difference_kobo"] == -100_000
    row = db.t["staff_book_checks"][0]
    assert row["ticked"] == ["r1"] and row["book"]["transfer"] is None and row["org_id"] == ORG


@pytest.mark.parametrize("book", [{}, {"cash": "abc"}, {"cash": "-1"}, {"cash": "NaN"}])
def test_bad_book_figures_are_refused(hotel, book):
    db, *_ = hotel
    with pytest.raises(ai.CheckError):
        ai.save_check(db, OWNER, {"staff_id": USER, "book": book})


def test_another_branch_and_a_future_day_are_refused(hotel):
    db, one, two = hotel
    limited = {**OWNER, "id": "limited", "roles": {"template": "ops_manager", "permissions": {}}}
    with pytest.raises(ai.CheckError):
        ai.today_summary(db, limited, str(one["id"]))
    assert ai.staff_sales(db, limited)["staff"] == []
    with pytest.raises(ai.CheckError):
        ai.staff_sales(db, OWNER, d(1))
