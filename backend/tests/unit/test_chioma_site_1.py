"""CHIOMA-SITE-1: an imported site page that carries Opsra's chat bubble (widget.js from Opsra's own chat address) gets a
security policy that lets the bubble load, show Chioma, open the chat frame and fetch its settings. Any other script
address changes nothing."""
from __future__ import annotations

from unittest.mock import patch

from app.services import site_import_render as r

TAG = '<script src="https://opsra.com.ng/widget.js" data-key="wc_OadWbM5m4s3tBw5r" async></script>'


def _origins(html, base="https://opsra.com.ng", api="https://api.opsra.com.ng"):
    with patch("app.services.webchat_service.public_base", return_value=base), \
         patch.object(r, "public_api_base", return_value=api):
        return r.chat_widget_origins(html)


def _part(csp, name):
    return next(p for p in csp.split("; ") if p.startswith(name + " "))


def test_opsra_widget_gives_chat_and_api_origins():
    assert _origins("<body>" + TAG + "</body>") == ("https://opsra.com.ng", "https://api.opsra.com.ng")


def test_a_different_server_api_address_is_added_after_the_widget_default():
    assert _origins(TAG, api="https://opsra-eu.onrender.com") == ("https://opsra.com.ng", "https://api.opsra.com.ng",
                                                                   "https://opsra-eu.onrender.com")


def test_other_hosts_and_lookalikes_give_nothing():
    for src in ("https://evil.com/widget.js", "https://opsra.com.ng.evil.com/widget.js", "http://opsra.com.ng/widget.js",
                "https://opsra.com.ng/other.js", "//opsra.com.ng/widget.js", "https://opsra.com.ng/x/widget.js"):
        assert _origins(f'<script src="{src}" data-key="wc_abcdefgh"></script>') == (), src


def test_no_widget_or_no_chat_address_gives_nothing():
    assert _origins("<p>hello</p>") == ()
    assert _origins(TAG, base="") == ()
    assert _origins(TAG, base="http://localhost:5173") == ()


def test_policy_without_chat_is_unchanged():
    assert r.build_csp(["fonts.googleapis.com"]) == r.build_csp(["fonts.googleapis.com"], chat=())


def test_policy_with_chat_opens_only_the_four_places():
    plain = r.build_csp(["fonts.googleapis.com"])
    csp = r.build_csp(["fonts.googleapis.com"], chat=("https://opsra.com.ng", "https://api.opsra.com.ng"))
    assert "https://opsra.com.ng" in _part(csp, "script-src").split()
    assert "https://opsra.com.ng" in _part(csp, "img-src").split()
    assert "https://opsra.com.ng" in _part(csp, "frame-src").split()
    assert _part(csp, "connect-src") == "connect-src 'self' https://api.opsra.com.ng"
    for name in ("style-src", "font-src", "media-src", "form-action", "default-src", "object-src", "base-uri"):
        assert _part(csp, name) == _part(plain, name), name


def test_published_page_with_the_bubble_gets_the_allowance():
    design = {"skeleton_html": "<html><head></head><body>hi" + TAG + "</body></html>", "import_meta": {}}
    with patch.object(r, "page_paths", return_value=["index.html"]), \
         patch("app.services.webchat_service.public_base", return_value="https://opsra.com.ng"), \
         patch.object(r, "public_api_base", return_value="https://api.opsra.com.ng"):
        out = r.render_imported_page(None, design, ["fonts.googleapis.com"], export=True, domain="velorastudio.com.ng")
        plain = r.render_imported_page(None, {"skeleton_html": "<html><head></head><body>hi</body></html>", "import_meta": {}},
                                       ["fonts.googleapis.com"], export=True, domain="velorastudio.com.ng")
    assert "connect-src 'self' https://api.opsra.com.ng" in out
    assert "frame-src https://www.google.com https://maps.google.com https://www.youtube-nocookie.com https://docs.google.com https://opsra.com.ng" in out
    assert "connect-src 'self';" in plain and "opsra.com.ng" not in plain.split("Content-Security-Policy")[1].split(">")[0]
