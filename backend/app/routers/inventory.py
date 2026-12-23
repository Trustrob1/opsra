"""
app/routers/inventory.py
------------------------
STOCK-1 - inventory. Staff routes, prefix /api/v1. Open to every product mode (no crm_only), like invoices.
Plan feature: `inventory` (whole router, plan_gate.require).

  GET    /inventory?q=&location_id=&low=     stock per product + size (cost prices only for managers)
  GET    /inventory/settings                 the switch and the default reorder level
  PUT    /inventory/settings                 (manager) turning it on the first time copies today's numbers in once
  GET    /inventory/locations                locations + the business's regions (for the Region box)
  POST   /inventory/locations                (manager) add one
  PATCH  /inventory/locations/{id}           (manager) rename, region, make main, turn off / on
  GET    /inventory/products?q=              products with their sizes, for the pickers
  GET    /inventory/history?product_id=&variant=&location_id=&limit=&offset=
  GET    /inventory/product-history?product_id=&variant=&location_id=&date_from=&date_to=&as_of=&kind=&page=&page_size=&format=
                                             PRODUCT-HISTORY-1: one product's full history (opening, closing, stock on a date, movements, CSV)
  GET    /inventory/history-list?location_id=&date_from=&date_to=&as_of=&q=&sort=&page=&page_size=&format=
                                             HISTORY-LIST-1: every product (and size) with opening, received, sold, adjusted, moved, closing; CSV
  GET    /inventory/history-feed?location_id=&date_from=&date_to=&kind=&q=&page=&page_size=
                                             HISTORY-LIST-1: every movement of every product, newest first
  POST   /inventory/receive                  (manager) stock in, one or more lines, optional cost per unit
  POST   /inventory/adjust                   (manager) add / remove / set the count, with a reason
  PATCH  /inventory/items                    (manager) cost price, reorder level, SKU for one product + size
  GET    /inventory/transfers?status=        (STOCK-3) stock moves between locations, newest first
  POST   /inventory/transfers                (manager) send stock from one location to another
  POST   /inventory/transfers/{id}/receive   (manager) all or part arrived; cancel_rest sends the rest back
  POST   /inventory/transfers/{id}/cancel    (manager) everything not yet arrived goes back

STOCK-4 (owner approval, Inventory Manager role):
  POST /inventory/transfers from a warehouse by anyone but the owner becomes a request (goods held) - see below.
  GET    /inventory/requests?status=          open | pending | approved | done | rejected | cancelled | (all)
  POST   /inventory/requests/{id}/approve     (owner) {note?}
  POST   /inventory/requests/{id}/reject      (owner) {note?}  a move's held goods are released
  POST   /inventory/requests/{id}/send        (stock handler) send an approved move
  POST   /inventory/requests/{id}/cancel      (who asked, or a stock handler)
  POST   /inventory/deliveries/{invoice_id}/request   ask to deliver a paid invoice's goods from a warehouse
  POST   /inventory/deliveries/{invoice_id}   (stock handler / the rep) mark goods delivered
  GET    /inventory/records?period=week|month|custom&start=&end=&location_id=   approved moves and deliveries

Managers = owner, ops_manager, or a role with is_admin. Stock handlers (receive, adjust, move, deliver) = managers
and the Inventory Manager; settings and locations stay with managers. S1/S2: org_id only from get_current_org; ids checked in the service.
"""
from __future__ import annotations

import logging
from decimal import Decimal
from typing import List, Literal, Optional
from uuid import UUID

from datetime import date, timedelta

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org, require_admin
from app.models.common import ok
from app.services import inventory_service as stock
from app.services import invoice_sales_service as sales
from app.services import stock_transfer_service as transfers
from app.services import stock_request_service as move_requests   # STOCK-4
from app.services import stock_count_service as counts   # COUNT-1
from app.services import purchase_order_service as po   # PO-1
from app.services import barcode_service as barcodes   # BARCODE-1
from app.services import product_category_service as pcats   # INV-CAT-1
from app.services import discount_service as discounts   # DISCOUNT-1
from app.services import product_history_service as phist   # PRODUCT-HISTORY-1
from app.services import history_list_service as hlist      # HISTORY-LIST-1
from app.services import plan_gate_service as plan_gate
from app.services import inventory_import_service as iimp   # INV-IMPORT-1
from app.services import stock_branches   # BRANCHES-3b

logger = logging.getLogger(__name__)
router = APIRouter(dependencies=[Depends(plan_gate.require("inventory"))])


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SettingsIn(_Strict):
    enabled: Optional[bool] = None
    default_reorder_level: Optional[int] = Field(None, ge=0, le=1_000_000)
    online_location_id: Optional[UUID] = None     # STOCK-3: where website orders take stock from
    online_all: Optional[bool] = None             # ONLINE-ALL: the website sells from every location
    low_stock_alerts: Optional[bool] = None
    pay_on_delivery: Optional[bool] = None        # DELIVERY-1
    delivery_summary: Optional[bool] = None       # DELIVERY-2


class TransferLine(_Strict):
    product_id: UUID
    variant: Optional[str] = Field(None, max_length=100)
    quantity: int = Field(..., ge=1, le=1_000_000)


class TransferIn(_Strict):
    from_location_id: UUID
    to_location_id: UUID
    lines: List[TransferLine] = Field(..., min_length=1, max_length=100)
    note: Optional[str] = Field(None, max_length=300)


class ReceiveTransferLine(_Strict):
    line_id: UUID
    quantity: int = Field(..., ge=0, le=1_000_000)


class ReceiveTransferIn(_Strict):
    lines: List[ReceiveTransferLine] = Field(default_factory=list, max_length=100)
    cancel_rest: bool = False


class LocationIn(_Strict):
    name: str = Field(..., min_length=1, max_length=100)
    region: Optional[str] = Field(None, max_length=255)
    is_default: bool = False
    kind: Optional[Literal["warehouse", "showroom"]] = None   # STOCK-4
    role: Optional[Literal["store", "kitchen", "bar", "housekeeping", "laundry", "frontdesk", "maintenance", "other"]] = None   # LOC-ROLE-1
    needs_approval: Optional[bool] = None   # LOC-ROLE-1: owner must approve before stock leaves here
    property_id: Optional[UUID] = None   # BRANCHES-3b: the branch a place belongs to; empty = all branches


class LocationPatch(_Strict):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    region: Optional[str] = Field(None, max_length=255)
    is_default: Optional[bool] = None
    is_active: Optional[bool] = None
    kind: Optional[Literal["warehouse", "showroom"]] = None   # STOCK-4
    role: Optional[Literal["store", "kitchen", "bar", "housekeeping", "laundry", "frontdesk", "maintenance", "other"]] = None   # LOC-ROLE-1
    needs_approval: Optional[bool] = None
    property_id: Optional[UUID] = None   # BRANCHES-3b: the branch a place belongs to; empty = all branches


class ReceiveLine(_Strict):
    product_id: UUID
    variant: Optional[str] = Field(None, max_length=100)
    quantity: int = Field(..., ge=1, le=1_000_000)
    unit_cost: Optional[Decimal] = Field(None, ge=0, le=100_000_000_000)


class ReceiveIn(_Strict):
    location_id: UUID
    lines: List[ReceiveLine] = Field(..., min_length=1, max_length=100)
    ref: Optional[str] = Field(None, max_length=200)
    note: Optional[str] = Field(None, max_length=500)


class AdjustIn(_Strict):
    location_id: UUID
    product_id: UUID
    variant: Optional[str] = Field(None, max_length=100)
    mode: Literal["add", "remove", "set"]
    quantity: int = Field(..., ge=0, le=1_000_000)
    reason: Literal["recount", "damaged", "lost", "found", "returned", "sold_before", "other"]
    note: Optional[str] = Field(None, max_length=400)


class AdjustLine(_Strict):   # ADJUST-MULTI-1
    product_id: UUID
    variant: Optional[str] = Field(None, max_length=100)
    mode: Literal["add", "remove", "set"]
    quantity: int = Field(..., ge=0, le=1_000_000)


class AdjustManyIn(_Strict):
    location_id: UUID
    lines: List[AdjustLine] = Field(..., min_length=1, max_length=100)
    reason: Literal["recount", "damaged", "lost", "found", "returned", "sold_before", "other"]
    note: Optional[str] = Field(None, max_length=400)


class DecisionIn(_Strict):   # STOCK-4
    note: Optional[str] = Field(None, max_length=300)


class DeliveryLine(_Strict):
    item_id: UUID
    quantity: int = Field(..., ge=1, le=1_000_000)


class DeliveryRequestIn(_Strict):
    lines: Optional[List[DeliveryLine]] = Field(None, max_length=200)
    note: Optional[str] = Field(None, max_length=300)


class DeliverNowIn(_Strict):
    lines: List[DeliveryLine] = Field(..., min_length=1, max_length=200)
    note: Optional[str] = Field(None, max_length=300)


class TripLine(_Strict):          # DELIVERY-1
    item_id: UUID
    quantity: int = Field(..., ge=0, le=1_000_000)


class TripIn(_Strict):
    invoice_id: UUID
    lines: Optional[List[TripLine]] = Field(None, max_length=200)
    scheduled_date: date
    time_window: Optional[str] = Field(None, max_length=60)
    driver_user_id: Optional[UUID] = None
    driver_name: Optional[str] = Field(None, max_length=120)
    driver_phone: Optional[str] = Field(None, max_length=30)
    delivery_fee: Optional[Decimal] = Field(None, ge=0, le=100_000_000)
    address: Optional[str] = Field(None, max_length=500)
    contact_phone: Optional[str] = Field(None, max_length=30)
    note: Optional[str] = Field(None, max_length=500)


class TripPatch(_Strict):
    scheduled_date: Optional[date] = None
    time_window: Optional[str] = Field(None, max_length=60)
    driver_user_id: Optional[UUID] = None
    driver_name: Optional[str] = Field(None, max_length=120)
    driver_phone: Optional[str] = Field(None, max_length=30)
    delivery_fee: Optional[Decimal] = Field(None, ge=0, le=100_000_000)
    address: Optional[str] = Field(None, max_length=500)
    contact_phone: Optional[str] = Field(None, max_length=30)
    note: Optional[str] = Field(None, max_length=500)


class TripDoneIn(_Strict):
    received_by: Optional[str] = Field(None, max_length=120)
    note: Optional[str] = Field(None, max_length=500)


class TripFailIn(_Strict):
    reason: str = Field(..., min_length=1, max_length=300)


class PlaceLevelIn(_Strict):
    location_id: UUID
    reorder_level: Optional[int] = Field(None, ge=0, le=1_000_000)     # null clears it


class ItemPatch(_Strict):
    product_id: UUID
    variant: Optional[str] = Field(None, max_length=100)
    cost_price: Optional[Decimal] = Field(None, ge=0, le=100_000_000_000)
    reorder_level: Optional[int] = Field(None, ge=0, le=1_000_000)
    place_levels: Optional[List[PlaceLevelIn]] = Field(None, max_length=50)      # PLACE-LEVEL-1
    sku: Optional[str] = Field(None, max_length=100)
    barcode: Optional[str] = Field(None, max_length=100)


def _fail(e: stock.StockError) -> JSONResponse:
    return JSONResponse(status_code=e.status, content={
        "success": False, "data": None,
        "error": {"code": e.code, "message": e.message, "field": e.field}})


def _org_id(org: dict) -> str:
    return org["org_id"]


def _uid(org: dict) -> Optional[str]:
    return org.get("id") or org.get("user_id")


def _manager(org: dict = Depends(get_current_org)) -> dict:
    if not stock.is_manager(org):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "FORBIDDEN", "message": "Only owners, operations managers and admins can change stock."})
    return org


def _handler(org: dict = Depends(get_current_org)) -> dict:
    """STOCK-4: managers and the Inventory Manager work the stock."""
    if not stock.can_handle(org):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail={"code": "FORBIDDEN", "message": "Only managers and the Inventory Manager can change stock."})
    return org


@router.get("/inventory")
async def get_inventory(q: Optional[str] = Query(None, max_length=100), location_id: Optional[UUID] = None,
                        low: bool = False, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    try:
        data = stock.overview(db, _org_id(org), stock.can_handle(org), q=q,
                              location_id=str(location_id) if location_id else None, low_only=low)
    except stock.StockError as e:
        return _fail(e)
    data["can_manage"] = stock.can_handle(org)          # STOCK-4: receive, adjust, move, deliver
    data["can_settings"] = stock.is_manager(org)        # settings and locations
    data["is_owner"] = stock.is_owner(org)
    try:
        data["requests"] = move_requests.counts(db, _org_id(org))
    except Exception as exc:  # S14: the page still loads
        logger.warning("inventory: request counts failed org=%s: %s", _org_id(org), exc)
        data["requests"] = {"pending": 0, "approved": 0}
    return ok(data=data)


@router.get("/inventory/report")
async def get_inventory_report(start: Optional[date] = None, end: Optional[date] = None,
                               location_id: Optional[UUID] = None, format: Literal["json", "pdf", "csv"] = "json",
                               org: dict = Depends(require_admin), db=Depends(get_supabase)):
    """REPORT-1: stock now + moves in the period, as JSON, PDF or CSV (admins)."""
    from app.services import business_report_service as biz
    from app.services import invoice_service as inv
    try:
        data = biz.inventory_data(db, _org_id(org), start, end, str(location_id) if location_id else None)
    except stock.StockError as e:
        return _fail(e)
    if format == "json":
        return ok(data=data)
    if format == "csv":
        body, name, media = biz.inventory_csv(data).encode("utf-8-sig"), biz.filename("inventory", data, "csv"), "text/csv"
    else:
        body, name = biz.inventory_pdf(data, inv.get_settings(db, _org_id(org)))
        media = "application/pdf"
        if not body:
            return _fail(stock.StockError("INTEGRATION_ERROR", "The PDF could not be made. Please try again.", 503))
    return Response(content=body, media_type=media, headers={
        "Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


@router.get("/inventory/settings")
async def get_settings(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return ok(data={**stock.get_settings(db, _org_id(org)), "can_manage": stock.is_manager(org)})


@router.put("/inventory/settings")
async def put_settings(body: SettingsIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=stock.save_settings(db, _org_id(org), _uid(org), body.model_dump(exclude_unset=True)))
    except stock.StockError as e:
        return _fail(e)


def _count_rows(db, table: str, org_id: str, **eq) -> int:
    try:
        q = db.table(table).select("id").eq("org_id", org_id)
        for k, v in eq.items():
            q = q.in_(k, v) if isinstance(v, list) else q.eq(k, v)
        return len(stock._rows(q.limit(500).execute()))
    except Exception:   # a badge must never break the page
        logger.warning("attention count failed for %s", table, exc_info=True)
        return 0


# ───────────────────────────── INV-CAT-1: categories and sub-categories (optional) ─────────────────────────────

class CategoryIn(_Strict):
    name: str = Field(..., max_length=80)
    parent_id: Optional[UUID] = None


class CategoryRenameIn(_Strict):
    name: str = Field(..., max_length=80)


class CategoryAssignIn(_Strict):
    product_ids: List[UUID] = Field(..., min_length=1, max_length=300)
    category_id: Optional[UUID] = None
    subcategory_id: Optional[UUID] = None


class CategorySaleIn(_Strict):
    not_for_sale: bool


class ProductsSaleIn(_Strict):
    product_ids: List[UUID] = Field(..., min_length=1, max_length=300)
    not_for_sale: bool


@router.get("/inventory/categories")
async def get_categories_tree(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return ok(data=pcats.tree(db, _org_id(org)))


@router.get("/inventory/categories/products")
async def get_category_products(q: Optional[str] = Query(None, max_length=100), org: dict = Depends(_manager), db=Depends(get_supabase)):
    return ok(data=pcats.products(db, _org_id(org), q))


@router.post("/inventory/categories", status_code=201)
async def post_category(body: CategoryIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=pcats.create(db, _org_id(org), body.name, str(body.parent_id) if body.parent_id else None))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/categories/assign")
async def post_category_assign(body: CategoryAssignIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=pcats.assign(db, _org_id(org), [str(p) for p in body.product_ids],
                                    str(body.category_id) if body.category_id else None, str(body.subcategory_id) if body.subcategory_id else None))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/categories/products/sale")
async def post_products_sale(body: ProductsSaleIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    """Mark products as not for sale (kept in stock and inventory, never offered at the till, on invoices, to the AI or on WhatsApp), or sellable again."""
    try:
        return ok(data=pcats.set_products_sale(db, _org_id(org), [str(p) for p in body.product_ids], body.not_for_sale))
    except stock.StockError as e:
        return _fail(e)


@router.patch("/inventory/categories/{cat_id}/sale")
async def patch_category_sale(cat_id: UUID, body: CategorySaleIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=pcats.set_category_sale(db, _org_id(org), str(cat_id), body.not_for_sale))
    except stock.StockError as e:
        return _fail(e)


@router.patch("/inventory/categories/{cat_id}")
async def patch_category(cat_id: UUID, body: CategoryRenameIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=pcats.rename(db, _org_id(org), str(cat_id), body.name))
    except stock.StockError as e:
        return _fail(e)


@router.delete("/inventory/categories/{cat_id}")
async def delete_category(cat_id: UUID, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=pcats.delete(db, _org_id(org), str(cat_id)))
    except stock.StockError as e:
        return _fail(e)


# ───────────────────────────── DISCOUNT-1: standing offers per product or size ─────────────────────────────

class OfferIn(_Strict):
    product_id: UUID
    variant: str = Field("", max_length=100)
    kind: Optional[Literal["percent", "amount"]] = None
    value: Optional[Decimal] = Field(None, ge=0, le=Decimal("100000000000"))


@router.get("/inventory/offers")
async def get_offers(q: Optional[str] = Query(None, max_length=100), org: dict = Depends(_manager), db=Depends(get_supabase)):
    return ok(data=discounts.offers_list(db, _org_id(org), q))


@router.put("/inventory/offers")
async def put_offer(body: OfferIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=discounts.set_offer(db, _org_id(org), str(body.product_id), body.variant, body.kind, body.value))
    except stock.StockError as e:
        return _fail(e)


@router.get("/inventory/attention")
async def get_attention(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """ATTN-1: how many things in each Inventory tab are waiting for someone (shown as a number on the tab). Only what this person may open."""
    from app.services import invoice_stock_service as inv_stock
    from app.services import stock_scope
    org_id = _org_id(org)
    out = {"to_deliver": 0, "approvals": 0, "moves": 0, "orders": 0, "counts": 0}
    try:
        items = inv_stock.to_deliver_list(db, org_id)
        own = stock_scope.own_uid(db, org)   # SCOPE-1: a rep counts only their own sales
        out["to_deliver"] = len([i for i in items if not own or i.get("created_by") == own])
    except Exception:
        logger.warning("attention to_deliver failed", exc_info=True)
    if stock.is_manager(org):
        try:
            out["approvals"] = len(inv_stock.approvals_list(db, org_id)) + discounts.pending_count(db, org_id)
        except Exception:
            logger.warning("attention approvals failed", exc_info=True)
    if stock.can_handle(org):
        out["moves"] = _count_rows(db, "stock_transfers", org_id, status="in_transit")
        out["orders"] = _count_rows(db, "purchase_orders", org_id, status=["ordered", "part_received"])
        out["counts"] = _count_rows(db, "stock_counts", org_id, status="open")
    return ok(data=out)


@router.get("/inventory/locations")
async def get_locations(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    places = stock.list_locations(db, _org_id(org))
    return ok(data={"locations": stock_branches.keep(places, "id"), "regions": sales.regions(db, _org_id(org)),
                    # BRANCHES-3b: stock can be sent to any branch; only limited people have places hidden
                    "send_to": stock.destinations(places),
                    "branches": _branches(db, _org_id(org)), "my_branches": _my_branches(db, org),
                    "enabled": stock.stock_on(db, _org_id(org)),
                    "hospitality": _has_hospitality(db, _org_id(org))})   # LOC-ROLE-1: hotels get the department types   # STOCK-2: the invoice editor reads enabled


@router.get("/inventory/held")
async def get_held(location_id: Optional[UUID] = None, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """STOCK-2: unpaid issued invoices holding stock, oldest first."""
    from app.services import invoice_stock_service as inv_stock
    from app.services import stock_scope
    items = inv_stock.held_list(db, _org_id(org), str(location_id) if location_id else None)
    own = stock_scope.own_uid(db, org)   # SCOPE-1: reps see only their own sales
    if own:
        items = [i for i in items if i.get("created_by") == own]
    return ok(data={"items": items, "scope": "own" if own else "all"})


@router.get("/inventory/to-deliver")
async def get_to_deliver(location_id: Optional[UUID] = None, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """STOCK-2: paid invoices with goods still to deliver, oldest first."""
    from app.services import invoice_stock_service as inv_stock
    items = inv_stock.to_deliver_list(db, _org_id(org), str(location_id) if location_id else None)
    from app.services import stock_scope
    own = stock_scope.own_uid(db, org)   # SCOPE-1
    if own:
        items = [i for i in items if i.get("created_by") == own]
    state = move_requests.delivery_state(db, _org_id(org), [i["id"] for i in items])   # STOCK-4
    kinds = {l["id"]: l.get("kind") or "showroom" for l in stock.list_locations(db, _org_id(org))}
    for i in items:
        i["approval"] = state.get(i["id"], {"pending": 0, "approved": 0})
        for ln in i.get("lines") or []:
            ln["warehouse"] = kinds.get(ln.get("location_id")) == "warehouse"
        i["warehouse_units"] = sum(ln["units"] for ln in i.get("lines") or [] if ln["warehouse"])
    return ok(data={"items": items, "can_deliver": stock.can_handle(org), "is_owner": stock.is_owner(org),
                    "scope": "own" if own else "all"})


@router.get("/inventory/approvals")
async def get_approvals(org: dict = Depends(_manager), db=Depends(get_supabase)):
    """STOCK-2b: drafts waiting for an admin to approve taking stock from another location."""
    from app.services import invoice_stock_service as inv_stock
    return ok(data={"items": inv_stock.approvals_list(db, _org_id(org))})


@router.get("/inventory/availability-detail")
async def get_availability_detail(location_id: UUID, product_ids: str = Query(..., max_length=4000),
                                  org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """POS-3: per size, what is here, the low-stock level, and which other locations have it (for the till)."""
    from app.services import invoice_stock_service as inv_stock
    ids = []
    for raw in product_ids.split(",")[:100]:
        try:
            ids.append(str(UUID(raw.strip())))
        except ValueError:
            continue
    return ok(data={"location_id": str(location_id),
                    "products": inv_stock.availability_detail(db, _org_id(org), str(location_id), ids)})


@router.get("/inventory/availability")
async def get_availability(location_id: UUID, product_ids: str = Query(..., max_length=4000),
                           org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """STOCK-2: what is available per size at one location, for the invoice editor's size picker."""
    from app.services import invoice_stock_service as inv_stock
    ids = []
    for raw in product_ids.split(",")[:100]:
        try:
            ids.append(str(UUID(raw.strip())))
        except ValueError:
            continue
    return ok(data={"location_id": str(location_id),
                    "products": inv_stock.availability(db, _org_id(org), str(location_id), ids)})


def _has_hospitality(db, org_id: str) -> bool:
    try:
        from app.services import hospitality_service as hosp
        return bool(hosp.list_properties(db, org_id))
    except Exception:
        return False


def _branches(db, org_id: str) -> list:
    try:
        from app.services import hospitality_service as hosp
        return [{"id": p["id"], "name": p["name"]} for p in hosp.list_properties(db, org_id)]
    except Exception:
        return []


def _my_branches(db, org: dict) -> Optional[list]:
    """The branches this person is limited to; None when they work at all of them."""
    from app.services import branch_access
    mine = branch_access.allowed(db, org)
    return None if mine is None else sorted(mine)


def _branch_choice(db, org: dict, body: dict, creating: bool) -> dict:
    """BRANCHES-3b: someone limited to branches adds places only in their own and cannot move a place to another."""
    mine = _my_branches(db, org)
    if mine is None:
        return body
    if creating:
        if not body.get("property_id") and len(mine) == 1:
            body["property_id"] = mine[0]
        if str(body.get("property_id")) not in mine:
            raise stock.StockError("FORBIDDEN", "Choose one of your own branches for this place.", 403, "property_id")
    elif "property_id" in body:
        raise stock.StockError("FORBIDDEN", "Only someone who works at all branches can move a place to another branch.",
                               403, "property_id")
    return body


def _autopick(db, org_id: str, loc: dict) -> None:
    """LOC-ROLE-1: a kitchen, bar, housekeeping or store place fills the matching hospitality setting when it is empty."""
    try:
        from app.services import hospitality_service as hosp
        hosp.autopick_places(db, org_id, loc)
    except Exception:   # never block saving a location
        import logging
        logging.getLogger(__name__).exception("location auto-pick failed")


@router.post("/inventory/locations")
async def post_location(body: LocationIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        made = stock.create_location(db, _org_id(org), _branch_choice(db, org, body.model_dump(mode="json"), True))
        _autopick(db, _org_id(org), made)
        return ok(data=made)
    except stock.StockError as e:
        return _fail(e)


@router.patch("/inventory/locations/{location_id}")
async def patch_location(location_id: UUID, body: LocationPatch, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        saved = stock.update_location(db, _org_id(org), str(location_id),
                                      _branch_choice(db, org, body.model_dump(mode="json", exclude_unset=True), False))
        _autopick(db, _org_id(org), saved)
        return ok(data=saved)
    except stock.StockError as e:
        return _fail(e)


@router.get("/inventory/products")
async def get_products(q: Optional[str] = Query(None, max_length=100), limit: int = Query(25, ge=1, le=500),
                       tracked: bool = Query(False), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    # MOVE-FORM-1: the Move stock dropdown asks for the whole list (limit up to 500), only products that have stock rows
    return ok(data={"items": stock.search_products(db, _org_id(org), q, limit=limit, tracked_only=tracked)})


@router.get("/inventory/history")
async def get_history(product_id: Optional[UUID] = None, variant: Optional[str] = Query(None, max_length=100),
                      location_id: Optional[UUID] = None, limit: int = Query(50, ge=1, le=200),
                      offset: int = Query(0, ge=0, le=100_000), org: dict = Depends(get_current_org),
                      db=Depends(get_supabase)):
    return ok(data=stock.history(db, _org_id(org), product_id=str(product_id) if product_id else None, variant=variant,
                                 location_id=str(location_id) if location_id else None, limit=limit, offset=offset))


@router.get("/inventory/product-history")
async def get_product_history(product_id: UUID, variant: Optional[str] = Query(None, max_length=100),
                              location_id: Optional[UUID] = None, date_from: Optional[date] = None,
                              date_to: Optional[date] = None, as_of: Optional[date] = None,
                              kind: Optional[Literal["recv", "sales", "adj", "move"]] = None,
                              page: int = Query(1, ge=1, le=100_000), page_size: int = Query(10, ge=1, le=100),
                              format: Literal["json", "csv"] = "json", org: dict = Depends(get_current_org),
                              db=Depends(get_supabase)):
    """PRODUCT-HISTORY-1: one product (and size) from its first movement: opening and closing stock, what moved, the
    stock on any date, a daily balance for the chart and the movements with the balance after each. Cost values only for
    people who see cost prices; a sales rep does not see other people's customer names (SCOPE-1)."""
    from app.services import stock_scope
    try:
        data = phist.product_history(
            db, _org_id(org), str(product_id), variant=variant, location_id=str(location_id) if location_id else None,
            date_from=date_from, date_to=date_to, as_of=as_of, kind=kind, page=page, page_size=page_size,
            manager=stock.can_handle(org), all_rows=(format == "csv"), hide_customers=stock_scope.own_uid(db, org) is not None)
    except stock.StockError as e:
        return _fail(e)
    if format == "json":
        return ok(data=data)
    name = "".join(ch if ch.isalnum() else "-" for ch in str(data["product"]["title"] or "product").lower()).strip("-")[:40] or "product"
    return Response(content=phist.to_csv(data, stock.can_handle(org)).encode("utf-8-sig"), media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="history-{name}-{data["period"]["from"]}-to-{data["period"]["to"]}.csv"',
        "Cache-Control": "no-store"})


@router.get("/inventory/history-list")
async def get_history_list(location_id: Optional[UUID] = None, date_from: Optional[date] = None, date_to: Optional[date] = None,
                           as_of: Optional[date] = None, q: Optional[str] = Query(None, max_length=100),
                           sort: Literal["name", "most", "drop", "lowest"] = "name", page: int = Query(1, ge=1, le=100_000),
                           page_size: int = Query(10, ge=10, le=50), format: Literal["json", "csv"] = "json",
                           org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """HISTORY-LIST-1: every product and size for one place and period (or the stock on one date). Cost value only for
    people who see cost prices."""
    try:
        data = hlist.by_product(db, _org_id(org), location_id=str(location_id) if location_id else None, date_from=date_from,
                                date_to=date_to, as_of=as_of, q=q, sort=sort, page=page, page_size=page_size,
                                manager=stock.can_handle(org), all_rows=(format == "csv"))
    except stock.StockError as e:
        return _fail(e)
    if format == "json":
        return ok(data=data)
    return Response(content=hlist.to_csv(data, stock.can_handle(org)).encode("utf-8-sig"), media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="history-{data["period"]["as_of"] or data["period"]["from"] + "-to-" + data["period"]["to"]}.csv"',
        "Cache-Control": "no-store"})


@router.get("/inventory/history-feed")
async def get_history_feed(location_id: Optional[UUID] = None, date_from: Optional[date] = None, date_to: Optional[date] = None,
                           kind: Optional[Literal["recv", "sales", "adj", "move"]] = None, q: Optional[str] = Query(None, max_length=100),
                           page: int = Query(1, ge=1, le=100_000), page_size: int = Query(10, ge=10, le=50),
                           org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """HISTORY-LIST-1: every movement of every product in the period, newest first. A sales rep does not see other
    people's customer names (SCOPE-1)."""
    from app.services import stock_scope
    try:
        return ok(data=hlist.activity(db, _org_id(org), location_id=str(location_id) if location_id else None, date_from=date_from,
                                      date_to=date_to, kind=kind, q=q, page=page, page_size=page_size, manager=stock.can_handle(org),
                                      hide_customers=stock_scope.own_uid(db, org) is not None))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/receive")
async def post_receive(body: ReceiveIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=stock.receive(db, _org_id(org), _uid(org), body.model_dump(mode="json")))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/adjust/many")
async def post_adjust_many(body: AdjustManyIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    """ADJUST-MULTI-1: several products at one location in one save."""
    try:
        return ok(data=stock.adjust_many(db, _org_id(org), _uid(org), body.model_dump(mode="json")))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/adjust")
async def post_adjust(body: AdjustIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=stock.adjust(db, _org_id(org), _uid(org), body.model_dump(mode="json")))
    except stock.StockError as e:
        return _fail(e)


@router.patch("/inventory/items")
async def patch_item(body: ItemPatch, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=stock.update_item(db, _org_id(org), body.model_dump(mode="json", exclude_unset=True), user_id=_uid(org)))
    except stock.StockError as e:
        return _fail(e)


# ───────────────────────────── INV-IMPORT-1: products and opening stock from a spreadsheet ─────────────────────────────

class InvImportIn(_Strict):
    rows: List[dict] = Field(..., min_length=1, max_length=500)
    file_name: Optional[str] = Field(None, max_length=200)


@router.get("/inventory/import/template")
async def get_import_template(format: Literal["xlsx", "csv"] = Query("xlsx"), org: dict = Depends(_manager), db=Depends(get_supabase)):
    if format == "csv":
        return Response(content=iimp.template_csv(), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": 'attachment; filename="opsra-products-and-stock-template.csv"', "Cache-Control": "no-store"})
    places = [l["name"] for l in stock.list_locations(db, _org_id(org), include_inactive=False)]
    return Response(content=iimp.template_xlsx(places), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="opsra-products-and-stock-template.xlsx"', "Cache-Control": "no-store"})


@router.post("/inventory/import/read")
async def post_import_read(file: UploadFile = File(...), org: dict = Depends(_manager)):
    """Reads the spreadsheet into rows to look at. Writes nothing."""
    data = await file.read()
    if len(data) > 2 * 1024 * 1024:
        return _fail(stock.StockError("VALIDATION_ERROR", "That file is over 2 MB.", 422, "file"))
    try:
        return ok(data={"rows": iimp.read_file(data, file.filename or ""), "file_name": (file.filename or "")[:200]})
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/import/check")
async def post_import_check(body: InvImportIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=iimp.check(db, _org_id(org), body.rows))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/import/commit")
async def post_import_commit(body: InvImportIn, org: dict = Depends(_manager), db=Depends(get_supabase)):
    try:
        return ok(data=iimp.commit(db, _org_id(org), _uid(org), body.rows, body.file_name or ""))
    except stock.StockError as e:
        return _fail(e)


# ───────────────────────────── COUNT-1: stock counts and barcode look-up ─────────────────────────────

class CountStartIn(_Strict):
    location_id: UUID


class CountLineIn(_Strict):
    line_id: UUID
    counted: Optional[int] = Field(None, ge=0, le=1_000_000)


class CountSaveIn(_Strict):
    counts: List[CountLineIn] = Field(..., max_length=2000)


@router.get("/inventory/lookup")
async def get_lookup(code: str = Query(..., min_length=1, max_length=100), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """A scanned barcode or SKU -> the product and size (used by the till and the count screen)."""
    return ok(data=counts.lookup(db, _org_id(org), code))


@router.get("/inventory/counts")
async def get_counts(org: dict = Depends(_handler), db=Depends(get_supabase)):
    return ok(data=counts.list_counts(db, _org_id(org)))


@router.post("/inventory/counts", status_code=201)
async def post_count(body: CountStartIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=counts.start(db, _org_id(org), _uid(org), str(body.location_id)))
    except stock.StockError as e:
        return _fail(e)


@router.get("/inventory/counts/{count_id}")
async def get_count(count_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=counts.get_count(db, _org_id(org), str(count_id)))
    except stock.StockError as e:
        return _fail(e)


@router.put("/inventory/counts/{count_id}/lines")
async def put_count_lines(count_id: UUID, body: CountSaveIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=counts.save_counts(db, _org_id(org), str(count_id), body.model_dump(mode="json")["counts"]))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/counts/{count_id}/finish")
async def post_count_finish(count_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=counts.finish(db, _org_id(org), _uid(org), str(count_id)))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/counts/{count_id}/cancel")
async def post_count_cancel(count_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=counts.cancel(db, _org_id(org), str(count_id)))
    except stock.StockError as e:
        return _fail(e)


# ───────────────────────────── BARCODE-1: make barcodes (optional) ─────────────────────────────

class BarcodeMakeIn(_Strict):
    product_ids: Optional[List[UUID]] = Field(None, max_length=500)   # None = every product


class BarcodeRowIn(_Strict):
    product: str = Field("", max_length=300)
    size: Optional[str] = Field("", max_length=200)
    barcode: str = Field("", max_length=100)


class BarcodeImportIn(_Strict):
    rows: List[BarcodeRowIn] = Field(..., min_length=1, max_length=1000)
    replace: bool = False


@router.post("/inventory/barcodes/import")
async def post_barcodes_import(body: BarcodeImportIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=barcodes.import_rows(db, _org_id(org), [r.model_dump() for r in body.rows], body.replace))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/barcodes/generate")
async def post_barcodes_generate(body: BarcodeMakeIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=barcodes.generate(db, _org_id(org), [str(p) for p in body.product_ids] if body.product_ids else None))
    except stock.StockError as e:
        return _fail(e)


# ───────────────────────────── PO-1: suppliers and purchase orders ─────────────────────────────

class SupplierIn(_Strict):
    name: str = Field(..., min_length=1, max_length=120)
    phone: Optional[str] = Field(None, max_length=40)
    email: Optional[str] = Field(None, max_length=254)
    notes: Optional[str] = Field(None, max_length=500)


class SupplierPatch(_Strict):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    phone: Optional[str] = Field(None, max_length=40)
    email: Optional[str] = Field(None, max_length=254)
    notes: Optional[str] = Field(None, max_length=500)
    is_active: Optional[bool] = None


class PoLine(_Strict):
    product_id: UUID
    variant: Optional[str] = Field(None, max_length=100)
    quantity: int = Field(..., ge=1, le=1_000_000)
    unit_cost: Optional[Decimal] = Field(None, ge=0, le=100_000_000_000)


class PoIn(_Strict):
    supplier_id: UUID
    location_id: UUID
    expected_date: Optional[date] = None
    note: Optional[str] = Field(None, max_length=500)
    lines: List[PoLine] = Field(..., min_length=1, max_length=100)
    place: bool = False     # True = mark as ordered straight away


class PoPatch(_Strict):
    supplier_id: Optional[UUID] = None
    location_id: Optional[UUID] = None
    expected_date: Optional[date] = None
    note: Optional[str] = Field(None, max_length=500)
    lines: Optional[List[PoLine]] = Field(None, min_length=1, max_length=100)


class PoReceiveLine(_Strict):
    item_id: UUID
    quantity: int = Field(..., ge=0, le=1_000_000)


class PoReceiveIn(_Strict):
    lines: List[PoReceiveLine] = Field(..., min_length=1, max_length=100)
    note: Optional[str] = Field(None, max_length=400)


@router.get("/inventory/suppliers")
async def get_suppliers(org: dict = Depends(_handler), db=Depends(get_supabase)):
    return ok(data={"items": po.list_suppliers(db, _org_id(org))})


@router.post("/inventory/suppliers", status_code=201)
async def post_supplier(body: SupplierIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.save_supplier(db, _org_id(org), body.model_dump(mode="json")))
    except stock.StockError as e:
        return _fail(e)


@router.patch("/inventory/suppliers/{supplier_id}")
async def patch_supplier(supplier_id: UUID, body: SupplierPatch, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.save_supplier(db, _org_id(org), body.model_dump(mode="json", exclude_unset=True), str(supplier_id)))
    except stock.StockError as e:
        return _fail(e)


@router.get("/inventory/purchase-orders")
async def get_purchase_orders(status_: Optional[Literal["draft", "ordered", "part_received", "received", "cancelled"]] = Query(None, alias="status"),
                              org: dict = Depends(_handler), db=Depends(get_supabase)):
    return ok(data={"items": po.list_orders(db, _org_id(org), status_)})


@router.post("/inventory/purchase-orders", status_code=201)
async def post_purchase_order(body: PoIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.create(db, _org_id(org), _uid(org), body.model_dump(mode="json")))
    except stock.StockError as e:
        return _fail(e)


@router.get("/inventory/reorder-suggestions")
async def get_reorder_suggestions(location_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data={"items": po.reorder_suggestions(db, _org_id(org), str(location_id))})
    except stock.StockError as e:
        return _fail(e)


# ACCOUNTS-2: supplier bills moved to /api/v1/accounts/bills (routers/accounts.py), with approval and part payments.


@router.get("/inventory/purchase-orders/{po_id}")
async def get_purchase_order(po_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.get_order(db, _org_id(org), str(po_id)))
    except stock.StockError as e:
        return _fail(e)


@router.put("/inventory/purchase-orders/{po_id}")
async def put_purchase_order(po_id: UUID, body: PoPatch, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.update(db, _org_id(org), str(po_id), body.model_dump(mode="json", exclude_unset=True)))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/purchase-orders/{po_id}/order")
async def post_po_order(po_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.place(db, _org_id(org), str(po_id)))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/purchase-orders/{po_id}/receive")
async def post_po_receive(po_id: UUID, body: PoReceiveIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.receive(db, _org_id(org), _uid(org), str(po_id), body.model_dump(mode="json")))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/purchase-orders/{po_id}/close")
async def post_po_close(po_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.close(db, _org_id(org), str(po_id)))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/purchase-orders/{po_id}/cancel")
async def post_po_cancel(po_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=po.cancel(db, _org_id(org), str(po_id)))
    except stock.StockError as e:
        return _fail(e)


# ───────────────────────────── STOCK-3: moving stock between locations ─────────────────────────────

@router.get("/inventory/transfers")
async def get_transfers(status_: Optional[Literal["in_transit", "done", "cancelled"]] = Query(None, alias="status"),
                        org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return ok(data={"transfers": transfers.list_transfers(db, _org_id(org), status_),
                    "can_manage": stock.can_handle(org)})


@router.post("/inventory/transfers")
async def post_transfer(body: TransferIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    """STOCK-4: out of a warehouse (not the owner) -> {"request": ...}, goods held; otherwise the move, sent."""
    try:
        out = move_requests.request_transfer(db, org, body.model_dump(mode="json"))
        return ok(data=out["transfer"] if "transfer" in out else out)   # sent: the move itself, as before
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/transfers/{transfer_id}/receive")
async def post_transfer_receive(transfer_id: UUID, body: ReceiveTransferIn, org: dict = Depends(_handler),
                                db=Depends(get_supabase)):
    try:
        data = body.model_dump(mode="json")
        return ok(data=transfers.receive(db, _org_id(org), _uid(org), str(transfer_id), data["lines"], data["cancel_rest"]))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/transfers/{transfer_id}/cancel")
async def post_transfer_cancel(transfer_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=transfers.cancel(db, _org_id(org), _uid(org), str(transfer_id)))
    except stock.StockError as e:
        return _fail(e)


# ───────────────────────────── STOCK-4: the owner's approval, deliveries, records ─────────────────────────────

@router.get("/inventory/requests")
async def get_requests(status_: Optional[Literal["open", "pending", "approved", "done", "rejected", "cancelled"]] =
                       Query(None, alias="status"), org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    return ok(data={"requests": move_requests.list_requests(db, _org_id(org), status_),
                    "is_owner": stock.is_owner(org), "can_handle": stock.can_handle(org), "me": _uid(org)})


@router.post("/inventory/requests/{request_id}/approve")
async def post_request_approve(request_id: UUID, body: DecisionIn, org: dict = Depends(get_current_org),
                               db=Depends(get_supabase)):
    try:
        return ok(data=move_requests.decide(db, org, str(request_id), True, body.note))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/requests/{request_id}/reject")
async def post_request_reject(request_id: UUID, body: DecisionIn, org: dict = Depends(get_current_org),
                              db=Depends(get_supabase)):
    try:
        return ok(data=move_requests.decide(db, org, str(request_id), False, body.note))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/requests/{request_id}/send")
async def post_request_send(request_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    try:
        return ok(data=move_requests.send_approved(db, org, str(request_id)))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/requests/{request_id}/cancel")
async def post_request_cancel(request_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    try:
        return ok(data=move_requests.cancel(db, org, str(request_id)))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/deliveries/{invoice_id}/request")
async def post_delivery_request(invoice_id: UUID, body: DeliveryRequestIn, org: dict = Depends(get_current_org),
                                db=Depends(get_supabase)):
    data = body.model_dump(mode="json")
    try:
        return ok(data=move_requests.request_delivery(db, org, str(invoice_id), data.get("lines"), data.get("note")))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/deliveries/{invoice_id}")
async def post_delivery(invoice_id: UUID, body: DeliverNowIn, org: dict = Depends(get_current_org),
                        db=Depends(get_supabase)):
    """Mark goods delivered from the Inventory page (the Inventory Manager can't open invoices)."""
    from app.services import invoice_stock_service as inv_stock
    data = body.model_dump(mode="json")
    try:
        doc = inv_stock.deliver(db, org, str(invoice_id), data["lines"], data.get("note"))
    except stock.StockError as e:
        return _fail(e)
    return ok(data={"id": doc.get("id"), "number": doc.get("number"), "status": doc.get("status")})


@router.get("/inventory/holds")
async def get_holds(location_id: Optional[UUID] = None, product_id: Optional[UUID] = None, variant: Optional[str] = None,
                    reason: Optional[Literal["to_deliver", "unpaid", "move", "on_the_way"]] = None,
                    org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """HOLDS-1: everything holding stock (paid to deliver, unpaid invoices, moves waiting, on the way) and the check."""
    from app.services import holds_service, stock_scope
    data = holds_service.holds(db, _org_id(org), str(location_id) if location_id else None,
                               str(product_id) if product_id else None, variant, reason, own=stock_scope.own_uid(db, org))
    data["can_open_invoices"] = not stock.is_inventory_manager(org)
    return ok(data=data)


# ───────────────────────────── DELIVERY-1: deliveries board ─────────────────────────────

@router.get("/inventory/trips")
async def get_trips(location_id: Optional[UUID] = None, start: Optional[date] = None, end: Optional[date] = None,
                    org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """Waiting to schedule, scheduled, out, problems and delivered (start..end, default the last 7 days).
    SCOPE-1: reps see only their own sales (read only); managers, the Inventory Manager and anyone given
    view_all_deliveries see everything. Only managers and the Inventory Manager change deliveries."""
    from app.services import delivery_service as deliveries, stock_scope
    own = stock_scope.own_uid(db, org)
    data = deliveries.board(db, _org_id(org), str(location_id) if location_id else None, start, end, own=own)
    data["is_owner"] = stock.is_owner(org)
    data["can_manage"] = stock.can_handle(org)
    data["scope"] = "own" if own else "all"
    return ok(data=data)


@router.get("/inventory/trips/report")
async def get_trip_report(start: Optional[date] = None, end: Optional[date] = None, location_id: Optional[UUID] = None,
                          format: Literal["json", "csv"] = "json", org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """DELIVERY-3: delivered on time / late, couldn't deliver, by driver and location, delivery costs, money to collect.
    Default: the last 30 days. Reps see only their own sales (SCOPE-1)."""
    from app.services import delivery_service as deliveries, stock_scope
    end = end or deliveries._today()
    start = start or (end - timedelta(days=29))
    try:
        data = deliveries.report(db, _org_id(org), start, end, str(location_id) if location_id else None,
                                 own=stock_scope.own_uid(db, org))
    except stock.StockError as e:
        return _fail(e)
    if format == "json":
        return ok(data=data)
    return Response(content=deliveries.report_csv(data).encode("utf-8-sig"), media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="deliveries-{start.isoformat()}-to-{end.isoformat()}.csv"',
        "Cache-Control": "no-store"})


@router.get("/inventory/trips/mine")
async def get_my_trips(org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    """DELIVERY-2: the deliveries this staff member is driving."""
    from app.services import delivery_service as deliveries
    return ok(data=deliveries.mine(db, org))


@router.post("/inventory/trips/{trip_id}/proof")
async def post_trip_proof(trip_id: UUID, file: UploadFile = File(...), org: dict = Depends(get_current_org),
                          db=Depends(get_supabase)):
    """DELIVERY-2: photo proof of delivery (managers, the Inventory Manager or the driver)."""
    from app.services import delivery_service as deliveries
    data = await file.read(deliveries.PROOF_MAX + 1)
    return _trip_call(deliveries.save_proof, db, org, str(trip_id), data, file.content_type)


@router.get("/inventory/trips/{trip_id}/proof")
async def get_trip_proof(trip_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    from app.services import delivery_service as deliveries, stock_scope
    return _trip_call(deliveries.proof_url, db, org, str(trip_id), stock_scope.own_uid(db, org))


@router.get("/inventory/trips/drivers")
async def get_trip_drivers(org: dict = Depends(_handler), db=Depends(get_supabase)):
    from app.services import delivery_service as deliveries
    return ok(data={"items": deliveries.drivers(db, _org_id(org))})


def _trip_call(fn, *args):
    try:
        return ok(data=fn(*args))
    except stock.StockError as e:
        return _fail(e)


@router.post("/inventory/trips")
async def post_trip(body: TripIn, org: dict = Depends(_handler), db=Depends(get_supabase)):
    from app.services import delivery_service as deliveries
    return _trip_call(deliveries.schedule, db, org, body.model_dump(mode="json"))


@router.patch("/inventory/trips/{trip_id}")
async def patch_trip(trip_id: UUID, body: TripPatch, org: dict = Depends(_handler), db=Depends(get_supabase)):
    from app.services import delivery_service as deliveries
    return _trip_call(deliveries.update, db, org, str(trip_id), body.model_dump(mode="json", exclude_unset=True))


@router.post("/inventory/trips/{trip_id}/out")
async def post_trip_out(trip_id: UUID, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    from app.services import delivery_service as deliveries
    return _trip_call(deliveries.set_out, db, org, str(trip_id))


@router.post("/inventory/trips/{trip_id}/delivered")
async def post_trip_delivered(trip_id: UUID, body: TripDoneIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    from app.services import delivery_service as deliveries
    return _trip_call(deliveries.mark_delivered, db, org, str(trip_id), body.received_by, body.note)


@router.post("/inventory/trips/{trip_id}/failed")
async def post_trip_failed(trip_id: UUID, body: TripFailIn, org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    from app.services import delivery_service as deliveries
    return _trip_call(deliveries.mark_failed, db, org, str(trip_id), body.reason)


@router.post("/inventory/trips/{trip_id}/cancel")
async def post_trip_cancel(trip_id: UUID, org: dict = Depends(_handler), db=Depends(get_supabase)):
    from app.services import delivery_service as deliveries
    return _trip_call(deliveries.cancel, db, org, str(trip_id))


@router.get("/inventory/records")
async def get_records(period: Literal["week", "month", "custom"] = "week", start: Optional[date] = None,
                      end: Optional[date] = None, location_id: Optional[UUID] = None,
                      org: dict = Depends(get_current_org), db=Depends(get_supabase)):
    if not (stock.can_handle(org) or stock.is_owner(org)):
        return _fail(stock.StockError("FORBIDDEN", "Only managers and the Inventory Manager can see these records.", 403))
    try:
        lo, hi = move_requests.period(period, start, end)
        return ok(data=move_requests.records(db, _org_id(org), lo, hi, str(location_id) if location_id else None))
    except stock.StockError as e:
        return _fail(e)
