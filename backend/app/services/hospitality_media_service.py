"""
backend/app/services/hospitality_media_service.py
HOSP-3f - photos and one short video for a property and for each room type, shown on the public booking page.

Photos: PNG/JPG/WebP up to 12 MB, turned upright, re-drawn (at most 1600 px, JPEG) which drops anything hidden in the file, and stored in
the public "catalog" bucket under a random name (no business id in the link). Up to 10 per room type and 12 for the property.
Video: a YouTube or Vimeo link only (no video files, no bandwidth cost); one per room type and one for the property. Only the provider and id
are kept, and the public embed address is built from them, so no guest ever gets an arbitrary link from here.
"""
from __future__ import annotations

import io
import logging
import re
import secrets
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse

from app.services import hospitality_service as hosp
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)
BUCKET = "catalog"
MAX_BYTES = 12 * 1024 * 1024
MAX_SIDE = 1600
MAX_PER_TYPE = 10
MAX_PER_PROPERTY = 12
_YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_VIMEO_ID = re.compile(r"^\d{5,12}$")


def _err(msg: str, field: Optional[str] = None, status: int = 422, code: str = "VALIDATION_ERROR") -> hosp.HospError:
    return hosp.HospError(code, msg, status, field)


# ---------------------------------------------------------------- storage (patched in tests)
def _put(db, path: str, data: bytes) -> str:
    db.storage.from_(BUCKET).upload(path=path, file=data, file_options={"content-type": "image/jpeg", "upsert": "true"})
    return (db.storage.from_(BUCKET).get_public_url(path) or "").split("?")[0]


def _remove(db, path: Optional[str]) -> None:
    if not path:
        return
    try:
        db.storage.from_(BUCKET).remove([path])
    except Exception:
        logger.warning("hotel media: could not remove %s", path, exc_info=True)


# ---------------------------------------------------------------- helpers
def _scope(db, org_id: str, property_id: Any, unit_type_id: Any) -> tuple:
    prop = hosp._property(db, org_id, property_id)
    if not unit_type_id:
        return prop, None
    ut = hosp._unit_type(db, org_id, unit_type_id)
    if str(ut["property_id"]) != str(prop["id"]):
        raise hosp._missing("Room type")
    return prop, str(ut["id"])


def _rows(db, org_id: str, property_id: Any) -> list:
    rows = rs._rows(db.table("hotel_media").select("*").eq("org_id", org_id).eq("property_id", str(property_id)).execute())
    rows.sort(key=lambda r: (int(r.get("position") or 0), str(r.get("created_at") or "")))
    return rows


def _in_scope(rows: list, unit_type_id: Optional[str], kind: str) -> list:
    return [r for r in rows if r["kind"] == kind and (str(r["unit_type_id"]) if r.get("unit_type_id") else None) == unit_type_id]


def parse_video(url: Any) -> tuple:
    """(provider, id) from a YouTube or Vimeo link, or a clear error."""
    raw = str(url or "").strip()
    if not raw or len(raw) > 300:
        raise _err("Paste a YouTube or Vimeo link.", "url")
    if "://" not in raw:
        raw = "https://" + raw
    try:
        u = urlparse(raw)
    except ValueError:
        raise _err("That doesn't look like a YouTube or Vimeo link.", "url")
    host = (u.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    parts = [p for p in u.path.split("/") if p]
    if host in ("youtube.com", "youtube-nocookie.com", "music.youtube.com"):
        vid = (parse_qs(u.query).get("v") or [None])[0] if parts[:1] == ["watch"] else (parts[1] if len(parts) > 1 and parts[0] in ("shorts", "embed", "live", "v") else None)
        if vid and _YT_ID.match(vid):
            return "youtube", vid
    elif host == "youtu.be" and parts and _YT_ID.match(parts[0]):
        return "youtube", parts[0]
    elif host in ("vimeo.com", "player.vimeo.com"):
        vid = next((p for p in parts if _VIMEO_ID.match(p)), None)
        if vid:
            return "vimeo", vid
    raise _err("That doesn't look like a YouTube or Vimeo link.", "url")


def video_view(row: Optional[dict]) -> Optional[dict]:
    if not row or row.get("kind") != "video":
        return None
    p, ref = row.get("video_provider"), row.get("video_ref")
    if p == "youtube" and ref and _YT_ID.match(ref):
        return {"provider": "youtube", "embed": f"https://www.youtube-nocookie.com/embed/{ref}", "thumb": f"https://img.youtube.com/vi/{ref}/hqdefault.jpg"}
    if p == "vimeo" and ref and _VIMEO_ID.match(ref):
        return {"provider": "vimeo", "embed": f"https://player.vimeo.com/video/{ref}", "thumb": None}
    return None


def clean_photo(data: bytes) -> bytes:
    if not data or len(data) > MAX_BYTES:
        raise _err("Each photo must be under 12 MB.", "file")
    head = data[:12]
    if not (head.startswith(b"\x89PNG\r\n\x1a\n") or head.startswith(b"\xff\xd8\xff") or (head[:4] == b"RIFF" and head[8:12] == b"WEBP")):
        raise _err("Use a PNG, JPG or WebP photo.", "file")
    try:
        from PIL import Image, ImageOps
        Image.MAX_IMAGE_PIXELS = 60_000_000
        img = Image.open(io.BytesIO(data))
        img.load()
        img = ImageOps.exif_transpose(img).convert("RGB")
        img.thumbnail((MAX_SIDE, MAX_SIDE))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=82, optimize=True, progressive=True)
        return buf.getvalue()
    except Exception:
        logger.info("hotel media: unreadable photo", exc_info=True)
        raise _err("That photo could not be read. Try another file.", "file")


def _view(rows: list, unit_type_id: Optional[str]) -> dict:
    photos = _in_scope(rows, unit_type_id, "photo")
    vids = _in_scope(rows, unit_type_id, "video")
    return {"photos": [{"id": r["id"], "url": r["url"]} for r in photos], "video": ({**video_view(vids[0]), "id": vids[0]["id"]} if vids and video_view(vids[0]) else None)}


# ---------------------------------------------------------------- staff
def list_media(db, org_id: str, property_id: Any) -> dict:
    prop = hosp._property(db, org_id, property_id)
    rows = _rows(db, org_id, prop["id"])
    return {"property": _view(rows, None),
            "types": [{"id": t["id"], "name": t["name"], **_view(rows, str(t["id"]))} for t in hosp.list_unit_types(db, org_id, prop["id"])],
            "limits": {"per_type": MAX_PER_TYPE, "per_property": MAX_PER_PROPERTY}}


def add_photo(db, org_id: str, property_id: Any, unit_type_id: Any, data: bytes) -> dict:
    prop, ut = _scope(db, org_id, property_id, unit_type_id)
    rows = _rows(db, org_id, prop["id"])
    mine = _in_scope(rows, ut, "photo")
    cap = MAX_PER_TYPE if ut else MAX_PER_PROPERTY
    if len(mine) >= cap:
        raise _err(f"You can add up to {cap} photos here. Remove one first.", "file")
    out = clean_photo(data)
    path = f"hotel-media/{secrets.token_hex(12)}.jpg"
    try:
        url = _put(db, path, out)
    except Exception:
        logger.error("hotel media: upload failed org=%s", org_id, exc_info=True)
        raise _err("Could not save the photo. Please try again.", "file", 503, "UPLOAD_FAILED")
    if not url.lower().startswith("https://"):
        raise _err("Could not save the photo. Please try again.", "file", 503, "UPLOAD_FAILED")
    pos = max([int(r.get("position") or 0) for r in mine] + [-1]) + 1
    row = rs._rows(db.table("hotel_media").insert({"org_id": org_id, "property_id": str(prop["id"]), "unit_type_id": ut, "kind": "photo", "url": url,
                                                  "storage_path": path, "position": pos, "created_at": rs._now()}).execute())[0]
    return {"id": row["id"], "url": url}


def set_video(db, org_id: str, property_id: Any, unit_type_id: Any, url: Any) -> dict:
    prop, ut = _scope(db, org_id, property_id, unit_type_id)
    provider, ref = parse_video(url)
    for old in _in_scope(_rows(db, org_id, prop["id"]), ut, "video"):
        db.table("hotel_media").delete().eq("org_id", org_id).eq("id", old["id"]).execute()
    row = rs._rows(db.table("hotel_media").insert({"org_id": org_id, "property_id": str(prop["id"]), "unit_type_id": ut, "kind": "video", "video_provider": provider,
                                                  "video_ref": ref, "position": 0, "created_at": rs._now()}).execute())[0]
    return {**video_view(row), "id": row["id"]}


def reorder(db, org_id: str, property_id: Any, unit_type_id: Any, ids: Any) -> dict:
    prop, ut = _scope(db, org_id, property_id, unit_type_id)
    if not isinstance(ids, list) or len(ids) > MAX_PER_PROPERTY:
        raise _err("Send the photos in the order you want.", "ids")
    mine = {str(r["id"]): r for r in _in_scope(_rows(db, org_id, prop["id"]), ut, "photo")}
    order = [str(i) for i in ids if str(i) in mine]
    order += [i for i in mine if i not in order]
    for n, mid in enumerate(order):
        db.table("hotel_media").update({"position": n}).eq("org_id", org_id).eq("id", mid).execute()
    return list_media(db, org_id, prop["id"])


def delete(db, org_id: str, media_id: Any) -> None:
    rows = rs._rows(db.table("hotel_media").select("*").eq("org_id", org_id).eq("id", str(media_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Photo")
    db.table("hotel_media").delete().eq("org_id", org_id).eq("id", rows[0]["id"]).execute()
    _remove(db, rows[0].get("storage_path"))


# ---------------------------------------------------------------- public (only urls and embeds; never ids)
def public_media(db, org_id: str, property_id: Any) -> dict:
    """{'property': {'photos': [url], 'video': {..}|None}, 'types': {type_id: same}}. Never raises: no media is not an error."""
    try:
        rows = _rows(db, org_id, property_id)
    except Exception:
        logger.warning("hotel media: public read failed org=%s", org_id, exc_info=True)
        rows = []

    def one(ut: Optional[str]) -> dict:
        vids = _in_scope(rows, ut, "video")
        v = video_view(vids[0]) if vids else None
        return {"photos": [r["url"] for r in _in_scope(rows, ut, "photo")], "video": v}

    types = {str(r["unit_type_id"]) for r in rows if r.get("unit_type_id")}
    return {"property": one(None), "types": {t: one(t) for t in types}}
