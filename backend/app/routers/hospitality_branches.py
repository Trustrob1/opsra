"""
BRANCHES-3a - who works at which branch.

  GET /hospitality/staff-branches               the properties, each person's branches, whether the caller may change them
  PUT /hospitality/staff-branches/{user_id}     {property_ids: []}   empty = every branch

Only the owner, or a manager who is not limited to branches, may change them. Nobody changes their own, and the owner
always sees everything. get_current_org refuses these addresses to limited staff.
"""
from __future__ import annotations

from typing import List
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org, has_permission
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.services import branch_access
from app.services import hospitality_service as hosp

router = APIRouter()


class BranchesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    property_ids: List[UUID] = Field(default_factory=list, max_length=50)


def _may_change(db, org: dict) -> bool:
    return (has_permission(org, "manage_users") or branch_access.is_owner(org)) and branch_access.allowed(db, org) is None


@router.get("/hospitality/staff-branches")
def staff_branches(db=Depends(get_supabase), org=Depends(get_current_org)):
    org_id = str(org["org_id"])
    if not _may_change(db, org):
        return _deny()
    rows = db.table("user_properties").select("user_id, property_id").eq("org_id", org_id).execute().data or []
    users: dict = {}
    for r in rows:
        users.setdefault(str(r["user_id"]), []).append(str(r["property_id"]))
    props = [{"id": p["id"], "name": p.get("name")} for p in hosp.list_properties(db, org_id)]
    return ok(data={"properties": props, "users": users, "me": str(org["id"])})


@router.put("/hospitality/staff-branches/{user_id}")
def set_staff_branches(user_id: UUID, body: BranchesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    org_id, uid = str(org["org_id"]), str(user_id)
    if not _may_change(db, org):
        return _deny()
    if uid == str(org["id"]):
        return _fail(hosp.HospError("INVALID_STATE", "Ask the owner or another manager to change your own branches.", 409))
    found = db.table("users").select("id, roles(template)").eq("org_id", org_id).eq("id", uid).limit(1).execute().data or []
    if not found:
        return _fail(hosp.HospError("NOT_FOUND", "That person was not found.", 404))
    if branch_access.is_owner(found[0]):
        return _fail(hosp.HospError("INVALID_STATE", "The owner always sees every branch.", 409))
    mine = {str(p["id"]) for p in hosp.list_properties(db, org_id)}
    wanted = list(dict.fromkeys(str(p) for p in body.property_ids))
    if any(p not in mine for p in wanted):
        return _fail(hosp.HospError("NOT_FOUND", "That branch was not found.", 404))
    old = [str(r["property_id"]) for r in
           db.table("user_properties").select("property_id").eq("org_id", org_id).eq("user_id", uid).execute().data or []]
    # add first, then remove: a half-finished save must never leave a limited person with no rows (which means every branch)
    new = [{"org_id": org_id, "user_id": uid, "property_id": p, "created_by": str(org["id"])} for p in wanted if p not in old]
    if new:
        db.table("user_properties").insert(new).execute()
    for p in old:
        if p not in wanted:
            db.table("user_properties").delete().eq("org_id", org_id).eq("user_id", uid).eq("property_id", p).execute()
    branch_access.clear(uid)
    return ok(data={"user_id": uid, "property_ids": wanted})
