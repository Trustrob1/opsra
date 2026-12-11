"""MENU-1 - in a hotel each job opens only its own screens, and the right people are told."""
from unittest.mock import patch

import pytest

from app.services import hotel_access as ha
from app.services import hotel_alerts as alerts
from app.utils.rbac import is_scoped_role


def user(template="customer_success", uid="u1", **perms):
    return {"id": uid, "org_id": "o1", "is_active": True, "roles": {"template": template, "permissions": perms}}


CHATS, SALES, STOCK = "/api/v1/conversations", "/api/v1/sales", "/api/v1/inventory"

# who may open chats, make a sale, manage stock, look stock up
CASES = [
    (user(front_desk=True),                  True,  True,  False, True),
    (user(pos_cashier=True),                 False, True,  False, True),
    (user(order_taker=True),                 False, False, False, False),
    (user(kitchen=True),                     False, False, False, False),
    (user(housekeeping=True),                False, False, False, False),
    (user(hk_supervisor=True),               False, False, False, False),
    (user(storekeeper=True),                 False, False, True,  True),
    (user("inventory_manager"),              False, False, True,  True),
    (user("finance"),                        False, True,  False, True),
    (user("support_agent"),                  False, False, False, False),
    (user("owner"),                          True,  True,  True,  True),
    (user("ops_manager"),                    True,  True,  True,  True),
    (user(manage_property_settings=True),    True,  True,  True,  True),
    (user(is_admin=True),                    True,  True,  True,  True),
]


@pytest.mark.parametrize("who,chats,money,stock,lookup", CASES)
def test_each_job_opens_only_its_own(who, chats, money, stock, lookup):
    assert ha.job_allows(who, CHATS) is chats
    assert ha.job_allows(who, "/api/v1/leads/abc/messages") is chats
    assert ha.job_allows(who, SALES) is money
    assert ha.job_allows(who, "/api/v1/invoices", "POST") is money
    assert ha.job_allows(who, STOCK) is stock
    assert ha.job_allows(who, "/api/v1/inventory/receive", "POST") is stock
    assert ha.job_allows(who, "/api/v1/inventory/availability") is lookup


def test_screens_everyone_keeps():
    cleaner = user(housekeeping=True)
    for path in ("/api/v1/hr/me", "/api/v1/notifications", "/api/v1/auth/me", "/api/v1/hospitality/overview",
                 "/api/v1/reports/management", "/api/v1/inventory-like"):
        assert ha.job_allows(cleaner, path) is True


def test_storekeeper_may_only_read_the_business_details():
    keeper = user(storekeeper=True)
    assert ha.job_allows(keeper, "/api/v1/invoices/settings", "GET") is True
    assert ha.job_allows(keeper, "/api/v1/invoices/settings", "PUT") is False


def test_only_hotels_are_restricted():
    cleaner = user(housekeeping=True)
    ha._verticals.clear()
    with patch("app.services.hospitality_service.get_vertical", return_value="general"):
        assert ha.blocked(object(), cleaner, CHATS) is False
    ha._verticals.clear()
    with patch("app.services.hospitality_service.get_vertical", return_value="hospitality") as look:
        assert ha.blocked(object(), cleaner, CHATS) is True
        assert ha.blocked(object(), cleaner, "/api/v1/hr/me") is False
        assert look.call_count == 1                       # not looked up for addresses nobody is refused
    ha._verticals.clear()


def test_front_desk_on_a_sales_role_sees_every_chat():
    assert is_scoped_role(user("sales_agent", front_desk=True)) is False
    assert is_scoped_role(user("sales_agent")) is True
    assert is_scoped_role(user("affiliate_partner", front_desk=True)) is True


class FakeTable:
    def __init__(self, db, name): self.db, self.name, self.row = db, name, None
    def select(self, *_): return self
    def eq(self, *_): return self
    def insert(self, row): self.row = row; return self
    def execute(self):
        if self.row is not None:
            self.db.sent.append(self.row)
        return type("R", (), {"data": self.db.users if self.name == "users" else []})()


class FakeDB:
    def __init__(self, users): self.users, self.sent = users, []
    def table(self, name): return FakeTable(self, name)


STAFF = [user("owner", "boss"), user(uid="fd", front_desk=True), user(uid="cash", pos_cashier=True), user(uid="wait", order_taker=True),
         user(uid="cook", kitchen=True), user(uid="clean", housekeeping=True)]


def told(fn):
    db = FakeDB(STAFF)
    with patch("app.routers.push_notifications.send_push_notification") as push, \
         patch("app.services.sales_points_service.rows", return_value=[]):
        fn(db)
    assert push.call_count == len(db.sent)                 # every alert also goes to the phone
    return sorted(r["user_id"] for r in db.sent), db.sent


def test_kitchen_hears_new_orders():
    ids, sent = told(lambda db: alerts.new_for_kitchen(db, "o1", {"id": "x", "table_name": "Table 4", "property_id": "p"}, [{"quantity": 2}, {"quantity": 1}], "wait"))
    assert ids == ["cook"]
    assert sent[0]["title"] == "New order: Table 4" and sent[0]["body"] == "3 items to make." and sent[0]["resource_type"] == "hosp-rb"


def test_waiter_hears_only_when_everything_is_ready():
    order = {"id": "x", "table_name": "Table 2", "opened_by": "wait"}
    assert told(lambda db: alerts.ready_to_carry(db, "o1", order, [{"status": "ready"}, {"status": "preparing"}], "cook"))[0] == []
    assert told(lambda db: alerts.ready_to_carry(db, "o1", order, [{"status": "ready"}, {"status": "void"}], "cook"))[0] == ["wait"]
    assert told(lambda db: alerts.ready_to_carry(db, "o1", order, [{"status": "ready"}], "wait"))[0] == []


def test_guest_calls_reach_the_right_desk():
    from app.services import hospitality_guest_calls as gc
    assert told(lambda db: gc._tell(db, "o1", "Room 1 wants reception", "x", None, "reception"))[0] == ["boss", "fd"]
    assert told(lambda db: gc._tell(db, "o1", "Table 1 needs you", "x", None, "bill"))[0] == ["boss", "cash", "wait"]


def test_guest_requests_split_between_housekeeping_and_desk():
    from app.services import hospitality_guest_services as gs
    assert told(lambda db: gs._tell(db, "o1", "towels", None, "housekeeping"))[0] == ["boss", "clean"]
    assert told(lambda db: gs._tell(db, "o1", "car wash", None, "service"))[0] == ["boss", "fd"]


def test_inventory_manager_keeps_my_work():
    from app.dependencies import inventory_only_blocked
    who = user("inventory_manager")
    assert inventory_only_blocked(who, "/api/v1/hr/me") is False
    assert inventory_only_blocked(who, "/api/v1/leads") is True


def test_guest_messages_reach_the_front_desk_only_in_hotels():
    for vertical, expected in (("hospitality", ["fd"]), ("general", [])):
        ha._verticals.clear()
        with patch("app.services.hospitality_service.get_vertical", return_value=vertical):
            assert told(lambda db: alerts.guest_needs_reply(db, "o1", "Complaint from Ada", "noisy", "c1"))[0] == expected
    ha._verticals.clear()
