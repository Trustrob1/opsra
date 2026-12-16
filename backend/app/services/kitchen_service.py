"""
backend/app/services/kitchen_service.py
KITCHEN-1 (Accounts stage 3) - kitchen production.

A prepared item (a base such as stew base, or a cooked batch such as jollof rice) is an ordinary kitchen stock item with its own
recipe for one batch. Making it takes the ingredients out of kitchen stock and adds the prepared food, in one step
(the database function kitchen_make), at the cost of what went in. Dishes then use it like any other ingredient.

Prepared items counted in pieces are shown as "portions". Money is only put in a response when with_cost is true
(owners and managers); cooks never see it.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Optional

from app.services import hospitality_batch_service as hb
from app.services import hospitality_recon_service as recon
from app.services import hospitality_service as hosp
from app.services import hospitality_stock_report_service as hsr
from app.services import hospitality_stock_service as hs
from app.services import inventory_service as stock
from app.services import reservation_service as rs

logger = logging.getLogger(__name__)

STYLES = ("base", "batch")
MAX_LINES = 30
MAX_PREP = 200
MAX_BATCHES = 50
LOG_LIMIT = 500
REASONS = {"past_date": "past date", "spoilt": "spoilt", "burnt": "burnt", "other": "other"}
# what a person types -> the unit stock is counted in
UNIT_BASE = {"portion": "pcs", "pcs": "pcs", "g": "g", "kg": "g", "ml": "ml", "l": "ml"}


def qty_label(n: Optional[int], base: str) -> str:
    if n is None:
        return ""
    if base == "pcs":
        return f"{n} portion{'' if n == 1 else 's'}"
    return hs.label_qty(n, base)


def _money(v: Decimal) -> float:
    return float(v.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _entered(value: Any, unit: Any, base: str, field: str) -> int:
    """An amount typed in portions, kg, litres and so on, as whole stock units."""
    u = str(unit or ("portion" if base == "pcs" else base)).lower()
    return hs.to_base(value, "pcs" if u == "portion" else u, base, field)


# ───────────────────────────── cost ─────────────────────────────
def prep_rows(db, org_id: str, property_id: Any = None) -> list:
    q = db.table("prep_items").select("*").eq("org_id", org_id)
    if property_id:
        q = q.eq("property_id", str(property_id))
    return rs._rows(q.execute())


def _lines_by_prep(db, org_id: str, prep_ids: list) -> dict:
    out: dict = {}
    ids = [str(i) for i in prep_ids]
    for n in range(0, len(ids), 150):
        for ln in rs._rows(db.table("prep_lines").select("*").eq("org_id", org_id).in_("prep_id", ids[n:n + 150]).execute()):
            out.setdefault(str(ln["prep_id"]), []).append(ln)
    return out


def unit_costs(db, org_id: str, product_ids: list) -> dict:
    """product id -> cost of one stock unit (average). A prepared item that has never been made is costed from its recipe.
    An item with no cost recorded is left out."""
    preps = {str(p["product_id"]): p for p in prep_rows(db, org_id)}
    lines = _lines_by_prep(db, org_id, [p["id"] for p in preps.values()])
    wanted = {str(p) for p in product_ids}
    for _ in range(4):                       # bring in what the prepared items are made of (a base inside a base)
        more = {str(ln["product_id"]) for pid in wanted if pid in preps for ln in lines.get(str(preps[pid]["id"]), [])}
        if more <= wanted:
            break
        wanted |= more
    have = {str(i["product_id"]): Decimal(str(i["cost_price"]))
            for i in hs._stock_rows(db, org_id, "product_id, variant, cost_price", sorted(wanted))
            if not i.get("variant") and i.get("cost_price") not in (None, "")}

    def cost(pid: str, seen: frozenset) -> Optional[Decimal]:
        if pid in have:
            return have[pid]
        prep = preps.get(pid)
        if not prep or pid in seen:
            return None
        parts = lines.get(str(prep["id"]), [])
        total = Decimal(0)
        for ln in parts:
            c = cost(str(ln["product_id"]), seen | {pid})
            if c is None:
                return None
            total += c * int(ln["quantity"])
        return total / int(prep["yield_qty"]) if parts else None

    out = {}
    for pid in wanted:
        c = cost(pid, frozenset())
        if c is not None:
            out[pid] = c
    return out


# ───────────────────────────── the list ─────────────────────────────
def _kitchen(db, org_id: str, property_id: Any) -> str:
    return str(hs.require_place(db, org_id, property_id, "ingredient"))


def _prep(db, org_id: str, property_id: Any, prep_id: Any) -> dict:
    rows = rs._rows(db.table("prep_items").select("*").eq("org_id", org_id).eq("property_id", str(property_id))
                    .eq("id", str(prep_id)).limit(1).execute())
    if not rows:
        raise hosp._missing("Prepared item")
    return rows[0]


def _live_batches(db, org_id: str, location: str, on_hand: dict) -> dict:
    """product id -> [(use by, quantity)] of what is really left, the oldest used up first."""
    groups: dict = {}
    for b in hb._live(db, org_id, location_id=location):
        exp = hb.parse_date(b.get("expiry_date"))
        if exp:
            groups.setdefault(str(b["product_id"]), []).append([exp, int(b["qty_remaining"])])
    out = {}
    for pid, group in groups.items():
        extra = sum(q for _e, q in group) - on_hand.get(pid, 0)
        left = []
        for exp, q in group:                 # already earliest first
            if extra > 0:
                cut = min(q, extra)
                q, extra = q - cut, extra - cut
            if q > 0:
                left.append((exp, q))
        out[pid] = left
    return out


def _used_in(db, org_id: str, pids: list, prepared: set) -> dict:
    """product id -> the dishes (and other prepared items) whose recipe uses it, with how much one portion takes."""
    out: dict = {p: [] for p in pids}
    if not pids:
        return out
    lines = rs._rows(db.table("recipe_lines").select("menu_item_id, product_id, quantity").eq("org_id", org_id).in_("product_id", pids).execute())
    ids = sorted({str(ln["menu_item_id"]) for ln in lines})
    dishes = {str(i["id"]): i.get("name") for i in (rs._rows(db.table("menu_items").select("id, name").eq("org_id", org_id).in_("id", ids).execute()) if ids else [])}
    for ln in lines:
        pid = str(ln["product_id"])
        name = dishes.get(str(ln["menu_item_id"]))
        if name:
            q = int(ln["quantity"])
            out[pid].append({"name": str(name), "quantity": q, "kind": "dish"})
    parts = rs._rows(db.table("prep_lines").select("prep_id, product_id, quantity").eq("org_id", org_id).in_("product_id", pids).execute())
    if parts:
        owners = {str(r["id"]): str(r["product_id"]) for r in rs._rows(db.table("prep_items").select("id, product_id").eq("org_id", org_id)
                                                                         .in_("id", sorted({str(x["prep_id"]) for x in parts})).execute())}
        titles = {str(r["id"]): r.get("title") for r in hs._rows_all(db, org_id)}
        for x in parts:
            owner = owners.get(str(x["prep_id"]))
            if owner and titles.get(owner):
                out[str(x["product_id"])].append({"name": str(titles[owner]), "quantity": int(x["quantity"]), "kind": "prepared"})
    for lst in out.values():
        lst.sort(key=lambda d: d["name"].lower())
    return out


def list_prepared(db, org_id: str, property_id: Any, with_cost: bool = False) -> list:
    prop = hosp._property(db, org_id, property_id)
    rows = prep_rows(db, org_id, prop["id"])
    products = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    rows = [r for r in rows if str(r["product_id"]) in products]          # archived items drop out
    if not rows:
        return []
    loc = hs.place_for(db, org_id, prop["id"], "ingredient")
    lines = _lines_by_prep(db, org_id, [r["id"] for r in rows])
    pids = [str(r["product_id"]) for r in rows]
    part_ids = sorted({str(ln["product_id"]) for ls in lines.values() for ln in ls})
    avail = hs.available_map(db, org_id, loc, sorted(set(pids) | set(part_ids))) if loc else {}
    low = {str(i["product_id"]): i.get("reorder_level")
           for i in hs._stock_rows(db, org_id, "product_id, variant, reorder_level", pids) if not i.get("variant")}
    batches = _live_batches(db, org_id, str(loc), {p: avail.get(p, 0) for p in pids}) if loc else {}
    last: dict = {}
    for entry in rs._rows(db.table("prep_log").select("product_id, created_at").eq("org_id", org_id)
                          .eq("property_id", str(prop["id"])).order("created_at", desc=True).limit(LOG_LIMIT).execute()):
        key = str(entry["product_id"])
        if str(entry.get("created_at") or "") > last.get(key, ""):
            last[key] = str(entry.get("created_at") or "")
    costs = unit_costs(db, org_id, sorted(set(pids) | set(part_ids))) if with_cost else {}
    preps_by_product = {str(r["product_id"]) for r in prep_rows(db, org_id)}
    used_in = _used_in(db, org_id, pids, preps_by_product)
    today = recon.today()
    out = []
    for r in rows:
        pid = str(r["product_id"])
        base = hs.meta(products[pid])["unit"]
        on_hand = avail.get(pid, 0)
        mine = batches.get(pid, [])
        use_by = mine[0][0] if mine else None
        expired = sum(q for exp, q in mine if exp < today)
        low_at = low.get(pid)
        is_low = on_hand <= 0 or (low_at is not None and on_hand <= int(low_at))
        status = "past" if expired else "today" if use_by == today else "low" if is_low else "ok"
        parts = []
        for ln in lines.get(str(r["id"]), []):
            lid = str(ln["product_id"])
            u = hs.meta(products[lid])["unit"] if lid in products else "pcs"
            q = int(ln["quantity"])
            made = lid in preps_by_product
            part = {"product_id": lid, "label": (products.get(lid) or {}).get("title") or "Item", "quantity": q, "unit": u,
                    "prepared": made, "quantity_label": qty_label(q, u) if made else (f"{q} pcs" if u == "pcs" else hs.label_qty(q, u)),
                    "in_stock": avail.get(lid, 0)}
            if with_cost:
                part["cost"] = _money(costs[lid] * q) if lid in costs else None
            parts.append(part)
        keep = r.get("keep_ready")
        keep = int(keep) if keep not in (None, "") else None
        yq = int(r["yield_qty"])
        today_make = None                      # "To make today": a target is set and it is running low (or under half the target)
        if keep and (is_low or on_hand * 2 < keep):
            today_make = {"batches": max(1, min(MAX_BATCHES, -(-(keep - on_hand) // yq))), "to": keep, "to_label": qty_label(keep, base)}
        row = {"id": r["id"], "product_id": pid, "name": products[pid].get("title"), "style": r.get("style") or "base", "unit": base,
               "keep_ready": keep, "keep_ready_label": qty_label(keep, base) if keep else None, "make_today": today_make,
               "used_in": used_in.get(pid, []),
               "yield_qty": int(r["yield_qty"]), "yield_label": qty_label(int(r["yield_qty"]), base), "keeps_days": r.get("keeps_days"),
               "low_at": low_at, "is_low": is_low, "on_hand": on_hand, "on_hand_label": qty_label(on_hand, base), "status": status,
               "use_by": use_by.isoformat() if use_by else None, "expired_qty": expired, "last_made": last.get(pid) or None,
               "lines": parts}
        if with_cost:
            row["cost_each"] = float(costs[pid]) if pid in costs else None      # per stock unit
        out.append(row)
    out.sort(key=lambda x: str(x["name"] or "").lower())
    return out


# ───────────────────────────── set up ─────────────────────────────
def _clean_lines(db, org_id: str, lines: Any, own_product: Optional[str]) -> list:
    if not isinstance(lines, list) or not lines or len(lines) > MAX_LINES:
        raise hosp._bad(f"Add between 1 and {MAX_LINES} ingredients.", "lines")
    products = {str(r["id"]): r for r in hs._rows_all(db, org_id)}
    out, seen = [], set()
    for n, ln in enumerate(lines):
        pid = str((ln or {}).get("product_id") or "")
        it = products.get(pid)
        if not it or hs.meta(it)["kind"] != "ingredient":
            raise hosp._bad(f"Ingredient {n + 1} was not found in your kitchen stock.", "lines")
        if pid == own_product:
            raise hosp._bad("An item cannot be an ingredient of itself.", "lines")
        if pid in seen:
            raise hosp._bad(f"{it.get('title')} is listed twice. Put it on one line.", "lines")
        seen.add(pid)
        out.append({"product_id": pid, "quantity": _entered(ln.get("quantity"), ln.get("unit"), hs.meta(it)["unit"], "lines")})
    if own_product:                           # no circles: nothing used here may itself be made from this item
        preps = {str(p["product_id"]): p for p in prep_rows(db, org_id)}
        every = _lines_by_prep(db, org_id, [p["id"] for p in preps.values()])
        todo, visited = [ln["product_id"] for ln in out], set()
        while todo:
            pid = todo.pop()
            if pid == own_product:
                raise hosp._bad("One of these ingredients is itself made from this item.", "lines")
            if pid in preps and pid not in visited:
                visited.add(pid)
                todo += [str(x["product_id"]) for x in every.get(str(preps[pid]["id"]), [])]
    return out


def _keeps(value: Any) -> Optional[int]:
    return None if value in (None, "") else hosp._int(value, "keeps_days", 0, 3650)


def save_prepared(db, org_id: str, user_id: Optional[str], property_id: Any, body: dict, prep_id: Any = None) -> dict:
    prop = hosp._property(db, org_id, property_id)
    _kitchen(db, org_id, prop["id"])
    old = _prep(db, org_id, prop["id"], prep_id) if prep_id else None
    style = body.get("style") or (old or {}).get("style") or "base"
    if style not in STYLES:
        raise hosp._bad("Choose base or cooked batch.", "style")
    unit_in = str(body.get("unit") or "portion").lower()
    if old:
        prod = hs._find(db, org_id, old["product_id"])
        base = hs.meta(prod)["unit"]
        if body.get("unit") and UNIT_BASE.get(unit_in) != base:
            raise hosp._bad("What it is counted in can't be changed. Make a new item instead.", "unit")
        if not body.get("unit"):
            unit_in = "portion" if base == "pcs" else base
    else:
        base = UNIT_BASE.get(unit_in)
        if not base:
            raise hosp._bad("Choose portions, kg, g, litres or ml.", "unit")
        if len(prep_rows(db, org_id, prop["id"])) >= MAX_PREP:
            raise hosp._bad("That is the most prepared items one property can have.", "name")
    lines = _clean_lines(db, org_id, body.get("lines"), str(old["product_id"]) if old else None)
    yield_qty = _entered(body.get("yield_qty"), unit_in, base, "yield_qty")
    keeps = _keeps(body.get("keeps_days"))
    low_raw = body.get("low_at")
    low = None if low_raw in (None, "", 0, "0") else _entered(low_raw, unit_in, base, "low_at")
    keep_raw = body.get("keep_ready")
    keep_ready = None if keep_raw in (None, "", 0, "0") else _entered(keep_raw, unit_in, base, "keep_ready")
    name = hosp._text(body.get("name"), "name", 80, required=True)

    if old:
        hs.update_item(db, org_id, user_id, old["product_id"], {"name": name})
        pid = str(old["product_id"])
        db.table("prep_items").update({"style": style, "yield_qty": yield_qty, "keeps_days": keeps, "keep_ready": keep_ready, "updated_at": rs._now()}
                                      ).eq("org_id", org_id).eq("id", old["id"]).execute()
        db.table("prep_lines").delete().eq("org_id", org_id).eq("prep_id", old["id"]).execute()
        prep = old
    else:
        made = hs.create_item(db, org_id, user_id, prop["id"], {"name": name, "kind": "ingredient", "unit": base})
        pid = str(made["product_id"])
        mark = hs._find(db, org_id, pid)                 # so stock screens count it in portions and keep its unit fixed
        db.table("products").update({"custom_fields": {**(mark.get("custom_fields") or {}), "prepared": True}}).eq("org_id", org_id).eq("id", pid).execute()
        now = rs._now()
        prep = rs._rows(db.table("prep_items").insert({"org_id": org_id, "property_id": str(prop["id"]), "product_id": pid, "style": style,
                                                       "yield_qty": yield_qty, "keeps_days": keeps, "keep_ready": keep_ready, "created_by": user_id,
                                                       "created_at": now, "updated_at": now}).execute())[0]
    db.table("prep_lines").insert([{"org_id": org_id, "prep_id": prep["id"], **ln} for ln in lines]).execute()
    hs._stock_call(stock.update_item, db, org_id, {"product_id": pid, "variant": "", "reorder_level": low})
    return {"id": prep["id"], "product_id": pid, "name": name}


# ───────────────────────────── make and throw away ─────────────────────────────
def make(db, org_id: str, user_id: Optional[str], property_id: Any, prep_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    prep = _prep(db, org_id, prop["id"], prep_id)
    loc = _kitchen(db, org_id, prop["id"])
    hs._stock_call(stock._require_on, db, org_id)
    product = hs._find(db, org_id, prep["product_id"])
    base = hs.meta(product)["unit"]
    batches = hosp._int(body.get("batches") or 1, "batches", 1, MAX_BATCHES)
    out_qty = _entered(body.get("quantity"), body.get("unit"), base, "quantity")
    note = " ".join(str(body.get("note") or "").split())[:200] or None
    expected = int(prep["yield_qty"]) * batches
    lines = _lines_by_prep(db, org_id, [prep["id"]]).get(str(prep["id"]), [])
    if not lines:
        raise hosp._bad("Add the ingredients for this item first.", "lines")
    need = [{"product_id": str(ln["product_id"]), "quantity": int(ln["quantity"]) * batches} for ln in lines]
    avail = hs.available_map(db, org_id, loc, [n["product_id"] for n in need])
    names = {str(r["id"]): r.get("title") for r in hs._rows_all(db, org_id)}
    short = [str(names.get(n["product_id"]) or "an ingredient") for n in need if avail.get(n["product_id"], 0) < n["quantity"]]
    if short:
        listed = short[0] if len(short) == 1 else ", ".join(short[:-1]) + " and " + short[-1]
        raise hosp._bad(f"Not enough {listed} in the kitchen. Make fewer batches, or add the new stock first.", "batches")
    try:
        res = db.rpc("kitchen_make", {"p_org": org_id, "p_location": loc, "p_user": user_id, "p_product": str(prep["product_id"]),
                                      "p_quantity": out_qty, "p_lines": need, "p_label": str(product.get("title"))[:80]}).execute()
    except Exception as exc:
        if "STOCK_" in str(exc):
            raise hosp.HospError("STOCK_SHORT", "Stock changed while you were saving. Check what is in stock and try again.", 409, "batches")
        logger.error("kitchen: make failed org=%s prep=%s: %s", org_id, prep["id"], exc)
        raise hosp.HospError("STOCK_FAILED", "The batch could not be saved. Please try again.", 500)
    data = getattr(res, "data", None)
    data = (data[0] if data else {}) if isinstance(data, list) else (data or {})
    hb.consumed(db, org_id, loc, [(n["product_id"], n["quantity"]) for n in need])
    use_by = None
    if prep.get("keeps_days") is not None:
        use_by = recon.today() + timedelta(days=int(prep["keeps_days"]))
        try:
            hb.add_batch(db, org_id, prep["product_id"], loc, out_qty, use_by, None, data.get("unit_cost"))
        except Exception:
            logger.warning("batch record failed", exc_info=True)
    prepared_ids = {str(r["product_id"]) for r in prep_rows(db, org_id)}
    units = {str(r["id"]): hs.meta(r)["unit"] for r in hs._rows_all(db, org_id)}
    used = [{"label": str(names.get(n["product_id"]) or "Item"),
             "quantity_label": qty_label(n["quantity"], units.get(n["product_id"], "pcs")) if n["product_id"] in prepared_ids
             else (f"{n['quantity']} pcs" if units.get(n["product_id"], "pcs") == "pcs" else hs.label_qty(n["quantity"], units.get(n["product_id"], "pcs")))}
            for n in need]
    db.table("prep_log").insert({"org_id": org_id, "property_id": str(prop["id"]), "prep_id": prep["id"],
                                 "expected_qty": expected, "used": used, "note": note,
                                 "product_id": str(prep["product_id"]), "batches": batches, "quantity": out_qty,
                                 "total_cost": None if data.get("total_cost") is None else str(data["total_cost"]),
                                 "use_by": use_by.isoformat() if use_by else None, "created_by": user_id, "created_at": rs._now()}).execute()
    for n in need + [{"product_id": str(prep["product_id"])}]:
        stock.refresh_product(db, org_id, n["product_id"])
    return {"product_id": str(prep["product_id"]), "name": product.get("title"), "made_label": qty_label(out_qty, base),
            "on_hand": data.get("on_hand"), "use_by": use_by.isoformat() if use_by else None,
            "expected_label": qty_label(expected, base), "difference": out_qty - expected}


def throw_away(db, org_id: str, user_id: Optional[str], property_id: Any, prep_id: Any, body: dict) -> dict:
    prop = hosp._property(db, org_id, property_id)
    prep = _prep(db, org_id, prop["id"], prep_id)
    loc = _kitchen(db, org_id, prop["id"])
    product = hs._find(db, org_id, prep["product_id"])
    base = hs.meta(product)["unit"]
    reason = str(body.get("reason") or "")
    if reason not in REASONS:
        raise hosp._bad("Choose why it is being thrown away.", "reason")
    note = " ".join(str(body.get("note") or "").split())[:200]
    if reason == "other" and not note:
        raise hosp._bad("Say what happened.", "note")
    qty = _entered(body.get("quantity"), body.get("unit"), base, "quantity")
    pid = str(prep["product_id"])
    have = hs.available_map(db, org_id, loc, [pid]).get(pid, 0)
    if qty > have:
        raise hosp._bad(f"Only {qty_label(have, base)} in the kitchen.", "quantity")
    why = f"Thrown away, {REASONS[reason]}" + (f": {note}" if note else "")
    hs._stock_call(stock.adjust, db, org_id, user_id, {"location_id": loc, "product_id": pid, "variant": "", "mode": "remove",
                                                       "quantity": qty, "reason": "damaged", "note": why})
    hb.consumed(db, org_id, loc, [(pid, qty)])
    return {"product_id": pid, "name": product.get("title"), "thrown_label": qty_label(qty, base), "on_hand": have - qty}


# ───────────────────────────── made and thrown away ─────────────────────────────
def history(db, org_id: str, property_id: Any, days: Any = 31, with_cost: bool = False) -> dict:
    prop = hosp._property(db, org_id, property_id)
    days = max(1, min(hsr._num(days) or 31, 366))
    since = datetime.now(timezone.utc) - timedelta(days=days)
    sc = hsr._scope(db, org_id, prop["id"])
    made = rs._rows(db.table("prep_log").select("*").eq("org_id", org_id).eq("property_id", str(prop["id"]))
                    .gte("created_at", since.isoformat()).order("created_at", desc=True).limit(LOG_LIMIT).execute())
    prepared = {str(p["product_id"]) for p in prep_rows(db, org_id, prop["id"])}
    ids = [i for i, it in sc["items"].items() if hsr._kind(sc, str(it["product_id"])) == "ingredient"]
    thrown = [m for m in hsr._moves(db, org_id, ids, since, LOG_LIMIT)
              if hsr.bucket(m) in ("wasted", "lost") and hsr._num(m.get("d_on_hand")) < 0]
    names = hsr.inv.staff_names(db, org_id, [x.get("created_by") for x in made + thrown]) if made or thrown else {}
    rows, made_total, lost_total = [], Decimal(0), Decimal(0)

    def label(pid: str, q: int) -> str:
        base = hsr._unit(sc, pid)
        return qty_label(q, base) if pid in prepared else (f"{q} pcs" if base == "pcs" else hs.label_qty(q, base))

    for m in made:
        pid = str(m["product_id"])
        value = None if m.get("total_cost") in (None, "") else Decimal(str(m["total_cost"]))
        made_total += value or 0
        b = int(m.get("batches") or 1)
        row = {"when": m.get("created_at"), "label": (sc["products"].get(pid) or {}).get("title") or "Item", "action": "made",
               "what": f"Made {b} batch{'' if b == 1 else 'es'}", "quantity_label": label(pid, int(m["quantity"])),
               "by": names.get(m.get("created_by"))}
        exp = m.get("expected_qty")
        if exp not in (None, "") and int(exp) != int(m["quantity"]):
            diff = int(m["quantity"]) - int(exp)
            base = hsr._unit(sc, pid)
            row["check"] = f"{qty_label(abs(diff), base)} {'fewer' if diff < 0 else 'more'} than expected"
            row["check_tone"] = "warn" if diff < 0 else "info"
        if m.get("used"):
            row["used"] = ", ".join(f"{u.get('quantity_label')} {str(u.get('label') or '').lower()}" for u in m["used"] if isinstance(u, dict))
        if m.get("note"):
            row["note"] = m["note"]
        if with_cost:
            row["value"] = None if value is None else _money(value)
        rows.append(row)
    for m in thrown:
        it = sc["items"][str(m["item_id"])]
        pid = str(it["product_id"])
        q = -hsr._num(m.get("d_on_hand"))
        cost = m.get("unit_cost") if m.get("unit_cost") not in (None, "") else it.get("cost_price")
        value = None if cost in (None, "") else Decimal(str(cost)) * q
        lost_total += value or 0
        why = hsr._clean_why(m)
        what = why if why.startswith("Thrown away") else ("Lost or stolen" if hsr.bucket(m) == "lost" else f"Thrown away: {why}")
        row = {"when": m.get("created_at"), "label": (sc["products"].get(pid) or {}).get("title") or "Item", "action": "thrown",
               "what": what, "quantity_label": label(pid, q), "by": names.get(m.get("created_by"))}
        if with_cost:
            row["value"] = None if value is None else _money(value)
        rows.append(row)
    rows.sort(key=lambda r: str(r["when"] or ""), reverse=True)
    out = {"days": days, "rows": rows[:LOG_LIMIT]}
    if with_cost:
        out["made_value"] = _money(made_total)
        out["thrown_value"] = _money(lost_total)
    return out


# ───────────────────────────── archive ─────────────────────────────
def archive_prepared(db, org_id: str, user_id: Optional[str], property_id: Any, prep_id: Any) -> dict:
    """Take a prepared item out of use. Refused while a dish or another prepared item uses it (the message names them)."""
    prop = hosp._property(db, org_id, property_id)
    prep = _prep(db, org_id, prop["id"], prep_id)
    return hs.archive_item(db, org_id, user_id, prep["product_id"])
