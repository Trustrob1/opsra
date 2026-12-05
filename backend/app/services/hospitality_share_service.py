"""
app/services/hospitality_share_service.py
-----------------------------------------
HOSP-3h - make the booking page the hotel's own and put it where guests are.

  * branding      a logo (PNG kept transparent), one brand colour, and "hide the Opsra name"
  * share         the page link tagged by where it is used (instagram, qr, ...) and a QR code of it
  * website       a "Book now" button and a booking bar for a hotel that already has a website: one line of code
                  (the same pattern as the Chioma chat bubble); the bar sends guests to the hosted page with dates filled in
  * installed?    which websites have shown the button or bar, and an email for the person who looks after the website
"""
from __future__ import annotations

import io
import logging
import re
import time
from typing import Any, Optional

from app.services import hospitality_media_service as media
from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import reservation_service as rs
from app.services import webchat_embed_service as embed
from app.services import webchat_service as wc

logger = logging.getLogger(__name__)

BUCKET = media.BUCKET
LOGO_MAX_BYTES = 3 * 1024 * 1024
COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
DEFAULT_COLOR = "#2467E3"
MODES = ("bar", "button")
CHANNELS = ("instagram", "facebook", "google", "whatsapp", "email", "sms")


def _err(msg: str, field: str):
    return hosp._bad(msg, field)


# ---------------------------------------------------------------- branding
ADDON = "hotel_branding"        # the paid add-on that removes "Bookings powered by Opsra" (HOSP-3i); logo and colour stay free
ADDON_MESSAGE = "Hiding the Opsra name is a paid add-on. Open Billing to add it."


def brand_view(db, org_id: str, prop: dict) -> dict:
    """The look a guest sees. A saved 'hide' only counts while the add-on is active, so a lapsed add-on brings the line back."""
    hide = bool(prop.get("hide_opsra")) and plan_gate.allowed(db, org_id, ADDON)
    return {"logo_url": prop.get("brand_logo_url") or None, "color": prop.get("brand_color") or None, "hide_opsra": hide}


def get_branding(db, org_id: str, property_id: Any) -> dict:
    prop = hosp._property(db, org_id, property_id)
    return {**brand_view(db, org_id, prop), "default_color": DEFAULT_COLOR, "hide_opsra_allowed": plan_gate.allowed(db, org_id, ADDON)}


def update_branding(db, org_id: str, property_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    patch: dict = {}
    if "color" in body:
        c = str(body.get("color") or "").strip()
        if c and not COLOR_RE.match(c):
            raise _err("Use a colour like #1B5E20 (a # and six letters or numbers).", "color")
        patch["brand_color"] = c.upper() or None
    if body.get("hide_opsra") is not None:
        want = bool(body["hide_opsra"])
        if want and not plan_gate.allowed(db, org_id, ADDON):
            raise _err(ADDON_MESSAGE, "hide_opsra")
        patch["hide_opsra"] = want
    if patch:
        patch["updated_at"] = rs._now()
        db.table("properties").update(patch).eq("org_id", org_id).eq("id", str(prop["id"])).execute()
    return get_branding(db, org_id, property_id)


def clean_logo(data: bytes) -> bytes:
    if not data or len(data) > LOGO_MAX_BYTES:
        raise _err("The logo must be under 3 MB.", "file")
    head = data[:12]
    if not (head.startswith(b"\x89PNG\r\n\x1a\n") or head.startswith(b"\xff\xd8\xff") or (head[:4] == b"RIFF" and head[8:12] == b"WEBP")):
        raise _err("Use a PNG, JPG or WebP logo.", "file")
    try:
        from PIL import Image, ImageOps
        Image.MAX_IMAGE_PIXELS = 40_000_000
        img = Image.open(io.BytesIO(data))
        img.load()
        img = ImageOps.exif_transpose(img).convert("RGBA")
        img.thumbnail((640, 240))
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True)
        return buf.getvalue()
    except Exception:
        logger.info("hotel logo: unreadable", exc_info=True)
        raise _err("That logo could not be read. Try another file.", "file")


def _put_logo(db, path: str, data: bytes) -> str:
    db.storage.from_(BUCKET).upload(path=path, file=data, file_options={"content-type": "image/png", "upsert": "true"})
    return (db.storage.from_(BUCKET).get_public_url(path) or "").split("?")[0]


def set_logo(db, org_id: str, property_id: Any, data: bytes) -> dict:
    import secrets
    prop = hosp._property(db, org_id, property_id)
    png = clean_logo(data)
    path = f"hotel-media/{secrets.token_hex(16)}.png"
    url = _put_logo(db, path, png)
    db.table("properties").update({"brand_logo_url": url, "brand_logo_path": path, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", str(prop["id"])).execute()
    if prop.get("brand_logo_path"):
        media._remove(db, prop["brand_logo_path"])
    return get_branding(db, org_id, property_id)


def remove_logo(db, org_id: str, property_id: Any) -> dict:
    prop = hosp._property(db, org_id, property_id)
    db.table("properties").update({"brand_logo_url": None, "brand_logo_path": None, "updated_at": rs._now()}).eq("org_id", org_id).eq("id", str(prop["id"])).execute()
    if prop.get("brand_logo_path"):
        media._remove(db, prop["brand_logo_path"])
    return get_branding(db, org_id, property_id)


# ---------------------------------------------------------------- share
def tagged_link(url: str, source: Optional[str]) -> str:
    return f"{url}?s={wc.clean_source(source)}" if source else url


def share_view(db, org_id: str, property_id: Any) -> dict:
    on = online.get_online(db, org_id, property_id)
    url = on.get("url")
    ready = bool(on.get("enabled") and url)
    slug = on.get("slug")
    base = online.public_base()
    tag = lambda mode: (f'<script src="{base}/stay-widget.js" data-slug="{slug}" data-mode="{mode}" async></script>' if slug else "")   # noqa: E731
    return {"ready": ready, "url": url,
            "channels": [{"id": c, "link": tagged_link(url, c)} for c in CHANNELS] if ready else [],
            "bar_code": tag("bar") if ready else "", "button_code": tag("button") if ready else "",
            "seen": seen_list(db, org_id, property_id)}


def qr_svg(url: str, source: str = "qr") -> bytes:
    import segno
    buf = io.BytesIO()
    segno.make(tagged_link(url, source), error="m").save(buf, kind="svg", scale=10, border=2, dark="#0F1B2D", xmldecl=False)
    return buf.getvalue()


def clean_ref_source(v: Any) -> Optional[str]:
    s = re.sub(r"[^a-z0-9_-]", "", str(v or "").lower())[:30]
    return s or None


# ---------------------------------------------------------------- the website widget
_SEEN: dict = {}
SEEN_EVERY_S = 1800


def widget_config(db, slug: str, origin: Optional[str]) -> dict:
    """What stay-widget.js needs: the brand, the property name and the booking page address. Open to every website."""
    prop, org_id, _st = online._public_property(db, slug)
    record_seen(db, org_id, prop["id"], origin, own_hosts=(embed.clean_host(online.public_base()),))
    return {"name": prop.get("name"), "url": f"{online.public_base()}/stay/{prop.get('public_slug')}", "color": prop.get("brand_color") or DEFAULT_COLOR}


def record_seen(db, org_id: str, property_id: Any, origin: Optional[str], own_hosts: tuple = ()) -> None:
    try:
        host = embed.clean_host(origin)
        if not host or host in own_hosts:
            return
        k = (str(property_id), host)
        now = time.monotonic()
        last = _SEEN.get(k)
        if last is not None and last > now - SEEN_EVERY_S:      # (a missing key must not count: monotonic time is small just after a restart)
            return
        if len(_SEEN) > 2000:
            _SEEN.clear()
        _SEEN[k] = now
        db.table("hotel_widget_seen").upsert({"org_id": org_id, "property_id": str(property_id), "host": host, "last_seen_at": rs._now()},
                                             on_conflict="property_id,host").execute()
    except Exception:
        pass


def seen_list(db, org_id: str, property_id: Any, limit: int = 10) -> list:
    try:
        return rs._rows(db.table("hotel_widget_seen").select("host, first_seen_at, last_seen_at").eq("org_id", org_id)
                        .eq("property_id", str(property_id)).order("last_seen_at", desc=True).limit(limit).execute())
    except Exception:
        return []


def install_email(business: str, note: str, code: str, page: str) -> tuple:
    extra = f"\nA note from {business}:\n{note.strip()[:500]}\n" if (note or "").strip() else ""
    subject = f"Please add the {business} booking button to our website"
    body = (f"Hello,\n\n{business} would like guests to book rooms straight from its website. It is one line of code and takes about two minutes.\n{extra}\n"
            "WHAT TO DO\nPaste this line on the page where the booking bar or button should appear (for example the home page), where you want it to show. "
            "In most website builders this is an \"Embed\", \"HTML\" or \"custom code\" block:\n\n"
            f"{code}\n\n"
            "WHAT YOU WILL SEE\nA booking bar (dates and guests) or a Book now button in our colours. It opens our booking page, where the guest pays a deposit. "
            "Nothing else on the website changes, and nothing needs installing or paying for on your side.\n\n"
            f"Our booking page: {page}\n\nThank you!")
    return subject, body
