from app.services.invoice_sales_service import size_from_text

KNOWN = ["California king: 6/7 ft.", "Standard king: 6/6 ft.", "Double: 4.5/6 ft."]


def test_matches_known_size():
    assert size_from_text("Elite cool 6/7", KNOWN) == "California king: 6/7 ft."
    assert size_from_text("Holiday sleep 6/6", KNOWN) == "Standard king: 6/6 ft."
    assert size_from_text("Cloud 4.5/6", KNOWN) == "Double: 4.5/6 ft."


def test_unknown_size_kept_as_typed():
    assert size_from_text("Elite cool 5/6", KNOWN) == "5/6 ft."


def test_no_size_or_date_like_text():
    assert size_from_text("Hotel Pillow", KNOWN) is None
    assert size_from_text("Elite Cool 2024/25", KNOWN) is None
    assert size_from_text(None, KNOWN) is None
