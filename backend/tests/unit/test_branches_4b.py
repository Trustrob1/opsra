"""BRANCHES-4b: a hotel receipt names the branch it was paid at, once there is more than one."""
from app.services import hospitality_service as hosp
from app.services import invoice_payment_service as pay
from app.services import invoice_pdf_service as pdf
from tests.unit.test_hosp_2a import ORG, DB

BIZ = {"business_name": "Feel Good", "address": "Head office", "phone": "0800"}


def _stay(db, prop):
    db.table("reservations").insert({"id": "r1", "org_id": ORG, "property_id": prop["id"]}).execute()
    return {"id": "p1", "reservation_id": "r1", "amount": 5000, "number": "RC-1"}


def test_the_branch_name_address_and_phone_go_on_the_receipt():
    db = DB()
    hosp.create_property(db, ORG, {"name": "One"})
    two = hosp.create_property(db, ORG, {"name": "Two", "address": "5 Allen Avenue", "city": "Ikeja", "phone": "0901"})
    d, settings = pay._with_branch(db, ORG, _stay(db, two), BIZ)
    assert (settings["branch_name"], settings["address"], settings["phone"]) == ("Two", "5 Allen Avenue, Ikeja", "0901")
    html = pdf.build_slip_html(d, settings)
    assert "Two" in html and "5 Allen Avenue" in html and "Head office" not in html


def test_one_branch_or_a_shop_receipt_is_unchanged():
    db = DB()
    one = hosp.create_property(db, ORG, {"name": "One", "address": "Somewhere"})
    assert pay._with_branch(db, ORG, _stay(db, one), BIZ)[1] == BIZ
    assert pay._with_branch(db, ORG, {"id": "p2"}, BIZ)[1] == BIZ
