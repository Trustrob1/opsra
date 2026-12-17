"""
app/routers/hr.py
-----------------
HR-1 - departments and staff records. Staff routes, prefix /api/v1. Every kind of business; not tied to a plan yet.

  GET   /hr/setup                          what I may do, departments, branches, roles, people
  GET   /hr/staff?view=&q=&department_id=&limit=&offset=
  POST  /hr/staff                          add a person (optionally already linked to a login)
  GET   /hr/staff/{id}
  PATCH /hr/staff/{id}
  DELETE /hr/staff/{id}                    only someone added by mistake
  POST  /hr/staff/{id}/login               link a login made in User Management
  POST  /hr/staff/{id}/deactivate          leave or suspend, with handover
  POST  /hr/staff/{id}/reactivate          bring back, rehire or cancel a leaving date
  POST  /hr/staff/{id}/records             note, item issued or document
  POST  /hr/records/{id}/returned | DELETE /hr/records/{id} | GET /hr/records/{id}/file
  POST  /hr/files                          upload a PDF or photo -> {path}
  POST  /hr/departments | PATCH /hr/departments/{id} | POST /hr/departments/usual

S1/S2: org_id only from get_current_org. Who may do what is decided in hr_service.
"""
from __future__ import annotations

from datetime import date as Date   # a field below is itself called "date"
from typing import Dict, List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hr_service as hr
from app.services import invoice_service as inv

from app.services import plan_gate_service as _plan_gate_hotel   # PLAN-HOTEL-1
router = APIRouter(dependencies=[Depends(_plan_gate_hotel.require_hotel())])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PersonIn(_Strict):
    full_name: Optional[str] = Field(None, max_length=120)
    phone: Optional[str] = Field(None, max_length=30)
    department_id: Optional[str] = Field(None, max_length=40)
    team: Optional[str] = Field(None, max_length=100)
    job_title: Optional[str] = Field(None, max_length=80)
    property_id: Optional[UUID] = None
    other_property_ids: Optional[List[UUID]] = Field(None, max_length=50)
    employment_type: Optional[Literal["full_time", "part_time", "casual", "contract"]] = None
    start_date: Optional[Date] = None
    date_of_birth: Optional[Date] = None
    home_address: Optional[str] = Field(None, max_length=200)
    next_of_kin_name: Optional[str] = Field(None, max_length=120)
    next_of_kin_phone: Optional[str] = Field(None, max_length=30)
    guarantor_name: Optional[str] = Field(None, max_length=120)
    guarantor_phone: Optional[str] = Field(None, max_length=30)


class NewPersonIn(PersonIn):
    user_id: Optional[UUID] = None


class LoginIn(_Strict):
    user_id: UUID


class DeactivateIn(_Strict):
    action: Literal["leave", "suspend"]
    date: Optional[Date] = None
    reason: Optional[Literal["resigned", "dismissed", "contract_ended", "other"]] = None
    back_on: Optional[Date] = None
    note: Optional[str] = Field(None, max_length=300)
    switch_off_login: bool = True
    returned_item_ids: List[UUID] = Field(default_factory=list, max_length=100)
    handover: Dict[Literal["leads", "customers", "tasks", "tickets", "rooms", "petty_cash", "lead_shifts", "sales_points"], Optional[UUID]] = Field(default_factory=dict)


class ReactivateIn(_Strict):
    switch_on_login: bool = True


class RecordIn(_Strict):
    kind: Literal["note", "item", "document"]
    title: str = Field(..., max_length=300)
    category: Optional[Literal["praise", "query", "warning", "note"]] = None
    on_date: Optional[Date] = None
    expires_on: Optional[Date] = None
    file_path: Optional[str] = Field(None, max_length=200)


class ShiftIn(_Strict):
    id: Optional[str] = Field(None, max_length=40)
    name: str = Field("", max_length=40)
    start: Optional[str] = Field(None, max_length=5)
    end: Optional[str] = Field(None, max_length=5)
    start2: Optional[str] = Field(None, max_length=5)
    end2: Optional[str] = Field(None, max_length=5)
    min_staff: int = Field(0, ge=0, le=500)


class JobTitleIn(_Strict):
    name: str = Field(..., max_length=80)
    role_id: Optional[UUID] = None


class DepartmentIn(_Strict):
    name: Optional[str] = Field(None, max_length=80)
    head_staff_id: Optional[UUID] = None
    deputy_staff_id: Optional[UUID] = None
    shifts: Optional[List[ShiftIn]] = Field(None, max_length=20)
    areas: Optional[List[str]] = Field(None, max_length=30)
    job_titles: Optional[List[JobTitleIn]] = Field(None, max_length=60)
    cost_group: Optional[str] = Field(None, max_length=60)
    property_id: Optional[UUID] = None
    is_active: Optional[bool] = None


def _run(fn):
    try:
        return ok(fn())
    except inv.InvoiceError as e:
        return JSONResponse(status_code=e.status, content={
            "success": False, "data": None, "error": {"code": e.code, "message": e.message, "field": e.field}})


def _body(model: BaseModel) -> dict:
    return model.model_dump(mode="json", exclude_unset=True)


@router.get("/hr/setup")
def get_setup(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.setup(db, org))


@router.get("/hr/staff")
def get_staff_list(view: str = Query("all", max_length=20), q: str = Query("", max_length=80), department_id: str = Query("", max_length=40),
                   limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0),
                   org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.list_staff(db, org, view, q, department_id, limit, offset))


@router.post("/hr/staff")
def post_staff(body: NewPersonIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.create_staff(db, org, _body(body)))


@router.get("/hr/staff/{staff_id}")
def get_one(staff_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.get_staff(db, org, str(staff_id)))


@router.patch("/hr/staff/{staff_id}")
def patch_staff(staff_id: UUID, body: PersonIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.update_staff(db, org, str(staff_id), _body(body)))


@router.delete("/hr/staff/{staff_id}")
def remove_staff(staff_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.delete_staff(db, org, str(staff_id)))


@router.post("/hr/staff/{staff_id}/login")
def post_login(staff_id: UUID, body: LoginIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.link_login(db, org, str(staff_id), str(body.user_id)))


@router.post("/hr/staff/{staff_id}/deactivate")
def post_deactivate(staff_id: UUID, body: DeactivateIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.deactivate(db, org, str(staff_id), body.model_dump(mode="json")))


@router.post("/hr/staff/{staff_id}/reactivate")
def post_reactivate(staff_id: UUID, body: ReactivateIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.reactivate(db, org, str(staff_id), body.switch_on_login))


@router.post("/hr/staff/{staff_id}/records")
def post_record(staff_id: UUID, body: RecordIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.add_record(db, org, str(staff_id), body.model_dump(mode="json")))


@router.post("/hr/records/{record_id}/returned")
def post_returned(record_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.return_item(db, org, str(record_id)))


@router.delete("/hr/records/{record_id}")
def remove_record(record_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.delete_record(db, org, str(record_id)))


@router.get("/hr/records/{record_id}/file")
def get_file(record_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.file_link(db, org, str(record_id)))


@router.post("/hr/files")
def post_file(file: UploadFile = File(...), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    data = file.file.read(hr.FILE_MAX + 1)
    return _run(lambda: hr.upload_file(db, org, data))


@router.post("/hr/departments/usual")
def post_usual(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.add_usual_departments(db, org))


@router.post("/hr/departments")
def post_department(body: DepartmentIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.save_department(db, org, _body(body)))


@router.patch("/hr/departments/{department_id}")
def patch_department(department_id: str, body: DepartmentIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: hr.save_department(db, org, _body(body), department_id[:40]))
