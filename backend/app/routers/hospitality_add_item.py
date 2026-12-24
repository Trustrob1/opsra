"""
backend/app/routers/hospitality_add_item.py
ADD-ITEM-1 - one "Add new item" screen.

  GET  /hospitality/properties/{id}/add-item/setup            stock places and categories
  GET  /hospitality/properties/{id}/add-item/search?q=        items already there by name or barcode
  POST /hospitality/properties/{id}/add-item                  owner and manager: a new item
  POST /hospitality/properties/{id}/add-item/stock            owner, manager, storekeeper: more of an item (no selling price)

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

from typing import Dict, List, Literal, Optional, Union
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _user_id
from app.routers.hospitality_restaurant import can_stock
from app.services import add_item_service as add
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])

Num = Union[int, float, str]
Unit = Literal["pcs", "g", "kg", "ml", "l"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SendIn(_Strict):
    property_id: UUID
    quantity: Optional[Num] = None
    unit: Optional[Unit] = None


class _Bought(_Strict):
    quantity: Optional[Num] = None
    quantity_unit: Optional[Unit] = None
    pack_size: Optional[int] = Field(None, ge=2, le=1_000_000)
    pack_name: Optional[str] = Field(None, max_length=20)
    pack_cost: Optional[Num] = None
    unit_cost: Optional[Num] = None
    total_cost: Optional[Num] = None
    sends: List[SendIn] = Field(default_factory=list, max_length=20)


class PartIn(_Strict):
    product_id: UUID
    quantity: Num
    unit: Optional[Unit] = None


class NewIn(_Bought):
    kind: Literal["drink", "shop", "ingredient", "consumable", "dish", "game"]
    name: str = Field(..., min_length=1, max_length=80)
    base_unit: Literal["pcs", "g", "ml"] = "pcs"
    category: Optional[str] = Field(None, max_length=40)
    barcode: Optional[str] = Field(None, max_length=100)
    low_at: Optional[Num] = None
    price_kobo: Optional[int] = Field(None, ge=0, le=1_000_000_000)
    prices: Dict[str, int] = Field(default_factory=dict, max_length=20)      # a branch with its own price
    sell_at: Optional[List[UUID]] = Field(None, max_length=20)
    recipe: List[PartIn] = Field(default_factory=list, max_length=30)         # a dish's ingredients (optional)


class MoreIn(_Bought):
    product_id: UUID
    expiry_date: Optional[str] = Field(None, max_length=10)


def _call(allowed: bool, fn, *a):
    if not allowed:
        return _deny()
    try:
        return ok(data=fn(*a))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/add-item/setup")
def setup(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_stock(org), add.setup, db, org, _org_id(org), property_id)


@router.get("/hospitality/properties/{property_id}/add-item/search")
def search(property_id: UUID, q: str = Query("", max_length=100), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_stock(org), add.search, db, org, _org_id(org), property_id, q)


@router.post("/hospitality/properties/{property_id}/add-item")
def create(property_id: UUID, body: NewIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(hosp.can_manage(org), add.create, db, org, _org_id(org), _user_id(org), property_id, body.model_dump(mode="json"))


@router.post("/hospitality/properties/{property_id}/add-item/stock")
def more(property_id: UUID, body: MoreIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_stock(org), add.add_stock, db, org, _org_id(org), _user_id(org), property_id, body.model_dump(mode="json"))
