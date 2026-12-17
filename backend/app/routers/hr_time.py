"""
app/routers/hr_time.py
----------------------
HR-2 - roster, time off and staff requests. Prefix /api/v1.

  GET  /hr/me                               what to show in the menu
  GET  /hr/team | GET /hr/today
  GET  /hr/roster?department_id=&week=      PUT /hr/roster/cell · POST /hr/roster/copy · POST /hr/roster/publish
  GET  /hr/requests?status=&limit=&offset=  GET /hr/away?month=YYYY-MM
  POST /hr/requests/check · POST /hr/requests · POST /hr/requests/{id}/decide|colleague|cancel · GET /hr/requests/{id}/file
  GET  /hr/my?week= · GET /hr/my/swap?day= · POST /hr/my/files
  GET  /hr/leave-settings · POST|PATCH /hr/leave-types · PUT /hr/leave-rules · POST|DELETE /hr/holidays
  GET  /hr/staff/{id}/time

S1/S2: org_id only from get_current_org. Who may do what is decided in hr_time_service.
"""
from __future__ import annotations

from datetime import date as Date
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, UploadFile
from pydantic import Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.routers.hr import _Strict, _run
from app.services import hr_advance_service as advances
from app.services import hr_attendance_service as attendance
from app.services import hr_service as hr
from app.services import hr_time_service as svc

from app.services import plan_gate_service as _plan_gate_hotel   # PLAN-HOTEL-1
router = APIRouter(dependencies=[Depends(_plan_gate_hotel.require_hotel())])


class CellIn(_Strict):
    department_id: str = Field(max_length=40)
    staff_id: UUID
    day: Date
    kind: Literal["shift", "off", "clear"]
    shift_id: Optional[str] = Field(None, max_length=40)
    area: Optional[str] = Field(None, max_length=60)
    property_id: Optional[UUID] = None
    rest_of_week: bool = False


class WeekIn(_Strict):
    department_id: str = Field(max_length=40)
    week: Date


class PublishIn(WeekIn):
    notify: bool = True


class LeaveIn(_Strict):
    staff_id: Optional[UUID] = None
    leave_type_id: Optional[UUID] = None
    date_from: Optional[Date] = None
    date_to: Optional[Date] = None


class RequestIn(LeaveIn):
    kind: Literal["leave", "swap", "other"]
    reason: Optional[str] = Field(None, max_length=500)
    title: Optional[str] = Field(None, max_length=120)
    file_path: Optional[str] = Field(None, max_length=300)
    approve_now: bool = False
    day: Optional[Date] = None
    with_staff_id: Optional[UUID] = None


class DecideIn(_Strict):
    approve: bool
    note: Optional[str] = Field(None, max_length=300)


class AnswerIn(_Strict):
    yes: bool


class TypeIn(_Strict):
    name: Optional[str] = Field(None, max_length=60)
    days_per_year: Optional[int] = Field(None, ge=0, le=366)
    after_months: Optional[int] = Field(None, ge=0, le=60)
    carry_max: Optional[int] = Field(None, ge=0, le=366)
    note_after_days: Optional[int] = Field(None, ge=0, le=366)
    is_active: Optional[bool] = None


class RulesIn(_Strict):
    prorate: Optional[bool] = None
    skip_off_days: Optional[bool] = None
    skip_holidays: Optional[bool] = None
    warn_short: Optional[bool] = None


class HolidayIn(_Strict):
    date: Date
    name: str = Field(max_length=60)


@router.get("/hr/me")
def get_me(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.me(db, org))


@router.get("/hr/team")
def get_team(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.team(db, org))


@router.get("/hr/today")
def get_today(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.today(db, org))


@router.get("/hr/roster")
def get_roster(department_id: str = Query(max_length=40), week: Optional[Date] = None,
               org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.roster(db, org, department_id, week.isoformat() if week else None))


@router.put("/hr/roster/cell")
def put_cell(body: CellIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.set_cell(db, org, body.model_dump(mode="json")))


@router.post("/hr/roster/copy")
def post_copy(body: WeekIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.copy_week(db, org, body.department_id, body.week.isoformat()))


@router.post("/hr/roster/publish")
def post_publish(body: PublishIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.publish(db, org, body.department_id, body.week.isoformat(), body.notify))


@router.get("/hr/requests")
def get_requests(status: Literal["waiting", "approved", "declined"] = "waiting", limit: int = Query(20, ge=1, le=100),
                 offset: int = Query(0, ge=0), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.list_requests(db, org, status, limit, offset))


@router.get("/hr/away")
def get_away(month: Optional[str] = Query(None, pattern=r"^20\d\d-(0[1-9]|1[0-2])$"),
             org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.away(db, org, month))


@router.post("/hr/requests/check")
def post_check(body: LeaveIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.check(db, org, body.model_dump(mode="json")))


@router.post("/hr/requests")
def post_request(body: RequestIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.create_request(db, org, body.model_dump(mode="json")))


@router.post("/hr/requests/{request_id}/decide")
def post_decide(request_id: UUID, body: DecideIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.decide(db, org, str(request_id), body.approve, body.note))


@router.post("/hr/requests/{request_id}/colleague")
def post_colleague(request_id: UUID, body: AnswerIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.colleague_answer(db, org, str(request_id), body.yes))


@router.post("/hr/requests/{request_id}/cancel")
def post_cancel(request_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.cancel(db, org, str(request_id)))


@router.get("/hr/requests/{request_id}/file")
def get_request_file(request_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.request_file(db, org, str(request_id)))


@router.get("/hr/my")
def get_my(week: Optional[Date] = None, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.my_work(db, org, week.isoformat() if week else None))


@router.get("/hr/my/swap")
def get_swap(day: Date, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.swap_choices(db, org, day.isoformat()))


@router.post("/hr/my/files")
def post_my_file(file: UploadFile = File(...), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    data = file.file.read(hr.FILE_MAX + 1)
    return _run(lambda: hr.store_file(db, org["org_id"], org.get("id"), data))


@router.get("/hr/leave-settings")
def get_settings_(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.leave_settings(db, org))


@router.post("/hr/leave-types")
def post_type(body: TypeIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.save_type(db, org, body.model_dump(exclude_unset=True)))


@router.patch("/hr/leave-types/{type_id}")
def patch_type(type_id: UUID, body: TypeIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.save_type(db, org, body.model_dump(exclude_unset=True), str(type_id)))


@router.put("/hr/leave-rules")
def put_rules(body: RulesIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.save_rules(db, org, body.model_dump()))


@router.post("/hr/holidays")
def post_holiday(body: HolidayIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.set_holiday(db, org, add=body.model_dump(mode="json")))


@router.delete("/hr/holidays/{holiday_id}")
def delete_holiday(holiday_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.set_holiday(db, org, remove=str(holiday_id)))


@router.get("/hr/staff/{staff_id}/time")
def get_staff_time(staff_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    # staff_time checks HR access first; attendance (HR-3) is added only after it passes
    return _run(lambda: {**svc.staff_time(db, org, str(staff_id)), "attendance": attendance.recent(db, org["org_id"], str(staff_id)),
                         "owes": advances.owed_by(db, org["org_id"], str(staff_id)) if advances.is_boss(org) else None})
