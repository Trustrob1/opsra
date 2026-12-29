"""SHIFT-COUNT-1: the outgoing rep counts blind, sends, and the next rep accepts. Stock is never changed."""
from app.services import inventory_service as stock
from app.services import shift_count_service as sc
from tests.unit.test_rep_move_1 import (BOSS, DESK1, DESK2, MAIN, ORG, P1, P2, FAITH,  # noqa: F401
                                        biz, boss, cook, faith, have, refused, sam, tolu, who)

NEXT = "b0000000-0000-4000-8000-000000000009"
nia = who(NEXT, front_desk=True)


def _prep(db):
    db.rows("users").append({**nia, "full_name": "Nia", "is_active": True})
    db.rows("user_properties").append({"org_id": ORG, "user_id": NEXT, "property_id": "p1"})


def _count_all(db, d, numbers):
    out = {}
    for ln in d["lines"]:
        out[ln["label"]] = sc.save_line(db, faith, d["id"], ln["id"], numbers[ln["label"]])
    return out


def test_system_figure_is_hidden_until_the_rep_types_and_a_change_is_kept(biz):
    db, _ = biz
    d = sc.start(db, faith, "p1", DESK1, False)
    assert [(x["label"], x["counted"], x["system"], x["difference"]) for x in d["lines"]] == [("Malt", None, None, None), ("Trophy", None, None, None)]
    trophy = d["lines"][1]
    got = sc.save_line(db, faith, d["id"], trophy["id"], 10)
    assert (got["system"], got["difference"], got["changed_from"]) == (11, -1, None)
    got = sc.save_line(db, faith, d["id"], trophy["id"], 11)
    assert (got["difference"], got["changed_from"]) == (0, 10)
    assert sc.start(db, faith, "p1", DESK1, False)["id"] == d["id"]                 # carries on where they stopped


def test_send_needs_every_item_then_the_next_rep_accepts_and_stock_is_unchanged(biz):
    db, told = biz
    _prep(db)
    d = sc.start(db, faith, "p1", DESK1, False)
    sc.save_line(db, faith, d["id"], d["lines"][0]["id"], 4)
    assert "1 still to count" in refused(sc.send, db, faith, d["id"])
    sc.save_line(db, faith, d["id"], d["lines"][1]["id"], 9, "two sold, not rung up")
    before = have(db, P1, DESK1)
    sc.send(db, faith, d["id"])
    assert have(db, P1, DESK1) == before
    assert any("short" in t[0].lower() and t[2].get("with_manager") for t in told)
    refused(sc.save_line, db, faith, d["id"], d["lines"][1]["id"], 11)              # locked once sent
    assert "next person" in refused(sc.accept, db, faith, d["id"])
    assert sc.overview(db, nia, "p1", False)["counts"][0]["to_accept"] is True
    sc.accept(db, nia, d["id"], "agreed")
    got = sc.detail(db, boss, "p1", d["id"], True)
    assert (got["status"], got["counted_by_name"], got["accepted_by_name"], got["short"]) == ("accepted", "Faith", "Nia", 1)


def test_only_your_own_place_and_the_owner_sees_every_branch(biz):
    db, _ = biz
    assert "your own stock place" in refused(sc.start, db, faith, "p1", DESK2, False)
    assert "your own stock place" in refused(sc.start, db, faith, "p1", MAIN, False)
    d = sc.start(db, faith, "p1", DESK1, False)
    assert sc.overview(db, tolu, "p2", False)["counts"] == []
    refused(sc.detail, db, tolu, "p2", d["id"], False)
    assert [c["place_name"] for c in sc.overview(db, boss, "p2", True)["counts"]] == ["Front desk - Homes"]
    refused(sc.save_line, db, tolu, d["id"], d["lines"][0]["id"], 1)
