"""HOSP-8e: a photo for each menu item."""
import io

import pytest
from PIL import Image

from app.services import hospitality_media_service as media
from tests.unit.test_hosp_2a import ORG, USER, DB, book, client, d, env, fixed_today, _payload  # noqa: F401
from tests.unit.test_hosp_6a import fake_stock  # noqa: F401


def jpeg(w=2400, h=1600):
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (200, 90, 30)).save(buf, format="JPEG")
    return buf.getvalue()


@pytest.fixture
def store(monkeypatch):
    saved, removed = {}, []
    monkeypatch.setattr(media, "_put", lambda db, path, data: saved.setdefault(path, data) and f"https://cdn.test/catalog/{path}")
    monkeypatch.setattr(media, "_remove", lambda db, path: removed.append(path))
    return saved, removed


def test_manager_adds_replaces_and_clears_a_dish_photo(client, store, fake_stock):
    saved, removed = store
    db, prop, *_ = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    mid = client.post(f"{base}/menu", json={"name": "Pepper soup", "price_kobo": 450000}).json()["data"]["id"]
    assert client.get(f"{base}/menu").json()["data"][0]["photo"] is None
    r = client.post(f"/api/v1/hospitality/menu/{mid}/photo", files={"file": ("a.jpg", jpeg(), "image/jpeg")})
    assert r.status_code == 200 and r.json()["data"]["photo"].startswith("https://cdn.test/catalog/menu-photos/")
    first = next(iter(saved))
    assert max(Image.open(io.BytesIO(saved[first])).size) <= 1600                      # re-drawn, not the original
    r2 = client.post(f"/api/v1/hospitality/menu/{mid}/photo", files={"file": ("b.jpg", jpeg(800, 600), "image/jpeg")})
    assert r2.status_code == 200 and r2.json()["data"]["photo"] != r.json()["data"]["photo"]
    assert first in removed                                                            # the old file is deleted
    assert client.get(f"{base}/menu").json()["data"][0]["photo"] == r2.json()["data"]["photo"]
    assert client.delete(f"/api/v1/hospitality/menu/{mid}/photo").json()["data"]["photo"] is None


def test_only_managers_can_change_dish_photos_and_bad_files_are_refused(client, store, fake_stock):
    db, prop, *_ = client.env
    base = f"/api/v1/hospitality/properties/{prop['id']}"
    mid = client.post(f"{base}/menu", json={"name": "Suya", "price_kobo": 500000}).json()["data"]["id"]
    bad = client.post(f"/api/v1/hospitality/menu/{mid}/photo", files={"file": ("a.txt", b"not a photo", "text/plain")})
    assert bad.status_code == 422
    client.state["org"] = _payload("sales_agent", {"front_desk": True})
    assert client.post(f"/api/v1/hospitality/menu/{mid}/photo", files={"file": ("a.jpg", jpeg(), "image/jpeg")}).status_code == 403
    assert client.delete(f"/api/v1/hospitality/menu/{mid}/photo").status_code == 403


def test_a_photo_of_another_business_menu_item_is_not_found(client, store, fake_stock):
    r = client.post("/api/v1/hospitality/menu/99999999-9999-4999-8999-999999999999/photo", files={"file": ("a.jpg", jpeg(), "image/jpeg")})
    assert r.status_code == 404


def test_room_qr_can_be_shown_smaller_without_being_cropped():
    from app.services import hospitality_roomorder_service as ro
    svg = ro.qr_svg("https://opsra.com.ng/room/AbCdEfGhIjKlMnOpQrSt").decode()
    import re
    w, h = re.search(r'width="(\d+)" height="(\d+)"', svg).groups()
    assert f'viewBox="0 0 {w} {h}"' in svg                         # without it, resizing crops the code
    assert svg.count("viewBox") == 1
