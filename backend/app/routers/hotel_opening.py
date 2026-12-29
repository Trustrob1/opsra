"""
app/routers/hotel_opening.py
----------------------------
HOTEL-OPENING-1. Owner only (checked in the service):
GET /hospitality/opening, POST .../opening/guests, DELETE .../opening/guests/{id}, POST .../opening/close.
HOTEL-OPENING-STOCK-1 / 2: GET and POST .../opening/stock, PUT .../opening/stock/draft, POST .../opening/stock/close.
HOTEL-SETUP-GAPS-1 (owner or manager): GET and POST .../finish/supplies and .../finish/recipes, POST .../finish/ingredient.
"""
from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from pydantic import BaseModel, ConfigDict

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.services import hospitality_service as hosp
from app.services import hotel_finish_service as finish_svc
from app.services import hotel_opening_service as svc
from app.services import hotel_opening_sheet_service as sheet_svc
from app.services import hotel_opening_stock_service as stock_svc
from app.services import plan_gate_service as plan_gate

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])


class GuestsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    property_id: UUID
    guests: list


def _run(fn) -> Any:
    try:
        return ok(data=fn())
    except hosp.HospError as exc:
        raise HTTPException(exc.status, detail={"code": exc.code, "message": exc.message, "field": getattr(exc, "field", None)})


@router.get("/hospitality/opening")
def opening(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: svc.status(db, str(org["org_id"]), org))


@router.post("/hospitality/opening/guests")
def add_guests(body: GuestsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: svc.add_guests(db, str(org["org_id"]), org, body.property_id, body.guests))


@router.delete("/hospitality/opening/guests/{reservation_id}")
def remove_guest(reservation_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: svc.remove_guest(db, str(org["org_id"]), org, reservation_id))


@router.post("/hospitality/opening/close")
def close(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: svc.close(db, str(org["org_id"]), org))


class ItemIn(BaseModel):          # SETUP-EDIT-2
    model_config = ConfigDict(extra="forbid")

    property_id: str
    name: str
    kind: str
    unit: str = "pcs"


class ItemName(BaseModel):          # SETUP-EDIT-3
    model_config = ConfigDict(extra="forbid")

    name: str


class StockIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lines: list
    sales: list = []
    changes: list = []          # SETUP-EDIT-1: saved counts the owner is changing


@router.get("/hospitality/opening/stock/sheet")          # SETUP-COUNT-XL-1
def count_sheet(property_id: UUID, edit: bool = False, db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        name, data = sheet_svc.sheet(db, str(org["org_id"]), org, str(property_id), edit)
    except hosp.HospError as exc:
        raise HTTPException(exc.status, detail={"code": exc.code, "message": exc.message, "field": getattr(exc, "field", None)})
    return Response(content=data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/hospitality/opening/stock/sheet/read")
async def read_count_sheet(property_id: UUID, edit: bool = False, file: UploadFile = File(...), db=Depends(get_supabase), org=Depends(get_current_org)):
    data = await file.read(2 * 1024 * 1024 + 1)          # one byte over is enough to refuse it
    return _run(lambda: sheet_svc.read(db, str(org["org_id"]), org, str(property_id), data, file.filename or "", edit))


@router.get("/hospitality/opening/stock")
def opening_stock(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.status(db, str(org["org_id"]), org))


@router.post("/hospitality/opening/item")
def add_opening_item(body: ItemIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.add_item(db, str(org["org_id"]), org, body.model_dump()))


@router.patch("/hospitality/opening/item/{product_id}")
def rename_opening_item(product_id: UUID, body: ItemName, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.rename_item(db, str(org["org_id"]), org, str(product_id), body.name))


@router.delete("/hospitality/opening/item/{product_id}")
def delete_opening_item(product_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.delete_item(db, str(org["org_id"]), org, str(product_id)))


@router.post("/hospitality/opening/stock")
def add_stock(body: StockIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.save(db, str(org["org_id"]), org, body.lines, body.sales, body.changes))


class DraftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    draft: dict


@router.put("/hospitality/opening/stock/draft")
def keep_stock_draft(body: DraftIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.keep_draft(db, str(org["org_id"]), org, body.draft))


@router.post("/hospitality/opening/stock/close")
def close_stock(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.close(db, str(org["org_id"]), org))


class SuppliesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    property_id: UUID
    location_id: str = ""
    lines: list = []
    also: list = []
    none: bool = False


class RecipeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dish: str
    lines: list = []
    nothing: bool = False
    edit: bool = False          # SETUP-EDIT-1: changing a dish already done


class IngredientIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    unit: str = "pcs"


class FinishListIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hidden: bool


@router.post("/hospitality/finish/list")
def hide_finish_list(body: FinishListIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.set_hidden(db, str(org["org_id"]), org, body.hidden))


class FinishExtraIn(BaseModel):    # SETUP-EXTRAS-1
    model_config = ConfigDict(extra="forbid")

    key: str


@router.post("/hospitality/finish/extra")
def finish_extra(body: FinishExtraIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.mark_extra(db, str(org["org_id"]), org, body.key))


class PlaceIn(BaseModel):          # SETUP-EDIT-4
    model_config = ConfigDict(extra="forbid")

    property_id: UUID
    name: str


@router.post("/hospitality/finish/place")
def add_finish_place(body: PlaceIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.add_place(db, str(org["org_id"]), org, str(body.property_id), body.name))


@router.patch("/hospitality/finish/place/{place_id}")
def rename_finish_place(place_id: UUID, body: PlaceIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.rename_place(db, str(org["org_id"]), org, str(body.property_id), str(place_id), body.name))


@router.delete("/hospitality/finish/place/{place_id}")
def remove_finish_place(place_id: UUID, property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.remove_place(db, str(org["org_id"]), org, str(property_id), str(place_id)))


@router.patch("/hospitality/finish/item/{product_id}")
def rename_finish_item(product_id: UUID, body: ItemName, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.finish_rename_item(db, str(org["org_id"]), org, str(product_id), body.name))


@router.delete("/hospitality/finish/item/{product_id}")
def delete_finish_item(product_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: stock_svc.finish_delete_item(db, str(org["org_id"]), org, str(product_id)))


@router.get("/hospitality/finish/supplies")
def finish_supplies(db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.supplies(db, str(org["org_id"]), org))


@router.post("/hospitality/finish/supplies")
def save_finish_supplies(body: SuppliesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.save_supplies(db, str(org["org_id"]), org, body.model_dump(mode="json")))


@router.get("/hospitality/finish/recipes")
def finish_recipes(edit: bool = False, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.recipes(db, str(org["org_id"]), org, edit))


@router.post("/hospitality/finish/recipes")
def save_finish_recipe(body: RecipeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.save_recipe(db, str(org["org_id"]), org, body.model_dump()))


@router.post("/hospitality/finish/ingredient")
def add_finish_ingredient(body: IngredientIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _run(lambda: finish_svc.add_ingredient(db, str(org["org_id"]), org, body.model_dump()))
