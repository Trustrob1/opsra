"""
app/routers/hr_attendance.py
----------------------------
HR-3 - clock in and out, attendance and shift handover. Prefix /api/v1.

  GET  /hr/my/clock · POST /hr/my/clock-in · POST /hr/my/clock-out · POST /hr/handovers/{id}/receive
  GET  /hr/code                                  the code to show at work (HR and department heads)
  GET  /hr/attendance/today · GET /hr/attendance?month=&department_id=&q=&view=&limit=&offset=
  GET  /hr/attendance/export · GET /hr/attendance/{staff_id}?month= · POST /hr/attendance/mark · PUT /hr/attendance-rules
  GET  /hr/my/time-fixes · POST /hr/my/time-fixes · GET /hr/time-fixes · POST /hr/time-fixes/{id}/decide        (HR-4)
  GET  /hr/handovers?department_id=&day= · PUT /hr/handover-checklist · POST /hr/issues · POST /hr/issues/{id}/done

S1/S2: org_id only from get_current_org. Who may do what is decided in hr_attendance_service.
"""
from __future__ import annotations

from datetime import date as Date
from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import JSONResponse
from pydantic import Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.routers.hr import _Strict, _run
from app.services import hr_attendance_service as svc
from app.services import invoice_service as inv

from app.services import plan_gate_service as _plan_gate_hotel   # PLAN-HOTEL-1
router = APIRouter(dependencies=[Depends(_plan_gate_hotel.require_hotel())])
HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"
MONTH = r"^20\d\d-(0[1-9]|1[0-2])$"


class ClockIn(_Strict):
    code: Optional[str] = Field(None, max_length=4)


class IssueIn(_Strict):
    department_id: Optional[str] = Field(None, max_length=40)
    title: str = Field(max_length=120)
    detail: Optional[str] = Field(None, max_length=300)


class ClockOut(ClockIn):
    note: Optional[str] = Field(None, max_length=500)
    ticks: List[str] = Field(default_factory=list, max_length=40)
    issues: List[IssueIn] = Field(default_factory=list, max_length=10)


class ReceiveIn(_Strict):
    problem: Optional[str] = Field(None, max_length=300)


class MarkIn(_Strict):
    staff_id: UUID
    day: Date
    time_in: str = Field(pattern=HHMM)
    time_out: Optional[str] = Field(None, pattern=HHMM)
    reason: str = Field(max_length=200)


class RulesIn(_Strict):
    late_after_min: Optional[int] = Field(None, ge=0, le=120)
    code_reset_hour: Optional[int] = Field(None, ge=0, le=23)
    code_for_in: Optional[bool] = None
    code_for_out: Optional[bool] = None


class ItemIn(_Strict):
    id: Optional[str] = Field(None, max_length=20)
    label: str = Field(max_length=80)
    hint: Optional[str] = Field(None, max_length=120)


class ChecklistIn(_Strict):
    department_id: str = Field(max_length=40)
    on: bool = True
    items: List[ItemIn] = Field(default_factory=list, max_length=25)


@router.get("/hr/my/clock")
def my_clock(org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.my_clock(db, org))


@router.post("/hr/my/clock-in")
def clock_in(body: ClockIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.clock_in(db, org, body.code))


@router.post("/hr/my/clock-out")
def clock_out(body: ClockOut, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.clock_out(db, org, body.model_dump()))


@router.post("/hr/handovers/{handover_id}/receive")
def receive(handover_id: UUID, body: ReceiveIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.receive(db, org, str(handover_id), body.problem))


@router.get("/hr/code")
def code(org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.code(db, org))


@router.get("/hr/attendance/today")
def attendance_today(org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.today(db, org))


@router.get("/hr/attendance/export")
def export(month: Optional[str] = Query(None, pattern=MONTH), department_id: str = Query("", max_length=40),
           org=Depends(get_current_org), db=Depends(get_supabase)):
    try:
        content, name = svc.export(db, org, month, department_id)
    except inv.InvoiceError as e:
        return JSONResponse(status_code=e.status, content={"success": False, "data": None, "error": {"code": e.code, "message": e.message}})
    return Response(content=content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/hr/attendance/mark")
def mark(body: MarkIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.mark(db, org, body.model_dump(mode="json")))


@router.get("/hr/attendance")
def month(month: Optional[str] = Query(None, pattern=MONTH), department_id: str = Query("", max_length=40), q: str = Query("", max_length=60),
          view: Literal["all", "late", "absent", "no_out"] = "all", limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0),
          org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.month(db, org, month, department_id, q, view, limit, offset))


@router.get("/hr/attendance/{staff_id}")
def person_month(staff_id: UUID, month: Optional[str] = Query(None, pattern=MONTH), org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.person_month(db, org, str(staff_id), month))


@router.put("/hr/attendance-rules")
def rules(body: RulesIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.save_rules(db, org, body.model_dump()))


@router.get("/hr/handovers")
def handovers(department_id: str = Query(max_length=40), day: Optional[Date] = None, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.handovers(db, org, department_id, day.isoformat() if day else None))


@router.put("/hr/handover-checklist")
def checklist(body: ChecklistIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.save_checklist(db, org, body.model_dump()))


@router.post("/hr/issues")
def add_issue(body: IssueIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.add_issue(db, org, body.model_dump()))


@router.post("/hr/issues/{issue_id}/done")
def done_issue(issue_id: UUID, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.done_issue(db, org, str(issue_id)))


# ── HR-4: fixing a missed clock-in or clock-out ──

class FixIn(_Strict):
    day: Date
    time_in: str = Field(pattern=HHMM)
    time_out: Optional[str] = Field(None, pattern=HHMM)
    reason: str = Field(max_length=150)


class FixDecide(_Strict):
    approve: bool
    time_in: Optional[str] = Field(None, pattern=HHMM)
    time_out: Optional[str] = Field(None, pattern=HHMM)
    note: Optional[str] = Field(None, max_length=200)


@router.get("/hr/my/time-fixes")
def my_fixes(org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.my_fixes(db, org))


@router.post("/hr/my/time-fixes")
def ask_fix(body: FixIn, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.ask_fix(db, org, body.model_dump(mode="json")))


@router.get("/hr/time-fixes")
def waiting_fixes(org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.waiting_fixes(db, org))


@router.post("/hr/time-fixes/{fix_id}/decide")
def decide_fix(fix_id: UUID, body: FixDecide, org=Depends(get_current_org), db=Depends(get_supabase)):
    return _run(lambda: svc.decide_fix(db, org, str(fix_id), body.model_dump()))
