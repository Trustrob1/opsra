"""
backend/app/routers/hospitality_restaurant.py
HOSP-6a - Restaurant & Bar set-up routes: hotel stock items (ingredients, drinks, supplies), the menu with recipes, tables.

Managers (and the storekeeper for stock) change things; everyone with hospitality access can read the menu and tables.
Costs are never returned here. Orders and the kitchen screen are HOSP-6b.

  GET  /hospitality/properties/{id}/stock-items?kind=          POST .../stock-items          POST .../stock-items/receive
  GET  /hospitality/properties/{id}/menu?all=true               POST .../menu                 PATCH /hospitality/menu/{id}
  GET  /hospitality/properties/{id}/tables                      POST .../tables               PATCH /hospitality/tables/{id}
  GET  /hospitality/properties/{id}/sections                    POST .../sections             PATCH /hospitality/sections/{id}
  PUT  /hospitality/menu/{id}/section-prices
  GET  /hospitality/properties/{id}/stock-report/value | wastage?days= | trail?product_id=&days=        (HOSP-5b)
  GET/POST /hospitality/properties/{id}/stocktakes     GET /hospitality/properties/{id}/stocktakes/{count}
  PUT .../stocktakes/{count}/counts      POST .../stocktakes/{count}/finish | cancel

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

from datetime import date
from typing import List, Literal, Optional, Union
from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _perms, _user_id
from app.services import hospitality_media_service as media
from app.services import hospitality_service as hosp
from app.services import hospitality_batch_service as hb
from app.services import hospitality_stock_service as hs
from app.services import hospitality_stock_import_service as himp           # STOCK-IMPORT-1
from app.services import hospitality_stock_levels_service as hlv           # STOCK-IMPORT-1
from app.services import hospitality_recon_service as recon
from app.services import hospitality_stock_report_service as hsr
from app.services import stock_sheet_service as sheets                 # STOCK-SHEET-1
from app.services import shift_count_service as shifts                 # SHIFT-COUNT-1
from app.services import inventory_service as stock
from app.services import kitchen_service as kitchen
from app.services import plan_gate_service as plan_gate
from app.services import restaurant_service as rest
from app.services import sales_points_service as sp

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])

Num = Union[int, float, str]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ItemNewIn(_Strict):
    name: str = Field(..., max_length=80)
    kind: Literal["ingredient", "drink", "shop", "consumable"]
    unit: Literal["pcs", "g", "ml"] = "pcs"
    quantity: Optional[Num] = None
    quantity_unit: Optional[Literal["pcs", "g", "kg", "ml", "l"]] = None
    unit_cost: Optional[Num] = None
    cost_unit: Optional[Literal["pcs", "g", "kg", "ml", "l"]] = None
    pack_name: Optional[str] = Field(None, max_length=20)
    pack_size: Optional[int] = Field(None, ge=0, le=1_000_000)
    track_expiry: Optional[bool] = None
    category: Optional[str] = Field(None, max_length=40)       # STOCK-IMPORT-1


class ItemEditIn(_Strict):
    pack_name: Optional[str] = Field(None, max_length=20)
    pack_size: Optional[int] = Field(None, ge=0, le=1_000_000)
    track_expiry: Optional[bool] = None
    name: Optional[str] = Field(None, max_length=80)
    kind: Optional[Literal["ingredient", "drink", "shop", "consumable"]] = None
    unit: Optional[Literal["pcs", "g", "ml"]] = None
    low_at: Optional[Num] = None                # warn at or below this; "" turns it off
    low_unit: Optional[Literal["pcs", "g", "kg", "ml", "l"]] = None
    category: Optional[str] = Field(None, max_length=40)       # STOCK-IMPORT-1: blank = the built-in category for its type


class ItemReceiveIn(_Strict):
    point_id: Optional[UUID] = None             # into a sales point's own bar or kitchen
    to_store: bool = False                      # STOREREQ-1: into the main store
    product_id: UUID
    quantity: Num
    unit: Optional[Literal["pcs", "g", "kg", "ml", "l", "pack"]] = None
    unit_cost: Optional[Num] = None
    cost_unit: Optional[Literal["pcs", "g", "kg", "ml", "l", "pack"]] = None
    expiry_date: Optional[str] = Field(None, max_length=10)
    batch_ref: Optional[str] = Field(None, max_length=60)
    note: Optional[str] = Field(None, max_length=200)


class RecipeLineIn(_Strict):
    product_id: UUID
    quantity: Num
    unit: Optional[Literal["pcs", "g", "kg", "ml", "l"]] = None


class MenuIn(_Strict):
    name: Optional[str] = Field(None, max_length=80)
    category: Optional[str] = Field(None, max_length=40)
    outlet: Optional[Literal["restaurant", "bar", "room_service", "games"]] = None
    price_kobo: Optional[int] = Field(None, ge=0, le=1_000_000_000)
    is_active: Optional[bool] = None
    needs_prep: Optional[bool] = None                        # PREP-3: false = bottled or canned, ready to carry the moment it is sent
    recipe: Optional[List[RecipeLineIn]] = Field(None, max_length=30)


class RoomOrdersIn(_Strict):
    food_point_id: Optional[UUID] = None
    drinks_point_id: Optional[UUID] = None


class ShiftStartIn(_Strict):
    location_id: str = Field(max_length=40)


class ShiftLineIn(_Strict):
    line_id: str = Field(max_length=40)
    counted: Optional[int] = Field(None, ge=0, le=1_000_000)
    note: Optional[str] = Field(None, max_length=200)


class ShiftAcceptIn(_Strict):
    note: Optional[str] = Field(None, max_length=300)


class MoveStockIn(_Strict):
    point_id: UUID
    product_id: UUID
    quantity: Num
    unit: Optional[Literal["pcs", "g", "kg", "ml", "l", "pack"]] = None
    back: bool = False


class SectionIn(_Strict):
    drinks_source: Optional[Literal["main", "own"]] = None
    food_source: Optional[Literal["main", "own"]] = None
    bar_location_id: Optional[UUID] = None
    kitchen_location_id: Optional[UUID] = None
    staff_mode: Optional[Literal["all", "chosen"]] = None
    staff_ids: Optional[List[UUID]] = Field(None, max_length=200)
    sold_from_ids: Optional[List[UUID]] = Field(None, max_length=50)      # SELL-FOR-1
    screens_only_ids: Optional[List[UUID]] = Field(None, max_length=200)      # SALES-LOGIN-1
    name: Optional[str] = Field(None, max_length=40)
    is_active: Optional[bool] = None
    position: Optional[int] = Field(None, ge=0, le=1000)


class PointPersonIn(_Strict):      # SALES-LOGIN-1
    full_name: str = Field(..., min_length=2, max_length=80)
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=8, max_length=72)
    whatsapp_number: Optional[str] = Field(None, max_length=30)
    job: Literal["cashier", "waiter"]
    screens_only: bool = False


class SectionPriceIn(_Strict):
    section_id: UUID
    price_kobo: Optional[int] = Field(None, ge=0, le=1_000_000_000)
    not_sold: bool = False


class SectionPricesIn(_Strict):
    prices: List[SectionPriceIn] = Field(..., max_length=20)


class TableIn(_Strict):
    name: Optional[str] = Field(None, max_length=40)
    area: Optional[str] = Field(None, max_length=40)
    section_id: Optional[UUID] = None
    seats: Optional[int] = Field(None, ge=1, le=100)
    is_active: Optional[bool] = None


def can_stock(org: dict) -> bool:
    return hosp.can_manage(org) or stock.can_handle(org) or _perms(org).get("storekeeper") is True


def _dump(model: BaseModel) -> dict:
    d = model.model_dump(mode="json", exclude_unset=True)
    return d


@router.get("/hospitality/properties/{property_id}/stock-items")
def stock_items(property_id: UUID, kind: Optional[Literal["ingredient", "drink", "shop", "consumable"]] = Query(None),
                archived: bool = Query(False), point_id: Optional[UUID] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not (can_stock(org) or _perms(org).get("kitchen") is True or _perms(org).get("pos_cashier") is True):
        return _deny()
    try:
        return ok(data=hs.list_items(db, _org_id(org), property_id, kind, archived=archived, point_id=point_id, with_cost=hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/stock-items")
def stock_item_new(property_id: UUID, body: ItemNewIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hs.create_item(db, _org_id(org), _user_id(org), property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/stock-items/receive")
def stock_item_receive(property_id: UUID, body: ItemReceiveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hs.receive_item(db, _org_id(org), _user_id(org), property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/stock-items/{product_id}")
def stock_item_edit(product_id: UUID, body: ItemEditIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hs.update_item(db, _org_id(org), _user_id(org), product_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/stock-items/{product_id}/archive")
def stock_item_archive(product_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hs.archive_item(db, _org_id(org), _user_id(org), product_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/stock-items/{product_id}/restore")
def stock_item_restore(product_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hs.restore_item(db, _org_id(org), _user_id(org), product_id))
    except hosp.HospError as e:
        return _fail(e)


# ── STOCK-IMPORT-1: spreadsheet import and low-stock levels by group ─────────────────────────

class ImportRowsIn(_Strict):
    rows: List[dict] = Field(..., min_length=1, max_length=500)
    update_levels: Optional[bool] = None                 # existing items: also take the low-stock level and category from the file
    file_name: Optional[str] = Field(None, max_length=200)


class LevelIn(_Strict):
    scope: Literal["kind", "category"]
    key: str = Field(..., max_length=60)
    unit: Literal["pcs", "g", "ml"]
    level: Optional[Num] = None                          # blank or 0 = no level
    level_unit: Optional[Literal["pcs", "g", "kg", "ml", "l"]] = None


class BulkLowIn(_Strict):
    product_ids: List[UUID] = Field(..., min_length=1, max_length=300)
    level: Optional[Num] = None                          # blank = back to the group's number
    level_unit: Optional[Literal["pcs", "g", "kg", "ml", "l"]] = None


@router.get("/hospitality/properties/{property_id}/stock-import/template")
def stock_import_template(property_id: UUID, format: Literal["xlsx", "csv"] = Query("xlsx"), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        if format == "csv":
            return Response(content=himp.template_csv(), media_type="text/csv; charset=utf-8",
                            headers={"Content-Disposition": 'attachment; filename="opsra-stock-template.csv"', "Cache-Control": "no-store"})
        data = himp.template_xlsx(himp.place_names(db, _org_id(org), property_id))
        return Response(content=data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": 'attachment; filename="opsra-stock-template.xlsx"', "Cache-Control": "no-store"})
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/stock-import/export")
def stock_import_export(property_id: UUID, format: Literal["xlsx", "csv"] = Query("xlsx"), db=Depends(get_supabase), org=Depends(get_current_org)):
    """STOCK-IMPORT-4: every item and menu item in the upload's columns, with IDs, to edit and upload back."""
    if not can_stock(org):
        return _deny()
    try:
        hosp._property(db, _org_id(org), property_id)
        if format == "csv":
            return Response(content=himp.export_csv(db, _org_id(org), property_id), media_type="text/csv; charset=utf-8",
                            headers={"Content-Disposition": 'attachment; filename="opsra-my-items.csv"', "Cache-Control": "no-store"})
        return Response(content=himp.export_xlsx(db, _org_id(org), property_id), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": 'attachment; filename="opsra-my-items.xlsx"', "Cache-Control": "no-store"})
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/stock-import/read")
async def stock_import_read(property_id: UUID, file: UploadFile = File(...), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        data = await file.read()
        rows = himp.read_file(data, file.filename or "")
        return ok(data={"rows": rows, "file_name": (file.filename or "")[:200]})
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/stock-import/check")
def stock_import_check(property_id: UUID, body: ImportRowsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=himp.check(db, _org_id(org), property_id, body.rows, {"update_levels": bool(body.update_levels)}))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/stock-import/commit")
def stock_import_commit(property_id: UUID, body: ImportRowsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=himp.commit(db, _org_id(org), _user_id(org), property_id, body.rows, {"update_levels": bool(body.update_levels)}, body.file_name or ""))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/stock-levels")
def stock_levels(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hlv.panel(db, _org_id(org), property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.put("/hospitality/properties/{property_id}/stock-levels")
def stock_levels_set(property_id: UUID, body: LevelIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hlv.set_level(db, _org_id(org), _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/stock-items/low-level")
def stock_items_low_level(body: BulkLowIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hlv.set_items_low(db, _org_id(org), _user_id(org), _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


# ── KITCHEN-1: prepared bases and cooked batches ─────────────────────────────────────────────

class PrepLineIn(_Strict):
    product_id: UUID
    quantity: Num
    unit: Optional[Literal["portion", "pcs", "g", "kg", "ml", "l"]] = None


class PrepIn(_Strict):
    name: str = Field(..., max_length=80)
    style: Optional[Literal["base", "batch"]] = None
    unit: Optional[Literal["portion", "pcs", "g", "kg", "ml", "l"]] = None
    yield_qty: Num
    keeps_days: Optional[int] = Field(None, ge=0, le=3650)
    low_at: Optional[Num] = None
    keep_ready: Optional[Num] = None
    lines: List[PrepLineIn] = Field(..., min_length=1, max_length=30)


class PrepMakeIn(_Strict):
    batches: int = Field(1, ge=1, le=50)
    quantity: Num
    note: Optional[str] = Field(None, max_length=200)
    unit: Optional[Literal["portion", "pcs", "g", "kg", "ml", "l"]] = None


class PrepThrowIn(_Strict):
    quantity: Num
    unit: Optional[Literal["portion", "pcs", "g", "kg", "ml", "l"]] = None
    reason: Literal["past_date", "spoilt", "burnt", "other"]
    note: Optional[str] = Field(None, max_length=200)


def can_kitchen(org: dict) -> bool:
    return can_stock(org) or _perms(org).get("kitchen") is True


def _kitchen_call(allowed: bool, fn, *a, **kw):
    if not allowed:
        return _deny()
    try:
        return ok(data=fn(*a, **kw))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/kitchen/prep")
def prep_list(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _kitchen_call(can_kitchen(org), kitchen.list_prepared, db, _org_id(org), property_id, with_cost=hosp.can_manage(org))


@router.post("/hospitality/properties/{property_id}/kitchen/prep")
def prep_new(property_id: UUID, body: PrepIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _kitchen_call(hosp.can_manage(org), kitchen.save_prepared, db, _org_id(org), _user_id(org), property_id, _dump(body))


@router.patch("/hospitality/properties/{property_id}/kitchen/prep/{prep_id}")
def prep_edit(property_id: UUID, prep_id: UUID, body: PrepIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _kitchen_call(hosp.can_manage(org), kitchen.save_prepared, db, _org_id(org), _user_id(org), property_id, _dump(body), prep_id=prep_id)


@router.post("/hospitality/properties/{property_id}/kitchen/prep/{prep_id}/make")
def prep_make(property_id: UUID, prep_id: UUID, body: PrepMakeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _kitchen_call(can_kitchen(org), kitchen.make, db, _org_id(org), _user_id(org), property_id, prep_id, _dump(body))


@router.post("/hospitality/properties/{property_id}/kitchen/prep/{prep_id}/archive")
def prep_archive(property_id: UUID, prep_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _kitchen_call(hosp.can_manage(org), kitchen.archive_prepared, db, _org_id(org), _user_id(org), property_id, prep_id)


@router.post("/hospitality/properties/{property_id}/kitchen/prep/{prep_id}/throw")
def prep_throw(property_id: UUID, prep_id: UUID, body: PrepThrowIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _kitchen_call(can_kitchen(org), kitchen.throw_away, db, _org_id(org), _user_id(org), property_id, prep_id, _dump(body))


@router.get("/hospitality/properties/{property_id}/kitchen/prep-log")
def prep_history(property_id: UUID, days: int = Query(31, ge=1, le=366), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _kitchen_call(can_kitchen(org), kitchen.history, db, _org_id(org), property_id, days, with_cost=hosp.can_manage(org))


@router.get("/hospitality/properties/{property_id}/menu")
def menu(property_id: UUID, all: bool = Query(False), section_id: Optional[UUID] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=rest.list_menu(db, _org_id(org), property_id, include_inactive=bool(all) and hosp.can_manage(org), section_id=section_id,
                                          with_cost=hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/menu")
def menu_new(property_id: UUID, body: MenuIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rest.create_item(db, _org_id(org), property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/menu/{item_id}/photo")
async def menu_photo(item_id: UUID, file: UploadFile = File(...), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    data = await file.read(media.MAX_BYTES + 1)
    try:
        return ok(data=rest.set_item_photo(db, _org_id(org), item_id, data))
    except hosp.HospError as e:
        return _fail(e)


@router.delete("/hospitality/menu/{item_id}/photo")
def menu_photo_remove(item_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rest.clear_item_photo(db, _org_id(org), item_id))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/menu/{item_id}")
def menu_edit(item_id: UUID, body: MenuIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rest.update_item(db, _org_id(org), item_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/tables")
def tables(property_id: UUID, all: bool = Query(False), db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=rest.list_tables(db, _org_id(org), property_id, include_inactive=bool(all) and hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/tables")
def table_new(property_id: UUID, body: TableIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rest.create_table(db, _org_id(org), property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/tables/{table_id}")
def table_edit(table_id: UUID, body: TableIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rest.update_table(db, _org_id(org), table_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/sections")
def sections(property_id: UUID, all: bool = Query(False), db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        return ok(data=rest.list_sections(db, _org_id(org), property_id, include_inactive=bool(all) and hosp.can_manage(org)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/sections")
def section_new(property_id: UUID, body: SectionIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rest.create_section(db, _org_id(org), property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.patch("/hospitality/sections/{section_id}")
def section_edit(section_id: UUID, body: SectionIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rest.update_section(db, _org_id(org), section_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.put("/hospitality/menu/{item_id}/section-prices")
def menu_section_prices(item_id: UUID, body: SectionPricesIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=rest.set_section_prices(db, _org_id(org), item_id, _dump(body)["prices"]))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/stock-batches")
def stock_batches(property_id: UUID, product_id: Optional[UUID] = Query(None), within_days: Optional[int] = Query(None, ge=0, le=3650),
                  db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hb.list_batches(db, _org_id(org), property_id, product_id, within_days))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/stock-batches/{batch_id}/write-off")
def stock_batch_write_off(batch_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=hb.write_off(db, _org_id(org), _user_id(org), batch_id))
    except hosp.HospError as e:
        return _fail(e)


# ── HOSP-5b: stock value, wastage, where it went, stocktakes ─────────────────────────────────────
class StocktakeNewIn(_Strict):
    point_id: Optional[UUID] = None
    kind: Literal["ingredient", "drink", "shop", "consumable"]


class CountEntryIn(_Strict):
    line_id: UUID
    counted: Optional[Num] = None
    unit: Optional[Literal["pcs", "g", "kg", "ml", "l"]] = None


class StocktakeCountsIn(_Strict):
    counts: List[CountEntryIn] = Field(..., max_length=500)


def _guarded(fn, org, *a, **kw):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=fn(*a, **kw))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/stock-report/value")
def report_value(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.stock_value, org, db, _org_id(org), property_id, hosp.can_manage(org))


@router.get("/hospitality/properties/{property_id}/stock-report/wastage")
def report_wastage(property_id: UUID, days: int = Query(30, ge=1, le=366), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.wastage, org, db, _org_id(org), property_id, days, hosp.can_manage(org))


@router.get("/hospitality/properties/{property_id}/stock-report/trail")
def report_trail(property_id: UUID, product_id: UUID = Query(...), days: int = Query(90, ge=1, le=366), date_from: Optional[date] = Query(None), date_to: Optional[date] = Query(None),
                 location_id: Optional[UUID] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.trail, org, db, _org_id(org), property_id, product_id, days, date_from, date_to, location_id)


# STOCK-SHEET-1: the daily stock sheet. Managers and the storekeeper see every place; reps and the kitchen their own.
def _sheet(org, db, property_id, on, location_id, date_from=None):
    p = _perms(org)
    see_all = can_stock(org)
    if not (see_all or any(p.get(k) is True for k in ("front_desk", "pos_cashier", "kitchen"))):
        return None
    return sheets.sheet(db, org, property_id, on, location_id, see_all, date_from)


# SHIFT-COUNT-1: the end of shift count. Reps count and accept at their own place; managers and storekeeper see all.
def _shift(org, run):
    p = _perms(org)
    see_all = can_stock(org)
    if not (see_all or any(p.get(k) is True for k in ("front_desk", "pos_cashier", "kitchen"))):
        return _deny()
    try:
        return ok(data=run(see_all))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/properties/{property_id}/shift-counts")
def shift_counts(property_id: UUID, days: int = Query(7, ge=1, le=90), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _shift(org, lambda all_: shifts.overview(db, org, property_id, all_, days))


@router.post("/hospitality/properties/{property_id}/shift-counts")
def shift_start(property_id: UUID, body: ShiftStartIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _shift(org, lambda all_: shifts.start(db, org, property_id, body.location_id, all_))


@router.get("/hospitality/properties/{property_id}/shift-counts/{count_id}")
def shift_count(property_id: UUID, count_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _shift(org, lambda all_: shifts.detail(db, org, property_id, count_id, all_))


@router.put("/hospitality/properties/{property_id}/shift-counts/{count_id}/lines")
def shift_line(property_id: UUID, count_id: UUID, body: ShiftLineIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _shift(org, lambda all_: shifts.save_line(db, org, count_id, body.line_id, body.counted, body.note))


@router.post("/hospitality/properties/{property_id}/shift-counts/{count_id}/send")
def shift_send(property_id: UUID, count_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _shift(org, lambda all_: shifts.send(db, org, count_id))


@router.post("/hospitality/properties/{property_id}/shift-counts/{count_id}/accept")
def shift_accept(property_id: UUID, count_id: UUID, body: ShiftAcceptIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _shift(org, lambda all_: shifts.accept(db, org, count_id, body.note))


@router.get("/hospitality/properties/{property_id}/stock-sheet")
def stock_sheet(property_id: UUID, on: Optional[date] = Query(None, alias="date"), location_id: Optional[str] = Query(None, max_length=40),
                date_from: Optional[date] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        data = _sheet(org, db, property_id, on, location_id, date_from)
    except hosp.HospError as e:
        return _fail(e)
    return _deny() if data is None else ok(data=data)


@router.get("/hospitality/properties/{property_id}/stock-sheet.xlsx")
def stock_sheet_xlsx(property_id: UUID, on: Optional[date] = Query(None, alias="date"), location_id: Optional[str] = Query(None, max_length=40),
                     date_from: Optional[date] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    try:
        data = _sheet(org, db, property_id, on, location_id, date_from)
    except hosp.HospError as e:
        return _fail(e)
    if data is None:
        return _deny()
    return Response(content=sheets.workbook(data), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="stock-sheet-{data["date"]}.xlsx"'})


@router.get("/hospitality/properties/{property_id}/stocktakes")
def stocktakes(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.stocktake_list, org, db, _org_id(org), property_id)


@router.post("/hospitality/properties/{property_id}/stocktakes")
def stocktake_new(property_id: UUID, body: StocktakeNewIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.stocktake_start, org, db, _org_id(org), _user_id(org), property_id, body.kind, body.point_id)


@router.get("/hospitality/properties/{property_id}/stocktakes/{count_id}")
def stocktake_one(property_id: UUID, count_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.stocktake_get, org, db, _org_id(org), property_id, count_id, hosp.can_manage(org))


@router.put("/hospitality/properties/{property_id}/stocktakes/{count_id}/counts")
def stocktake_counts(property_id: UUID, count_id: UUID, body: StocktakeCountsIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.stocktake_save, org, db, _org_id(org), property_id, count_id, [_dump(c) for c in body.counts], hosp.can_manage(org))


@router.post("/hospitality/properties/{property_id}/stocktakes/{count_id}/finish")
def stocktake_finish(property_id: UUID, count_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.stocktake_finish, org, db, _org_id(org), _user_id(org), property_id, count_id, hosp.can_manage(org))


@router.post("/hospitality/properties/{property_id}/stocktakes/{count_id}/cancel")
def stocktake_cancel(property_id: UUID, count_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(hsr.stocktake_cancel, org, db, _org_id(org), property_id, count_id, hosp.can_manage(org))


# ── HOSP-7b: reconciliation ──────────────────────────────────────────────────────────────────────
@router.get("/hospitality/properties/{property_id}/reconciliation")
def reconciliation(property_id: UUID, day: Optional[date] = Query(None), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _guarded(recon.reconcile, org, db, _org_id(org), property_id, day, hosp.can_manage(org))


# ---------------------------------------------------------------- POS-1: sales points
@router.get("/hospitality/properties/{property_id}/sales-points")
def sales_points(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not (hosp.hotel_staff(org) or can_stock(org) or _perms(org).get("pos_cashier") is True or _perms(org).get("kitchen") is True):
        return _deny()
    try:
        return ok(data=sp.overview(db, org, property_id))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/sales-points/{section_id}/people")
async def point_person_new(section_id: UUID, body: PointPersonIn, request: Request, db=Depends(get_supabase), org=Depends(get_current_org)):
    """SALES-LOGIN-1: one step for a new Cashier or Waiter at a sales point: the login (same as Admin -> Team), then ticked for the point."""
    if not (hosp.can_manage(org) and (stock.is_manager(org) or _perms(org).get("manage_users") is True)):
        return _deny()
    from fastapi import HTTPException
    from pydantic import ValidationError
    from app.routers import admin as _admin
    try:
        org_id = _org_id(org)
        point = sp.chosen_point(db, org_id, section_id)
        role_id = sp.person_role_id(db, org_id, body.job)
        try:
            payload = _admin.CreateUserRequest(email=body.email.strip(), full_name=body.full_name.strip(), role_id=role_id,
                                               whatsapp_number=(body.whatsapp_number or "").strip() or None, password=body.password)
        except ValidationError:
            raise hosp._bad("Enter a valid email address.", "email")
        try:
            made = await _admin.create_user(payload, request, org, db)
        except HTTPException as e:
            d = e.detail
            raise hosp.HospError("VALIDATION_ERROR", str(d.get("message") if isinstance(d, dict) else d), 422, "email")
        user_id = str(((made or {}).get("data") or {}).get("id") or "")
        if not user_id:
            raise hosp._bad("The login was not created. Try again.", "email")
        sp.attach_person(db, org_id, point, user_id, bool(body.screens_only) and body.job == "cashier")
        return ok(data={"id": user_id, "name": body.full_name.strip(), "job": body.job})
    except hosp.HospError as e:
        return _fail(e)


@router.put("/hospitality/properties/{property_id}/room-orders")
def room_orders(property_id: UUID, body: RoomOrdersIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not hosp.can_manage(org):
        return _deny()
    try:
        return ok(data=sp.set_room_orders(db, org, property_id, _dump(body)))
    except hosp.HospError as e:
        return _fail(e)


@router.post("/hospitality/properties/{property_id}/stock-moves")
def stock_move(property_id: UUID, body: MoveStockIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        return ok(data=sp.move_stock(db, _org_id(org), _user_id(org), property_id, body.point_id, body.product_id, body.quantity, body.unit, body.back))
    except hosp.HospError as e:
        return _fail(e)
