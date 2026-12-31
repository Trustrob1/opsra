"""
app/services/laundry_message_service.py
---------------------------------------
LAUNDRY-4 - bank details for transfers, and automatic WhatsApp updates.

A message goes out only when the owner has switched it on, the business's own WhatsApp number is connected and Meta
has approved the message's template. Each message is sent once for an order. Sending never blocks or fails the
order: until a template is approved, the Send on WhatsApp button on the order still works.
"""
from __future__ import annotations

import logging
import re
from typing import Any, Optional

from app.config import settings as config
from app.services import laundry_service as base
from app.services.laundry_service import LaundryError, _bad, _now, _rows

logger = logging.getLogger(__name__)

# key -> (template name, title, body, variables). Meta does not allow a body to end with a variable.
MESSAGES = {
    "received": ("laundry_order_received", "Order received",
                 "Hello {{1}}, we have your order {{2}}. Follow it here: {{3}} Thank you.", ["name", "order", "link"]),
    "picked_up": ("laundry_items_counted", "Items counted",
                  "Hello {{1}}, we have counted order {{2}}. Your total is {{3}}. Payment details are here: {{4}} Thank you.",
                  ["name", "order", "total", "link"]),
    "ready": ("laundry_order_ready", "Ready",
              "Hello {{1}}, your order {{2}} is ready. Follow it here: {{3}} Thank you.", ["name", "order", "link"]),
    "out": ("laundry_out_for_delivery", "Out for delivery",
            "Hello {{1}}, your order {{2}} is on the way to you. Follow it here: {{3}} Thank you.", ["name", "order", "link"]),
    "delivered": ("laundry_order_delivered", "Delivered",
                  "Hello {{1}}, your order {{2}} has been delivered. To order again, visit {{3}} Thank you.",
                  ["name", "order", "link"]),
}
BY_STATUS = {"picked_up": "picked_up", "ready": "ready", "out": "out", "delivered": "delivered"}


# ---------------------------------------------------------------- the owner's screen
def _connected(db, org_id: str) -> bool:
    from app.services.whatsapp_service import _get_org_wa_credentials
    phone_id, token, waba = _get_org_wa_credentials(db, org_id)
    return bool(phone_id and token and waba)


def _templates(db, org_id: str) -> dict:
    """name -> the newest template row of that name."""
    names = [m[0] for m in MESSAGES.values()]
    rows = _rows(db.table("whatsapp_templates").select("name, meta_status, meta_template_id, rejection_reason, created_at")
                 .eq("org_id", org_id).in_("name", names).execute())
    out: dict = {}
    for r in sorted(rows, key=lambda r: str(r.get("created_at") or "")):
        out[r["name"]] = r
    return out


def _state(row: Optional[dict]) -> str:
    if not row:
        return "not_sent"
    if row.get("meta_status") == "approved":
        return "approved"
    if row.get("meta_status") == "rejected":
        return "rejected"
    return "waiting" if row.get("meta_template_id") else "not_sent"


def get(db, org_id: str) -> dict:
    s = base.ensure_setup(db, org_id)
    on = set(s.get("wa_updates") or [])
    have = _templates(db, org_id)
    return {**{k: s.get(k) or "" for k in ("bank_name", "bank_account_name", "bank_account_number")},
            "whatsapp_connected": _connected(db, org_id),
            "messages": [{"key": k, "title": title, "text": body, "on": k in on, "state": _state(have.get(name)),
                          "reason": (have.get(name) or {}).get("rejection_reason")}
                         for k, (name, title, body, _v) in MESSAGES.items()]}


def save(db, org_id: str, data: dict) -> dict:
    base.ensure_setup(db, org_id)
    bank = " ".join(str(data.get("bank_name") or "").split())[:60]
    holder = " ".join(str(data.get("bank_account_name") or "").split())[:80]
    number = re.sub(r"[\s-]", "", str(data.get("bank_account_number") or ""))
    if bank or holder or number:
        if not bank:
            raise _bad("Enter the bank's name.", "bank_name")
        if not holder:
            raise _bad("Enter the account name.", "bank_account_name")
        if not re.fullmatch(r"\d{10}", number):
            raise _bad("A bank account number has 10 digits.", "bank_account_number")
    on = [k for k in MESSAGES if k in set(data.get("messages") or [])]
    db.table("laundry_settings").update({
        "bank_name": bank or None, "bank_account_name": holder or None, "bank_account_number": number or None,
        "wa_updates": on, "updated_at": _now()}).eq("org_id", org_id).execute()
    return get(db, org_id)


def submit(db, org_id: str, user_id: Optional[str]) -> dict:
    """Send to Meta each switched-on message that has not reached it yet."""
    from app.models.whatsapp import TemplateCreate
    from app.services import whatsapp_service as wa
    if not _connected(db, org_id):
        raise LaundryError("NOT_CONNECTED", "Connect the laundry's WhatsApp business number first.", 409)
    on = set(base.ensure_setup(db, org_id).get("wa_updates") or [])
    have = _templates(db, org_id)
    failed = []
    for key, (name, title, body, variables) in MESSAGES.items():
        if key not in on or _state(have.get(name)) != "not_sent":
            continue
        if have.get(name):   # saved earlier but Meta never received it
            db.table("whatsapp_templates").delete().eq("org_id", org_id).eq("name", name).execute()
        row = wa.create_template(db, org_id, user_id, TemplateCreate(name=name, category="utility", body=body, variables=variables))
        if not (row or {}).get("meta_template_id"):
            failed.append(title)
    out = get(db, org_id)
    out["failed"] = failed
    return out


# ---------------------------------------------------------------- sending
def _naira(v: Any) -> str:
    n = float(v or 0)
    return f"₦{n:,.0f}" if n == int(n) else f"₦{n:,.2f}"


def send(db, org_id: str, order_id: str, key: str) -> bool:
    """Never raises. True only when the message was handed to Meta."""
    try:
        rows = _rows(db.table("laundry_settings").select("slug, wa_updates").eq("org_id", org_id).limit(1).execute())
        if not rows or key not in (rows[0].get("wa_updates") or []):
            return False
        name, _title, _body, variables = MESSAGES[key]
        if _state(_templates(db, org_id).get(name)) != "approved":
            return False
        orders = _rows(db.table("laundry_orders").select("*").eq("org_id", org_id).eq("id", order_id).limit(1).execute())
        order = orders[0] if orders else None
        if not order or order.get("status") == "cancelled" or key in (order.get("wa_sent") or []):
            return False
        if not order.get("pickup_date") and key != "received":
            return False                                   # furniture visits: only the booking message fits
        if key == "picked_up" and order.get("has_quote"):
            return False                                   # no total to quote yet
        from app.services import credit_service
        if credit_service.template_block_reason(db, org_id, name):
            return False
        from app.services.whatsapp_service import _call_meta_send, _get_org_wa_credentials
        phone_id, token, _waba = _get_org_wa_credentials(db, org_id)
        if not phone_id or not token:
            return False
        site = str(config.FRONTEND_URL).rstrip("/")
        link = f"{site}/wash/{rows[0]['slug']}" if key == "delivered" else f"{site}/wash/order/{order['public_token']}"
        values = {"name": str(order.get("customer_name") or "there").split(" ")[0],
                  "order": f"L-{int(order['number']):04d}", "total": _naira(order.get("total")), "link": link}
        _call_meta_send(phone_id, {
            "messaging_product": "whatsapp", "to": str(order["customer_phone"]).lstrip("+"), "type": "template",
            "template": {"name": name, "language": {"code": "en"}, "components": [
                {"type": "body", "parameters": [{"type": "text", "text": values[v]} for v in variables]}]},
        }, token=token)
        db.table("laundry_orders").update({"wa_sent": [*(order.get("wa_sent") or []), key]}) \
            .eq("org_id", org_id).eq("id", order_id).execute()
        return True
    except Exception as exc:  # S14 - a message never blocks an order
        logger.warning("laundry whatsapp update failed org=%s key=%s: %s", org_id, key, exc)
        return False
