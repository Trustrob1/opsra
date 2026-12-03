"""HOSP-3f: photos and a short video for the property and each room type."""
import io
import json

import pytest
from PIL import Image

from app.services import hospitality_media_service as media
from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from tests.unit.test_hosp_2a import ORG, USER, d, env, fixed_today  # noqa: F401
from tests.unit.test_hosp_3 import web, api, guest, fake_receipts, Paystack  # noqa: F401


def jpeg(w=3000, h=2000, fmt="JPEG"):
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (30, 90, 200)).save(buf, format=fmt)
    return buf.getvalue()


@pytest.fixture
def store(monkeypatch):
    saved, removed = {}, []
    monkeypatch.setattr(media, "_put", lambda db, path, data: saved.setdefault(path, data) and f"https://cdn.test/catalog/{path}")
    monkeypatch.setattr(media, "_remove", lambda db, path: removed.append(path))
    return saved, removed


# ------------------------------------------------------------------ photos
def test_a_photo_is_resized_and_stored_without_the_business_id_in_its_link(web, store):
    db, prop, std, *_ = web
    saved, _ = store
    out = media.add_photo(db, ORG, prop["id"], std["id"], jpeg())
    path = next(iter(saved))
    assert out["url"] == f"https://cdn.test/catalog/{path}" and path.startswith("hotel-media/") and ORG not in out["url"] and str(prop["id"]) not in out["url"]
    img = Image.open(io.BytesIO(saved[path]))
    assert img.format == "JPEG" and max(img.size) == 1600


def test_png_and_webp_are_accepted_and_other_files_refused(web, store):
    db, prop, std, *_ = web
    media.add_photo(db, ORG, prop["id"], std["id"], jpeg(800, 600, "PNG"))
    media.add_photo(db, ORG, prop["id"], std["id"], jpeg(800, 600, "WEBP"))
    for bad in (b"", b"GIF89a....", b"%PDF-1.4 hello", b"\xff\xd8\xff" + b"broken" * 10, b"x" * (13 * 1024 * 1024)):
        with pytest.raises(hosp.HospError):
            media.add_photo(db, ORG, prop["id"], std["id"], bad)


def test_the_photo_limits_hold_per_room_type_and_for_the_property(web, store):
    db, prop, std, suite, *_ = web
    for _ in range(media.MAX_PER_TYPE):
        media.add_photo(db, ORG, prop["id"], std["id"], jpeg(200, 200))
    with pytest.raises(hosp.HospError) as e:
        media.add_photo(db, ORG, prop["id"], std["id"], jpeg(200, 200))
    assert "10" in e.value.message
    media.add_photo(db, ORG, prop["id"], suite["id"], jpeg(200, 200))              # another type has its own ten
    for _ in range(media.MAX_PER_PROPERTY):
        media.add_photo(db, ORG, prop["id"], None, jpeg(200, 200))
    with pytest.raises(hosp.HospError):
        media.add_photo(db, ORG, prop["id"], None, jpeg(200, 200))


def test_a_room_type_from_another_property_is_refused(web, store):
    db, prop, std, *_ = web
    other = hosp.create_property(db, ORG, {"name": "Second"})
    with pytest.raises(hosp.HospError):
        media.add_photo(db, ORG, other["id"], std["id"], jpeg(200, 200))
    with pytest.raises(hosp.HospError):
        media.add_photo(db, ORG, prop["id"], "00000000-0000-0000-0000-00000000dead", jpeg(200, 200))


def test_reorder_makes_the_first_one_the_cover_and_delete_removes_the_file(web, store):
    db, prop, std, *_ = web
    _, removed = store
    a, b, c = (media.add_photo(db, ORG, prop["id"], std["id"], jpeg(200, 200)) for _ in range(3))
    got = media.reorder(db, ORG, prop["id"], std["id"], [c["id"], a["id"]])           # b was left out: it follows
    assert [p["id"] for p in next(t for t in got["types"] if t["id"] == std["id"])["photos"]] == [c["id"], a["id"], b["id"]]
    media.delete(db, ORG, a["id"])
    assert len(removed) == 1 and removed[0].startswith("hotel-media/")
    assert [p["id"] for p in media.list_media(db, ORG, prop["id"])["types"][0]["photos"]] == [c["id"], b["id"]]
    with pytest.raises(hosp.HospError):
        media.delete(db, ORG, a["id"])


# ------------------------------------------------------------------ video links
@pytest.mark.parametrize("url,expect", [
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", ("youtube", "dQw4w9WgXcQ")),
    ("youtu.be/dQw4w9WgXcQ?t=5", ("youtube", "dQw4w9WgXcQ")),
    ("https://m.youtube.com/shorts/dQw4w9WgXcQ", ("youtube", "dQw4w9WgXcQ")),
    ("https://www.youtube.com/embed/dQw4w9WgXcQ", ("youtube", "dQw4w9WgXcQ")),
    ("https://vimeo.com/123456789", ("vimeo", "123456789")),
    ("https://player.vimeo.com/video/123456789?h=abc", ("vimeo", "123456789")),
])
def test_youtube_and_vimeo_links_are_understood(url, expect):
    assert media.parse_video(url) == expect


@pytest.mark.parametrize("url", ["", "https://evil.example.com/watch?v=dQw4w9WgXcQ", "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
                                 "https://www.youtube.com/watch?v=short", "https://vimeo.com/abc", "javascript:alert(1)", "https://youtube.com/channel/UC123"])
def test_other_links_are_refused(url):
    with pytest.raises(hosp.HospError):
        media.parse_video(url)


def test_one_video_per_room_type_and_a_new_one_replaces_it(web, store):
    db, prop, std, *_ = web
    media.set_video(db, ORG, prop["id"], std["id"], "https://youtu.be/dQw4w9WgXcQ")
    out = media.set_video(db, ORG, prop["id"], std["id"], "https://vimeo.com/123456789")
    assert out["provider"] == "vimeo" and out["embed"] == "https://player.vimeo.com/video/123456789"
    assert len([r for r in db.t["hotel_media"] if r["kind"] == "video"]) == 1


# ------------------------------------------------------------------ the public page
def test_search_and_property_carry_photos_and_video_but_no_internal_ids(web, store):
    db, prop, std, suite, *_ = web
    p1 = media.add_photo(db, ORG, prop["id"], std["id"], jpeg(200, 200))
    media.add_photo(db, ORG, prop["id"], std["id"], jpeg(200, 200))
    media.add_photo(db, ORG, prop["id"], None, jpeg(200, 200))
    media.set_video(db, ORG, prop["id"], std["id"], "https://youtu.be/dQw4w9WgXcQ")
    out = online.search(db, "palm-hotel", d(1), d(3))
    s = next(t for t in out["types"] if t["name"] == "Standard")
    assert len(s["photos"]) == 2 and s["video"]["embed"] == "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
    assert next(t for t in out["types"] if t["name"] == "Suite")["photos"] == []
    pub = online.public_property(db, "palm-hotel")
    assert len(pub["photos"]) == 1 and pub["video"] is None
    text = json.dumps([out, pub])
    for secret in (p1["id"], str(prop["id"]), ORG, "storage_path", "video_ref"):
        assert secret not in text


# ------------------------------------------------------------------ routes
def test_media_routes_work_and_only_managers_change_things(api, store, monkeypatch):
    c, (db, prop, std, *_rest) = api
    base = f"/api/v1/hospitality/properties/{prop['id']}/media"
    r = c.post(f"{base}/photo", files={"file": ("room.jpg", jpeg(900, 600), "image/jpeg")}, data={"unit_type_id": str(std["id"])})
    assert r.status_code == 200 and r.json()["data"]["url"].startswith("https://cdn.test/")
    assert c.post(f"{base}/photo", files={"file": ("x.txt", b"hello", "text/plain")}).status_code == 422
    assert c.put(f"{base}/video", json={"url": "https://youtu.be/dQw4w9WgXcQ", "unit_type_id": str(std["id"])}).status_code == 200
    assert c.put(f"{base}/video", json={"url": "https://evil.test/x"}).status_code == 422
    listed = c.get(base).json()["data"]
    assert listed["types"][0]["photos"] and listed["types"][0]["video"]["provider"] == "youtube"
    pid = listed["types"][0]["photos"][0]["id"]
    assert c.put(f"{base}/order", json={"ids": [pid], "unit_type_id": str(std["id"])}).status_code == 200
    monkeypatch.setattr(hosp, "can_manage", lambda org: False)
    assert c.delete(f"/api/v1/hospitality/media/{pid}").status_code == 403
    assert c.post(f"{base}/photo", files={"file": ("a.jpg", jpeg(200, 200), "image/jpeg")}).status_code == 403
    assert c.get(base).status_code == 200
    monkeypatch.setattr(hosp, "can_manage", lambda org: True)
    assert c.delete(f"/api/v1/hospitality/media/{pid}").status_code == 200
