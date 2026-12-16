"""HOSP-7a: mini-bars (par list, restock from the bar, room check, charge to the guest) and room service (to a checked-in room, delivered, charged)."""
import pytest

from app.services import folio_service as folio
from app.services import hospitality_minibar_service as mb
from app.services import hospitality_service as hosp
from app.services import orders_service as orders
from tests.unit.test_hosp_2a import ORG, USER, client, env, fixed_today, _payload, book, d  # noqa: F401
from tests.unit.test_hosp_6a import KITCHEN, BAR, STORE, RICE, OIL, BEER, fake_stock, places, stock_item, dish  # noqa: F401
from tests.unit.test_hosp_6b import taken, receipts, kitchen_ready, level, new_order, checked_in  # noqa: F401

WATER = "b5555555-5555-4555-8555-555555555555"


@pytest.fixture
def bar(env, taken):
    db, prop, std, suite, units = env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 30, BAR)
    stock_item(db, WATER, "Water 50cl", "drink", "pcs", 30, BAR)
    mb.save_item(db, ORG, prop["id"], {"product_id": BEER, "par": 2, "price_kobo": 150000})
    mb.save_item(db, ORG, prop["id"], {"product_id": WATER, "par": 3, "price_kobo": 50000})
    return db, prop, std, units


def room(db, units, n=0):
    return units[sorted(units)[n]]


def test_the_list_only_takes_bar_drinks_counted_in_pieces_and_is_capped(env, taken):
    db, prop, *_ = env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 5, BAR)
    stock_item(db, RICE, "Rice", "ingredient", "g", 500, KITCHEN)
    stock_item(db, OIL, "Juice", "drink", "ml", 500, BAR)
    assert [o["label"] for o in mb.list_setup(db, ORG, prop["id"])["options"]] == ["Star beer"]          # not rice, not millilitres
    assert mb.list_setup(db, ORG, prop["id"])["not_in_pieces"] == ["Juice"]                                 # named so the screen can say why it is missing
    for bad in ({"product_id": RICE, "par": 2, "price_kobo": 100}, {"product_id": OIL, "par": 2, "price_kobo": 100}, {"product_id": BEER, "par": 0, "price_kobo": 100},
                {"product_id": BEER, "par": 2, "price_kobo": 0}):
        with pytest.raises(hosp.HospError):
            mb.save_item(db, ORG, prop["id"], bad)
    out = mb.save_item(db, ORG, prop["id"], {"product_id": BEER, "par": 2, "price_kobo": 150000})
    assert out["items"][0]["par"] == 2 and out["options"] == []
    out = mb.save_item(db, ORG, prop["id"], {"product_id": BEER, "par": 4, "price_kobo": 160000})       # changing it, not adding twice
    assert len(out["items"]) == 1 and out["items"][0]["par"] == 4
    assert mb.remove_item(db, ORG, prop["id"], BEER)["items"] == []


def test_restock_takes_exactly_what_is_needed_from_the_bar(bar):
    db, prop, std, units = bar
    r1 = room(db, units, 0)
    out = mb.restock(db, ORG, USER, r1["id"])
    assert {(a["label"], a["quantity"]) for a in out["added"]} == {("Star beer", 2), ("Water 50cl", 3)}
    assert level(db, BEER, BAR) == 28 and level(db, WATER, BAR) == 27
    assert mb.restock(db, ORG, USER, r1["id"])["added"] == []                       # already full: nothing taken twice
    assert level(db, BEER, BAR) == 28
    rooms = {x["number"]: x for x in mb.rooms(db, ORG, prop["id"])}
    assert rooms[r1["number"]]["stocked"] and not rooms[r1["number"]]["needs_restock"]
    other = next(x for n, x in rooms.items() if n != r1["number"])
    assert not other["stocked"] and other["needs_restock"]


def test_restock_is_refused_when_the_bar_is_short_and_nothing_moves(bar):
    db, prop, std, units = bar
    next(l for l in db.t["stock_levels"] if l["item_id"] == f"si-{WATER}")["on_hand"] = 2
    with pytest.raises(hosp.HospError) as e:
        mb.restock(db, ORG, USER, room(db, units)["id"])
    assert "Water 50cl" in e.value.message and e.value.code == "STOCK_SHORT"
    assert level(db, BEER, BAR) == 30                                               # all or nothing
    assert not db.t.get("minibar_levels")


def test_check_charges_the_missing_items_to_the_guests_bill(bar):
    db, prop, std, units = bar
    guest = checked_in(db, prop, std, units)
    r = next(u for u in units.values() if u["id"] == guest["unit_id"])
    mb.restock(db, ORG, USER, r["id"])
    out = mb.check(db, ORG, USER, r["id"], [{"product_id": BEER, "present": 0}, {"product_id": WATER, "present": 2}])
    assert out["billed"] and out["total_kobo"] == 2 * 150000 + 50000 and "bill" in out["message"]
    entry = [e for e in folio.get_folio(db, ORG, guest["id"])["entries"] if e["kind"] == "extra"]
    assert len(entry) == 1 and entry[0]["amount_kobo"] == 350000 and "2 × Star beer" in entry[0]["description"] and f"room {r['number']}" in entry[0]["description"]
    lv = {x["product_id"]: x["qty"] for x in db.t["minibar_levels"] if x["unit_id"] == r["id"]}
    assert lv == {BEER: 0, WATER: 2}
    assert level(db, BEER, BAR) == 28                                               # checking never moves stock; it left at restock
    again = mb.check(db, ORG, USER, r["id"], [{"product_id": BEER, "present": 0}, {"product_id": WATER, "present": 2}])
    assert again["total_kobo"] == 0 and len([e for e in folio.get_folio(db, ORG, guest["id"])["entries"] if e["kind"] == "extra"]) == 1   # nothing billed twice
    mb.restock(db, ORG, USER, r["id"])                                              # tops it back up: 2 beer + 1 water
    assert level(db, BEER, BAR) == 26 and level(db, WATER, BAR) == 26


def test_check_rules(bar):
    db, prop, std, units = bar
    r = room(db, units)
    with pytest.raises(hosp.HospError) as e:
        mb.check(db, ORG, USER, r["id"], [{"product_id": BEER, "present": 1}])
    assert "Restock" in e.value.message                                             # never stocked
    mb.restock(db, ORG, USER, r["id"])
    for bad in ([], [{"product_id": BEER, "present": 3}], [{"product_id": BEER, "present": 1}, {"product_id": BEER, "present": 1}],
                [{"product_id": RICE, "present": 0}], [{"product_id": BEER, "present": -1}]):
        with pytest.raises(hosp.HospError):
            mb.check(db, ORG, USER, r["id"], bad)
    assert not db.t.get("minibar_checks")                                           # refused checks save nothing


def test_a_check_with_nobody_checked_in_is_saved_as_not_billed(bar):
    db, prop, std, units = bar
    r = room(db, units)
    mb.restock(db, ORG, USER, r["id"])
    out = mb.check(db, ORG, USER, r["id"], [{"product_id": WATER, "present": 0}])
    assert not out["billed"] and out["total_kobo"] == 150000 and "not billed" in out["message"].lower()
    nb = mb.not_billed(db, ORG, prop["id"])
    assert len(nb) == 1 and nb[0]["room"] == r["number"] and nb[0]["total_kobo"] == 150000
    assert {x["number"]: x for x in mb.rooms(db, ORG, prop["id"])}[r["number"]]["last_not_billed"] is True


def test_a_followed_up_loss_leaves_the_list_but_the_check_is_kept(bar):
    db, prop, std, units = bar
    r = room(db, units)
    mb.restock(db, ORG, USER, r["id"])
    out = mb.check(db, ORG, USER, r["id"], [{"product_id": BEER, "present": 1}, {"product_id": WATER, "present": 3}])
    assert [x["id"] for x in mb.not_billed(db, ORG, prop["id"])] == [out["check_id"]]
    assert mb.mark_followed_up(db, ORG, USER, out["check_id"])["followed_up"]
    assert mb.not_billed(db, ORG, prop["id"]) == [] and len(db.t["minibar_checks"]) == 1
    assert db.t["minibar_checks"][0]["followed_up_by"] == USER
    assert mb.mark_followed_up(db, ORG, USER, out["check_id"])["followed_up"]                        # asking twice is harmless
    with pytest.raises(hosp.HospError):
        mb.mark_followed_up(db, ORG, USER, "b9999999-9999-4999-8999-999999999999")


def test_a_billed_check_cannot_be_marked_followed_up(bar):
    db, prop, std, units = bar
    guest = checked_in(db, prop, std, units)
    mb.restock(db, ORG, USER, guest["unit_id"])
    out = mb.check(db, ORG, USER, guest["unit_id"], [{"product_id": BEER, "present": 0}, {"product_id": WATER, "present": 3}])
    with pytest.raises(hosp.HospError):
        mb.mark_followed_up(db, ORG, USER, out["check_id"])


def test_a_closed_bill_stops_the_charge_and_saves_nothing(bar):
    db, prop, std, units = bar
    guest = checked_in(db, prop, std, units)
    r = next(u for u in units.values() if u["id"] == guest["unit_id"])
    mb.restock(db, ORG, USER, r["id"])
    guest["status"] = "checked_in"
    from app.services import reservation_service as rs
    orig = folio.add_entry
    def refuse(*a, **k):
        raise hosp.HospError("INVALID_STATE", "This booking is closed.", 409)
    folio.add_entry = refuse
    try:
        with pytest.raises(hosp.HospError):
            mb.check(db, ORG, USER, r["id"], [{"product_id": BEER, "present": 0}])
    finally:
        folio.add_entry = orig
    assert {x["product_id"]: x["qty"] for x in db.t["minibar_levels"] if x["unit_id"] == r["id"]}[BEER] == 2     # level unchanged
    assert not db.t.get("minibar_checks")


# ───────────────────────────── room service ─────────────────────────────

def test_room_service_needs_a_checked_in_guest_and_names_the_room(env, taken):
    db, prop, std, suite, units = env
    kitchen_ready(db, prop)
    with pytest.raises(hosp.HospError):
        new_order(db, prop, outlet="room_service")                                  # no room chosen
    booked = book(db, prop, std, d(0), d(2))
    with pytest.raises(hosp.HospError) as e:
        orders.open_order(db, ORG, USER, prop["id"], {"outlet": "room_service", "reservation_id": booked["id"]})
    assert e.value.status == 409 and "checked in" in e.value.message
    guest = checked_in(db, prop, std, units, "Chidi Eze")
    o = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "room_service", "reservation_id": guest["id"]})
    assert o["guest_name"] == "Chidi Eze" and o["reservation_id"] == guest["id"] and o["room_number"]
    with pytest.raises(hosp.HospError):                                             # a restaurant order cannot be 'delivered'
        orders.deliver(db, ORG, USER, new_order(db, prop)["id"])


def test_delivery_waits_for_the_kitchen_then_charges_the_room(env, taken, receipts):
    db, prop, std, suite, units = env
    jollof, star, *_ = kitchen_ready(db, prop)
    guest = checked_in(db, prop, std, units, "Chidi Eze")
    o = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "room_service", "reservation_id": guest["id"]})
    with pytest.raises(hosp.HospError):
        orders.deliver(db, ORG, USER, o["id"])                                      # empty
    line = orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})
    with pytest.raises(hosp.HospError) as e:
        orders.deliver(db, ORG, USER, o["id"])
    assert "Send the order" in e.value.message
    orders.send(db, ORG, USER, o["id"])
    with pytest.raises(hosp.HospError) as e:
        orders.deliver(db, ORG, USER, o["id"])
    assert "Not everything is ready" in e.value.message
    kt = orders.kitchen(db, ORG, prop["id"], "kitchen")
    assert kt[0]["room_number"] == orders.get_order(db, ORG, o["id"])["room_number"]
    lid = kt[0]["lines"][0]["id"]
    orders.set_line_status(db, ORG, USER, lid, "ready")
    done = orders.deliver(db, ORG, USER, o["id"])
    assert done["status"] == "charged" and done["delivered_at"] and done["total_kobo"] == 350000
    assert [l["status"] for l in done["lines"]] == ["served"]
    extra = [e for e in folio.get_folio(db, ORG, guest["id"])["entries"] if e["kind"] == "extra"]
    assert len(extra) == 1 and extra[0]["amount_kobo"] == 350000
    with pytest.raises(hosp.HospError):
        orders.deliver(db, ORG, USER, o["id"])                                      # not twice


def test_a_guest_who_has_left_cannot_be_charged_and_nothing_is_marked_delivered(env, taken, receipts):
    db, prop, std, suite, units = env
    jollof, *_ = kitchen_ready(db, prop)
    guest = checked_in(db, prop, std, units)
    o = orders.open_order(db, ORG, USER, prop["id"], {"outlet": "room_service", "reservation_id": guest["id"]})
    orders.add_line(db, ORG, USER, o["id"], {"menu_item_id": jollof["id"], "quantity": 1})
    orders.send(db, ORG, USER, o["id"])
    orders.set_line_status(db, ORG, USER, orders.kitchen(db, ORG, prop["id"])[0]["lines"][0]["id"], "ready")
    guest["status"] = "checked_out"
    with pytest.raises(hosp.HospError):
        orders.deliver(db, ORG, USER, o["id"])
    after = orders.get_order(db, ORG, o["id"])
    assert after["status"] == "open" and not after["delivered_at"]


def test_routes_and_permissions(client, taken, receipts):
    db, prop, std, suite, units = client.env
    places(db, prop)
    stock_item(db, BEER, "Star beer", "drink", "pcs", 30, BAR)
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    r = client.put(f"{base}/minibar/items", json={"product_id": BEER, "par": 2, "price_kobo": 150000})
    assert r.status_code == 200 and r.json()["data"]["items"][0]["par"] == 2
    assert client.put(f"{base}/minibar/items", json={"product_id": BEER, "par": 0, "price_kobo": 1}).status_code == 422
    rid = room(db, units)["id"]
    assert client.get(f"{base}/minibar/rooms").status_code == 200
    assert client.post(f"/api/v1/hospitality/units/{rid}/minibar/restock").status_code == 200
    assert client.post(f"/api/v1/hospitality/units/{rid}/minibar/check", json={"counts": []}).status_code == 422
    assert client.post(f"/api/v1/hospitality/units/{rid}/minibar/check", json={"counts": [{"product_id": BEER, "present": 1}]}).status_code == 200
    assert client.get(f"{base}/minibar/not-billed").status_code == 200
    client.state["org"] = _payload("sales_agent", {})
    assert client.get(f"{base}/minibar/rooms").status_code == 403
    assert client.post(f"/api/v1/hospitality/units/{rid}/minibar/restock").status_code == 403
    client.state["org"] = _payload("sales_agent", {"housekeeping": True})            # a cleaner can restock and check, not set the list or see unbilled
    assert client.post(f"/api/v1/hospitality/units/{rid}/minibar/restock").status_code == 200
    assert client.put(f"{base}/minibar/items", json={"product_id": BEER, "par": 2, "price_kobo": 150000}).status_code == 403
    assert client.get(f"{base}/minibar/not-billed").status_code == 403
