"""REPORT-2: WhatsApp is its own booking channel, named the same everywhere."""
from app.services import hospitality_report_service as hreport
from app.services import reservation_service as rs


def test_whatsapp_is_a_booking_channel():
    assert "whatsapp" in rs.SOURCES and "online" not in rs.SOURCES      # online stays for the public page only


def test_every_channel_has_a_name():
    assert set(rs.SOURCES) | {"online"} == set(hreport.SOURCE)
    assert hreport.SOURCE["staff"] == "Booked by staff" and hreport.SOURCE["whatsapp"] == "WhatsApp"
