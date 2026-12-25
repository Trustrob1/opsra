"""
PIN-1 - PIN sign-in.
  Public, each needs the approved device's token: POST /auth/pin/people | login | forgot | reset
  Signed in: GET /auth/pin/overview, POST /auth/pin/devices, DELETE /auth/pin/devices/{id},
             POST /auth/pin/requests/{id}/approve | cancel, POST /auth/pin/mine
"""
from __future__ import annotations

from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import staff_pin_service as pins

router = APIRouter()


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DeviceIn(_Strict):
    device_token: str = Field(..., min_length=20, max_length=200)


class PersonIn(DeviceIn):
    user_id: UUID


class LoginIn(PersonIn):
    pin: str = Field(..., max_length=6)


class ResetIn(LoginIn):
    code: str = Field(..., max_length=4)


class ApproveDeviceIn(_Strict):
    name: str = Field(..., max_length=60)
    property_id: Optional[UUID] = None


class MineIn(_Strict):
    pin: str = Field(..., max_length=6)
    current_pin: Optional[str] = Field(None, max_length=6)


def _run(fn):
    try:
        return ok(data=fn())
    except pins.PinError as e:
        raise HTTPException(status_code=e.status, detail={"success": False, "data": None,
                            "error": {"code": e.code, "message": e.message, "field": None}})


@router.post("/auth/pin/people")
def pin_people(body: DeviceIn, db=Depends(get_supabase)):
    return _run(lambda: pins.people(db, body.device_token))


@router.post("/auth/pin/login")
def pin_login(body: LoginIn, db=Depends(get_supabase)):
    return _run(lambda: pins.login(db, body.device_token, str(body.user_id), body.pin))


@router.post("/auth/pin/forgot")
def pin_forgot(body: PersonIn, db=Depends(get_supabase)):
    return _run(lambda: pins.forgot(db, body.device_token, str(body.user_id)))


@router.post("/auth/pin/reset")
def pin_reset(body: ResetIn, db=Depends(get_supabase)):
    return _run(lambda: pins.reset(db, body.device_token, str(body.user_id), body.code, body.pin))


@router.get("/auth/pin/overview")
def pin_overview(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: pins.overview(db, org))


@router.post("/auth/pin/devices")
def pin_device_add(body: ApproveDeviceIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: pins.approve_device(db, org, body.name, str(body.property_id) if body.property_id else None))


@router.delete("/auth/pin/devices/{device_id}")
def pin_device_remove(device_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: pins.remove_device(db, org, str(device_id)))


@router.post("/auth/pin/requests/{request_id}/approve")
def pin_approve(request_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: pins.approve(db, org, str(request_id)))


@router.post("/auth/pin/requests/{request_id}/cancel")
def pin_cancel(request_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: pins.cancel(db, org, str(request_id)))


@router.post("/auth/pin/mine")
def pin_mine(body: MineIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: pins.change_mine(db, org, body.pin, body.current_pin))
