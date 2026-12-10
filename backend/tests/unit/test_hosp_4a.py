"""HOSP-4a: housekeeping jobs, inspection, problem reports that block a room, board, routes and permissions."""
from datetime import date

import pytest

from app.services import hospitality_service as hosp
from app.services import housekeeping_service as hk
from app.services import reservation_service as rs
from tests.unit.test_hosp_2a import (  # noqa: F401  (fixtures are reused)
    ORG, OTHER_ORG, USER, TODAY, DB, book, client, d, env, fixed_today, _payload,
)


def hk_of(db, unit):
    return next(u for u in db.t["units"] if u["id"] == unit["id"])["hk_status"]


def start_it(db, org, who, unit_id, **kw):
    """Start cleaning the way the app does: a room must have someone assigned first."""
    unit = hk._unit(db, org, unit_id)
    if unit.get("hk_status") == "dirty":
        task = hk.ensure_task(db, org, unit, "manual")
        if not task.get("assigned_to"):
            hk._patch_task(db, org, task["id"], {"assigned_to": who})
    return hk.start(db, org, who, unit_id, **kw)


def dirty_room(env, number="101"):
    db, prop, std, suite, units = env
    u = units[number]
    hk.mark_dirty(db, ORG, USER, u["id"])
    return u


def clean_it(db, unit, tick_all=True):
    start_it(db, ORG, USER, unit["id"])
    n = len(hk._live_task(db, ORG, unit["id"])["checklist"])
    for i in range(n):
        hk.tick(db, ORG, USER, unit["id"], i, True)
    return hk.finish(db, ORG, USER, unit["id"], "Done")


def check_in_out(env, number="101"):
    db, prop, std, suite, units = env
    r = book(db, prop, std, d(0), d(1), unit_id=units[number]["id"])
    rs.check_in(db, ORG, USER, r["id"], {})
    rs.check_out(db, ORG, USER, r["id"], is_manager=True, override_reason="test", today=date(2030, 1, 10))
    return r


def test_check_out_dirties_the_room_and_makes_exactly_one_cleaning_job(env):
    db, prop, std, suite, units = env
    check_in_out(env)
    assert hk_of(db, units["101"]) == "dirty"
    tasks = [t for t in db.t["hk_tasks"] if t["unit_id"] == units["101"]["id"]]
    assert len(tasks) == 1 and tasks[0]["status"] == "open" and tasks[0]["source"] == "checkout" and len(tasks[0]["checklist"]) == 7
    hk.on_check_out(db, ORG, units["101"]["id"], None)          # called again: still one
    assert len([t for t in db.t["hk_tasks"] if t["status"] == "open"]) == 1


def test_a_failing_job_never_undoes_the_check_out(env, monkeypatch):
    db, prop, std, suite, units = env
    monkeypatch.setattr(hk, "ensure_task", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("db down")))
    r = check_in_out(env)
    assert next(x for x in db.t["reservations"] if x["id"] == r["id"])["status"] == "checked_out"


def test_full_clean_with_inspection_then_the_next_guest_checks_in_without_an_override(env):
    db, prop, std, suite, units = env
    check_in_out(env)
    nxt = book(db, prop, std, d(0), d(1), name="Bola", unit_id=units["101"]["id"])
    with pytest.raises(hosp.HospError) as e:
        rs.check_in(db, ORG, USER, nxt["id"], {})                        # dirty: blocked
    assert e.value.code == "NEEDS_OVERRIDE"
    t = clean_it(db, units["101"])
    assert t["status"] == "inspect" and hk_of(db, units["101"]) == "inspect"
    hk.approve(db, ORG, USER, units["101"]["id"])
    assert hk_of(db, units["101"]) == "clean"
    assert rs.check_in(db, ORG, USER, nxt["id"], {})["status"] == "checked_in"
    assert [t["status"] for t in db.t["hk_tasks"]] == ["done"]


def test_without_the_inspection_setting_finishing_makes_the_room_clean(env):
    db, prop, std, suite, units = env
    hosp.update_settings(db, ORG, prop["id"], {"hk_requires_inspection": False})
    dirty_room(env)
    t = clean_it(db, units["101"])
    assert t["status"] == "done" and hk_of(db, units["101"]) == "clean"


def test_cleaning_rules(env):
    db, prop, std, suite, units = env
    u = units["101"]
    with pytest.raises(hosp.HospError):
        start_it(db, ORG, USER, u["id"])                                 # a clean room is not waiting
    dirty_room(env)
    with pytest.raises(hosp.HospError):
        hk.tick(db, ORG, USER, u["id"], 0, True)                         # not started
    start_it(db, ORG, USER, u["id"])
    with pytest.raises(hosp.HospError):
        start_it(db, ORG, USER, u["id"])                                 # already started
    with pytest.raises(hosp.HospError) as e:
        hk.finish(db, ORG, USER, u["id"])                                # nothing ticked
    assert e.value.field == "checklist"
    with pytest.raises(hosp.HospError):
        hk.tick(db, ORG, USER, u["id"], 99, True)
    with pytest.raises(hosp.HospError):
        hk.approve(db, ORG, USER, u["id"])                               # not at inspection yet


def test_a_ticked_item_can_be_unticked(env):
    db, prop, std, suite, units = env
    u = dirty_room(env)
    start_it(db, ORG, USER, u["id"])
    assert hk.tick(db, ORG, USER, u["id"], 0, True)["checklist"][0]["done"] is True
    assert hk.tick(db, ORG, USER, u["id"], 0, False)["checklist"][0]["done"] is False


def test_sending_a_room_back_resets_the_checklist_and_needs_a_reason(env):
    db, prop, std, suite, units = env
    u = dirty_room(env)
    clean_it(db, u)
    with pytest.raises(hosp.HospError):
        hk.reject(db, ORG, USER, u["id"], "")
    t = hk.reject(db, ORG, USER, u["id"], "Mirror is smeared")
    assert t["status"] == "cleaning" and "Mirror is smeared" in t["note"] and not any(x["done"] for x in t["checklist"])
    assert hk_of(db, u) == "cleaning"


def test_a_supervisor_can_mark_a_stuck_room_clean_even_with_no_job(env):
    db, prop, std, suite, units = env
    db.t["units"][0]["hk_status"] = "dirty"          # a room dirty from before jobs existed
    u = db.t["units"][0]
    hk.mark_clean(db, ORG, USER, u["id"], "Checked in person")
    assert hk_of(db, u) == "clean"


def test_marking_dirty_twice_keeps_one_job(env):
    db, prop, std, suite, units = env
    dirty_room(env)
    dirty_room(env)
    assert len(db.t["hk_tasks"]) == 1


def test_availability_follows_the_cleaning_state(env):
    db, prop, std, suite, units = env
    for n in ("101", "102", "103"):
        dirty_room(env, n)
    av = rs.availability(db, ORG, prop["id"], d(0), d(1))
    t = next(x for x in av["types"] if x["name"] == "Standard")
    assert t["available"] == 0 and t["available_soon"] == 3
    for n in ("101", "102", "103"):
        clean_it(db, units[n])
        hk.approve(db, ORG, USER, units[n]["id"])
    assert next(x for x in rs.availability(db, ORG, prop["id"], d(0), d(1))["types"] if x["name"] == "Standard")["available"] == 3


# ---------------------------------------------------------------- problem reports
def test_a_report_that_does_not_block_leaves_the_room_in_sale(env):
    db, prop, std, suite, units = env
    i = hk.report_issue(db, ORG, USER, units["101"]["id"], {"kind": "missing", "title": "Remote control"})
    assert i["status"] == "open" and i["blocks_room"] is False and hk_of(db, units["101"]) == "clean"
    with pytest.raises(hosp.HospError):
        hk.report_issue(db, ORG, USER, units["101"]["id"], {"kind": "broken", "title": "x"})
    with pytest.raises(hosp.HospError):
        hk.report_issue(db, ORG, USER, units["101"]["id"], {"kind": "damaged", "title": "  "})


def test_only_a_supervisor_can_take_a_room_out_of_sale(env):
    db, prop, std, suite, units = env
    with pytest.raises(hosp.HospError) as e:
        hk.report_issue(db, ORG, USER, units["101"]["id"], {"kind": "maintenance", "title": "AC dead", "blocks_room": True}, can_block=False)
    assert e.value.status == 403 and db.t.get("hk_issues", []) == []


def test_a_blocking_report_takes_the_room_out_and_resolving_puts_it_back_dirty(env):
    db, prop, std, suite, units = env
    u = dirty_room(env)
    i = hk.report_issue(db, ORG, USER, u["id"], {"kind": "maintenance", "title": "AC dead", "blocks_room": True, "back_on": d(3)},
                        can_block=True, today=TODAY)
    assert i["blocks_room"] and i["block_id"] and hk_of(db, u) == "out_of_service"
    assert db.t["hk_tasks"][0]["status"] == "cancelled"
    t = next(x for x in rs.availability(db, ORG, prop["id"], d(0), d(2))["types"] if x["name"] == "Standard")
    assert t["available"] == 2 and all(x["id"] != u["id"] for x in t["units"])         # the room is not offered
    with pytest.raises(hosp.HospError):
        start_it(db, ORG, USER, u["id"])
    hk.resolve_issue(db, ORG, USER, i["id"], "AC replaced")
    assert hk_of(db, u) == "dirty" and db.t["unit_blocks"] == []
    assert [t["status"] for t in db.t["hk_tasks"]] == ["cancelled", "open"] and db.t["hk_tasks"][1]["source"] == "repair"
    with pytest.raises(hosp.HospError):
        hk.resolve_issue(db, ORG, USER, i["id"])                                          # already resolved


def test_a_room_with_two_blocking_problems_stays_out_until_both_are_fixed(env):
    db, prop, std, suite, units = env
    u = units["101"]
    a = hk.report_issue(db, ORG, USER, u["id"], {"kind": "maintenance", "title": "AC", "blocks_room": True}, True, TODAY)
    b = hk.report_issue(db, ORG, USER, u["id"], {"kind": "damaged", "title": "Bed frame", "blocks_room": True}, True, TODAY)
    hk.resolve_issue(db, ORG, USER, a["id"])
    assert hk_of(db, u) == "out_of_service"
    hk.resolve_issue(db, ORG, USER, b["id"])
    assert hk_of(db, u) == "dirty"


def test_a_room_with_a_booking_cannot_be_blocked_and_nothing_changes(env):
    db, prop, std, suite, units = env
    book(db, prop, std, d(1), d(3), unit_id=units["101"]["id"])
    with pytest.raises(hosp.HospError):
        hk.report_issue(db, ORG, USER, units["101"]["id"], {"kind": "maintenance", "title": "AC", "blocks_room": True, "back_on": d(5)}, True, TODAY)
    assert hk_of(db, units["101"]) == "clean" and db.t.get("hk_issues", []) == [] and db.t.get("unit_blocks", []) == []


def test_back_on_must_be_after_today(env):
    db, prop, std, suite, units = env
    with pytest.raises(hosp.HospError) as e:
        hk.report_issue(db, ORG, USER, units["101"]["id"], {"kind": "maintenance", "title": "AC", "blocks_room": True, "back_on": d(0)}, True, TODAY)
    assert e.value.field == "back_on"


# ---------------------------------------------------------------- the board
def test_board_orders_arrivals_first_then_by_what_needs_doing(env):
    db, prop, std, suite, units = env
    dirty_room(env, "103")
    dirty_room(env, "102")
    clean_it(db, units["102"])                                               # 102 waits for inspection
    book(db, prop, std, d(0), d(2), unit_id=units["101"]["id"])           # 101 has an arrival today
    b = hk.board(db, ORG, prop["id"])
    nums = [x["number"] for x in b["units"]]
    assert nums[0] == "101" and b["units"][0]["arrival_today"] is True
    assert nums[1:4] == ["103", "102", "S1"] or nums[1:3] == ["103", "102"]
    assert b["counts"]["dirty"] == 1 and b["counts"]["inspect"] == 1 and b["counts"]["clean"] == 2
    t = next(x for x in b["units"] if x["number"] == "103")["task"]
    assert t["status"] == "open" and len(t["checklist"]) == 7
    assert b["requires_inspection"] is True


def test_the_board_lists_problem_counts(env):
    db, prop, std, suite, units = env
    hk.report_issue(db, ORG, USER, units["102"]["id"], {"kind": "damaged", "title": "Chair"})
    b = hk.board(db, ORG, prop["id"])
    assert next(x for x in b["units"] if x["number"] == "102")["open_issues"] == 1
    assert hk.list_issues(db, ORG, prop["id"], "open")[0]["unit_number"] == "102"


# ---------------------------------------------------------------- routes and permissions
def test_cleaner_flow_over_http_and_who_may_do_what(client):
    db, prop, std, suite, units = client.env
    uid = units["101"]["id"]
    base = "/api/v1/hospitality"
    assert client.post(f"{base}/units/{uid}/dirty").status_code == 200                       # owner
    client.state["org"] = _payload("sales_agent")                                                # no housekeeping rights
    assert client.get(f"{base}/properties/{prop['id']}/housekeeping").status_code == 403
    assert client.post(f"{base}/units/{uid}/start").status_code == 403
    client.state["org"] = _payload("sales_agent", {"housekeeping": True})                      # a cleaner
    assert client.post(f"{base}/units/{uid}/start").status_code == 409                          # nobody assigned yet
    task = hk.ensure_task(db, ORG, hk._unit(db, ORG, uid), "manual")
    hk._patch_task(db, ORG, task["id"], {"assigned_to": USER})
    assert client.post(f"{base}/units/{uid}/start").status_code == 200
    for i in range(7):
        assert client.post(f"{base}/units/{uid}/checklist", json={"index": i, "done": True}).status_code == 200
    assert client.post(f"{base}/units/{uid}/finish", json={"note": "ok"}).status_code == 200
    assert client.post(f"{base}/units/{uid}/approve").status_code == 403                      # cleaners cannot sign off
    assert client.post(f"{base}/units/{uid}/dirty").status_code == 403                         # nor mark rooms dirty
    r = client.post(f"{base}/units/{uid}/issues", json={"kind": "missing", "title": "Kettle"})
    assert r.status_code == 200
    assert client.post(f"{base}/units/{uid}/issues", json={"kind": "maintenance", "title": "AC", "blocks_room": True}).status_code == 403
    client.state["org"] = _payload("sales_agent", {"hk_supervisor": True})                      # a supervisor
    assert client.post(f"{base}/units/{uid}/approve").status_code == 200
    assert client.post(f"{base}/issues/{r.json()['data']['id']}/resolve", json={"note": "bought one"}).status_code == 200


def test_supervisor_can_block_a_room_and_reject_with_a_reason(client):
    db, prop, std, suite, units = client.env
    base = "/api/v1/hospitality"
    client.state["org"] = _payload("sales_agent", {"hk_supervisor": True})
    r = client.post(f"{base}/units/{units['102']['id']}/issues", json={"kind": "maintenance", "title": "Leak", "blocks_room": True})
    assert r.status_code == 200 and r.json()["data"]["blocks_room"] is True
    assert client.post(f"{base}/units/{units['103']['id']}/reject", json={"reason": "x"}).status_code in (409, 422)


def test_another_business_cannot_see_or_touch_housekeeping(client):
    db, prop, std, suite, units = client.env
    base = "/api/v1/hospitality"
    uid = units["101"]["id"]
    client.post(f"{base}/units/{uid}/dirty")
    client.state["org"] = _payload("owner", org=OTHER_ORG)
    assert client.get(f"{base}/properties/{prop['id']}/housekeeping").status_code == 404
    assert client.get(f"{base}/properties/{prop['id']}/issues").status_code == 404
    assert client.post(f"{base}/units/{uid}/start").status_code == 404
    assert client.post(f"{base}/units/{uid}/mark-clean", json={}).status_code == 404
    assert client.post(f"{base}/units/{uid}/issues", json={"kind": "damaged", "title": "x"}).status_code == 404


def test_bodies_are_strict(client):
    db, prop, std, suite, units = client.env
    uid = units["101"]["id"]
    base = "/api/v1/hospitality"
    assert client.post(f"{base}/units/{uid}/issues", json={"kind": "damaged", "title": "x", "org_id": OTHER_ORG}).status_code == 422
    assert client.post(f"{base}/units/{uid}/issues", json={"kind": "stolen", "title": "x"}).status_code == 422
    assert client.post(f"{base}/units/{uid}/checklist", json={"index": -1, "done": True}).status_code == 422


def test_return_to_service_closes_blocking_problems_and_leaves_the_room_dirty(env):
    db, prop, std, suite, units = env
    u = units["101"]
    hk.report_issue(db, ORG, USER, u["id"], {"kind": "maintenance", "title": "AC", "blocks_room": True}, True, TODAY)
    hk.report_issue(db, ORG, USER, u["id"], {"kind": "damaged", "title": "Bed frame", "blocks_room": True}, True, TODAY)
    out = hk.return_to_service(db, ORG, USER, u["id"], "All fixed")
    assert out["closed"] == 2
    assert hk_of(db, u) == "dirty"
    assert [i for i in hk.list_issues(db, ORG, prop["id"], "open")] == []


def test_return_to_service_keeps_problems_that_do_not_block_and_refuses_a_room_in_service(env):
    db, prop, std, suite, units = env
    u = units["101"]
    with pytest.raises(hosp.HospError):
        hk.return_to_service(db, ORG, USER, u["id"])
    hk.report_issue(db, ORG, USER, u["id"], {"kind": "missing", "title": "Remote"}, False, TODAY)
    hk.report_issue(db, ORG, USER, u["id"], {"kind": "maintenance", "title": "AC", "blocks_room": True}, True, TODAY)
    hk.return_to_service(db, ORG, USER, u["id"])
    assert len(hk.list_issues(db, ORG, prop["id"], "open")) == 1
