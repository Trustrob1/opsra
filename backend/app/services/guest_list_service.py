"""
BRANCHES-3c - the hotel's guest list: one line per person, worked out from the bookings (there is no guest table).

A person is matched by phone number, else by email. A booking with neither stays on its own line. Only stays that
happened count (checked in or checked out). Someone limited to some branches sees only the stays at their branches,
so the tags, the number of stays and the money all come from those.
"""
from __future__ import annotations

from typing import Optional

from app.services import folio_service as folio
from app.services import hospitality_service as hosp

_rows = hosp._rows
STAYED = ["checked_in", "checked_out"]
PAGE = 25
STAYS_SHOWN = 20
_CHUNK = 1000
_MOST = 20000


def _key(r: dict) -> str:
    digits = "".join(c for c in str(r.get("guest_phone") or "") if c.isdigit())
    if len(digits) >= 7:
        return "p:" + digits[-10:]          # 0803... and +234 803... are the same person
    email = str(r.get("guest_email") or "").strip().lower()
    return "e:" + email if email else "r:" + str(r["id"])


def _stays(db, org_id: str) -> list:
    out: list = []
    for start in range(0, _MOST, _CHUNK):
        part = _rows(db.table("reservations").select("*").eq("org_id", org_id).in_("status", STAYED)
                     .order("check_in", desc=True).order("id", desc=False).range(start, start + _CHUNK - 1).execute())
        out.extend(part)
        if len(part) < _CHUNK:
            break
    return out


def guests(db, org_id: str, branches: Optional[frozenset] = None, property_id: Optional[str] = None,
           q: Optional[str] = None, page: int = 1) -> dict:
    """branches: the person's own branches (None = all). property_id: only guests who have stayed at that one."""
    props = [p for p in hosp.list_properties(db, org_id, include_inactive=True)
             if branches is None or str(p["id"]) in branches]
    seen = {str(p["id"]): p for p in props}
    people: dict = {}
    for r in _stays(db, org_id):
        if str(r.get("property_id")) in seen:
            people.setdefault(_key(r), []).append(r)
    needle = " ".join(str(q or "").split()).lower()[:60]
    digits = "".join(c for c in needle if c.isdigit())
    found = []
    for stays in people.values():
        stays.sort(key=lambda r: str(r.get("check_in") or ""), reverse=True)
        if property_id and not any(str(r.get("property_id")) == str(property_id) for r in stays):
            continue
        if needle and not any(needle in str(r.get("guest_name") or "").lower() or needle in str(r.get("guest_phone") or "")
                              or (len(digits) >= 4 and digits.lstrip("0") in "".join(c for c in str(r.get("guest_phone") or "") if c.isdigit()))
                              for r in stays):
            continue
        found.append(stays)
    found.sort(key=lambda s: str(s[0].get("check_in") or ""), reverse=True)
    pages = max(1, (len(found) + PAGE - 1) // PAGE)
    page = max(1, min(int(page or 1), pages))
    shown = found[(page - 1) * PAGE: page * PAGE]
    bills = folio.views(db, org_id, [r for stays in shown for r in stays]) if shown else {}
    numbers = {str(u["id"]): u.get("number") for u in
               _rows(db.table("units").select("id, number").eq("org_id", org_id).execute())}

    def paid(r: dict) -> int:
        return int((bills.get(str(r["id"])) or {}).get("net_paid_kobo") or 0)

    out = []
    for stays in shown:
        count: dict = {}
        for r in stays:
            count[str(r["property_id"])] = count.get(str(r["property_id"]), 0) + 1
        last = stays[0]
        out.append({
            "name": last.get("guest_name"), "phone": last.get("guest_phone"), "email": last.get("guest_email"),
            "stays": len(stays), "last_visit": last.get("check_in"), "last_property_id": str(last["property_id"]),
            "paid_kobo": sum(paid(r) for r in stays),
            "branches": [{"property_id": pid, "name": seen[pid]["name"], "stays": count[pid]} for pid in seen if pid in count],
            "history": [{"reservation_id": r["id"], "property_id": str(r["property_id"]), "check_in": r.get("check_in"),
                         "room": numbers.get(str(r.get("unit_id"))), "short_stay": r.get("kind") == "hours",
                         "paid_kobo": paid(r)} for r in stays[:STAYS_SHOWN]]})
    return {"guests": out, "total": len(found), "page": page, "pages": pages,
            "branches": [{"id": str(p["id"]), "name": p["name"]} for p in props]}
