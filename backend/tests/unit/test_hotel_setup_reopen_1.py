"""SETUP-REOPEN-1: the set-up form after approval - only what the owner changes is written, and rooms in use stay."""
import pytest

from app.services import hotel_setup_live_service as live
from app.services import hotel_setup_plan_service as svc
from tests.unit.test_hotel_setup_plan_1 import Db, OWNER, TWO, _fakes


def _hotel(monkeypatch):
    _fakes(monkeypatch)
    db = Db(organisations=[{"id": "o1", "name": "Feel Good Homes", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", TWO)
    assert svc.apply_plan(db, "o1", OWNER)["failed"] == []
    assert live.get_live(db, "o1", OWNER) == {"applies": False}
    db.rows["organisations"][0]["approval_status"] = "approved"
    return db


def _by_name(plan):
    return {b["name"]: b for b in plan["branches"]}


def test_it_opens_with_what_the_hotel_has_and_nothing_to_change(monkeypatch):
    db = _hotel(monkeypatch)
    out = live.get_live(db, "o1", OWNER)
    first = _by_name(out["plan"])["FG Wuse"]
    assert out["waiting"] == 0 and first["name"] == "FG Wuse" and first["room_types"][0]["count"] == 3
    assert first["bank_name"] == "GTB" and [m["name"] for m in out["plan"]["menu"]] == ["Beer", "Rice"]


def test_only_the_changes_are_listed_and_applied(monkeypatch):
    db = _hotel(monkeypatch)
    plan = live.get_live(db, "o1", OWNER)["plan"]
    b = plan["branches"]
    names = _by_name(plan)
    names["FG Wuse"]["room_types"][0].update(count=4, price_kobo=3_500_000)
    names["FG Wuse"]["check_in_time"] = "15:00"
    names["FG Gwarinpa"]["cancel_hours"] = 48
    plan["menu"][0]["price_kobo"] = 700
    plan["menu"].append({"name": "Tea", "price_kobo": 100, "outlet": "bar"})
    plan["staff"].append({"name": "Cy", "email": "cy@x.com", "job": "Cleaner", "branch": "b1"})
    out = live.save_live(db, "o1", OWNER, {"branches": b, "menu": plan["menu"], "staff": plan["staff"]})
    texts = [c["text"] for c in live.check_changes(db, "o1", OWNER)["changes"]]
    assert out["waiting"] == 7 == len(texts), texts
    pid = {p["name"]: p["id"] for p in db.rows["properties"]}
    assert sum(1 for u in db.rows["units"] if u["property_id"] == pid["FG Wuse"]) == 3        # nothing written yet
    done = live.update(db, "o1", OWNER)
    assert done["failed"] == [] and done["updated"] == 7, done
    assert sum(1 for u in db.rows["units"] if u["property_id"] == pid["FG Wuse"]) == 4
    assert next(t for t in db.rows["unit_types"] if t["property_id"] == pid["FG Wuse"])["base_rate_kobo"] == 3_500_000
    sets = {s["property_id"]: s for s in db.rows["hospitality_settings"]}
    assert sets[pid["FG Wuse"]]["check_in_time"] == "15:00" and sets[pid["FG Gwarinpa"]]["cancel_cutoff_hours"] == 48
    assert {m["price_kobo"] for m in db.rows["menu_items"] if m["name"] == "Beer"} == {700}
    assert sum(1 for m in db.rows["menu_items"] if m["name"] == "Tea") == 2
    assert any(u.get("email") == "cy@x.com" for u in db.rows["users"])
    assert live.get_live(db, "o1", OWNER)["waiting"] == 0


def test_rooms_with_bookings_cannot_be_removed_but_free_ones_can(monkeypatch):
    db = _hotel(monkeypatch)
    pid = next(p["id"] for p in db.rows["properties"] if p["name"] == "FG Wuse")
    mine = [u for u in db.rows["units"] if u["property_id"] == pid]
    db.table("reservations").insert({"org_id": "o1", "property_id": pid, "unit_id": mine[0]["id"], "status": "checked_in"}).execute()
    db.table("reservations").insert({"org_id": "o1", "property_id": pid, "unit_id": mine[1]["id"], "status": "confirmed"}).execute()
    out = live.get_live(db, "o1", OWNER)
    b = out["plan"]["branches"]
    assert list(out["locked"][_by_name(out["plan"])["FG Wuse"]["id"]].values()) == [2]
    wuse = _by_name(out["plan"])["FG Wuse"]
    wuse["room_types"][0]["count"] = 1
    live.save_live(db, "o1", OWNER, {"branches": b})
    assert live.check_changes(db, "o1", OWNER)["changes"][0]["blocked"] == "2 rooms have guests or bookings."
    wuse["room_types"][0]["count"] = 2
    live.save_live(db, "o1", OWNER, {"branches": b})
    assert live.update(db, "o1", OWNER)["failed"] == []
    left = [u for u in db.rows["units"] if u["property_id"] == pid and u.get("is_active") is not False]
    assert {u["id"] for u in left} == {mine[0]["id"], mine[1]["id"]}
    b = live.get_live(db, "o1", OWNER)["plan"]["branches"]
    _by_name({"branches": b})["FG Wuse"]["room_types"] = []
    live.save_live(db, "o1", OWNER, {"branches": b})
    assert live.check_changes(db, "o1", OWNER)["changes"][0]["blocked"]


def test_only_the_owner_and_branches_stay(monkeypatch):
    db = _hotel(monkeypatch)
    manager = {"id": "m", "roles": {"template": "ops_manager", "permissions": {}}}
    assert live.get_live(db, "o1", manager) == {"applies": False}
    with pytest.raises(Exception):
        live.save_live(db, "o1", manager, {"menu": []})
    with pytest.raises(Exception):
        live.save_live(db, "o1", OWNER, {"branches": []})
