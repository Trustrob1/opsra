"""LEDGER-2 - the guest's statement: rows, private link, PDF, email, check-out copy and the public page."""
import time
from datetime import date

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.database import get_supabase
from app.routers import public_statement
from app.services import folio_service as folio
from app.services import hosp_statement_service as st
from app.services import reservation_service as rs
from app.services.hospitality_service import HospError
from tests.unit.test_hk_fix_1 import ORG, USER, env, fixed_today, stay  # noqa: F401
from tests.unit.test_hosp_2b import fake_receipts  # noqa: F401


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("SECRET_KEY", "test-secret")


@pytest.fixture
def mail(monkeypatch):
    sent = []
    monkeypatch.setattr(st, "_deliver", sent.append)
    monkeypatch.setattr(st, "render_pdf", lambda s: (b"%PDF-1.4", f"Statement-{s['number']}.pdf"))
    return sent


def booking(env, email="ada@example.com"):
    db = env[0]
    r = stay(env)
    db.t["reservations"][0]["guest_email"] = email
    folio.record_payment(db, ORG, USER, r["id"], 20_000_000, "cash", advance=True)
    folio.add_entry(db, ORG, USER, r["id"], "extra", "Laundry", 500_000)
    return r


def test_rows_run_down_to_the_money_free_after_all_nights(env):  # noqa: F811
    db = env[0]
    r = booking(env)
    s = st.build(db, ORG, r["id"])
    f = folio.get_folio(db, ORG, r["id"])
    last = (s["coming"] or s["rows"])[-1]
    assert last["left_kobo"] == f["free_kobo"]
    assert s["rows"][-1]["left_kobo"] == f["left_kobo"]
    assert s["headline"] == {"tone": "left", "label": "Money left", "kobo": f["left_kobo"]}
    assert any(x["title"].startswith("Advance") for x in s["rows"])
    inside = db.t["reservations"][0]["status"] == "checked_in"     # TONIGHT-1: tonight counts once the guest is in
    assert len(s["coming"]) == (1 if inside else 2)


def test_voided_items_and_refund_reasons_are_not_on_the_guest_copy(env):  # noqa: F811
    db = env[0]
    r = booking(env)
    wrong = folio.add_entry(db, ORG, USER, r["id"], "extra", "Wrong item", 100_000)["entry"]
    folio.void_entry(db, ORG, USER, wrong["id"], "typed twice")
    folio.refund(db, ORG, USER, r["id"], 100_000, "cash", "staff only note")
    titles = [x["title"] for x in st.build(db, ORG, r["id"])["rows"]]
    assert "Wrong item" not in titles and "Money returned" in titles
    assert "staff only note" not in str(st.build(db, ORG, r["id"]))


def test_a_restaurant_charge_lists_its_dishes_and_charges(env):  # noqa: F811
    db = env[0]
    r = booking(env)
    e = folio.add_entry(db, ORG, USER, r["id"], "extra", "Restaurant order #7 (room 101)", 1_075_000)["entry"]
    db.t.setdefault("pos_orders", []).append({"id": "o1", "org_id": ORG, "folio_entry_id": e["id"],
                                              "charges": [{"name": "VAT", "percent": 7.5, "amount_kobo": 75_000, "inclusive": False}]})
    db.t.setdefault("pos_order_lines", []).extend([
        {"id": "l1", "org_id": ORG, "order_id": "o1", "name": "Jollof rice", "quantity": 2, "price_kobo": 500_000, "status": "served"},
        {"id": "l2", "org_id": ORG, "order_id": "o1", "name": "Taken off", "quantity": 1, "price_kobo": 1, "status": "void"}])
    row = next(x for x in st.build(db, ORG, r["id"])["rows"] if x["title"].startswith("Restaurant"))
    assert row["details"] == ["2 × Jollof rice  ₦10,000.00", "VAT 7.5%  ₦750.00"]


def test_the_link_expires_and_cannot_be_changed():
    rid = "11111111-2222-3333-4444-555555555555"
    t = st.make_token(rid)
    assert st.read_token(t) == rid
    assert st.read_token(t, now=time.time() + 31 * 86400) is None
    assert st.read_token(("A" if t[0] != "A" else "B") + t[1:]) is None
    assert st.read_token("x" * 48) is None and st.read_token("short") is None


def test_the_pdf_is_made_and_escapes_what_the_guest_typed(env):  # noqa: F811
    pytest.importorskip("weasyprint")
    db = env[0]
    r = booking(env)
    db.t["reservations"][0]["guest_name"] = "<img src=http://evil>"
    s = st.build(db, ORG, r["id"])
    assert "<img src=http://evil>" not in st.build_html(s)
    data, name = st.render_pdf(s)
    assert data.startswith(b"%PDF") and name.endswith(".pdf")


def test_email_goes_to_the_booking_address_at_most_three_times_an_hour(env, mail):  # noqa: F811
    db = env[0]
    r = booking(env)
    for _ in range(3):
        assert st.send_email(db, ORG, USER, r["id"], "someone@else.com")["sent_to"] == "ada@example.com"
    assert mail[0]["to"] == ["ada@example.com"] and mail[0]["attachments"] and "/st/" in mail[0]["text"]
    with pytest.raises(HospError) as e:
        st.send_email(db, ORG, USER, r["id"])
    assert e.value.status == 429 and len(mail) == 3


def test_a_typed_email_is_kept_on_a_booking_that_had_none(env, mail):  # noqa: F811
    db = env[0]
    r = booking(env, email=None)
    for bad in (None, "nonsense", "a@b.com, c@d.com"):
        with pytest.raises(HospError):
            st.send_email(db, ORG, USER, r["id"], bad)
    st.send_email(db, ORG, USER, r["id"], "new@example.com")
    assert rs._reservation(db, ORG, r["id"])["guest_email"] == "new@example.com"


def test_the_check_out_copy_never_raises(env, mail, monkeypatch):  # noqa: F811
    db = env[0]
    r = booking(env, email=None)
    st.send_after_check_out(db, ORG, USER, r["id"])
    assert mail == []                                 # nothing to send to
    db.t["reservations"][0]["guest_email"] = "ada@example.com"
    st.send_after_check_out(db, ORG, USER, r["id"])
    assert len(mail) == 1

    def boom(_msg):
        raise RuntimeError("down")
    monkeypatch.setattr(st, "_deliver", boom)
    st.send_after_check_out(db, ORG, USER, r["id"])    # swallowed


def test_share_gives_a_whatsapp_message_with_the_link(env):  # noqa: F811
    db = env[0]
    r = booking(env)
    db.t["reservations"][0]["guest_phone"] = "08030004821"
    out = st.share(db, ORG, r["id"])
    assert out["wa_link"] == "https://wa.me/2348030004821" and out["link"] in out["text"]


def test_the_public_page_needs_a_good_link_and_hides_ids(env):  # noqa: F811
    db = env[0]
    r = booking(env)
    app = FastAPI()
    app.include_router(public_statement.router, prefix="/api/v1")
    app.dependency_overrides[get_supabase] = lambda: db
    web = TestClient(app)
    ok = web.get(f"/api/v1/public/statements/{st.make_token(r['id'])}")
    assert ok.status_code == 200 and ok.headers["cache-control"] == "private, no-store"
    assert ORG not in ok.text and r["id"] not in ok.text
    assert web.get("/api/v1/public/statements/" + "x" * 48).status_code == 404
    assert web.get(f"/api/v1/public/statements/{st.make_token(r['id'], days=-1)}").status_code == 404
