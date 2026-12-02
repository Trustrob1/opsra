"""SALES-DEDUPE-1 — one name per rep; no sale counted from both the sheet and its invoice."""
from unittest.mock import MagicMock

import pytest

from app.services import sales_dedupe_service as dd
from app.services import sales_import_service as sis

USERS = [
    {"id": "u-aishat", "full_name": "Aishat Abdulazeez", "email": "a@x.com", "team": None},
    {"id": "u-cec", "full_name": "Cecilia Ajie", "email": "c@x.com", "team": "Lagos"},
    {"id": "u-ebere", "full_name": "Eberechi Ugbaja", "email": "e@x.com", "team": None},
    {"id": "u-eze", "full_name": "Eze Brown Oluchukwu", "email": "eb@x.com", "team": None},
    {"id": "u-ezinne", "full_name": "Ezinne Mercy", "email": "ez@x.com", "team": None},
    {"id": "u-funmi", "full_name": "Funmilayo Abogoh", "email": "f@x.com", "team": None},
    {"id": "u-mary", "full_name": "Maryanne Nwachukwu", "email": "m@x.com", "team": None},
    {"id": "u-tolu", "full_name": "Olukoya Toluwalope", "email": "t@x.com", "team": None},
    {"id": "u-uk1", "full_name": "Ukairo Dickson Ikechukwu ", "email": "u1@x.com", "team": None},
    {"id": "u-uk2", "full_name": "Ukairo Emmanuel Chinoyerem", "email": "u2@x.com", "team": None},
]


@pytest.mark.parametrize("raw,expected", [
    ("Aishat", "u-aishat"), ("Cecilia", "u-cec"), ("cecilia ajie", "u-cec"), ("Ebere", "u-ebere"),
    ("Ezinne", "u-ezinne"), ("Funmi", "u-funmi"), ("Maryanne", "u-mary"), ("maryanne", "u-mary"),
    ("Mary Anne", "u-mary"), ("Tolu", "u-tolu"), ("Olukoya Toluwalope", "u-tolu"),
    ("Ukairo", None),          # two people fit: keep the text
    ("Ez", None),              # too short
    ("Chioma", None), ("", None), (None, None),
])
def test_resolve_rep(raw, expected):
    u = dd.resolve_rep(raw, USERS)
    assert (u["id"] if u else None) == expected


def test_system_users_never_match():
    db = MagicMock()
    db.table.return_value.select.return_value.eq.return_value.execute.return_value = MagicMock(data=[
        {"id": "ai", "full_name": "AI Agent", "email": "ai-agent+o@system.opsra.internal"},
        {"id": "u", "full_name": "Aishat Abdulazeez", "email": "a@x.com"},
    ])
    users = dd.org_users(db, "org")
    assert [u["id"] for u in users] == ["u"]


class FakeDB:
    """Just enough of the supabase chain for direct_sales / users lookups and deletes."""

    def __init__(self, sales=None, users=None):
        self.sales = list(sales or [])
        self.users = list(users or [])
        self.deleted = []

    def table(self, name):
        return _Q(self, name)


class _Q:
    def __init__(self, db, name):
        self.db, self.name, self.f, self.mode, self.ins = db, name, [], "select", None
        self.slice = None

    def select(self, *_a, **_k):
        return self

    def delete(self):
        self.mode = "delete"
        return self

    def eq(self, col, val):
        self.f.append(lambda r: r.get(col) == val)
        return self

    def order(self, *_a, **_k):
        return self

    def range(self, a, b):
        self.slice = (a, b + 1)
        return self

    def in_(self, col, vals):
        vals = set(vals)
        self.f.append(lambda r: str(r.get(col))[:10] in vals)
        return self

    def execute(self):
        rows = self.db.users if self.name == "users" else self.db.sales
        hit = [r for r in rows if all(f(r) for f in self.f)]
        if self.slice:
            hit = hit[self.slice[0]:self.slice[1]]
        if self.mode == "delete":
            for r in hit:
                self.db.sales.remove(r)
                self.db.deleted.append(r)
        return MagicMock(data=hit)


def _sale(i, src, rep, amount, day="2026-11-26", region="Lagos Sales", org="org"):
    return {"id": i, "org_id": org, "import_source": src, "rep_name": rep, "amount": amount,
            "sale_date": day, "region": region}


def test_drop_invoice_copies_is_count_based():
    db = FakeDB(sales=[
        _sale("i1", "invoice", "Cecilia Ajie", 1125000),
        _sale("i2", "invoice", "Cecilia Ajie", 1125000),
        _sale("x", "invoice", "Cecilia Ajie", 1125000, org="other"),
    ])
    sheet = [dict(_sale(None, "txn_sheets", "Cecilia Ajie", 1125000.0), customer_name=c)
             for c in ("olabisi", "jea", "wasiu")]
    keep, skipped = dd.drop_invoice_copies(db, "org", sheet)
    assert len(skipped) == 2 and len(keep) == 1


def test_drop_invoice_copies_needs_same_day_region_rep_amount():
    db = FakeDB(sales=[_sale("i1", "invoice", "Cecilia Ajie", 485000)])
    for change in ({"sale_date": "2026-11-27"}, {"region": "Abuja Sales"}, {"rep_name": "Tolu"},
                   {"amount": 500000}):
        row = {**_sale(None, "txn_sheets", "Cecilia Ajie", 485000), **change}
        keep, skipped = dd.drop_invoice_copies(db, "org", [row])
        assert keep == [row] and skipped == []


def test_remove_sheet_copies_deletes_only_matching_sheet_rows():
    db = FakeDB(sales=[
        _sale("s1", "txn_sheets", "Cecilia Ajie", 485000),
        _sale("s2", "txn_sheets", "Cecilia Ajie", 485000),
        _sale("s3", "txn_sheets", "Cecilia Ajie", 500000),
        _sale("s4", "txn_sheets", "Cecilia Ajie", 485000, org="other"),
        _sale("i0", "invoice", "Cecilia Ajie", 485000),
    ])
    n = dd.remove_sheet_copies(db, "org", [_sale("new", "invoice", "Cecilia Ajie", 485000.0)])
    assert n == 1
    assert [r["id"] for r in db.deleted] == ["s1"]
    assert {r["id"] for r in db.sales} == {"s2", "s3", "s4", "i0"}


def test_remove_sheet_copies_never_raises():
    db = MagicMock()
    db.table.side_effect = RuntimeError("down")
    assert dd.remove_sheet_copies(db, "org", [_sale("i", "invoice", "X", 1)]) == 0


def test_txn_import_uses_staff_name_and_skips_invoice_copies():
    db = FakeDB(users=[{**u, "org_id": "org"} for u in USERS],
                sales=[_sale("i1", "invoice", "Cecilia Ajie", 485000)])
    rows_by_region = {"Lagos Sales": [
        {"sale_date": "2026-11-26", "rep_name_raw": "Cecilia", "customer_name": "banjo Daniel",
         "model": "clouds 4 by 6", "amount": "485,000"},
        {"sale_date": "2026-11-26", "rep_name_raw": "maryanne", "customer_name": "Ada",
         "model": "Elite Cool", "amount": "975000"},
        {"sale_date": "2026-11-26", "rep_name_raw": "Chioma", "customer_name": "Bo",
         "model": "Elite Cool", "amount": "975000"},
    ]}
    out = sis.validate_and_prepare_transaction_sales_rows(rows_by_region, "org", db, "txn_sheets", None)
    names = [(r["rep_name"], r["recorded_by"]) for r in out["valid_rows"]]
    assert names == [("Maryanne Nwachukwu", "u-mary"), ("Chioma", None)]
    assert out["invoice_copies"] == [{"sale_date": "2026-11-26", "region": "Lagos Sales",
                                      "rep_name": "Cecilia Ajie", "customer_name": "banjo Daniel",
                                      "amount": 485000.0}]


def test_invoice_sync_removes_the_sheet_copy(monkeypatch):
    from app.services import invoice_sales_service as iss
    calls = {}
    monkeypatch.setattr(iss.inv, "_one", lambda *a, **k: {"id": "inv1", "status": "paid"})
    monkeypatch.setattr(iss, "_settings", lambda *a, **k: {"sales_record_enabled": True})
    rows = [_sale(None, "invoice", "Cecilia Ajie", 485000)]
    monkeypatch.setattr(iss, "build_invoice_rows", lambda *a, **k: rows)
    monkeypatch.setattr(iss, "_insert", lambda db, r: len(r))
    monkeypatch.setattr(dd, "remove_sheet_copies", lambda db, org, r: calls.setdefault("rows", r) and 1)
    db = MagicMock()
    db.table.return_value.select.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(data=[])
    db.table.return_value.select.return_value.eq.return_value.eq.return_value.execute.return_value = MagicMock(data=[])
    db.table.return_value.select.return_value.eq.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(data=[])
    out = iss.sync_invoice(db, "org", "inv1")
    assert out["action"] == "added"
    assert calls["rows"] is rows


def test_txn_sync_skips_rows_already_in_sales_record():
    """Before SALES-DEDUPE-1 a second 'Sync now' re-inserted the whole sheet."""
    existing = [{"id": f"s{i}", "org_id": "org", "import_source": "txn_sheets",
                 "rep_name": "Maryanne Nwachukwu", "sale_date": "2026-11-20", "customer_name": "Ada",
                 "model": "Elite Cool", "amount": 975000.0} for i in range(1)]
    db = FakeDB(users=[{**u, "org_id": "org"} for u in USERS], sales=existing)
    row = {"sale_date": "2026-11-20", "rep_name_raw": "maryanne", "customer_name": "Ada",
           "model": "Elite Cool", "amount": "975000"}
    out = sis.validate_and_prepare_transaction_sales_rows({"Night Shift Sales": [row, dict(row)]},
                                                         "org", db, "txn_sheets", None)
    # one copy is already stored -> skipped; the second identical row is a new sale
    assert len(out["valid_rows"]) == 1
    assert len(out["duplicate_warnings"]) == 1


def test_txn_duplicate_check_pages_past_1000_rows():
    existing = [{"id": f"s{i:05d}", "org_id": "org", "import_source": "txn_sheets", "rep_name": "Tolu",
                 "sale_date": "2026-11-01", "customer_name": f"c{i}", "model": "M", "amount": 1.0}
                for i in range(1500)]
    db = FakeDB(users=[], sales=existing)
    rows = [{"sale_date": "2026-11-01", "rep_name_raw": "Tolu", "customer_name": "c1400",
             "model": "M", "amount": "1"}]
    out = sis.validate_and_prepare_transaction_sales_rows({"Night Shift Sales": rows}, "org", db, "txn_sheets", None)
    assert out["valid_rows"] == []
