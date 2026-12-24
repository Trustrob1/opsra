"""
app/services/hr_service.py
--------------------------
HR-1: departments and staff records.

Departments and teams stay where they always were (organisations.departments / .teams) so everything that
already reads them keeps working; HR adds to each department a head, a deputy, job titles, places of work,
shifts, a cost group and a branch. A staff record may be linked to an Opsra login (users row) or have none.

S1: org_id only ever comes from the signed-in user. Every query is filtered by it.
Who may use it: the owner, operations manager, admins and roles ticked "Manage HR".
"""
from __future__ import annotations

import io
import logging
import re
import secrets
import uuid
from datetime import date, datetime, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from app.services import expense_service as exp
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)

BUCKET = "hr-files"
FILE_MAX = 8 * 1024 * 1024
USUAL_DEPARTMENTS = ["Front desk", "Restaurant and Bar", "Housekeeping", "Security", "Drivers", "Accounts"]
REASONS = {"resigned": "Resigned", "dismissed": "Dismissed", "contract_ended": "Contract ended", "other": "Left"}
PERSON_FIELDS = ("full_name", "phone", "department_id", "team", "job_title", "property_id", "other_property_ids",
                 "employment_type", "start_date", "date_of_birth", "home_address", "next_of_kin_name",
                 "next_of_kin_phone", "guarantor_name", "guarantor_phone")


# ───────────────────────────── small helpers ─────────────────────────────

def _rows(res) -> list:
    data = getattr(res, "data", None)
    return data if isinstance(data, list) else ([data] if data else [])


def _err(message: str, field: Optional[str] = None, code: str = "VALIDATION_ERROR", status: int = 422) -> inv.InvoiceError:
    return inv.InvoiceError(code, message, status, field)


def _today() -> date:
    return datetime.now(ZoneInfo("Africa/Lagos")).date()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _template(org: dict) -> str:
    return str((org.get("roles") or {}).get("template") or "").lower()


def _perms(org: dict) -> dict:
    return (org.get("roles") or {}).get("permissions") or {}


def can_manage(org: dict) -> bool:
    if _template(org) == "affiliate_partner":
        return False
    return _template(org) in ("owner", "ops_manager") or any(_perms(org).get(k) is True for k in ("is_admin", "hr_manage"))


def _need(org: dict) -> str:
    if not can_manage(org):
        raise _err("You don't have access to HR.", None, "FORBIDDEN", 403)
    return org["org_id"]


def _audit(db, org_id: str, user_id, action: str, resource_id: str, new_value: Optional[dict] = None) -> None:
    try:
        db.table("audit_logs").insert({"org_id": org_id, "user_id": user_id, "action": action, "resource_type": "hr",
                                       "resource_id": resource_id, "new_value": new_value}).execute()
    except Exception as exc:  # S14: the audit must never undo the work
        logger.warning("hr audit failed: %s", exc)


def _event(db, org_id: str, staff_id: str, title: str, by=None) -> None:
    db.table("hr_staff_records").insert({"org_id": org_id, "staff_id": staff_id, "kind": "event", "title": title[:300],
                                         "on_date": _today().isoformat(), "created_by": by}).execute()


def _org(db, org_id: str) -> dict:
    rows = _rows(db.table("organisations").select("departments, teams").eq("id", org_id).limit(1).execute())
    row = rows[0] if rows else {}
    return {"departments": row.get("departments") or [], "teams": row.get("teams") or []}


def _users(db, org_id: str) -> list:
    return _rows(db.table("users").select("id, full_name, email, whatsapp_number, is_active, is_system_user, team, "
                                          "roles(id, name, template, permissions, department_id)").eq("org_id", org_id).execute())


def _staff_rows(db, org_id: str) -> list:
    return _rows(db.table("hr_staff").select("*").eq("org_id", org_id).execute())


def _properties(db, org_id: str) -> list:
    return _rows(db.table("properties").select("id, name").eq("org_id", org_id).execute())


def _one_staff(db, org_id: str, staff_id: str) -> dict:
    rows = _rows(db.table("hr_staff").select("*").eq("org_id", org_id).eq("id", staff_id).limit(1).execute())
    if not rows:
        raise _err("That person was not found.", None, "NOT_FOUND", 404)
    return rows[0]


# ───────────────────────────── staff made from logins ─────────────────────────────

def sync_logins(db, org_id: str) -> int:
    """Every Opsra login gets a staff record, so nobody has to be typed in twice."""
    have = {r.get("user_id") for r in _staff_rows(db, org_id) if r.get("user_id")}
    teams = {str(t.get("name") or "").lower(): t.get("department_id") for t in _org(db, org_id)["teams"]}
    made = 0
    for u in _users(db, org_id):
        role = u.get("roles") or {}
        if u["id"] in have or u.get("is_system_user") or str(role.get("template") or "").lower() == "affiliate_partner":
            continue
        row = {"org_id": org_id, "user_id": u["id"], "full_name": (u.get("full_name") or u.get("email") or "Unnamed")[:120],
               "phone": (u.get("whatsapp_number") or "")[:30] or None, "team": u.get("team") or None,
               "department_id": role.get("department_id") or teams.get(str(u.get("team") or "").lower()),
               "status": "active" if u.get("is_active", True) else "left"}
        try:
            db.table("hr_staff").insert(row).execute()
            made += 1
        except Exception as exc:  # two people opening HR at once: the unique index keeps one
            logger.info("hr sync skipped user=%s: %s", u["id"], exc)
    return made


# ───────────────────────────── reading ─────────────────────────────

def _dept_view(d: dict) -> dict:
    return {"id": d.get("id"), "name": d.get("name"), "is_active": d.get("is_active", True), "sort_order": d.get("sort_order", 0),
            "head_staff_id": d.get("head_staff_id"), "deputy_staff_id": d.get("deputy_staff_id"),
            "job_titles": d.get("job_titles") or [], "areas": d.get("areas") or [], "shifts": d.get("shifts") or [],
            "cost_group": d.get("cost_group"), "property_id": d.get("property_id")}


def _cost_groups(properties: list) -> list:
    return list(exp.HOTEL_DEPARTMENTS if properties else exp.GENERAL_DEPARTMENTS)


def setup(db, org: dict) -> dict:
    if not can_manage(org):
        return {"me": {"manage": False}}
    org_id = org["org_id"]
    sync_logins(db, org_id)
    cfg = _org(db, org_id)
    staff = _staff_rows(db, org_id)
    users = {u["id"]: u for u in _users(db, org_id)}
    properties = _properties(db, org_id)
    live = [s for s in staff if s.get("status") != "left"]
    departments = []
    for d in sorted(cfg["departments"], key=lambda x: (x.get("sort_order", 0), str(x.get("name")))):
        inside = [s for s in live if s.get("department_id") == d.get("id")]
        view = _dept_view(d)
        view["people"] = len(inside)
        view["with_login"] = sum(1 for s in inside if (users.get(s.get("user_id")) or {}).get("is_active"))
        view["teams"] = [t["name"] for t in cfg["teams"] if t.get("department_id") == d.get("id") and t.get("is_active", True)]
        departments.append(view)
    roles = _rows(db.table("roles").select("id, name, template").eq("org_id", org_id).execute())
    return {
        "me": {"manage": True, "id": org.get("id"), "add_login": _template(org) == "owner" or any(_perms(org).get(k) is True for k in ("is_admin", "manage_users")),
               "teams_setup": _template(org) in ("owner", "ops_manager")},
        "today": _today().isoformat(),
        "departments": departments,
        "teams": [{"name": t.get("name"), "department_id": t.get("department_id")} for t in cfg["teams"] if t.get("is_active", True)],
        "properties": properties,
        "roles": [{"id": r["id"], "name": r.get("name")} for r in roles if r.get("template") not in ("owner", "affiliate_partner")],
        "people": sorted([{"id": s["id"], "name": s["full_name"], "department_id": s.get("department_id"), "user_id": s.get("user_id")}
                          for s in staff if s.get("status") == "active"], key=lambda p: p["name"].lower()),
        "logins": sorted([{"id": u["id"], "name": u.get("full_name")} for u in users.values()
                          if u.get("is_active") and not u.get("is_system_user")], key=lambda p: str(p["name"]).lower()),
        "cost_groups": _cost_groups(properties),
        "usual_departments": USUAL_DEPARTMENTS,
    }


def _card(s: dict, users: dict, names: dict) -> dict:
    u = users.get(s.get("user_id"))
    login = "none" if not u else ("on" if u.get("is_active") else "off")
    return {"id": s["id"], "full_name": s["full_name"], "phone": s.get("phone"), "job_title": s.get("job_title") or ((u or {}).get("roles") or {}).get("name"),
            "department_id": s.get("department_id"), "department": names.get(s.get("department_id")), "status": s.get("status"),
            "login": login, "status_from": s.get("status_from"), "back_on": s.get("back_on"), "leaving_on": s.get("leaving_on"),
            "leaving_reason": REASONS.get(s.get("leaving_reason"))}


def list_staff(db, org: dict, view: str = "all", q: str = "", department_id: str = "", limit: int = 25, offset: int = 0) -> dict:
    org_id = _need(org)
    sync_logins(db, org_id)
    names = {d.get("id"): d.get("name") for d in _org(db, org_id)["departments"]}
    users = {u["id"]: u for u in _users(db, org_id)}
    cards = [_card(s, users, names) for s in _staff_rows(db, org_id)]
    if department_id:
        cards = [c for c in cards if c["department_id"] == department_id]
    text = " ".join((q or "").lower().split())
    if text:
        digits = re.sub(r"\D", "", text)
        cards = [c for c in cards if text in str(c["full_name"]).lower() or text in str(c["job_title"] or "").lower()
                 or (len(digits) >= 3 and digits in re.sub(r"\D", "", str(c["phone"] or "")))]
    working = [c for c in cards if c["status"] == "active"]
    groups = {
        "all": working,
        "no_login": [c for c in working if c["login"] == "none"],
        "no_department": [c for c in working if not c["department_id"]],
        "inactive": [c for c in cards if c["status"] != "active"],
        "suspended": [c for c in cards if c["status"] == "suspended"],
        "left": [c for c in cards if c["status"] == "left"],
    }
    items = sorted(groups.get(view, working), key=lambda c: str(c["full_name"]).lower())
    return {"items": items[offset:offset + limit], "total": len(items), "counts": {k: len(v) for k, v in groups.items()}}


def get_staff(db, org: dict, staff_id: str) -> dict:
    org_id = _need(org)
    s = _one_staff(db, org_id, staff_id)
    names = {d.get("id"): d.get("name") for d in _org(db, org_id)["departments"]}
    users = {u["id"]: u for u in _users(db, org_id)}
    records = _rows(db.table("hr_staff_records").select("*").eq("org_id", org_id).eq("staff_id", staff_id).execute())
    records.sort(key=lambda r: str(r.get("created_at") or ""), reverse=True)

    def pick(kind):
        return [{"id": r["id"], "title": r.get("title"), "category": r.get("category"), "on_date": r.get("on_date"),
                 "expires_on": r.get("expires_on"), "returned_on": r.get("returned_on"), "has_file": bool(r.get("file_path")),
                 "by": (users.get(r.get("created_by")) or {}).get("full_name")} for r in records if r.get("kind") == kind]

    u = users.get(s.get("user_id"))
    out = {k: s.get(k) for k in PERSON_FIELDS}
    out.update(_card(s, users, names))
    if u:
        out["team"] = u.get("team")       # User Management can change it too
    out.update({"job_title": s.get("job_title"), "role_name": ((u or {}).get("roles") or {}).get("name"), "role_id": ((u or {}).get("roles") or {}).get("id"),
                "email": (u or {}).get("email"), "user_id": s.get("user_id"), "is_me": s.get("user_id") == org.get("id"),
                "status_note": s.get("status_note"), "notes": pick("note"), "items": pick("item"), "documents": pick("document"),
                "history": pick("event"), "holds": holdings(db, org_id, s["user_id"]) if s.get("user_id") else []})
    return out


# ───────────────────────────── adding and changing people ─────────────────────────────

def _check_person(db, org_id: str, data: dict) -> dict:
    cfg = _org(db, org_id)
    out = {}
    for k in PERSON_FIELDS:
        if k not in data:
            continue
        v = data[k]
        if isinstance(v, str):
            v = " ".join(v.split()) or None
        out[k] = v
    if "full_name" in out and not out["full_name"]:
        raise _err("Enter the person's name.", "full_name")
    if out.get("department_id") and out["department_id"] not in {d.get("id") for d in cfg["departments"] if d.get("is_active", True)}:
        raise _err("Choose a department from the list.", "department_id")
    if out.get("team") and out["team"] not in {t.get("name") for t in cfg["teams"]}:
        raise _err("Choose a team from the list.", "team")
    branches = {p["id"] for p in _properties(db, org_id)}
    if out.get("property_id") and out["property_id"] not in branches:
        raise _err("Choose a branch from the list.", "property_id")
    if "other_property_ids" in out:
        wanted = out["other_property_ids"] or []
        if any(p not in branches for p in wanted):
            raise _err("Choose branches from the list.", "other_property_ids")
        out["other_property_ids"] = [p for p in dict.fromkeys(wanted) if p != out.get("property_id")]
    if "employment_type" in out and not out["employment_type"]:
        out.pop("employment_type")
    return out


def _sync_user(db, org_id: str, user_id: str, data: dict) -> None:
    """The name and team shown elsewhere in Opsra follow the staff record."""
    change = {}
    if data.get("full_name"):
        change["full_name"] = data["full_name"]
    if "team" in data:
        change["team"] = data["team"]
    if change:
        db.table("users").update(change).eq("id", user_id).eq("org_id", org_id).execute()
        _forget(user_id)


def _sync_branches(db, org_id: str, user_id: str, staff_id: str) -> None:
    """
    BRANCHES-5 - the hotel screens follow the branches on the staff record. The owner and managers are left alone:
    they see every branch unless the Team screen says otherwise.
    """
    from app.services import branch_access, hotel_access
    who = _rows(db.table("users").select("id, roles(template, permissions)").eq("org_id", org_id).eq("id", user_id).limit(1).execute())
    if not who or hotel_access.is_manager(who[0]):
        return
    s = _one_staff(db, org_id, staff_id)
    wanted = [str(p) for p in [s.get("property_id"), *(s.get("other_property_ids") or [])] if p]
    old = [str(r.get("property_id")) for r in
           _rows(db.table("user_properties").select("property_id").eq("org_id", org_id).eq("user_id", user_id).execute())]
    # add first, then remove: a half-finished save must never leave a limited person with no rows (which means every branch)
    for p in dict.fromkeys(wanted):
        if p not in old:
            db.table("user_properties").insert({"org_id": org_id, "user_id": user_id, "property_id": p}).execute()
    for p in old:
        if p not in wanted:
            db.table("user_properties").delete().eq("org_id", org_id).eq("user_id", user_id).eq("property_id", p).execute()
    branch_access.clear(user_id)


def _forget(user_id: str) -> None:
    try:
        from app import dependencies
        dependencies._user_cache.pop(user_id, None)
    except Exception:
        logger.debug("hr: could not clear the sign-in cache", exc_info=True)


def create_staff(db, org: dict, data: dict) -> dict:
    org_id = _need(org)
    clean = _check_person(db, org_id, data)
    if not clean.get("full_name"):
        raise _err("Enter the person's name.", "full_name")
    user_id = data.get("user_id")
    existing = []
    if user_id:
        if user_id not in {u["id"] for u in _users(db, org_id) if not u.get("is_system_user")}:
            raise _err("That login was not found.", "user_id", "NOT_FOUND", 404)
        existing = [r for r in _staff_rows(db, org_id) if r.get("user_id") == user_id]
    if existing:
        staff_id = existing[0]["id"]
        db.table("hr_staff").update({**clean, "status": "active", "updated_at": _now()}).eq("id", staff_id).eq("org_id", org_id).execute()
    else:
        made = _rows(db.table("hr_staff").insert({**clean, "org_id": org_id, "user_id": user_id, "created_by": org.get("id")}).execute())
        staff_id = made[0]["id"]
    _event(db, org_id, staff_id, "Added to staff", org.get("id"))
    if user_id:
        _sync_user(db, org_id, user_id, clean)
        if clean.get("property_id") or clean.get("other_property_ids"):
            _sync_branches(db, org_id, user_id, staff_id)
    _audit(db, org_id, org.get("id"), "hr.staff_added", staff_id, {"name": clean["full_name"]})
    return {"id": staff_id}


def update_staff(db, org: dict, staff_id: str, data: dict) -> dict:
    org_id = _need(org)
    s = _one_staff(db, org_id, staff_id)
    # what has not changed is not checked again: an old team name must not block fixing a phone number
    current = dict(s)
    if s.get("user_id"):
        current["team"] = next((u.get("team") for u in _users(db, org_id) if u["id"] == s["user_id"]), s.get("team"))
    changed = {k: v for k, v in data.items() if (v or None) != (current.get(k) or None)}
    clean = _check_person(db, org_id, changed)
    if clean:
        db.table("hr_staff").update({**clean, "updated_at": _now()}).eq("id", staff_id).eq("org_id", org_id).execute()
        if s.get("user_id"):
            _sync_user(db, org_id, s["user_id"], clean)
            if "property_id" in clean or "other_property_ids" in clean:
                _sync_branches(db, org_id, s["user_id"], staff_id)
        _audit(db, org_id, org.get("id"), "hr.staff_updated", staff_id, {"fields": sorted(clean)})
    return {"id": staff_id}


def link_login(db, org: dict, staff_id: str, user_id: str) -> dict:
    """Attach a login that has just been made to someone already on the staff list."""
    org_id = _need(org)
    s = _one_staff(db, org_id, staff_id)
    if s.get("user_id"):
        raise _err("This person already has a login.", "user_id")
    if user_id not in {u["id"] for u in _users(db, org_id) if not u.get("is_system_user")}:
        raise _err("That login was not found.", "user_id", "NOT_FOUND", 404)
    for other in [r for r in _staff_rows(db, org_id) if r.get("user_id") == user_id]:
        used = [r for r in _rows(db.table("hr_staff_records").select("kind").eq("org_id", org_id).eq("staff_id", other["id"]).execute()) if r.get("kind") != "event"]
        if used or other.get("job_title"):
            raise _err("That login already belongs to another staff record.", "user_id")
        db.table("hr_staff").delete().eq("id", other["id"]).eq("org_id", org_id).execute()   # the empty one made automatically
    db.table("hr_staff").update({"user_id": user_id, "updated_at": _now()}).eq("id", staff_id).eq("org_id", org_id).execute()
    if s.get("property_id") or s.get("other_property_ids"):
        _sync_branches(db, org_id, user_id, staff_id)
    _event(db, org_id, staff_id, "Given an Opsra login", org.get("id"))
    return {"id": staff_id}


def delete_staff(db, org: dict, staff_id: str) -> dict:
    """Only for someone added by mistake: no login and nothing on file."""
    org_id = _need(org)
    s = _one_staff(db, org_id, staff_id)
    records = _rows(db.table("hr_staff_records").select("kind").eq("org_id", org_id).eq("staff_id", staff_id).execute())
    if s.get("user_id") or any(r.get("kind") != "event" for r in records):
        raise _err("This person has a login or records, so they can't be removed. Use Deactivate instead.")
    db.table("hr_staff").delete().eq("id", staff_id).eq("org_id", org_id).execute()
    _clear_heads(db, org_id, staff_id)
    _audit(db, org_id, org.get("id"), "hr.staff_removed", staff_id, {"name": s.get("full_name")})
    return {"removed": True}


# ───────────────────────────── notes, items issued, documents ─────────────────────────────

def add_record(db, org: dict, staff_id: str, data: dict) -> dict:
    org_id = _need(org)
    _one_staff(db, org_id, staff_id)
    kind = data.get("kind")
    title = " ".join(str(data.get("title") or "").split())
    if not title:
        raise _err("Say what it is.", "title")
    path = data.get("file_path")
    if path:
        prefix = f"{org_id}/{org.get('id')}/"
        if not path.startswith(prefix) or ".." in path or "/" in path[len(prefix):]:
            raise _err("Add the file again.", "file_path")
    if kind == "document" and not path and not data.get("expires_on"):
        raise _err("Choose a file, or give the date it ends.", "file_path")
    made = _rows(db.table("hr_staff_records").insert({
        "org_id": org_id, "staff_id": staff_id, "kind": kind, "title": title[:300], "category": data.get("category"),
        "on_date": data.get("on_date") or _today().isoformat(), "expires_on": data.get("expires_on"),
        "file_path": path, "created_by": org.get("id")}).execute())
    _audit(db, org_id, org.get("id"), f"hr.{kind}_added", staff_id, {"title": title[:80]})
    return {"id": made[0]["id"]}


def _record(db, org_id: str, record_id: str) -> dict:
    rows = _rows(db.table("hr_staff_records").select("*").eq("org_id", org_id).eq("id", record_id).limit(1).execute())
    if not rows or rows[0].get("kind") == "event":
        raise _err("That was not found.", None, "NOT_FOUND", 404)
    return rows[0]


def return_item(db, org: dict, record_id: str) -> dict:
    org_id = _need(org)
    r = _record(db, org_id, record_id)
    if r.get("kind") != "item":
        raise _err("Only issued items can be marked returned.")
    db.table("hr_staff_records").update({"returned_on": _today().isoformat()}).eq("id", record_id).eq("org_id", org_id).execute()
    return {"id": record_id}


def delete_record(db, org: dict, record_id: str) -> dict:
    org_id = _need(org)
    r = _record(db, org_id, record_id)
    db.table("hr_staff_records").delete().eq("id", record_id).eq("org_id", org_id).execute()
    if r.get("file_path"):
        try:
            db.storage.from_(BUCKET).remove([r["file_path"]])
        except Exception as exc:
            logger.warning("hr file removal failed: %s", exc)
    _audit(db, org_id, org.get("id"), f"hr.{r.get('kind')}_removed", r.get("staff_id"), {"title": str(r.get("title"))[:80]})
    return {"removed": True}


def upload_file(db, org: dict, data: bytes) -> dict:
    return store_file(db, _need(org), org.get("id"), data)


def store_file(db, org_id: str, user_id: str, data: bytes) -> dict:
    """A PDF or photo into the private bucket, under the uploader's own folder."""
    if not data or len(data) > FILE_MAX:
        raise _err("The file must be under 8 MB.", "file")
    if data[:5] == b"%PDF-":
        body, ext, mime = data, "pdf", "application/pdf"
    else:
        head = data[:12]
        if not (head.startswith(b"\x89PNG\r\n\x1a\n") or head.startswith(b"\xff\xd8\xff") or (head[:4] == b"RIFF" and head[8:12] == b"WEBP")):
            raise _err("Use a PDF or a photo (JPG, PNG or WEBP).", "file")
        try:
            from PIL import Image, ImageOps
            Image.MAX_IMAGE_PIXELS = 60_000_000
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
            img.thumbnail((2000, 2000))
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=85)
        except Exception:
            raise _err("That photo could not be read. Try another one.", "file")
        body, ext, mime = buf.getvalue(), "jpg", "image/jpeg"
    path = f"{org_id}/{user_id}/{secrets.token_hex(16)}.{ext}"
    try:
        db.storage.from_(BUCKET).upload(path=path, file=body, file_options={"content-type": mime, "upsert": "true"})
    except Exception as exc:
        logger.error("hr file upload failed org=%s: %s", org_id, exc)
        raise _err("Could not save the file. Please try again.", "file", "INTEGRATION_ERROR", 503)
    return {"path": path}


def file_link(db, org: dict, record_id: str) -> dict:
    org_id = _need(org)
    r = _record(db, org_id, record_id)
    if not r.get("file_path"):
        raise _err("There is no file here.", None, "NOT_FOUND", 404)
    res = db.storage.from_(BUCKET).create_signed_url(r["file_path"], 600) or {}
    url = res.get("signedURL") or res.get("signedUrl") or res.get("signed_url")
    if not url:
        raise _err("Could not open the file. Please try again.", None, "INTEGRATION_ERROR", 503)
    return {"url": url}


# ───────────────────────────── what a person holds elsewhere ─────────────────────────────

# key -> (table, label, sub, extra filter)
_ASSIGNED = {
    "leads": ("leads", "open lead", "Leads they are working", lambda q: q.is_("deleted_at", "null"), ("stage", {"converted", "lost"})),
    "customers": ("customers", "customer", "Customers they look after", lambda q: q.is_("deleted_at", "null"), None),
    "tasks": ("tasks", "unfinished task", "On the task board", lambda q: q.is_("deleted_at", "null"), ("status", {"completed"})),
    "tickets": ("tickets", "open ticket", "Support tickets", lambda q: q.is_("deleted_at", "null"), ("status", {"resolved", "closed"})),
    "rooms": ("hk_tasks", "room to clean", "Housekeeping jobs", lambda q: q, ("status", {"done", "cancelled"})),
}


def _assigned_ids(db, org_id: str, key: str, user_id: str) -> list:
    table, _, _, flt, done = _ASSIGNED[key]
    cols = "id" + (f", {done[0]}" if done else "")
    rows = _rows(flt(db.table(table).select(cols).eq("org_id", org_id).eq("assigned_to", user_id)).execute())
    return [r["id"] for r in rows if not done or r.get(done[0]) not in done[1]]


def holdings(db, org_id: str, user_id: str) -> list:
    out = []
    for key, (_, label, sub, _f, _d) in _ASSIGNED.items():
        try:
            n = len(_assigned_ids(db, org_id, key, user_id))
        except Exception as exc:  # a business without that module
            logger.info("hr holdings %s skipped: %s", key, exc)
            continue
        if n:
            out.append({"key": key, "title": f"{n} {label}{'s' if n != 1 else ''}" if key != "rooms" else f"{n} room{'s' if n != 1 else ''} to clean", "sub": sub})
    try:
        settings = _rows(db.table("expense_settings").select("petty_keeper_id").eq("org_id", org_id).limit(1).execute())
        if settings and settings[0].get("petty_keeper_id") == user_id:
            out.append({"key": "petty_cash", "title": "Petty cash keeper", "sub": "A duty only one person holds"})
        rotas = _rows(db.table("lead_assignment_shifts").select("id, assignee_ids, fixed_user_id").eq("org_id", org_id).execute())
        n = sum(1 for r in rotas if r.get("fixed_user_id") == user_id or user_id in (r.get("assignee_ids") or []))
        if n:
            out.append({"key": "lead_shifts", "title": f"On {n} lead shift{'s' if n != 1 else ''}", "sub": "New leads are given to them"})
        points = _rows(db.table("hotel_sections").select("id, name, staff_ids").eq("org_id", org_id).execute())
        mine = [p.get("name") for p in points if user_id in (p.get("staff_ids") or [])]
        if mine:
            out.append({"key": "sales_points", "title": "Named on " + ", ".join(str(m) for m in mine[:3]), "sub": "Sales points they work"})
    except Exception as exc:
        logger.info("hr holdings extras skipped: %s", exc)
    return out


def hand_over(db, org_id: str, from_user: str, plan: dict) -> list:
    """plan: {holding key: user id to give it to}. Returns what was moved."""
    if not plan:
        return []
    live = {u["id"]: u for u in _users(db, org_id) if u.get("is_active") and not u.get("is_system_user")}
    held = {h["key"]: h["title"] for h in holdings(db, org_id, from_user)}
    moved = []
    for key, to in plan.items():
        if not to or key not in held:
            continue
        if to not in live or to == from_user:
            raise _err("Choose someone who still works here and has a login.", "handover")
        if key in _ASSIGNED:
            ids = _assigned_ids(db, org_id, key, from_user)
            table = _ASSIGNED[key][0]
            for i in range(0, len(ids), 200):
                db.table(table).update({"assigned_to": to}).eq("org_id", org_id).in_("id", ids[i:i + 200]).execute()
        elif key == "petty_cash":
            db.table("expense_settings").update({"petty_keeper_id": to}).eq("org_id", org_id).execute()
        elif key == "lead_shifts":
            for r in _rows(db.table("lead_assignment_shifts").select("id, assignee_ids, fixed_user_id").eq("org_id", org_id).execute()):
                change = {}
                if r.get("fixed_user_id") == from_user:
                    change["fixed_user_id"] = to
                if from_user in (r.get("assignee_ids") or []):
                    change["assignee_ids"] = list(dict.fromkeys(to if x == from_user else x for x in r["assignee_ids"]))
                if change:
                    db.table("lead_assignment_shifts").update(change).eq("id", r["id"]).eq("org_id", org_id).execute()
        elif key == "sales_points":
            for p in _rows(db.table("hotel_sections").select("id, staff_ids").eq("org_id", org_id).execute()):
                if from_user in (p.get("staff_ids") or []):
                    ids = list(dict.fromkeys(to if x == from_user else x for x in p["staff_ids"]))
                    db.table("hotel_sections").update({"staff_ids": ids}).eq("id", p["id"]).eq("org_id", org_id).execute()
        moved.append(f"{held[key]} to {live[to].get('full_name')}")
    return moved


# ───────────────────────────── leaving, suspending, coming back ─────────────────────────────

def _login_guard(db, org: dict, staff: dict) -> None:
    """Who may switch off whose login."""
    uid = staff.get("user_id")
    if uid and uid == org.get("id"):
        raise _err("You can't deactivate yourself.")
    if not uid or _template(org) == "owner":
        return
    target = next((u for u in _users(db, org["org_id"]) if u["id"] == uid), None)
    role = (target or {}).get("roles") or {}
    senior = role.get("template") in ("owner", "ops_manager") or (role.get("permissions") or {}).get("is_admin") is True
    if role.get("template") == "owner" or (senior and _template(org) != "ops_manager"):
        raise _err("Only the owner can deactivate this person.", None, "FORBIDDEN", 403)


def _set_login(db, org_id: str, user_id: str, on: bool) -> None:
    db.table("users").update({"is_active": on}).eq("id", user_id).eq("org_id", org_id).execute()
    _forget(user_id)


def _clear_heads(db, org_id: str, staff_id: str) -> None:
    departments = _org(db, org_id)["departments"]
    changed = False
    for d in departments:
        for key in ("head_staff_id", "deputy_staff_id"):
            if d.get(key) == staff_id:
                d[key] = None
                changed = True
    if changed:
        db.table("organisations").update({"departments": departments}).eq("id", org_id).execute()


def _finish_leaving(db, org_id: str, s: dict, by=None) -> list:
    uid = s.get("user_id")
    moved = hand_over(db, org_id, uid, s.get("handover_plan") or {}) if uid else []
    switch = bool(uid and s.get("switch_login_on_leaving"))
    if switch:
        _set_login(db, org_id, uid, False)
    db.table("hr_staff").update({"status": "left", "status_from": s.get("leaving_on"), "login_off": switch, "handover_plan": None,
                                 "updated_at": _now()}).eq("id", s["id"]).eq("org_id", org_id).execute()
    _clear_heads(db, org_id, s["id"])
    _drop_future(db, org_id, s)
    for line in moved:
        _event(db, org_id, s["id"], "Handed over " + line, by)
    _event(db, org_id, s["id"], f"{REASONS.get(s.get('leaving_reason'), 'Left')}. Last working day {s.get('leaving_on')}", by)
    return moved


def _drop_future(db, org_id: str, s: dict) -> None:
    """HR-2: someone who has left comes off later rosters, and their open requests are closed."""
    try:
        db.table("hr_roster").delete().eq("org_id", org_id).eq("staff_id", s["id"]).gt("day", s.get("leaving_on") or _today().isoformat()).execute()
        db.table("hr_requests").update({"status": "cancelled", "decided_at": _now()}).eq("org_id", org_id).eq("staff_id", s["id"]).in_(
            "status", ["waiting", "asked_colleague"]).execute()
        # HR-4: an advance not yet paid out is dropped; money already owed stays on the books
        db.table("hr_advances").update({"status": "cancelled"}).eq("org_id", org_id).eq("staff_id", s["id"]).in_(
            "status", ["waiting", "approved"]).execute()
    except Exception as exc:  # S14: leaving must still be recorded
        logger.warning("hr leaving cleanup failed staff=%s: %s", s.get("id"), exc)


def deactivate(db, org: dict, staff_id: str, data: dict) -> dict:
    org_id = _need(org)
    s = _one_staff(db, org_id, staff_id)
    if s.get("status") == "left":
        raise _err("This person has already left.")
    _login_guard(db, org, s)
    action = data.get("action")
    today = _today()
    when = data.get("date") or today.isoformat()
    note = " ".join(str(data.get("note") or "").split()) or None
    for item_id in data.get("returned_item_ids") or []:
        r = _record(db, org_id, item_id)
        if r.get("staff_id") == staff_id and r.get("kind") == "item":
            db.table("hr_staff_records").update({"returned_on": today.isoformat()}).eq("id", item_id).eq("org_id", org_id).execute()
    plan = {k: v for k, v in (data.get("handover") or {}).items() if v}
    uid = s.get("user_id")
    if action == "suspend":
        if when > today.isoformat():
            raise _err("A suspension starts today or earlier.", "date")
        switch = bool(uid and data.get("switch_off_login", True))
        moved = hand_over(db, org_id, uid, plan) if uid else []
        if switch:
            _set_login(db, org_id, uid, False)
        db.table("hr_staff").update({"status": "suspended", "status_from": when, "back_on": data.get("back_on"), "status_note": note,
                                     "login_off": switch, "leaving_on": None, "leaving_reason": None, "updated_at": _now()}
                                    ).eq("id", staff_id).eq("org_id", org_id).execute()
        for line in moved:
            _event(db, org_id, staff_id, "Handed over " + line, org.get("id"))
        _event(db, org_id, staff_id, f"Suspended from {when}", org.get("id"))
    elif action == "leave":
        reason = data.get("reason") or "other"
        change = {"leaving_on": when, "leaving_reason": reason, "status_note": note, "handover_plan": plan or None,
                  "switch_login_on_leaving": bool(data.get("switch_off_login", True)), "updated_at": _now()}
        if uid and plan:
            live = {u["id"] for u in _users(db, org_id) if u.get("is_active") and not u.get("is_system_user")}
            if any(v not in live or v == uid for v in plan.values()):
                raise _err("Choose someone who still works here and has a login.", "handover")
        db.table("hr_staff").update(change).eq("id", staff_id).eq("org_id", org_id).execute()
        if when <= today.isoformat():
            _finish_leaving(db, org_id, {**s, **change}, org.get("id"))
        else:
            _event(db, org_id, staff_id, f"Leaving on {when}", org.get("id"))
    else:
        raise _err("Choose what is happening.", "action")
    _audit(db, org_id, org.get("id"), f"hr.staff_{action}", staff_id, {"date": when})
    return get_staff(db, org, staff_id)


def reactivate(db, org: dict, staff_id: str, switch_on_login: bool = True) -> dict:
    """Bring back a suspended person, rehire someone who left, or cancel a leaving date."""
    org_id = _need(org)
    s = _one_staff(db, org_id, staff_id)
    uid = s.get("user_id")
    if s.get("status") != "active" and uid and switch_on_login:
        target = next((u for u in _users(db, org_id) if u["id"] == uid), None)
        if target and not target.get("is_active"):
            _login_guard(db, org, s)
            from app.services import plan_gate_service
            plan_gate_service.check_can_add_user(db, org_id)
            _set_login(db, org_id, uid, True)
    was = s.get("status")
    db.table("hr_staff").update({"status": "active", "status_from": None, "back_on": None, "leaving_on": None, "leaving_reason": None,
                                 "status_note": None, "handover_plan": None, "login_off": False, "updated_at": _now()}
                                ).eq("id", staff_id).eq("org_id", org_id).execute()
    _event(db, org_id, staff_id, {"suspended": "Brought back from suspension", "left": "Rehired"}.get(was, "Leaving date cancelled"), org.get("id"))
    _audit(db, org_id, org.get("id"), "hr.staff_reactivated", staff_id, {"was": was})
    return get_staff(db, org, staff_id)


def finish_due(db) -> dict:
    """Daily: people whose last working day has passed are marked as left."""
    today = _today().isoformat()
    due = _rows(db.table("hr_staff").select("*").eq("status", "active").lt("leaving_on", today).execute())
    done = 0
    for s in due:
        try:
            _finish_leaving(db, s["org_id"], s)
            done += 1
        except Exception as exc:
            logger.warning("hr finish_due staff=%s failed: %s", s.get("id"), exc)
    return {"finished": done}


# ───────────────────────────── departments ─────────────────────────────

_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _clean_shifts(shifts: list) -> list:
    out, seen = [], set()
    for sh in shifts:
        name = " ".join(str(sh.get("name") or "").split())
        if not name:
            raise _err("Give every shift a name.", "shifts")
        if name.lower() in seen:
            raise _err(f"There are two shifts called {name}.", "shifts")
        seen.add(name.lower())
        start, end, start2, end2 = (sh.get(k) or None for k in ("start", "end", "start2", "end2"))
        if not (start and end and _TIME.match(start) and _TIME.match(end)) or start == end:
            raise _err(f"Set the hours for {name}.", "shifts")
        if bool(start2) != bool(end2) or (start2 and not (_TIME.match(start2) and _TIME.match(end2))):
            raise _err(f"Set both times for the second part of {name}.", "shifts")
        out.append({"id": sh.get("id") or str(uuid.uuid4()), "name": name[:40], "start": start, "end": end,
                    "start2": start2, "end2": end2, "min_staff": int(sh.get("min_staff") or 0)})
    return out


def save_department(db, org: dict, data: dict, department_id: Optional[str] = None) -> dict:
    org_id = _need(org)
    departments = _org(db, org_id)["departments"]
    if department_id:
        d = next((x for x in departments if x.get("id") == department_id), None)
        if not d:
            raise _err("That department was not found.", None, "NOT_FOUND", 404)
    else:
        d = {"id": str(uuid.uuid4()), "sort_order": len(departments), "is_active": True}
    if "name" in data or not department_id:
        name = " ".join(str(data.get("name") or "").split())
        if not name:
            raise _err("Give the department a name.", "name")
        if any(x.get("id") != d["id"] and str(x.get("name", "")).strip().lower() == name.lower() and x.get("is_active", True) for x in departments):
            raise _err("There is already a department with this name.", "name")
        d["name"] = name[:80]
    people = {s["id"] for s in _staff_rows(db, org_id) if s.get("status") == "active"}
    for key in ("head_staff_id", "deputy_staff_id"):
        if key in data:
            if data[key] and data[key] not in people:
                raise _err("Choose someone who is working now.", key)
            d[key] = data[key] or None
    if d.get("head_staff_id") and d.get("head_staff_id") == d.get("deputy_staff_id"):
        raise _err("The deputy must be someone other than the head.", "deputy_staff_id")
    if "shifts" in data:
        d["shifts"] = _clean_shifts(data["shifts"] or [])
    if "areas" in data:
        d["areas"] = list(dict.fromkeys(" ".join(a.split())[:60] for a in data["areas"] or [] if a and a.strip()))
    if "job_titles" in data:
        roles = {r["id"] for r in _rows(db.table("roles").select("id").eq("org_id", org_id).execute())}
        titles, seen = [], set()
        for t in data["job_titles"] or []:
            name = " ".join(str(t.get("name") or "").split())
            if not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            if t.get("role_id") and t["role_id"] not in roles:
                raise _err("Choose a role from the list.", "job_titles")
            titles.append({"name": name[:80], "role_id": t.get("role_id") or None})
        d["job_titles"] = titles
    properties = _properties(db, org_id)
    if "cost_group" in data:
        if data["cost_group"] and data["cost_group"] not in _cost_groups(properties):
            raise _err("Choose a cost group from the list.", "cost_group")
        d["cost_group"] = data["cost_group"] or None
    if "property_id" in data:
        if data["property_id"] and data["property_id"] not in {p["id"] for p in properties}:
            raise _err("Choose a branch from the list.", "property_id")
        d["property_id"] = data["property_id"] or None
    if "is_active" in data and data["is_active"] is not None:
        if data["is_active"] is False and any(s.get("department_id") == d["id"] and s.get("status") != "left" for s in _staff_rows(db, org_id)):
            raise _err("Move its people to another department first.", "is_active")
        d["is_active"] = bool(data["is_active"])
    if not department_id:
        departments.append(d)
    db.table("organisations").update({"departments": departments}).eq("id", org_id).execute()
    _audit(db, org_id, org.get("id"), "hr.department_saved", d["id"], {"name": d.get("name")})
    return {"id": d["id"]}


def add_usual_departments(db, org: dict) -> dict:
    org_id = _need(org)
    departments = _org(db, org_id)["departments"]
    have = {str(d.get("name", "")).strip().lower() for d in departments if d.get("is_active", True)}
    new = [{"id": str(uuid.uuid4()), "name": n, "sort_order": len(departments) + i, "is_active": True}
           for i, n in enumerate([n for n in USUAL_DEPARTMENTS if n.lower() not in have])]
    if new:
        db.table("organisations").update({"departments": departments + new}).eq("id", org_id).execute()
        _audit(db, org_id, org.get("id"), "hr.departments_added", org_id, {"names": [d["name"] for d in new]})
    return {"added": len(new)}
