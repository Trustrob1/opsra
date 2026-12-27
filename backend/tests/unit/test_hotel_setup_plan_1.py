"""HOTEL-SETUP-PLAN-1: the saved plan, what is missing, and creating it once."""
from datetime import datetime, timezone

import pytest

from app.services import hospitality_service as hosp
from app.services import hotel_approval_service as approval
from app.services import hotel_setup_plan_service as svc

OWNER = {"id": "u1", "org_id": "o1", "roles": {"template": "owner", "permissions": {"manage_users": True}}}


class _Q:
    def __init__(self, db, name):
        self.db, self.name, self.filters, self.op, self.payload = db, name, [], "select", None

    def select(self, *_a, **_k): return self
    def order(self, *_a, **_k): return self
    def limit(self, *_a): return self
    def eq(self, k, v): self.filters.append(lambda r: r.get(k) == v); return self
    def neq(self, k, v): self.filters.append(lambda r: r.get(k) != v); return self
    def in_(self, k, v): self.filters.append(lambda r: r.get(k) in v); return self
    def is_(self, k, v): self.filters.append(lambda r: r.get(k) is None); return self
    def insert(self, row): self.op, self.payload = "insert", row; return self
    def update(self, row): self.op, self.payload = "update", row; return self
    def upsert(self, row, **_k): self.op, self.payload = "upsert", row; return self
    def delete(self): self.op = "delete"; return self

    def execute(self):
        rows = self.db.rows.setdefault(self.name, [])
        hit = [r for r in rows if all(f(r) for f in self.filters)]
        if self.op == "insert":
            hit = []
            for one in (self.payload if isinstance(self.payload, list) else [self.payload]):
                row = {"id": f"{self.name}-{len(rows) + 1}", **one}
                if self.name == "hotel_setup_plans":
                    row.setdefault("applying", False)
                rows.append(row)
                hit.append(row)
        elif self.op == "update":
            for r in hit:
                r.update(self.payload)
        elif self.op == "upsert":
            have = next((r for r in rows if r.get("id") == self.payload.get("id")), None)
            have.update(self.payload) if have else rows.append(dict(self.payload))
        elif self.op == "delete":
            self.db.rows[self.name] = [r for r in rows if r not in hit]
        return type("R", (), {"data": [dict(r) for r in hit]})()


class Db:
    def __init__(self, **rows):
        self.rows = {k: [dict(r) for r in v] for k, v in rows.items()}

    def table(self, name):
        return _Q(self, name)


FULL = {
    "hotel": {"name": "Palm Court", "kind": "hotel", "city": "Lagos", "kitchen": True},
    "room_types": [{"name": "Standard", "count": 12, "price_kobo": 3_500_000, "deposit_kobo": 1_000_000},
                   {"name": "Deluxe", "count": 8, "price_kobo": 5_000_000}],
    "menu": [{"name": "Jollof rice", "price_kobo": 450_000}],
    "stock": [{"name": "Rice", "kind": "ingredient", "unit": "g"}],
    "staff": [{"name": "Ada Obi", "email": "Ada@x.com", "job": "Front desk"}],
}


def _section(check, key):
    return next(s for s in check["sections"] if s["key"] == key)


def test_nothing_is_ever_filled_in_for_the_owner():
    plan = svc.clean_plan({"room_types": [{"name": "Deluxe", "count": 8, "price_kobo": ""}], "menu": [{"name": "Tea"}]})
    assert plan["room_types"][0]["price_kobo"] is None and plan["menu"][0]["price_kobo"] is None
    check = svc.check(plan)
    assert _section(check, "prices")["missing"] == 1 and _section(check, "menu")["missing"] == 1
    assert check["can_create"] is False


def test_a_full_plan_is_ready_and_empty_sections_do_not_block():
    check = svc.check(svc.clean_plan(FULL))
    assert check["can_create"] is True and check["totals"]["rooms"] == 20
    check = svc.check(svc.clean_plan({"hotel": FULL["hotel"], "room_types": FULL["room_types"]}))
    assert check["can_create"] is True and _section(check, "staff")["status"] == "empty"


def test_repeats_and_bad_lines_are_reported():
    plan = svc.clean_plan({**FULL, "staff": [{"name": "A", "email": "a@x.com", "job": "Owner"}, {"name": "B", "email": "A@x.com", "job": "Cashier"}],
                           "stock": [{"name": "Rice", "kind": "ingredient"}, {"name": "rice", "kind": "gold"}]})
    check = svc.check(plan)
    assert _section(check, "staff")["missing"] == 2       # "Owner" is not a job; the email twice
    assert _section(check, "stock")["missing"] == 2


def test_saving_one_section_keeps_the_others():
    db = Db(organisations=[{"id": "o1", "name": "Palm Court"}])
    assert svc.get_plan(db, "o1")["plan"]["hotel"]["name"] == "Palm Court"      # starts from the sign-up
    svc.save_plan(db, "o1", "u1", {"menu": FULL["menu"]})
    out = svc.save_plan(db, "o1", "u1", {"room_types": FULL["room_types"]})
    assert out["plan"]["menu"][0]["name"] == "Jollof rice" and len(out["plan"]["room_types"]) == 2


def test_an_incomplete_plan_creates_nothing():
    db = Db(organisations=[{"id": "o1", "name": "Palm Court"}])
    with pytest.raises(hosp.HospError):
        svc.apply_plan(db, "o1", OWNER)
    assert not db.rows.get("properties")


def test_create_twice_makes_nothing_twice(monkeypatch):
    from app.services import hospitality_stock_service as hs, plan_gate_service as gate, hotel_plan_service as hotel_plan
    monkeypatch.setattr(hotel_plan, "check_room_limit", lambda *a, **k: None)
    monkeypatch.setattr(gate, "check_can_add_user", lambda *a, **k: None)
    logins, mails, stock_calls = [], [], []
    monkeypatch.setattr(svc, "_make_login", lambda email: logins.append(email) or f"auth-{len(logins)}")
    monkeypatch.setattr(svc, "_send_invite", lambda *a: mails.append(a) or True)

    def fake_stock(db, org_id, user_id, pid, body):
        stock_calls.append(body)
        db.table("products").insert({"org_id": org_id, "title": body["name"]}).execute()

    monkeypatch.setattr(hs, "create_item", fake_stock)
    monkeypatch.setattr(hs, "_rows_all", lambda db, org_id, *a: db.rows.get("products", []))
    db = Db(organisations=[{"id": "o1", "name": "Palm Court", "approval_status": "pending"}])
    svc.save_plan(db, "o1", "u1", FULL)

    first = svc.apply_plan(db, "o1", OWNER)
    assert first["failed"] == []
    assert first["created"]["Rooms"] == 20 and first["created"]["Room types"] == 2 and first["created"]["Menu items"] == 1
    assert first["created"]["Stock items"] == 1 and first["created"]["Staff"] == 1 and logins == ["ada@x.com"] and len(mails) == 1
    assert "quantity" not in stock_calls[0]
    counts = {k: len(v) for k, v in db.rows.items()}

    second = svc.apply_plan(db, "o1", OWNER)
    assert second["created_total"] == 0 and second["failed"] == []
    assert {k: len(v) for k, v in db.rows.items()} == counts and logins == ["ada@x.com"]
    assert db.rows["hotel_setup_plans"][0]["applying"] is False

    db.rows["units"][0]["number"] = "Garden View"                # a renamed room is not made again
    assert svc.apply_plan(db, "o1", OWNER)["created_total"] == 0


def test_a_second_press_while_creating_is_refused():
    db = Db(hotel_setup_plans=[{"org_id": "o1", "applying": True, "applying_at": datetime.now(timezone.utc).isoformat()}])
    with pytest.raises(hosp.HospError) as err:
        svc._claim(db, "o1")
    assert err.value.code == "ALREADY_CREATING"


def test_the_plan_is_open_while_waiting_for_approval():
    db = Db(organisations=[{"id": "o1", "approval_status": "pending"}])
    for path in ("/api/v1/hospitality/setup-plan", "/api/v1/hospitality/setup-plan/apply"):
        assert approval.blocked(db, "o1", path, "POST") is False


# ───────────── HOTEL-SETUP-PLAN-2: menu and stock from a spreadsheet ─────────────

from app.services import hotel_setup_sheet_service as sheets   # noqa: E402


@pytest.mark.parametrize("section", ["menu", "stock"])
def test_the_template_reads_back_without_its_examples(section):
    for data, name in ((sheets.template_xlsx(section), "t.xlsx"), (sheets.template_csv(section), "t.csv")):
        with pytest.raises(hosp.HospError) as err:
            sheets.read_file(section, data, name)
        assert "sample rows" in err.value.message


def test_a_menu_file_becomes_draft_lines_without_inventing_prices():
    data = b"Item,Price,Sold in,Group\nJollof rice,\"4,500\",Restaurant,Mains\nPepper soup,,,\nWater,five hundred,Pool,\nwater,500,Bar,\n"
    out = sheets.read_file("menu", data, "menu.csv")
    rows = {r["name"].lower(): r for r in out["rows"]}
    assert len(out["rows"]) == 3 and rows["jollof rice"]["price_kobo"] == 450000
    assert rows["pepper soup"]["price_kobo"] is None and rows["pepper soup"]["outlet"] == "restaurant"
    assert rows["water"]["price_kobo"] == 50000 and rows["water"]["outlet"] == "bar"
    assert any("could not be read" in n for n in out["notes"]) and any("twice" in n for n in out["notes"])


def test_a_stock_file_maps_kinds_and_units():
    data = b"Item,Kind,Counted in\nRice,Ingredient,kg\nSoap,Room supply,\nThing,Gold,buckets\n"
    rows = sheets.read_file("stock", data, "stock.csv")["rows"]
    assert [(r["kind"], r["unit"]) for r in rows] == [("ingredient", "g"), ("consumable", "pcs"), ("", "pcs")]


def test_a_wrong_file_is_refused_and_reading_is_open_while_waiting():
    with pytest.raises(hosp.HospError):
        sheets.read_file("menu", b"Foo,Bar\n1,2\n", "x.csv")
    with pytest.raises(hosp.HospError):
        sheets.read_file("menu", b"x", "x.pdf")
    db = Db(organisations=[{"id": "o1", "approval_status": "pending"}])
    assert approval.blocked(db, "o1", "/api/v1/hospitality/setup-plan/read", "POST") is False
