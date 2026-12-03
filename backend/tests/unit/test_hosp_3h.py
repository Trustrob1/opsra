"""HOSP-3h: the hotel's own look on the booking page, tagged links and a QR code, and the website button or bar."""
import io

import pytest
from PIL import Image

from app.services import hospitality_media_service as media
from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from app.services import hospitality_share_service as share
from tests.unit.test_hosp_2a import ORG, USER, d, env, fixed_today  # noqa: F401
from tests.unit.test_hosp_3 import web, api, guest, fake_receipts, Paystack  # noqa: F401


def png(w=1200, h=600, alpha=0):
    buf = io.BytesIO()
    Image.new("RGBA", (w, h), (200, 30, 30, alpha)).save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture
def store(monkeypatch):
    saved, removed = {}, []
    monkeypatch.setattr(share, "_put_logo", lambda db, path, data: saved.setdefault(path, data) and f"https://cdn.test/catalog/{path}")
    monkeypatch.setattr(media, "_remove", lambda db, path: removed.append(path))
    return saved, removed


# ------------------------------------------------------------------ branding
def test_colour_is_checked_and_saved_in_capitals(web):
    db, prop, *_ = web
    assert share.update_branding(db, ORG, prop["id"], {"color": "#1b5e20"})["color"] == "#1B5E20"
    for bad in ("red", "#12345", "#GGGGGG", "1B5E20", "#1B5E20;x"):
        with pytest.raises(hosp.HospError):
            share.update_branding(db, ORG, prop["id"], {"color": bad})
    assert share.update_branding(db, ORG, prop["id"], {"color": ""})["color"] is None          # back to Opsra blue


def test_the_public_page_carries_the_brand(web):
    db, prop, *_ = web
    share.update_branding(db, ORG, prop["id"], {"color": "#0A7A5C", "hide_opsra": True})
    b = online.public_property(db, "palm-hotel")["brand"]
    assert b == {"logo_url": None, "color": "#0A7A5C", "hide_opsra": True}   # the web fixture allows every plan feature


def test_logo_keeps_its_transparency_and_is_made_small(web, store):
    db, prop, *_ = web
    saved, _ = store
    out = share.set_logo(db, ORG, prop["id"], png(3000, 1500))
    path = next(iter(saved))
    assert out["logo_url"] == f"https://cdn.test/catalog/{path}" and path.startswith("hotel-media/") and path.endswith(".png")
    img = Image.open(io.BytesIO(saved[path]))
    assert img.format == "PNG" and img.mode == "RGBA" and img.size[0] <= 640 and img.size[1] <= 240
    assert img.getpixel((0, 0))[3] == 0                                                           # still see-through


def test_a_new_logo_replaces_and_removes_the_old_file(web, store):
    db, prop, *_ = web
    saved, removed = store
    share.set_logo(db, ORG, prop["id"], png(300, 100))
    first = next(iter(saved))
    share.set_logo(db, ORG, prop["id"], png(300, 100))
    assert removed == [first]
    share.remove_logo(db, ORG, prop["id"])
    assert len(removed) == 2 and share.get_branding(db, ORG, prop["id"])["logo_url"] is None


def test_bad_logo_files_are_refused(web, store):
    db, prop, *_ = web
    for bad in (b"", b"GIF89a....", b"%PDF-1.4", b"\x89PNG\r\n\x1a\n" + b"junk" * 20, b"x" * (4 * 1024 * 1024)):
        with pytest.raises(hosp.HospError):
            share.set_logo(db, ORG, prop["id"], bad)


# ------------------------------------------------------------------ share link, QR, website code
def test_links_are_tagged_and_the_qr_is_an_svg(web):
    db, prop, *_ = web
    v = share.share_view(db, ORG, prop["id"])
    assert v["ready"] and v["url"] == "https://app.test/stay/palm-hotel"
    assert {c["id"]: c["link"] for c in v["channels"]}["instagram"] == "https://app.test/stay/palm-hotel?s=instagram"
    svg = share.qr_svg(v["url"], "Front Desk!")
    assert svg.lstrip().startswith(b"<svg") and b"</svg>" in svg
    assert share.tagged_link(v["url"], "Front Desk!") == "https://app.test/stay/palm-hotel?s=frontdesk"


def test_website_codes_point_at_the_hotel_and_nothing_else(web):
    db, prop, *_ = web
    v = share.share_view(db, ORG, prop["id"])
    assert v["bar_code"] == '<script src="https://app.test/stay-widget.js" data-slug="palm-hotel" data-mode="bar" async></script>'
    assert 'data-mode="button"' in v["button_code"] and ORG not in v["bar_code"] and str(prop["id"]) not in v["bar_code"]


def test_nothing_to_share_until_online_booking_is_on(web):
    db, prop, *_ = web
    online.update_online(db, ORG, prop["id"], {"enabled": False})
    v = share.share_view(db, ORG, prop["id"])
    assert not v["ready"] and v["channels"] == [] and v["bar_code"] == ""


def test_the_booking_remembers_which_link_it_came_from(web):
    db, prop, std, *_ = web
    h = online.hold(db, "palm-hotel", guest(std, src="Insta gram!"))
    row = next(r for r in db.t["reservations"] if r.get("online_token_hash"))
    assert row["online_source"] == "instagram" and h["pay_url"]
    h2 = online.hold(db, "palm-hotel", guest(std, ci=5, co=6, email="b@example.com", src="<script>"))
    assert [r for r in db.t["reservations"] if r.get("online_token_hash")][-1]["online_source"] == "script"


# ------------------------------------------------------------------ the widget on someone else's website
def test_widget_config_is_small_and_public(web):
    db, prop, *_ = web
    share.update_branding(db, ORG, prop["id"], {"color": "#0A7A5C"})
    cfg = share.widget_config(db, "palm-hotel", "https://www.palmhotel.com")
    assert cfg == {"name": prop["name"], "url": "https://app.test/stay/palm-hotel", "color": "#0A7A5C"}


def test_widget_config_is_hidden_when_booking_is_off(web):
    db, prop, *_ = web
    online.update_online(db, ORG, prop["id"], {"enabled": False})
    with pytest.raises(Exception):
        share.widget_config(db, "palm-hotel", "https://www.palmhotel.com")


def test_seen_is_recorded_for_other_websites_only():
    calls = []

    class T:
        def upsert(self, row, on_conflict=None): calls.append(row); return self
        def execute(self): return self

    class DB:
        def table(self, n): return T()
    share._SEEN.clear()
    share.record_seen(DB(), "o", "p", "https://Hotel.Example.com/page", own_hosts=("app.test",))
    share.record_seen(DB(), "o", "p", "https://hotel.example.com", own_hosts=("app.test",))       # same site again: one write
    share.record_seen(DB(), "o", "p", "https://app.test", own_hosts=("app.test",))                # our own page is not a website install
    share.record_seen(DB(), "o", "p", "javascript:alert(1)", own_hosts=("app.test",))
    assert [c["host"] for c in calls] == ["hotel.example.com"]


def test_the_email_for_the_web_person_has_the_code_and_the_note():
    sub, body = share.install_email("Palm Hotel", "Put it on the home page", "<script src=x></script>", "https://app.test/stay/palm-hotel")
    assert "Palm Hotel" in sub and "<script src=x></script>" in body and "home page" in body and "https://app.test/stay/palm-hotel" in body


# ------------------------------------------------------------------ routes
def test_routes(api, monkeypatch):
    client, (db, prop, std, *_rest) = api
    pid = prop["id"]
    r = client.get("/api/v1/public/stay/palm-hotel/widget", headers={"origin": "https://www.palmhotel.com"})
    assert r.status_code == 200 and r.json()["data"]["url"] == "https://app.test/stay/palm-hotel"
    assert r.headers["access-control-allow-origin"] == "*"                                        # any hotel website may ask
    off = client.get("/api/v1/public/stay/no-such-hotel/widget")
    assert off.status_code == 404 and off.headers["access-control-allow-origin"] == "*"
    assert client.patch(f"/api/v1/hospitality/properties/{pid}/branding", json={"color": "#0A7A5C"}).json()["data"]["color"] == "#0A7A5C"
    assert client.patch(f"/api/v1/hospitality/properties/{pid}/branding", json={"color": "nope"}).status_code == 422
    assert client.patch(f"/api/v1/hospitality/properties/{pid}/branding", json={"extra": 1}).status_code == 422
    s = client.get(f"/api/v1/hospitality/properties/{pid}/share").json()["data"]
    assert s["ready"] and s["bar_code"]
    q = client.get(f"/api/v1/hospitality/properties/{pid}/share/qr.svg?s=poster&download=true")
    assert q.status_code == 200 and q.headers["content-type"].startswith("image/svg+xml") and "booking-qr-poster.svg" in q.headers["content-disposition"]
    sent = []
    import app.services.site_addon_billing_service as sab
    monkeypatch.setattr(sab, "_send_email", lambda to, subject, text: sent.append((to, text)) or True)
    assert client.post(f"/api/v1/hospitality/properties/{pid}/share/email", json={"to_email": "web@agency.ng", "note": "hi"}).status_code == 200
    assert sent and "stay-widget.js" in sent[0][1]
    assert client.post(f"/api/v1/hospitality/properties/{pid}/share/email", json={"to_email": "nope"}).status_code == 422


# ------------------------------------------------------------------ hiding the Opsra name is a paid add-on (HOSP-3i)
def test_hiding_the_opsra_name_needs_the_add_on(web, monkeypatch):
    db, prop, *_ = web
    seen = []
    monkeypatch.setattr(share.plan_gate, "allowed", lambda db_, org, key: seen.append(key) or key != "hotel_branding")
    with pytest.raises(hosp.HospError) as e:
        share.update_branding(db, ORG, prop["id"], {"hide_opsra": True})
    assert "paid add-on" in e.value.message and "hotel_branding" in seen
    out = share.update_branding(db, ORG, prop["id"], {"color": "#0A7A5C"})                       # logo and colour stay free
    assert out["color"] == "#0A7A5C" and out["hide_opsra"] is False and out["hide_opsra_allowed"] is False
    assert share.update_branding(db, ORG, prop["id"], {"hide_opsra": False})["hide_opsra"] is False   # turning it off is always allowed


def test_a_lapsed_add_on_brings_the_line_back(web, monkeypatch):
    db, prop, *_ = web
    share.update_branding(db, ORG, prop["id"], {"hide_opsra": True})                             # add-on active (web fixture allows everything)
    assert online.public_property(db, "palm-hotel")["brand"]["hide_opsra"] is True
    monkeypatch.setattr(share.plan_gate, "allowed", lambda db_, org, key: key != "hotel_branding")
    assert online.public_property(db, "palm-hotel")["brand"]["hide_opsra"] is False             # saved choice kept, but not honoured
    monkeypatch.setattr(share.plan_gate, "allowed", lambda db_, org, key: True)
    assert online.public_property(db, "palm-hotel")["brand"]["hide_opsra"] is True              # renew and it is back


def test_the_add_on_is_registered_as_a_priced_account_add_on():
    from app.services import site_feature_registry as reg
    assert "hotel_branding" in reg.ADDON_KEYS and reg.FEATURES["hotel_branding"]["group"] == "addon" and reg.FEATURES["hotel_branding"]["built"]
    assert reg.scope_of("hotel_branding") == "account"
