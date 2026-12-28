"""PIN-1: PIN sign-in only on an approved device; five tries; reset codes work once; the owner keeps a password (PIN-2: managers may use a PIN)."""
import pytest

from app.services import staff_pin_service as pins


class _Q:
    def __init__(self, db, name):
        self.db, self.name, self.f, self.op, self.val = db, name, [], "select", None

    def select(self, *a): return self
    def limit(self, n): return self
    def eq(self, k, v):
        self.f.append(lambda r: str(r.get(k)) == str(v)); return self
    def in_(self, k, vs):
        self.f.append(lambda r: r.get(k) in vs); return self
    def insert(self, v): self.op, self.val = "insert", v; return self
    def update(self, v): self.op, self.val = "update", v; return self
    def upsert(self, v, on_conflict=None): self.op, self.val = "upsert", (v, on_conflict); return self

    def execute(self):
        rows = self.db.t.setdefault(self.name, [])
        if self.op == "insert":
            row = {"id": f"{self.name}-{len(rows) + 1}", **self.val}
            rows.append(row)
            out = [dict(row)]
        elif self.op == "upsert":
            v, key = self.val
            rows[:] = [r for r in rows if r.get(key) != v[key]] + [dict(v)]
            out = [dict(v)]
        else:
            hit = [r for r in rows if all(f(r) for f in self.f)]
            if self.op == "update":
                for r in hit:
                    r.update(self.val)
            out = [dict(r) for r in hit]
        return type("R", (), {"data": out})()


class Db:
    def __init__(self, **t): self.t = t
    def table(self, n): return _Q(self, n)


DESK = {"id": "u1", "org_id": "o", "email": "b@x.com", "full_name": "Bridget", "is_active": True,
        "roles": {"template": "customer_success", "permissions": {"front_desk": True}}}
BOSS = {"id": "m", "org_id": "o", "email": "m@x.com", "full_name": "Jerome", "is_active": True, "roles": {"template": "ops_manager", "permissions": {}}}
OWNER = {"id": "w", "org_id": "o", "email": "w@x.com", "full_name": "Ugo", "is_active": True, "roles": {"template": "owner", "permissions": {"manage_users": True}}}


@pytest.fixture
def world(monkeypatch):
    monkeypatch.setattr(pins, "mint_session", lambda email: {"access_token": "a", "refresh_token": "r", "user": {"email": email}})
    monkeypatch.setattr(pins.hotel_alerts, "tell", lambda *a, **k: 1)
    db = Db(users=[dict(DESK), dict(BOSS), dict(OWNER)], organisations=[{"id": "o", "name": "Feel Good"}], user_properties=[])
    token = pins.approve_device(db, BOSS, "Front desk", None)["device_token"]
    return db, token


def _fails(code, fn, *a):
    with pytest.raises(pins.PinError) as e:
        fn(*a)
    assert e.value.code == code


def test_the_owner_is_not_offered_and_only_on_an_approved_device(world):
    db, token = world
    assert [p["name"] for p in pins.people(db, token)["people"]] == ["Bridget", "Jerome"]
    _fails("DEVICE_REMOVED", pins.people, db, "x" * 40)
    pins.remove_device(db, BOSS, db.t["staff_devices"][0]["id"])
    _fails("DEVICE_REMOVED", pins.people, db, token)
    _fails("FORBIDDEN", pins.approve_device, db, DESK, "Mine", None)


def test_code_then_pin_then_five_wrong_tries_lock(world):
    db, token = world
    pins.forgot(db, token, "u1")
    rid = db.t["staff_pin_resets"][0]["id"]
    _fails("NO_CODE", pins.reset, db, token, "u1", "0000", "482913")
    code = pins.approve(db, BOSS, rid)["code"]
    _fails("WRONG_CODE", pins.reset, db, token, "u1", f"{(int(code) + 1) % 10000:04d}", "482913")
    assert pins.reset(db, token, "u1", code, "482913")["access_token"] == "a"
    _fails("NO_CODE", pins.reset, db, token, "u1", code, "771820")
    assert pins.login(db, token, "u1", "482913")["refresh_token"] == "r"
    for _ in range(5):
        _fails("WRONG_PIN", pins.login, db, token, "u1", "000111")
    _fails("LOCKED", pins.login, db, token, "u1", "482913")


def test_easy_pins_and_the_owners_pin_are_refused(world):
    db, token = world
    for bad in ("111111", "123456", "654321", "12345", "abcdef"):
        _fails("VALIDATION_ERROR", pins.check_new_pin, bad)
    _fails("FORBIDDEN", pins.change_mine, db, OWNER, "482913", None)
    pins.change_mine(db, DESK, "482913", None)
    _fails("WRONG_PIN", pins.change_mine, db, DESK, "771820", "000000")
    _fails("NOT_FOUND", pins.login, db, token, "w", "482913")


def test_a_manager_signs_in_with_a_pin(world):
    db, token = world
    pins.change_mine(db, BOSS, "482913", None)
    assert pins.login(db, token, "m", "482913")["access_token"] == "a"


def test_only_the_owner_gives_a_manager_a_code(world):
    db, token = world
    other = {**BOSS, "id": "m2", "email": "n@x.com", "full_name": "Ngozi"}
    db.t["users"].append(dict(other))
    pins.forgot(db, token, "m")
    rid = db.t["staff_pin_resets"][0]["id"]
    assert pins.overview(db, other)["requests"] == []
    _fails("FORBIDDEN", pins.approve, db, other, rid)
    assert [r["name"] for r in pins.overview(db, OWNER)["requests"]] == ["Jerome"]
    code = pins.approve(db, OWNER, rid)["code"]
    assert pins.reset(db, token, "m", code, "482913")["access_token"] == "a"
