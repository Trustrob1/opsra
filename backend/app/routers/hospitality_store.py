"""
backend/app/routers/hospitality_store.py
STOREREQ-1 - the kitchen and the bar ask the storekeeper for stock.

  POST /hospitality/properties/{id}/store-requests                     ask (kitchen, cashier or front desk job)
  GET  /hospitality/properties/{id}/store-requests?scope=open|mine|all  open and all: storekeeper and managers; mine: the asker
  POST /hospitality/properties/{id}/store-requests/lines/{line}/give    all or part of one item
  POST /hospitality/properties/{id}/store-requests/lines/{line}/decline with a reason
  GET  .../store-deliveries  and  POST .../store-requests/receive        STORE-RECEIVE-1: count what arrived
  GET  .../rep-moves(/options)  POST .../rep-moves(/accept|/take-back)   REP-MOVE-1: reps move stock between sales places
  GET  .../store-movement?days=&location_id=  and .../store-movement.xlsx  moves between places
  GET  /hospitality/properties/{id}/store-stock                         what the main store and the kitchen or bar hold
  GET  /hospitality/properties/{id}/store-report?days=   and   .../store-report.xlsx?days=

S1/S2: org_id only from get_current_org; every id is checked against the org in the service.
"""
from __future__ import annotations

from typing import List, Literal, Optional, Union
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from app.database import get_supabase
from app.dependencies import get_current_org
from app.models.common import ok
from app.routers.hospitality import _deny, _fail
from app.routers.hospitality_reservations import _org_id, _perms, _user_id
from app.routers.hospitality_restaurant import can_kitchen, can_stock
from app.services import branch_access
from app.services import coin_service as coins
from app.services import hospitality_service as hosp
from app.services import plan_gate_service as plan_gate
from app.services import rep_move_service as rep_moves
from app.services import store_request_service as store

router = APIRouter(dependencies=[Depends(plan_gate.require("hospitality"))])

Num = Union[int, float, str]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AskLine(_Strict):
    product_id: UUID
    quantity: Num
    unit: Optional[Literal["pcs", "g", "kg", "ml", "l", "pack"]] = None
    used_sent: Optional[Num] = None          # COINS-1: used game coins going back with the request
    used_reason: Optional[str] = Field(None, max_length=200)


class AskIn(_Strict):
    place: Literal["kitchen", "bar"]
    note: Optional[str] = Field(None, max_length=300)
    lines: List[AskLine] = Field(..., min_length=1, max_length=30)


class GiveIn(_Strict):
    quantity: Optional[Num] = None          # empty = all of it
    unit: Optional[Literal["pcs", "g", "kg", "ml", "l", "pack"]] = None
    used_received: Optional[Num] = None     # COINS-1: used game coins the storekeeper counted
    used_reason: Optional[str] = Field(None, max_length=200)


class ChangeIn(_Strict):
    quantity: Num
    unit: Optional[Literal["pcs", "g", "kg", "ml", "l", "pack"]] = None


class DeclineIn(_Strict):
    reason: str = Field(..., min_length=1, max_length=200)


def can_ask(org: dict) -> bool:
    return hosp.can_manage(org) or can_kitchen(org) or any(_perms(org).get(k) is True for k in ("pos_cashier", "front_desk"))     # STOREREQ-2: the front desk asks too


class ReceiveLine(_Strict):
    line_id: UUID
    quantity: Num
    unit: Optional[Literal["pcs", "g", "kg", "ml", "l", "pack"]] = None
    reason: Optional[str] = Field(None, max_length=200)


class ReceiveIn(_Strict):
    lines: List[ReceiveLine] = Field(..., min_length=1, max_length=30)


def my_places(org: dict) -> set:
    """STORE-RECEIVE-1: whose deliveries this person counts. Managers: both. A storekeeper alone sends, and does not receive."""
    if hosp.can_manage(org):
        return {"kitchen", "bar"}
    p = _perms(org)
    out = set()
    if p.get("kitchen") is True:
        out.add("kitchen")
    if p.get("front_desk") is True or p.get("pos_cashier") is True:
        out.add("bar")
    return out


def _call(allowed: bool, fn, *a, **kw):
    if not allowed:
        return _deny()
    try:
        return ok(data=fn(*a, **kw))
    except hosp.HospError as e:
        return _fail(e)


@router.get("/hospitality/store-requests/waiting")
def requests_waiting(db=Depends(get_supabase), org=Depends(get_current_org)):
    """NAV-BADGE-1: the red number on the Stock requests menu. Only people who give out stock get a number."""
    if not can_stock(org):
        return ok(data={"total": 0, "properties": []})
    return ok(data=store.waiting_by_property(db, _org_id(org), branch_access.allowed(db, org)))


@router.post("/hospitality/properties/{property_id}/store-requests")
def ask(property_id: UUID, body: AskIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_ask(org), store.ask, db, _org_id(org), _user_id(org), property_id, body.model_dump(mode="json"))


@router.get("/hospitality/properties/{property_id}/store-requests")
def requests_list(property_id: UUID, scope: Literal["open", "mine", "all"] = Query("open"), days: int = Query(14, ge=1, le=90),
                  db=Depends(get_supabase), org=Depends(get_current_org)):
    allowed = can_ask(org) if scope == "mine" else can_stock(org)
    return _call(allowed, store.list_requests, db, _org_id(org), _user_id(org), property_id, scope, can_stock(org), days)


@router.post("/hospitality/properties/{property_id}/store-requests/lines/{line_id}/give")
def give(property_id: UUID, line_id: UUID, body: GiveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_stock(org), store.give, db, _org_id(org), _user_id(org), property_id, line_id, body.model_dump(mode="json"))


@router.post("/hospitality/properties/{property_id}/store-requests/lines/{line_id}/decline")
def decline(property_id: UUID, line_id: UUID, body: DeclineIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_stock(org), store.decline, db, _org_id(org), _user_id(org), property_id, line_id, body.reason)


@router.post("/hospitality/properties/{property_id}/store-requests/lines/{line_id}/change")
def change(property_id: UUID, line_id: UUID, body: ChangeIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_ask(org), store.change, db, _org_id(org), _user_id(org), property_id, line_id, body.model_dump(mode="json"), hosp.can_manage(org))


@router.post("/hospitality/properties/{property_id}/store-requests/lines/{line_id}/cancel")
def cancel(property_id: UUID, line_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_ask(org), store.cancel, db, _org_id(org), _user_id(org), property_id, line_id, hosp.can_manage(org))


@router.get("/hospitality/properties/{property_id}/store-deliveries")
def deliveries(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    places = my_places(org)
    return _call(bool(places), store.deliveries, db, _org_id(org), property_id, places)


class SettleIn(_Strict):
    action: Literal["arrived", "back"]


@router.post("/hospitality/properties/{property_id}/store-requests/lines/{line_id}/settle-short")
def settle_short(property_id: UUID, line_id: UUID, body: SettleIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    places = my_places(org)                                              # SHORT-LEFT-1
    may_back = can_stock(org) or hosp.can_manage(org)
    return _call(bool(places) or may_back, store.settle_short, db, _org_id(org), _user_id(org), property_id, places,
                 line_id, body.action, may_back)


@router.post("/hospitality/properties/{property_id}/store-requests/receive")
def receive(property_id: UUID, body: ReceiveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    places = my_places(org)
    return _call(bool(places), store.receive, db, _org_id(org), _user_id(org), property_id, places, body.model_dump(mode="json")["lines"])


class CoinDesk(_Strict):
    property_id: UUID
    menu_item_id: UUID
    hide: List[UUID] = Field(default_factory=list, max_length=20)
    quantity: Num = 0


class CoinSetupIn(_Strict):
    batch: Num = 30
    store_qty: Num = 0
    desks: List[CoinDesk] = Field(..., min_length=1, max_length=50)


class CoinAddIn(_Strict):
    quantity: Num


class CoinRemoveIn(_Strict):
    where: Literal["store", "desk", "out"]
    quantity: Num
    reason: str = Field(..., min_length=3, max_length=200)


class CoinOfferIn(_Strict):
    buy: Num
    free: Num = 1


class CoinOwedIn(_Strict):
    order_id: UUID


@router.post("/hospitality/properties/{property_id}/coins/offer")
def coin_offer(property_id: UUID, body: CoinOfferIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(hosp.can_manage(org), coins.set_offer, db, _org_id(org), _user_id(org), property_id, body.model_dump(mode="json"))


@router.post("/hospitality/properties/{property_id}/coins/free-given")
def coin_free_given(property_id: UUID, body: CoinOwedIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_ask(org), coins.give_owed, db, _org_id(org), _user_id(org), property_id, body.order_id)


@router.get("/hospitality/properties/{property_id}/coins/desk")
def coin_desk(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_ask(org), coins.desk, db, _org_id(org), property_id)


@router.get("/hospitality/properties/{property_id}/coins")
def coin_status(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_stock(org), coins.status, db, _org_id(org), property_id)


@router.post("/hospitality/properties/{property_id}/coins/setup")
def coin_setup(property_id: UUID, body: CoinSetupIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(hosp.can_manage(org), coins.setup, db, _org_id(org), _user_id(org), property_id, body.model_dump(mode="json"))


@router.post("/hospitality/properties/{property_id}/coins/add")
def coin_add(property_id: UUID, body: CoinAddIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(hosp.can_manage(org), coins.add, db, _org_id(org), _user_id(org), property_id, body.quantity)


@router.post("/hospitality/properties/{property_id}/coins/remove")
def coin_remove(property_id: UUID, body: CoinRemoveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(hosp.can_manage(org), coins.remove, db, _org_id(org), _user_id(org), property_id, body.model_dump(mode="json"))


class RepMoveLine(_Strict):
    product_id: UUID
    variant: str = Field("", max_length=120)
    quantity: Num


class RepMoveIn(_Strict):
    from_location_id: UUID
    to_location_id: UUID
    lines: List[RepMoveLine] = Field(..., min_length=1, max_length=30)


class RepCountLine(_Strict):
    line_id: UUID
    quantity: Num
    reason: Optional[str] = Field(None, max_length=200)


class RepAcceptIn(_Strict):
    transfer_id: UUID                       # in the body: branch_access refuses ids in the address it does not know
    lines: List[RepCountLine] = Field(..., min_length=1, max_length=30)


class RepBackIn(_Strict):
    transfer_id: UUID


def _can_rep_move(org: dict) -> bool:
    return hosp.can_manage(org) or rep_moves.is_rep(org)


def _can_rep_receive(org: dict) -> bool:
    return _can_rep_move(org) or _perms(org).get("kitchen") is True


@router.get("/hospitality/properties/{property_id}/rep-moves/options")
def rep_move_options(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(_can_rep_move(org), rep_moves.options, db, org, property_id)


@router.get("/hospitality/properties/{property_id}/rep-moves")
def rep_moves_waiting(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(_can_rep_receive(org), rep_moves.waiting, db, org, property_id)


@router.post("/hospitality/properties/{property_id}/rep-moves")
def rep_move_send(property_id: UUID, body: RepMoveIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(_can_rep_move(org), rep_moves.send, db, org, property_id, body.model_dump(mode="json"))


@router.post("/hospitality/properties/{property_id}/rep-moves/accept")
def rep_move_accept(property_id: UUID, body: RepAcceptIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    data = body.model_dump(mode="json")
    return _call(_can_rep_receive(org), rep_moves.accept, db, org, property_id, data["transfer_id"], data["lines"])


@router.post("/hospitality/properties/{property_id}/rep-moves/take-back")
def rep_move_take_back(property_id: UUID, body: RepBackIn, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(_can_rep_move(org), rep_moves.take_back, db, org, property_id, str(body.transfer_id))


@router.get("/hospitality/properties/{property_id}/store-movement")
def movement(property_id: UUID, days: int = Query(1, ge=1, le=90), location_id: Optional[UUID] = Query(None),
             db=Depends(get_supabase), org=Depends(get_current_org)):
    places = None if can_stock(org) else my_places(org)
    return _call(can_stock(org) or bool(places), store.movement, db, _org_id(org), property_id, days, places, location_id)


@router.get("/hospitality/properties/{property_id}/store-movement.xlsx")
def movement_xlsx(property_id: UUID, days: int = Query(1, ge=1, le=90), location_id: Optional[UUID] = Query(None),
                  db=Depends(get_supabase), org=Depends(get_current_org)):
    places = None if can_stock(org) else my_places(org)
    if not can_stock(org) and not places:
        return _deny()
    try:
        data = store.movement_xlsx(db, _org_id(org), property_id, days, places, location_id)
    except hosp.HospError as e:
        return _fail(e)
    return Response(content=data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="stock-movement.xlsx"'})


@router.get("/hospitality/properties/{property_id}/store-stock")
def store_stock(property_id: UUID, db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_stock(org) or can_ask(org), store.store_stock, db, _org_id(org), property_id)      # the asker sees what the store holds


@router.get("/hospitality/properties/{property_id}/store-report")
def store_report(property_id: UUID, days: int = Query(7, ge=1, le=366), db=Depends(get_supabase), org=Depends(get_current_org)):
    return _call(can_stock(org), store.report, db, _org_id(org), property_id, days)


@router.get("/hospitality/properties/{property_id}/store-report.xlsx")
def store_report_xlsx(property_id: UUID, days: int = Query(7, ge=1, le=366), db=Depends(get_supabase), org=Depends(get_current_org)):
    if not can_stock(org):
        return _deny()
    try:
        data = store.report_xlsx(db, _org_id(org), property_id, days)
    except hosp.HospError as e:
        return _fail(e)
    return Response(content=data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="store-to-kitchen.xlsx"'})
