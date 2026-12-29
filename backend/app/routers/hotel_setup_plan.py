"""
app/routers/hotel_setup_plan.py
-------------------------------
HOTEL-SETUP-PLAN-1. Owners and managers:
GET/PUT /hospitality/setup-plan, POST /hospitality/setup-plan/apply.
HOTEL-SETUP-PLAN-2: GET .../setup-plan/template and POST .../setup-plan/read (menu and stock from a spreadsheet).
"""
from __future__ import annotations

from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, ConfigDict

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_service as hosp
from app.services import hotel_setup_live_service as live
from app.services import hotel_setup_plan_service as svc
from app.services import hotel_setup_sheet_service as sheets
from app.services import catalog_import_service as filelib
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class PlanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hotel: Optional[dict] = None
    main_store: Optional[str] = None
    branches: Optional[list] = None
    menu: Optional[list] = None
    place_prices: Optional[list] = None
    stock: Optional[list] = None
    staff: Optional[list] = None


def _run(org: dict, fn) -> Any:
    if not hosp.can_manage(org):
        raise HTTPException(403, detail={"code": "FORBIDDEN", "message": "Only the owner or a manager can set up the hotel."})
    try:
        return ok(data=fn())
    except hosp.HospError as exc:
        raise HTTPException(exc.status, detail={"code": exc.code, "message": exc.message, "field": getattr(exc, "field", None)})


@router.get("/hospitality/setup-plan")
def read_plan(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.get_plan(db, str(org["org_id"])))


@router.put("/hospitality/setup-plan")
def save_plan(body: PlanIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.save_plan(db, str(org["org_id"]), org["id"], body.model_dump(exclude_none=True)))


@router.post("/hospitality/setup-plan/apply")
def apply_plan(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.apply_plan(db, str(org["org_id"]), org))


@router.get("/hospitality/setup-plan/changes")
def plan_changes(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.changes(db, str(org["org_id"])))


@router.post("/hospitality/setup-plan/update")
def plan_update(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: svc.update_hotel(db, str(org["org_id"]), org))


# SETUP-REOPEN-1: the same form after approval, filled from the hotel. Owner only (checked in the service).

@router.get("/hospitality/setup-live")
def read_live(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: live.get_live(db, str(org["org_id"]), org))


@router.put("/hospitality/setup-live")
def save_live(body: PlanIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: live.save_live(db, str(org["org_id"]), org, body.model_dump(exclude_none=True)))


@router.delete("/hospitality/setup-live")
def discard_live(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: live.discard(db, str(org["org_id"]), org))


@router.get("/hospitality/setup-live/changes")
def live_changes(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: live.check_changes(db, str(org["org_id"]), org))


@router.post("/hospitality/setup-live/update")
def live_update(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(org, lambda: live.update(db, str(org["org_id"]), org))


@router.get("/hospitality/setup-plan/template")
def sheet_template(section: Literal["menu", "stock"] = Query(...), format: Literal["xlsx", "csv"] = Query("xlsx"),
                   mine: bool = Query(False), db=Depends(get_supabase), org=Depends(get_current_org)):
    _run(org, lambda: None)     # owner or manager
    draft = svc.get_plan(db, str(org["org_id"]))["plan"]
    csv_file = format == "csv"
    data = sheets.template_csv(section) if csv_file else sheets.template_xlsx(section, draft, mine)
    media = "text/csv; charset=utf-8" if csv_file else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return Response(content=data, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="opsra-{section}-template.{format}"', "Cache-Control": "no-store"})


@router.post("/hospitality/setup-plan/read")
async def sheet_read(section: Literal["menu", "stock"] = Query(...), file: UploadFile = File(...),
                     db=Depends(get_supabase), org=Depends(get_current_org)):
    """Reads the file into draft lines. Saves nothing."""
    data = await file.read(filelib.MAX_FILE_BYTES + 1)
    return _run(org, lambda: sheets.read_file(section, data, file.filename or "", svc.get_plan(db, str(org["org_id"]))["plan"]))
