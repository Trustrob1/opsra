"""
ACCOUNTS-1 - expenses: record -> approve -> mark paid. Money in naira.

Who (server-enforced):
  record   the owner, an admin, an operations manager, or a role with expenses_record. Someone who can only record sees their own.
  view_all the owner, an admin, an operations manager, expenses_view_all or expenses_approve.
  approve  the owner, an admin, expenses_approve, or an operations manager when the business lets managers approve.
           NOBODY approves or rejects their own expense.
  settings the owner, an admin or expenses_settings.
Nothing is ever deleted: an expense is cancelled with a reason. Cash from the till comes off that day's end of day, so a
till-cash expense can't be added to, or taken off, a day that is already closed.
"""
from __future__ import annotations

import io
import logging
import re
import secrets
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any, Optional
from uuid import uuid4

from app.services import inventory_service as stock
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)

BUCKET = "expense-receipts"
PHOTO_MAX = 8 * 1024 * 1024
PAID_FROM = ("till_cash", "petty_cash", "bank_transfer", "card")
PAID_FROM_LABEL = {"till_cash": "Till cash", "petty_cash": "Petty cash", "bank_transfer": "Bank transfer", "card": "Card"}
OUT_OF_TILL = ("waiting", "approved")          # the cash has left the drawer unless rejected or cancelled
VIEWS = ("all", "waiting", "to_pay", "paid", "rejected", "cancelled")
PERMS = ("expenses_record", "expenses_view_all", "expenses_approve", "expenses_settings", "cash_handle", "bills_record", "bills_pay")
DEFAULT_SETTINGS = {"day_ends_hour": 0, "approval_on": True, "approval_above": 50000, "approver": "owner_manager", "till_cash_on": True,
                    "petty_cash_on": False, "receipt_required_on": True, "receipt_above": 5000,
                    "petty_float": 0, "petty_warn_below": 0, "petty_keeper_id": None, "bank_accounts": [],
                    "bill_approval_on": True, "bill_remind_days": 3, "bill_remind_to": "owner_manager"}
HOTEL_DEPARTMENTS = ["Food and drinks", "Rooms", "Shared", "Owner costs"]
GENERAL_DEPARTMENTS = ["Operations", "Shared", "Owner costs"]
HOTEL_CATEGORIES = [("Food ingredients", "Food and drinks", "5100"), ("Drinks bought", "Food and drinks", "5110"),
                    ("Cooking gas", "Food and drinks", "5120"), ("Cleaning supplies", "Rooms", "5200"),
                    ("Guest toiletries", "Rooms", "5210"), ("Power and diesel", "Shared", "6100"), ("Repairs", "Shared", "6200"),
                    ("Internet and phone", "Shared", "6300"), ("Marketing", "Shared", "6400"), ("Office supplies", "Shared", "6500"),
                    ("Rent", "Owner costs", "7100")]
GENERAL_CATEGORIES = [("Cleaning supplies", "Operations", "5200"), ("Transport and delivery", "Operations", "5300"),
                      ("Power and diesel", "Shared", "6100"), ("Repairs", "Shared", "6200"), ("Internet and phone", "Shared", "6300"),
                      ("Marketing", "Shared", "6400"), ("Office supplies", "Shared", "6500"), ("Rent", "Owner costs", "7100")]


def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _err(message: str, field: Optional[str] = None, code: str = "VALIDATION_ERROR", status: int = 422) -> inv.InvoiceError:
    return inv.InvoiceError(code, message, status, field)


def _forbidden(message: str) -> inv.InvoiceError:
    return _err(message, None, "FORBIDDEN", 403)


def _audit(db, org_id: str, user_id, action: str, resource_id: str, new_value: Optional[dict] = None) -> None:
    try:
        db.table("audit_logs").insert({"org_id": org_id, "user_id": user_id, "action": action, "resource_type": "expense",
                                       "resource_id": resource_id, "new_value": new_value}).execute()
    except Exception as exc:  # S14: the audit must never undo the work
        logger.warning("expense audit failed org=%s action=%s: %s", org_id, action, exc)


def _fetch_all(build) -> list:
    """Every row of a query (PostgREST hands back at most 1,000 at a time)."""
    out: list = []
    start = 0
    while True:
        page = _rows(build().range(start, start + 999).execute())
        out.extend(page)
        if len(page) < 1000:
            return out
        start += 1000


def _amount(value, field: str, allow_zero: bool = False) -> Decimal:
    try:
        v = inv._money(value)
    except (InvalidOperation, ValueError, TypeError):
        raise _err("Enter an amount.", field)
    if v < 0 or (v == 0 and not allow_zero):
        raise _err("Enter an amount above zero." if not allow_zero else "An amount can't be negative.", field)
    if v > Decimal("10000000000"):
        raise _err("That amount is too large.", field)
    return v


def _text(value, limit: int, field: str, required: Optional[str] = None) -> Optional[str]:
    v = " ".join(str(value or "").split())[:limit]
    if required and not v:
        raise _err(required, field)
    return v or None


def naira(value) -> str:
    v = Decimal(str(value or 0))
    return f"₦{v:,.0f}" if v == v.to_integral_value() else f"₦{v:,.2f}"


# ───────────────────────────── who may do what ─────────────────────────────

def caps(org_ctx: dict, settings: Optional[dict] = None) -> dict:
    role = (org_ctx or {}).get("roles") or {}
    template = role.get("template") or ""
    p = role.get("permissions") or {}
    if template == "affiliate_partner":
        return {k: False for k in ("record", "view_all", "approve", "settings", "pay", "cash", "cash_view", "bills_record",
                                   "bills_pay", "bills_view", "approve_own")}
    boss = template == "owner" or p.get("is_admin") is True
    manager = template == "ops_manager"
    approver = (settings or DEFAULT_SETTINGS).get("approver")
    approve = boss or p.get("expenses_approve") is True or (manager and approver == "owner_manager")
    view_all = boss or manager or approve or p.get("expenses_view_all") is True
    # ACCOUNTS-2: petty cash, deposits and supplier bills
    cash = boss or manager or p.get("cash_handle") is True
    bills_record = boss or manager or p.get("bills_record") is True
    bills_pay = boss or manager or p.get("bills_pay") is True
    # approve_own: the owner has nobody above them, so their own entries wait in the queue and they may approve them
    return {"approve_own": template == "owner", "cash": cash, "cash_view": cash or view_all, "bills_record": bills_record, "bills_pay": bills_pay,
            "bills_view": bills_record or bills_pay or view_all,
            "record": boss or manager or p.get("expenses_record") is True,
            "view_all": view_all, "approve": approve,
            "settings": boss or p.get("expenses_settings") is True,
            "pay": boss or manager or approve}


def _require_access(c: dict) -> None:
    if not (c["record"] or c["view_all"] or c["settings"] or c["cash"] or c["bills_view"]):
        raise _forbidden("You don't have access to Accounts.")


# ───────────────────────────── settings and categories ─────────────────────────────

def get_settings(db, org_id: str) -> dict:
    rows = _rows(db.table("expense_settings").select("*").eq("org_id", org_id).limit(1).execute())
    row = rows[0] if rows else {}
    out = {k: (row.get(k) if row.get(k) is not None else v) for k, v in DEFAULT_SETTINGS.items()}
    for k in ("approval_above", "receipt_above", "petty_float", "petty_warn_below"):
        out[k] = float(out[k])
    out["bank_accounts"] = [str(x) for x in (out.get("bank_accounts") or [])]
    return out


def _business_name(db, org_id: str) -> str:
    try:
        rows = _rows(db.table("organisations").select("name").eq("id", org_id).limit(1).execute())
        return (rows[0].get("name") or "") if rows else ""
    except Exception as exc:
        logger.warning("expense: business name lookup failed org=%s: %s", org_id, exc)
        return ""


def _is_hotel(db, org_id: str) -> bool:
    try:
        rows = _rows(db.table("organisations").select("vertical").eq("id", org_id).limit(1).execute())
        return bool(rows) and rows[0].get("vertical") == "hospitality"
    except Exception as exc:
        logger.warning("expense: vertical lookup failed org=%s: %s", org_id, exc)
        return False


def list_categories(db, org_id: str, hotel: Optional[bool] = None) -> list:
    def build():
        return db.table("expense_categories").select("*").eq("org_id", org_id).order("code").order("name")
    rows = _fetch_all(build)
    if not rows:
        hotel = _is_hotel(db, org_id) if hotel is None else hotel
        for name, department, code in (HOTEL_CATEGORIES if hotel else GENERAL_CATEGORIES):
            try:
                db.table("expense_categories").insert({"id": str(uuid4()), "org_id": org_id, "name": name,
                                                       "department": department, "code": code, "is_active": True}).execute()
            except Exception:   # someone else seeded it at the same moment
                logger.info("expense: category already there org=%s name=%s", org_id, name)
        rows = _fetch_all(build)
    return [{"id": r["id"], "name": r["name"], "department": r.get("department") or "Shared", "code": r.get("code") or "",
             "is_active": r.get("is_active") is not False} for r in rows]


def _departments(hotel: bool, categories: list) -> list:
    out = list(HOTEL_DEPARTMENTS if hotel else GENERAL_DEPARTMENTS)
    for c in categories:
        if c["department"] not in out:
            out.append(c["department"])
    return out


def setup(db, org_ctx: dict) -> dict:
    org_id = org_ctx["org_id"]
    settings = get_settings(db, org_id)
    c = caps(org_ctx, settings)
    _require_access(c)
    hotel = _is_hotel(db, org_id)
    categories = list_categories(db, org_id, hotel)
    methods = [m for m in PAID_FROM if not (m == "till_cash" and not settings["till_cash_on"])
               and not (m == "petty_cash" and not settings["petty_cash_on"])]
    staff = []
    if c["cash"] or c["settings"]:   # who looks after the box, and who took cash to the bank
        staff = [{"id": u["id"], "name": u.get("full_name") or u.get("email") or "Staff"}
                 for u in _rows(db.table("users").select("id, full_name, email").eq("org_id", org_id).order("full_name").execute())]
    out = {"me": {**c, "id": org_ctx.get("id"), "reports": stock.is_manager(org_ctx)}, "staff": staff, "settings": settings, "categories": categories,
           "departments": _departments(hotel, categories),
           "paid_from": [{"key": m, "label": PAID_FROM_LABEL[m]} for m in methods],
           "today": inv.today().isoformat(), "business": _business_name(db, org_id), "roles": []}
    if c["settings"]:
        roles = _rows(db.table("roles").select("id, name, template, permissions").eq("org_id", org_id).order("name").execute())
        for r in roles:
            t, p = r.get("template"), r.get("permissions") or {}
            if t == "affiliate_partner" or t == "inventory_manager":
                continue
            always = t in ("owner", "ops_manager") or p.get("is_admin") is True
            out["roles"].append({"id": r["id"], "name": r.get("name") or t, "always": always,
                                 "record": always or p.get("expenses_record") is True})
    return out


def save_settings(db, org_ctx: dict, data: dict) -> dict:
    org_id = org_ctx["org_id"]
    settings = get_settings(db, org_id)
    if not caps(org_ctx, settings)["settings"]:
        raise _forbidden("You can't change account settings.")
    row = {k: data[k] for k in DEFAULT_SETTINGS if data.get(k) is not None}
    if "petty_keeper_id" in data and not data.get("petty_keeper_id"):
        row["petty_keeper_id"] = None
    elif row.get("petty_keeper_id") and not _rows(db.table("users").select("id").eq("org_id", org_id)
                                                  .eq("id", row["petty_keeper_id"]).limit(1).execute()):
        raise _err("Choose someone on your team.", "petty_keeper_id")
    if "bank_accounts" in row:
        names: list = []
        for x in row["bank_accounts"]:
            n = _text(x, 60, "bank_accounts")
            if n and n.lower() not in [y.lower() for y in names]:
                if re.search(r"\d{7,}", n.replace(" ", "")):   # a name only: account numbers are never kept
                    raise _err("Give the account a name, without the account number.", "bank_accounts")
                names.append(n)
        row["bank_accounts"] = names[:20]
    if row.get("bill_remind_days") is not None and not 0 <= int(row["bill_remind_days"]) <= 30:
        raise _err("Remind between 0 and 30 days before.", "bill_remind_days")
    if row.get("bill_remind_to") not in (None, "owner", "owner_manager"):
        raise _err("Choose who is reminded.", "bill_remind_to")
    for k in ("approval_above", "receipt_above", "petty_float", "petty_warn_below"):
        if k in row:
            row[k] = float(_amount(row[k], k, allow_zero=True))
    if row.get("approver") not in (None, "owner", "owner_manager"):
        raise _err("Choose who approves.", "approver")
    full = {**settings, **row, "org_id": org_id, "updated_by": org_ctx.get("id"), "updated_at": inv._now_iso()}
    if _rows(db.table("expense_settings").select("org_id").eq("org_id", org_id).limit(1).execute()):
        db.table("expense_settings").update(full).eq("org_id", org_id).execute()
    else:
        db.table("expense_settings").insert(full).execute()

    chosen = data.get("record_role_ids")
    if chosen is not None:
        want = {str(x) for x in chosen}
        roles = _rows(db.table("roles").select("id, template, permissions").eq("org_id", org_id).execute())
        for r in roles:
            p = dict(r.get("permissions") or {})
            if r.get("template") in ("owner", "ops_manager", "affiliate_partner", "inventory_manager") or p.get("is_admin") is True:
                continue
            on = str(r["id"]) in want
            if (p.get("expenses_record") is True) != on:
                p["expenses_record"] = on
                db.table("roles").update({"permissions": p}).eq("org_id", org_id).eq("id", r["id"]).execute()
                _audit(db, org_id, org_ctx.get("id"), "expense.role_record", r["id"], {"expenses_record": on})
    _audit(db, org_id, org_ctx.get("id"), "expense.settings_saved", org_id, row)
    return setup(db, org_ctx)


def save_category(db, org_ctx: dict, data: dict, category_id: Optional[str] = None) -> list:
    org_id = org_ctx["org_id"]
    if not caps(org_ctx, get_settings(db, org_id))["settings"]:
        raise _forbidden("You can't change account settings.")
    existing = list_categories(db, org_id)
    current = next((c for c in existing if c["id"] == category_id), None)
    if category_id and not current:
        raise _err("That category was not found.", None, "NOT_FOUND", 404)
    base = current or {"name": "", "department": "Shared", "code": "", "is_active": True}
    row = {"name": _text(data.get("name", base["name"]), 60, "name", "Give the category a name."),
           "department": _text(data.get("department", base["department"]), 60, "department", "Choose a department."),
           "code": _text(data.get("code", base["code"]), 20, "code"),
           "is_active": bool(base["is_active"] if data.get("is_active") is None else data["is_active"])}
    if any(c["name"].lower() == row["name"].lower() and c["id"] != category_id for c in existing):
        raise _err("There is already a category with that name.", "name", "CONFLICT", 409)
    if category_id:
        db.table("expense_categories").update(row).eq("org_id", org_id).eq("id", category_id).execute()
    else:
        db.table("expense_categories").insert({**row, "id": str(uuid4()), "org_id": org_id}).execute()
    _audit(db, org_id, org_ctx.get("id"), "expense.category_saved", category_id or row["name"], row)
    return list_categories(db, org_id)


# ───────────────────────────── receipts (photos) ─────────────────────────────

def _clean_photo(data: bytes) -> bytes:
    if not data or len(data) > PHOTO_MAX:
        raise _err("The photo must be under 8 MB.", "file")
    head = data[:12]
    if not (head.startswith(b"\x89PNG\r\n\x1a\n") or head.startswith(b"\xff\xd8\xff") or (head[:4] == b"RIFF" and head[8:12] == b"WEBP")):
        raise _err("Use a photo (JPG, PNG or WEBP).", "file")
    try:
        from PIL import Image, ImageOps
        Image.MAX_IMAGE_PIXELS = 60_000_000
        img = Image.open(io.BytesIO(data))
        img.load()
        img = ImageOps.exif_transpose(img).convert("RGB")
        img.thumbnail((1600, 1600))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=82)
        return buf.getvalue()
    except Exception:
        logger.info("expense receipt: unreadable", exc_info=True)
        raise _err("That photo could not be read. Try another one.", "file")


def upload_receipt(db, org_ctx: dict, data: bytes) -> dict:
    org_id = org_ctx["org_id"]
    c = caps(org_ctx, get_settings(db, org_id))
    if not (c["record"] or c["pay"] or c["cash"] or c["bills_record"]):
        raise _forbidden("You can't add receipts.")
    body = _clean_photo(data)
    path = f"{org_id}/{org_ctx.get('id')}/{secrets.token_hex(12)}.jpg"
    try:
        db.storage.from_(BUCKET).upload(path=path, file=body, file_options={"content-type": "image/jpeg", "upsert": "true"})
    except Exception as exc:
        logger.error("expense receipt upload failed org=%s: %s", org_id, exc)
        raise _err("Could not save the photo. Please try again.", "file", "INTEGRATION_ERROR", 503)
    return {"path": path}


def _own_path(org_ctx: dict, path: Optional[str]) -> Optional[str]:
    """Only a photo this same person uploaded may be attached."""
    if not path:
        return None
    prefix = f"{org_ctx['org_id']}/{org_ctx.get('id')}/"
    if not path.startswith(prefix) or ".." in path or "/" in path[len(prefix):]:
        raise _err("Add the photo again.", "receipt_path")
    return path


def _signed(db, path: str) -> Optional[str]:
    try:
        res = db.storage.from_(BUCKET).create_signed_url(path, 600)
    except Exception as exc:
        logger.warning("expense receipt link failed: %s", exc)
        return None
    return (res or {}).get("signedURL") or (res or {}).get("signedUrl") or (res or {}).get("signed_url")


# ───────────────────────────── closed days ─────────────────────────────

def _day_closed(db, org_id: str, day: str, region: str) -> bool:
    rows = _rows(db.table("day_closings").select("region, status").eq("org_id", org_id).eq("day", day).execute())
    return any(r.get("status") == "closed" and (r.get("region") or "") in ("", region or "") for r in rows)


def _guard_till(db, org_id: str, paid_from, paid_on, region: str, field: str = "spent_on") -> None:
    if paid_from == "till_cash" and paid_on and _day_closed(db, org_id, str(paid_on)[:10], region):
        raise _err("That day is already closed, so till cash can't change on it. Choose another date, or ask the owner to reopen the day.",
                   field, "DAY_CLOSED", 409)


def till_paid_out(db, org_id: str, day: str, region: str = "") -> list:
    """Cash that left the till on one day, for end of day."""
    q = db.table("expenses").select("id, number, description, paid_to, amount, status, recorded_by, region") \
        .eq("org_id", org_id).eq("paid_from", "till_cash").eq("paid_on", day).in_("status", list(OUT_OF_TILL))
    if region:
        q = q.eq("region", region)
    rows = _rows(q.order("number").limit(1000).execute())
    names = inv.staff_names(db, org_id, [r.get("recorded_by") for r in rows])
    return [{"id": r["id"], "code": code_of(r), "what": r.get("description"), "paid_to": r.get("paid_to"),
             "who": names.get(r.get("recorded_by")), "amount": float(inv._money(r.get("amount"))),
             "waiting": r.get("status") == "waiting"} for r in rows]


# ───────────────────────────── expenses ─────────────────────────────

def code_of(row: dict) -> str:
    return f"EXP-{int(row.get('number') or 0):04d}"


def state_of(row: dict) -> str:
    s = row.get("status")
    if s == "approved":
        return "paid" if row.get("paid_from") else "to_pay"
    return s


def _public(row: dict, names: dict) -> dict:
    return {"id": row["id"], "code": code_of(row), "spent_on": str(row.get("spent_on"))[:10], "description": row.get("description"),
            "paid_to": row.get("paid_to"), "amount": float(inv._money(row.get("amount"))), "category_id": row.get("category_id"),
            "category": row.get("category_name"), "department": row.get("department"), "paid_from": row.get("paid_from"),
            "paid_from_label": PAID_FROM_LABEL.get(row.get("paid_from"), "Not paid yet"), "state": state_of(row),
            "has_receipt": bool(row.get("receipt_path")), "region": row.get("region") or "",
            "by": names.get(row.get("recorded_by")), "recorded_by": row.get("recorded_by"), "kind": "expense"}


def _load(db, org_ctx: dict, expense_id: str, c: dict) -> dict:
    rows = _rows(db.table("expenses").select("*").eq("org_id", org_ctx["org_id"]).eq("id", expense_id).limit(1).execute())
    if not rows or (not c["view_all"] and rows[0].get("recorded_by") != org_ctx.get("id")):
        raise _err("That expense was not found.", None, "NOT_FOUND", 404)
    return rows[0]


def _detail(db, org_ctx: dict, row: dict, c: dict) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    names = inv.staff_names(db, org_id, [row.get(k) for k in ("recorded_by", "decided_by", "paid_by", "cancelled_by")])
    steps = [{"what": "Recorded", "by": names.get(row.get("recorded_by")), "at": row.get("created_at")}]
    if row.get("decided_at"):
        steps.append({"what": "Rejected" if row.get("status") == "rejected" else "Approved", "by": names.get(row.get("decided_by")),
                      "at": row.get("decided_at"), "reason": row.get("decision_reason")})
    elif not row.get("needed_approval"):
        steps.append({"what": "No approval needed", "by": None, "at": None})
    if row.get("paid_at"):
        steps.append({"what": "Marked paid", "by": names.get(row.get("paid_by")), "at": row.get("paid_at")})
    if row.get("cancelled_at"):
        steps.append({"what": "Cancelled", "by": names.get(row.get("cancelled_by")), "at": row.get("cancelled_at"),
                      "reason": row.get("cancel_reason")})
    mine = row.get("recorded_by") == me and not c["approve_own"]
    state = state_of(row)
    return {**_public(row, names), "note": row.get("note"), "steps": steps,
            "receipt_url": _signed(db, row["receipt_path"]) if row.get("receipt_path") else None,
            "can": {"approve": state == "waiting" and c["approve"] and not mine,
                    "own_waiting": state == "waiting" and c["approve"] and mine,
                    "pay": state == "to_pay" and c["pay"],
                    "cancel": state not in ("cancelled", "rejected") and (c["approve"] or (mine and state == "waiting"))}}


def get_expense(db, org_ctx: dict, expense_id: str) -> dict:
    c = caps(org_ctx, get_settings(db, org_ctx["org_id"]))
    _require_access(c)
    return _detail(db, org_ctx, _load(db, org_ctx, expense_id, c), c)


def list_expenses(db, org_ctx: dict, view: str = "all", q: str = "", month: str = "this", category_id: str = "",
                  department: str = "", paid_from: str = "", limit: int = 25, offset: int = 0, source: str = "all", cap: int = 100) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    c = caps(org_ctx, get_settings(db, org_id))
    _require_access(c)
    view = view if view in VIEWS else "all"
    source = source if source in ("all", "expenses", "bills") else "all"

    today = inv.today()
    first = today.replace(day=1)
    last_first = (first - timedelta(days=1)).replace(day=1)

    def base():
        query = db.table("expenses").select("*").eq("org_id", org_id)
        if not c["view_all"]:
            query = query.eq("recorded_by", me)
        return query

    def ordered(query):
        return query.order("spent_on", desc=True).order("number", desc=True)
    if month in ("this", "last"):
        # ACCOUNTS-3: read this month and last, plus the work still to do (waiting, or approved and not yet paid) whatever its age
        # a month view then never has to read the whole history
        got: dict = {}
        for build in (lambda: ordered(base().gte("spent_on", last_first.isoformat())),
                      lambda: ordered(base().eq("status", "waiting")),
                      lambda: ordered(base().eq("status", "approved").is_("paid_from", "null"))):
            for r in _fetch_all(build):
                got[r["id"]] = r
        rows = sorted(got.values(), key=lambda r: (str(r.get("spent_on"))[:10], int(r.get("number") or 0)), reverse=True)
    else:
        rows = _fetch_all(lambda: ordered(base()))

    # PAIDBILL-1: payments on supplier bills (not stock purchases) show here as read-only rows, dated the day they were paid.
    # Only for people who may see bills or every expense; a recorder who sees just their own expenses sees none.
    from app.services import supplier_bill_service as sbs
    sees_bills = bool(c.get("view_all") or c.get("bills_view"))
    since = last_first.isoformat() if month in ("this", "last") else None         # a month view never needs older payments
    bill_rows = sbs.expense_rows(db, org_id, since) if sees_bills else []
    if source == "bills":
        rows = []
    if source == "expenses":
        bill_rows = []
    rows = sorted([*rows, *bill_rows], key=lambda r: str(r.get("spent_on"))[:10], reverse=True)       # stable: expenses keep their number order
    is_bill = lambda r: r.get("kind") == "bill"          # noqa: E731
    st = lambda r: "paid" if is_bill(r) else state_of(r)  # noqa: E731

    def in_month(r) -> bool:
        d = str(r.get("spent_on"))[:10]
        if month == "this":
            return d >= first.isoformat()
        if month == "last":
            return last_first.isoformat() <= d < first.isoformat()
        return True

    total_of = lambda items: float(sum((inv._money(r.get("amount")) for r in items), Decimal("0")))
    month_rows = [r for r in rows if str(r.get("spent_on"))[:10] >= first.isoformat() and (is_bill(r) or r.get("status") == "approved")]
    waiting = [r for r in rows if st(r) == "waiting"]
    to_pay = [r for r in rows if st(r) == "to_pay"]
    till = [r for r in rows if not is_bill(r) and r.get("paid_from") == "till_cash" and str(r.get("paid_on"))[:10] == today.isoformat()
            and r.get("status") in OUT_OF_TILL]
    till_bills = sbs.till_payments(db, org_id, today.isoformat()) if sees_bills else []      # stock purchases too: the cash left the drawer
    stats = {"month": {"amount": total_of(month_rows), "count": len(month_rows)},
             "waiting": {"amount": total_of(waiting), "count": len(waiting)},
             "to_pay": {"amount": total_of(to_pay), "count": len(to_pay)},
             "till_today": {"amount": total_of(till) + total_of(till_bills), "count": len(till) + len(till_bills)}}

    text = (q or "").strip().lower()[:80]
    digits = text.replace("₦", "").replace(",", "").strip()
    try:
        wanted = inv._money(digits) if digits.replace(".", "", 1).isdigit() else None
    except (InvalidOperation, ValueError):
        wanted = None

    def match(r) -> bool:   # every filter except the status chips
        if category_id and str(r.get("category_id")) != category_id:
            return False
        if department and r.get("department") != department:
            return False
        if paid_from and (r.get("paid_from") or "none") != paid_from:
            return False
        if text:
            hay = f"{r.get('description') or ''} {r.get('paid_to') or ''} {r.get('code') if is_bill(r) else code_of(r)}".lower()
            if text not in hay and not (wanted is not None and inv._money(r.get("amount")) == wanted):
                return False
        return True

    def in_view(r, v: str) -> bool:
        # work waiting to be done is shown whatever month it was spent in
        if v not in ("waiting", "to_pay") and not in_month(r):
            return False
        return v == "all" or st(r) == v

    found = [r for r in rows if match(r)]
    counts = {v: sum(1 for r in found if in_view(r, v)) for v in VIEWS}
    hit = [r for r in found if in_view(r, view)]
    limit, offset = max(1, min(int(limit), cap)), max(0, int(offset))
    page = hit[offset:offset + limit]
    names = inv.staff_names(db, org_id, [r.get("recorded_by") for r in page if not is_bill(r)])
    return {"items": [r if is_bill(r) else _public(r, names) for r in page], "total": len(hit), "total_amount": total_of(hit), "stats": stats,
            "counts": counts}


def export_xlsx(db, org_ctx: dict, view: str = "all", q: str = "", month: str = "this", category_id: str = "", department: str = "",
                paid_from: str = "", source: str = "all") -> bytes:
    """ACCOUNTS-3: the rows the list shows for these filters, as an Excel file. Paid bills are included and marked as bills."""
    from openpyxl import Workbook
    from openpyxl.styles import Font

    found = list_expenses(db, org_ctx, view, q, month, category_id, department, paid_from, 5000, 0, source, cap=5000)
    wb = Workbook()
    ws = wb.active
    ws.title = "Expenses"
    states = {"waiting": "Waiting approval", "to_pay": "To pay", "paid": "Paid", "rejected": "Rejected", "cancelled": "Cancelled"}

    def safe(v):
        s = "" if v is None else str(v)
        return "'" + s if s[:1] in ("=", "+", "-", "@") else s       # never a formula from typed text
    ws.append(["Date", "Code", "What", "Paid to", "Category", "Department", "Recorded by", "Paid from", "Status", "Source", "Amount"])
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for r in found["items"]:
        ws.append([safe(r.get("spent_on")), safe(r.get("code")), safe(r.get("description")), safe(r.get("paid_to")), safe(r.get("category")),
                   safe(r.get("department")), safe(r.get("by")), safe(r.get("paid_from_label")), states.get(r.get("state"), safe(r.get("state"))),
                   "Supplier bill" if r.get("kind") == "bill" else "Expense", float(r.get("amount") or 0)])
        ws.cell(row=ws.max_row, column=11).number_format = '"₦"#,##0.00'
    ws.append([])
    ws.append(["", "", "", "", "", "", "", "", "", "Total", float(found["total_amount"])])
    ws.cell(row=ws.max_row, column=10).font = Font(bold=True)
    ws.cell(row=ws.max_row, column=11).font = Font(bold=True)
    ws.cell(row=ws.max_row, column=11).number_format = '"₦"#,##0.00'
    for col, width in zip("ABCDEFGHIJK", (12, 12, 34, 24, 22, 18, 18, 16, 18, 14, 16)):
        ws.column_dimensions[col].width = width
    import io
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def create_expense(db, org_ctx: dict, data: dict) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    settings = get_settings(db, org_id)
    c = caps(org_ctx, settings)
    if not c["record"]:
        raise _forbidden("You can't record expenses.")
    amount = _amount(data.get("amount"), "amount")
    description = _text(data.get("description"), 200, "description", "Say what the money was for.")
    paid_to = _text(data.get("paid_to"), 120, "paid_to")
    note = _text(data.get("note"), 500, "note")
    region = _text(data.get("region"), 255, "region") or ""
    try:
        spent = date.fromisoformat(str(data.get("spent_on") or inv.today().isoformat())[:10])
    except ValueError:
        raise _err("Choose a valid date.", "spent_on")
    if spent > inv.today():
        raise _err("The date can't be in the future.", "spent_on")
    if spent < inv.today() - timedelta(days=730):
        raise _err("That date is more than two years ago.", "spent_on")

    category = next((x for x in list_categories(db, org_id) if x["id"] == str(data.get("category_id")) and x["is_active"]), None)
    if not category:
        raise _err("Choose a category.", "category_id")
    department = _text(data.get("department"), 60, "department") or category["department"]

    paid_from = data.get("paid_from") or None
    if paid_from and paid_from not in PAID_FROM:
        raise _err("Choose where it was paid from.", "paid_from")
    if (paid_from == "till_cash" and not settings["till_cash_on"]) or (paid_from == "petty_cash" and not settings["petty_cash_on"]):
        raise _err(f"{PAID_FROM_LABEL[paid_from]} is switched off in settings.", "paid_from")
    receipt = _own_path(org_ctx, data.get("receipt_path"))
    if settings["receipt_required_on"] and amount > inv._money(settings["receipt_above"]) and not receipt:
        raise _err(f"Add a photo of the receipt. It is needed above {naira(settings['receipt_above'])}.", "receipt_path")
    paid_on = spent.isoformat() if paid_from else None
    _guard_till(db, org_id, paid_from, paid_on, region)

    if not data.get("confirm_duplicate"):
        same = [r for r in _rows(db.table("expenses").select("number, amount, paid_to, description, spent_on, status")
                                 .eq("org_id", org_id).gte("spent_on", (spent - timedelta(days=3)).isoformat())
                                 .lte("spent_on", (spent + timedelta(days=3)).isoformat()).execute())
                if r.get("status") in OUT_OF_TILL and inv._money(r.get("amount")) == amount
                and (r.get("paid_to") or r.get("description") or "").strip().lower() == (paid_to or description).strip().lower()]
        if same:
            raise _err(f"This looks like {code_of(same[0])}: {naira(amount)} on {str(same[0].get('spent_on'))[:10]}.",
                       None, "DUPLICATE", 409)
        # PAIDBILL-1: the same money may already have been paid on a supplier bill, which now shows in this list too
        from app.services import supplier_bill_service as sbs
        who = (paid_to or description).strip().lower()
        paid = [p for p in sbs.recent_payments(db, org_id, (spent - timedelta(days=3)).isoformat(), (spent + timedelta(days=3)).isoformat())
                if p["amount"] == amount and p["name"] and (p["name"].lower() in who or who in p["name"].lower())]
        if paid:
            raise _err(f"A payment of {naira(amount)} was already made to {paid[0]['name']} on {paid[0]['day']} on a supplier bill.", None, "DUPLICATE", 409)

    needs = bool(settings["approval_on"]) and amount > inv._money(settings["approval_above"])
    row = {"id": str(uuid4()), "org_id": org_id, "spent_on": spent.isoformat(), "description": description, "paid_to": paid_to,
           "amount": float(amount), "category_id": category["id"], "category_name": category["name"], "department": department,
           "paid_from": paid_from, "paid_on": paid_on, "status": "waiting" if needs else "approved", "needed_approval": needs,
           "note": note, "receipt_path": receipt, "region": region, "recorded_by": me, "created_at": inv._now_iso()}
    for attempt in range(5):
        last = _rows(db.table("expenses").select("number").eq("org_id", org_id).order("number", desc=True).limit(1).execute())
        row["number"] = (int(last[0]["number"]) if last else 0) + 1
        try:
            db.table("expenses").insert(row).execute()
            break
        except Exception as exc:   # two people saved at the same moment: take the next number
            if attempt == 4 or "expenses_org_number" not in str(exc):
                raise
    _audit(db, org_id, me, "expense.recorded", row["id"], {"amount": row["amount"], "paid_from": paid_from, "status": row["status"]})
    return _detail(db, org_ctx, row, c)


def _change(db, org_id: str, row: dict, patch: dict, where_status: str) -> dict:
    """Write only if nobody else moved the expense on in the meantime."""
    res = db.table("expenses").update(patch).eq("org_id", org_id).eq("id", row["id"]).eq("status", where_status).execute()
    if not _rows(res):
        raise _err("Someone else just changed this expense. Refresh and try again.", None, "CONFLICT", 409)
    return {**row, **patch}


def decide(db, org_ctx: dict, expense_id: str, approve: bool, reason: str = "") -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    c = caps(org_ctx, get_settings(db, org_id))
    if not c["approve"]:
        raise _forbidden("You can't approve expenses.")
    row = _load(db, org_ctx, expense_id, c)
    if row.get("recorded_by") == me and not c["approve_own"]:
        raise _forbidden("You can't approve or reject your own expense.")
    if row.get("status") != "waiting":
        raise _err("This expense is no longer waiting for approval.", None, "INVALID_TRANSITION", 409)
    why = _text(reason, 300, "reason", None if approve else "Say why you are rejecting it.")
    if not approve:
        _guard_till(db, org_id, row.get("paid_from"), row.get("paid_on"), row.get("region") or "", "reason")
    row = _change(db, org_id, row, {"status": "approved" if approve else "rejected", "decided_by": me,
                                    "decided_at": inv._now_iso(), "decision_reason": why}, "waiting")
    _audit(db, org_id, me, "expense.approved" if approve else "expense.rejected", row["id"], {"reason": why})
    return _detail(db, org_ctx, row, c)


def mark_paid(db, org_ctx: dict, expense_id: str, paid_from: str, paid_on=None) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    settings = get_settings(db, org_id)
    c = caps(org_ctx, settings)
    if not c["pay"]:
        raise _forbidden("You can't mark expenses as paid.")
    row = _load(db, org_ctx, expense_id, c)
    if state_of(row) != "to_pay":
        raise _err("This expense is not waiting to be paid.", None, "INVALID_TRANSITION", 409)
    if paid_from not in PAID_FROM or (paid_from == "till_cash" and not settings["till_cash_on"]) \
            or (paid_from == "petty_cash" and not settings["petty_cash_on"]):
        raise _err("Choose where it was paid from.", "paid_from")
    try:
        when = date.fromisoformat(str(paid_on or inv.today().isoformat())[:10])
    except ValueError:
        raise _err("Choose a valid date.", "paid_on")
    if when > inv.today() or when < date.fromisoformat(str(row.get("spent_on"))[:10]):
        raise _err("The payment date must be between the expense date and today.", "paid_on")
    _guard_till(db, org_id, paid_from, when.isoformat(), row.get("region") or "", "paid_on")
    row = _change(db, org_id, row, {"paid_from": paid_from, "paid_on": when.isoformat(), "paid_by": me,
                                    "paid_at": inv._now_iso()}, "approved")
    _audit(db, org_id, me, "expense.paid", row["id"], {"paid_from": paid_from, "paid_on": when.isoformat()})
    return _detail(db, org_ctx, row, c)


def cancel(db, org_ctx: dict, expense_id: str, reason: str) -> dict:
    org_id, me = org_ctx["org_id"], org_ctx.get("id")
    c = caps(org_ctx, get_settings(db, org_id))
    _require_access(c)
    row = _load(db, org_ctx, expense_id, c)
    if row.get("status") in ("cancelled", "rejected"):
        raise _err("This expense is already closed.", None, "INVALID_TRANSITION", 409)
    if not (c["approve"] or (row.get("recorded_by") == me and row.get("status") == "waiting")):
        raise _forbidden("Ask someone who approves expenses to cancel this one.")
    why = _text(reason, 300, "reason", "Say why you are cancelling it.")
    _guard_till(db, org_id, row.get("paid_from"), row.get("paid_on"), row.get("region") or "", "reason")
    row = _change(db, org_id, row, {"status": "cancelled", "cancelled_by": me, "cancelled_at": inv._now_iso(),
                                    "cancel_reason": why}, row["status"])
    _audit(db, org_id, me, "expense.cancelled", row["id"], {"reason": why})
    return _detail(db, org_ctx, row, c)
