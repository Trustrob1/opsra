"""PO-1: suppliers and purchase orders."""
import itertools

import pytest

from app.services import purchase_order_service as svc

ORG = "o1"
_ids = itertools.count(1)


class Res:
    def __init__(self, data): self.data = data


class Q:
    def __init__(self, db, name):
        self.db, self.name, self.op, self.payload, self.f = db, name, "select", None, []

    def select(self, *a, **k): return self
    def order(self, *a, **k): return self
    def limit(self, *a, **k): return self
    def eq(self, c, v): self.f.append(lambda r: r.get(c) == v); return self
    def gt(self, c, v): self.f.append(lambda r: (r.get(c) or 0) > v); return self
    def in_(self, c, vs): self.f.append(lambda r: r.get(c) in list(vs)); return self
    def insert(self, p): self.op, self.payload = "insert", p; return self
    def update(self, p): self.op, self.payload = "update", p; return self
    def delete(self): self.op = "delete"; return self

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        hit = [r for r in rows if all(f(r) for f in self.f)]
        if self.op == "select":
            return Res([dict(r) for r in hit])
        if self.op == "insert":
            out = []
            for p in (self.payload if isinstance(self.payload, list) else [self.payload]):
                r = {"id": f"id{next(_ids)}", "created_at": "2026-12-02", **p}
                if self.name == "purchase_orders":
                    if any(x["org_id"] == r["org_id"] and x["number"] == r["number"] for x in rows):
                        raise Exception("duplicate key value violates unique constraint 23505")
                    r.setdefault("closed_short", False)
                if self.name == "purchase_order_items":
                    r.setdefault("qty_received", 0)
                rows.append(r); out.append(dict(r))
            return Res(out)
        if self.op == "update":
            for r in hit: r.update(self.payload)
            return Res([dict(r) for r in hit])
        for r in hit: rows.remove(r)
        return Res([])


class DB:
    def __init__(self): self.t = {}
    def table(self, name): return Q(self, name)


@pytest.fixture
def env(monkeypatch):
    db = DB()
    got = []
    prods = {"p1": {"id": "p1", "title": "Elite Cool"}, "p2": {"id": "p2", "title": "Pillow"}}
    monkeypatch.setattr(svc.stock, "_require_on", lambda db, o: {})
    monkeypatch.setattr(svc.stock, "_location", lambda db, o, lid: {"id": lid, "name": "Lagos Warehouse", "is_active": True})
    monkeypatch.setattr(svc.stock, "list_locations", lambda db, o, include_inactive=True: [{"id": "L1", "name": "Lagos Warehouse"}])
    monkeypatch.setattr(svc.stock, "_products", lambda db, o, ids: [prods[i] for i in ids if i in prods])
    monkeypatch.setattr(svc.stock, "clean_variant", lambda prod, v: str(v or ""))
    monkeypatch.setattr(svc.stock, "receive", lambda db, o, u, body: got.append(body) or {"units": 1})
    db.t["suppliers"] = [{"id": "s1", "org_id": ORG, "name": "Factory", "phone": "080"}]
    return db, got


def _new(db, place=False, lines=None):
    return svc.create(db, ORG, "u1", {"supplier_id": "s1", "location_id": "L1", "place": place, "expected_date": "2026-12-09",
                                      "lines": lines or [{"product_id": "p1", "variant": "Queen", "quantity": 20, "unit_cost": "520000"},
                                                         {"product_id": "p1", "variant": "Emperor", "quantity": 10, "unit_cost": "730000"}]})


def test_numbers_and_total(env):
    db, _ = env
    a, b = _new(db), _new(db, place=True)
    assert (a["number"], a["status"]) == ("PO-0001", "draft")
    assert (b["number"], b["status"]) == ("PO-0002", "ordered")
    assert a["total"] == 20 * 520000 + 10 * 730000 and a["units_ordered"] == 30
    assert a["supplier_name"] == "Factory" and a["location_name"] == "Lagos Warehouse"


def test_same_line_twice_refused(env):
    db, _ = env
    with pytest.raises(svc.StockError):
        _new(db, lines=[{"product_id": "p2", "quantity": 1}, {"product_id": "p2", "quantity": 2}])


def test_part_then_full_receive(env):
    db, got = env
    po = _new(db, place=True)
    q, e = po["items"][0]["id"], po["items"][1]["id"]
    r = svc.receive(db, ORG, "u1", po["id"], {"lines": [{"item_id": q, "quantity": 20}, {"item_id": e, "quantity": 8}]})
    assert r["status"] == "part_received" and r["units_received"] == 28
    assert got[0]["ref"] == "PO-0001" and got[0]["location_id"] == "L1"
    assert [(l["variant"], l["quantity"]) for l in got[0]["lines"]] == [("Queen", 20), ("Emperor", 8)]
    with pytest.raises(svc.StockError):   # only 2 still to come
        svc.receive(db, ORG, "u1", po["id"], {"lines": [{"item_id": e, "quantity": 3}]})
    r = svc.receive(db, ORG, "u1", po["id"], {"lines": [{"item_id": e, "quantity": 2}]})
    assert r["status"] == "received" and r["received_at"]


def test_receive_needs_a_placed_order_and_a_quantity(env):
    db, _ = env
    draft = _new(db)
    with pytest.raises(svc.StockError):
        svc.receive(db, ORG, "u1", draft["id"], {"lines": [{"item_id": draft["items"][0]["id"], "quantity": 1}]})
    live = _new(db, place=True)
    with pytest.raises(svc.StockError):
        svc.receive(db, ORG, "u1", live["id"], {"lines": [{"item_id": live["items"][0]["id"], "quantity": 0}]})


def test_stock_failure_puts_the_claim_back(env, monkeypatch):
    db, _ = env
    po = _new(db, place=True)
    def boom(*a, **k): raise svc.StockError("STOCK_FAILED", "no", 500)
    monkeypatch.setattr(svc.stock, "receive", boom)
    with pytest.raises(svc.StockError):
        svc.receive(db, ORG, "u1", po["id"], {"lines": [{"item_id": po["items"][0]["id"], "quantity": 5}]})
    assert svc.get_order(db, ORG, po["id"])["units_received"] == 0


def test_second_person_receiving_the_same_goods_is_refused(env, monkeypatch):
    db, got = env
    po = _new(db, place=True)
    item = po["items"][0]
    real = svc._rows
    state = {"n": 0}
    def sneaky(res):   # another user receives between our read and our claim
        rows = real(res)
        if rows and isinstance(rows, list) and rows and rows[0].get("qty_ordered") == 20 and state["n"] == 0:
            state["n"] = 1
            for r in db.t["purchase_order_items"]:
                if r["id"] == item["id"]: r["qty_received"] = 5
        return rows
    monkeypatch.setattr(svc, "_rows", sneaky)
    with pytest.raises(svc.StockError) as e:
        svc.receive(db, ORG, "u1", po["id"], {"lines": [{"item_id": item["id"], "quantity": 20}]})
    assert e.value.status == 409 and got == []


def test_cancel_close_rules(env):
    db, _ = env
    po = _new(db, place=True)
    assert svc.cancel(db, ORG, po["id"])["status"] == "cancelled"
    with pytest.raises(svc.StockError):
        svc.cancel(db, ORG, po["id"])
    po2 = _new(db, place=True)
    svc.receive(db, ORG, "u1", po2["id"], {"lines": [{"item_id": po2["items"][0]["id"], "quantity": 4}]})
    with pytest.raises(svc.StockError):
        svc.cancel(db, ORG, po2["id"])
    closed = svc.close(db, ORG, po2["id"])
    assert closed["status"] == "received" and closed["closed_short"] is True
    with pytest.raises(svc.StockError):
        svc.close(db, ORG, po["id"])


def test_only_drafts_can_be_edited(env):
    db, _ = env
    d = _new(db)
    out = svc.update(db, ORG, d["id"], {"lines": [{"product_id": "p2", "quantity": 3, "unit_cost": "100"}], "note": "x"})
    assert [i["title"] for i in out["items"]] == ["Pillow"] and out["note"] == "x"
    svc.place(db, ORG, d["id"])
    with pytest.raises(svc.StockError):
        svc.update(db, ORG, d["id"], {"note": "y"})


def test_suppliers(env):
    db, _ = env
    s = svc.save_supplier(db, ORG, {"name": "  Pillow   House ", "phone": "081"})
    assert s["name"] == "Pillow House"
    with pytest.raises(svc.StockError):
        svc.save_supplier(db, ORG, {"name": "pillow house"})
    off = svc.save_supplier(db, ORG, {"is_active": False}, s["id"])
    assert off["is_active"] is False
    assert [x["name"] for x in svc.list_suppliers(db, ORG)][-1] == "Pillow House"   # inactive sorts last


def test_list_has_totals_not_lines(env):
    db, _ = env
    _new(db, place=True)
    rows = svc.list_orders(db, ORG)
    assert rows[0]["units_ordered"] == 30 and "items" not in rows[0]
