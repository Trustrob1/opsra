"""HK-CLEAN-1: cleaners are told which rooms are theirs, and only people who can open Housekeeping can be given one."""
import pytest

from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from tests.unit.test_hosp_2a import ORG, USER, env, fixed_today  # noqa: F401  (fixtures are reused)
from tests.unit.test_hosp_4a import dirty_room

ANNA, BOLA, SALES = ("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222",
                     "77777777-7777-4777-8777-777777777777")


def person(uid, name, template="custom", **perms):
    return {"id": uid, "org_id": ORG, "full_name": name, "is_active": True, "roles": {"template": template, "permissions": perms}}


@pytest.fixture()
def people(env, monkeypatch):
    db = env[0]
    db.t["users"] = [person(ANNA, "Anna", housekeeping=True), person(BOLA, "Bola", front_desk=True),
                     person(SALES, "Sade Sales"), person(USER, "Mo Manager", template="owner")]
    pushes = []
    from app.routers import push_notifications
    monkeypatch.setattr(push_notifications, "send_push_notification", lambda **kw: pushes.append(kw))
    return pushes


def notes(db, uid=None):
    return [n for n in db.t.get("notifications", []) if uid is None or n["user_id"] == uid]


def test_only_people_who_can_open_housekeeping_are_listed(env, people):
    assert [p["name"] for p in hk.staff(env[0], ORG)] == ["Anna", "Bola", "Mo Manager"]


def test_someone_who_cannot_open_it_cannot_be_given_a_room(env, people):
    u = dirty_room(env)
    with pytest.raises(hosp.HospError):
        hk.assign(env[0], ORG, USER, u["id"], SALES)
    assert notes(env[0]) == []


def test_a_cleaner_is_told_once_about_a_new_room(env, people):
    db = env[0]
    u = dirty_room(env)
    hk.assign(db, ORG, USER, u["id"], ANNA)
    hk.assign(db, ORG, USER, u["id"], ANNA)             # saved again: no second message
    [n] = notes(db, ANNA)
    assert n["title"] == f"Room {u['number']} is yours to clean" and n["type"] == "hk_rooms_assigned" and n["is_read"] is False
    assert len(people) == 1 and people[0]["user_id"] == ANNA


def test_several_rooms_make_one_message_per_person(env, people):
    db, prop, std, suite, units = env
    rooms = list(units.values())[:3]
    for r in rooms:
        hk.mark_dirty(db, ORG, USER, r["id"])
    out = hk.assign_many(db, ORG, USER, [{"unit_id": rooms[0]["id"], "user_id": ANNA}, {"unit_id": rooms[1]["id"], "user_id": ANNA},
                                         {"unit_id": rooms[2]["id"], "user_id": BOLA}])
    assert out["assigned"] == 3
    [a] = notes(db, ANNA)
    assert a["title"] == "2 rooms to clean" and rooms[0]["number"] in a["body"] and rooms[1]["number"] in a["body"]
    assert len(notes(db, BOLA)) == 1


def test_nothing_is_sent_for_a_room_you_give_yourself_or_take_away(env, people):
    db = env[0]
    u = dirty_room(env)
    hk.assign(db, ORG, USER, u["id"], USER)
    hk.assign(db, ORG, USER, u["id"], None)
    assert notes(db) == []


def test_a_failed_message_does_not_undo_the_assignment(env, people, monkeypatch):
    db = env[0]
    u = dirty_room(env)
    real = db.table
    monkeypatch.setattr(db, "table", lambda name: (_ for _ in ()).throw(RuntimeError("down")) if name == "notifications" else real(name))
    assert hk.assign(db, ORG, USER, u["id"], ANNA)["assigned_name"] == "Anna"
