"""
ACCOUNTS-2 - the petty cash box and cash taken to the bank. Money in naira.

Petty cash box, always worked out from what is recorded (never stored):
  top-ups + count differences - expenses paid from petty cash - bill payments from petty cash - deposits taken from the box.
A count writes the difference between what was counted and what should be there, so the box starts again from the count.
The first count of all is the opening amount and needs no reason.

Moving money is not spending: a top-up or a bank deposit is never an expense. When the cash leaves the till it comes off that
day's end of day ("moved"), so it can't be added to, or taken off, a day that is already closed.
Nothing is deleted: a wrong top-up or deposit is cancelled with a reason.

Who: cash_handle (or owner, admin, operations manager) does; those who see all expenses can also look.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any, Optional
from uuid import uuid4

from app.services import expense_service as exp
from app.services import invoice_service as inv

logger = logging.getLogger(__name__)

SOURCES = {"topup": ("till_cash", "bank", "owner"), "deposit": ("till_cash", "petty_cash")}
SOURCE_LABEL = {"till_cash": "Till cash", "bank": "Bank withdrawal", "owner": "Owner", "petty_cash": "Petty cash box"}


def _caps(db, org_ctx: dict) -> tuple:
    settings = exp.get_settings(db, org_ctx["org_id"])
    return settings, exp.caps(org_ctx, settings)


def _need(c: dict, key: str) -> None:
    if not c[key]:
        raise exp._forbidden("You can't see the cash records." if key == "cash_view" else "You can't handle petty cash or deposits.")


def _day(value, field: str = "entry_on") -> date:
    try:
        d = date.fromisoformat(str(value or inv.today().isoformat())[:10])
    except ValueError:
        raise exp._err("Choose a valid date.", field)
    if d > inv.today():
        raise exp._err("The date can't be in the future.", field)
    if d < inv.today() - timedelta(days=90):
        raise exp._err("That date is more than three months ago.", field)
    return d


def _f(v: Decimal) -> float:
    return float(v)


def _moves(db, org_id: str) -> list:
    return exp._fetch_all(lambda: db.table("cash_moves").select("*").eq("org_id", org_id).order("entry_on").order("created_at"))


def _ledger(db, org_id: str, moves: Optional[list] = None) -> list:
    """Everything that changed the box, oldest first, with what was left after each."""
    moves = _moves(db, org_id) if moves is None else moves
    out: list = []
    for m in moves:
        if m.get("cancelled_at"):
            continue
        kind, source = m.get("kind"), m.get("source")
        amount = inv._money(m.get("amount"))
        base = {"id": m["id"], "on": str(m.get("entry_on"))[:10], "at": str(m.get("created_at") or ""), "by_id": m.get("done_by") or m.get("created_by")}
        if kind == "topup":
            what = {"till_cash": "From the till", "bank": "From a bank withdrawal", "owner": "From the owner"}.get(source, "")
            out.append({**base, "type": "topup", "what": "Top up", "detail": " · ".join(x for x in (what, m.get("note")) if x),
                        "change": amount, "can_cancel": True})
        elif kind == "count":
            counted = inv._money(m.get("counted"))
            word = "Count: correct" if amount == 0 else f"Count: {exp.naira(abs(amount))} {'short' if amount < 0 else 'over'}"
            note = f"“{m['note']}”" if m.get("note") else None
            out.append({**base, "type": "count", "what": word, "detail": " · ".join(x for x in (f"Counted {exp.naira(counted)}", note) if x),
                        "change": amount, "can_cancel": False})
        elif kind in ("advance", "advance_back") and source == "petty_cash":        # HR-4: salary advances
            out.append({**base, "type": "advance", "what": "Salary advance" if kind == "advance" else "Advance paid back",
                        "detail": m.get("note") or "", "change": -amount if kind == "advance" else amount, "can_cancel": False})
        elif kind == "deposit" and source == "petty_cash":
            out.append({**base, "type": "deposit", "what": "Taken to the bank", "detail": m.get("account_name") or "",
                        "change": -amount, "can_cancel": True})

    for e in exp._fetch_all(lambda: db.table("expenses").select("id, number, description, category_name, amount, status, paid_on, recorded_by, created_at")
                            .eq("org_id", org_id).eq("paid_from", "petty_cash").in_("status", list(exp.OUT_OF_TILL)).order("number")):
        out.append({"id": e["id"], "on": str(e.get("paid_on"))[:10], "at": str(e.get("created_at") or ""), "by_id": e.get("recorded_by"),
                    "type": "spend", "what": e.get("description"),
                    "detail": f"{e.get('category_name')} · {exp.code_of(e)}", "change": -inv._money(e.get("amount")), "can_cancel": False})

    pays = [p for p in exp._fetch_all(lambda: db.table("supplier_bill_payments").select("*").eq("org_id", org_id)
                                      .eq("paid_from", "petty_cash").order("created_at")) if not p.get("cancelled_at")]
    if pays:
        from app.services import supplier_bill_service as bills
        labels = bills.labels(db, org_id, [p["bill_id"] for p in pays])
        for p in pays:
            out.append({"id": p["id"], "on": str(p.get("paid_on"))[:10], "at": str(p.get("created_at") or ""), "by_id": p.get("paid_by"),
                        "type": "spend", "what": labels.get(p["bill_id"], "Supplier bill"), "detail": "Supplier bill",
                        "change": -inv._money(p.get("amount")), "can_cancel": False})

    out.sort(key=lambda r: (r["on"], r["at"]))
    left = Decimal("0")
    for r in out:
        left += r["change"]
        r["left"] = left
    return out


def balance(db, org_id: str) -> Decimal:
    rows = _ledger(db, org_id)
    return rows[-1]["left"] if rows else Decimal("0")


def _since(month: str) -> tuple:
    first = inv.today().replace(day=1)
    if month == "this":
        return first.isoformat(), "9999"
    if month == "last":
        return (first - timedelta(days=1)).replace(day=1).isoformat(), first.isoformat()
    return "", "9999"


def _stats(db, org_id: str, ledger: list, moves: list, settings: dict) -> dict:
    start, _ = _since("this")
    spent = [r for r in ledger if r["type"] == "spend" and r["on"] >= start]
    banked = [m for m in moves if m.get("kind") == "deposit" and not m.get("cancelled_at") and str(m.get("entry_on"))[:10] >= start]
    counts = sorted((m for m in moves if m.get("kind") == "count"), key=lambda m: str(m.get("created_at") or ""))
    last = None
    if counts:
        m = counts[-1]
        names = inv.staff_names(db, org_id, [m.get("created_by")])
        last = {"on": str(m.get("entry_on"))[:10], "difference": _f(inv._money(m.get("amount"))), "by": names.get(m.get("created_by"))}
    left = ledger[-1]["left"] if ledger else Decimal("0")
    warn = inv._money(settings["petty_warn_below"])
    return {"balance": _f(left), "float": settings["petty_float"], "low": bool(settings["petty_cash_on"] and warn > 0 and left < warn),
            "counted_before": bool(counts), "last_count": last,
            "spent": {"amount": _f(-sum((r["change"] for r in spent), Decimal("0"))), "count": len(spent)},
            "banked": {"amount": _f(sum((inv._money(m.get("amount")) for m in banked), Decimal("0"))), "count": len(banked)}}


def _match(text: str, amount: Decimal, *hay) -> bool:
    if not text:
        return True
    if text in " ".join(str(h or "") for h in hay).lower():
        return True
    digits = text.replace("₦", "").replace(",", "").strip()
    try:
        return digits.replace(".", "", 1).isdigit() and inv._money(digits) == abs(amount)
    except (InvalidOperation, ValueError):
        return False


def _page(items: list, limit: int, offset: int) -> tuple:
    limit, offset = max(1, min(int(limit), 100)), max(0, int(offset))
    return items[offset:offset + limit], len(items)


def list_box(db, org_ctx: dict, month: str = "this", kind: str = "", q: str = "", limit: int = 25, offset: int = 0) -> dict:
    org_id = org_ctx["org_id"]
    settings, c = _caps(db, org_ctx)
    _need(c, "cash_view")
    moves = _moves(db, org_id)
    ledger = _ledger(db, org_id, moves)
    start, end = _since(month)
    names = inv.staff_names(db, org_id, [r["by_id"] for r in ledger])
    text = (q or "").strip().lower()[:80]
    hit = [r for r in reversed(ledger) if start <= r["on"] < end and (not kind or r["type"] == kind)
           and _match(text, r["change"], r["what"], r["detail"], names.get(r["by_id"]))]
    page, total = _page(hit, limit, offset)
    items = [{"id": r["id"], "on": r["on"], "type": r["type"], "what": r["what"], "detail": r["detail"], "by": names.get(r["by_id"]),
              "change": _f(r["change"]), "left": _f(r["left"]), "can_cancel": r["can_cancel"] and c["cash"]} for r in page]
    deposits = sum(1 for m in moves if m.get("kind") == "deposit" and not m.get("cancelled_at") and start <= str(m.get("entry_on"))[:10] < end)
    stats = _stats(db, org_id, ledger, moves, settings)
    stats["advances"] = _advance_stats(db, org_ctx, moves)
    return {"items": items, "total": total, "box_total": sum(1 for r in ledger if start <= r["on"] < end), "deposit_total": deposits,
            "stats": stats}


def _advance_stats(db, org_ctx: dict, moves: list) -> Optional[dict]:
    """HR-4: only for the owner and managers, and only once the business has paid an advance."""
    from app.services import hr_advance_service as advances
    if not advances.is_boss(org_ctx):
        return None
    totals = advances.totals_for_cash(db, org_ctx["org_id"])
    if not totals["any"]:
        return None
    start, _ = _since("this")
    out = sum((inv._money(m.get("amount")) for m in moves if m.get("kind") == "advance" and not m.get("cancelled_at")
               and str(m.get("entry_on"))[:10] >= start), Decimal("0"))
    return {"out": _f(out), "owed": totals["owed"]}


def list_deposits(db, org_ctx: dict, month: str = "this", account: str = "", q: str = "", limit: int = 25, offset: int = 0) -> dict:
    org_id = org_ctx["org_id"]
    settings, c = _caps(db, org_ctx)
    _need(c, "cash_view")
    moves = _moves(db, org_id)
    ledger = _ledger(db, org_id, moves)
    start, end = _since(month)
    rows = [m for m in moves if m.get("kind") == "deposit" and start <= str(m.get("entry_on"))[:10] < end]
    names = inv.staff_names(db, org_id, [m.get("done_by") or m.get("created_by") for m in rows])
    live = [m for m in rows if not m.get("cancelled_at")]
    text = (q or "").strip().lower()[:80]
    hit = [m for m in reversed(rows) if (not account or m.get("account_name") == account)
           and _match(text, inv._money(m.get("amount")), m.get("account_name"), m.get("note"), names.get(m.get("done_by") or m.get("created_by")))]
    page, total = _page(hit, limit, offset)
    items = [{"id": m["id"], "on": str(m.get("entry_on"))[:10], "amount": _f(inv._money(m.get("amount"))),
              "source": m.get("source"), "source_label": SOURCE_LABEL.get(m.get("source")), "account_name": m.get("account_name"),
              "by": names.get(m.get("done_by") or m.get("created_by")), "has_slip": bool(m.get("slip_path")),
              "slip_url": exp._signed(db, m["slip_path"]) if m.get("slip_path") else None,
              "cancelled": bool(m.get("cancelled_at")), "cancel_reason": m.get("cancel_reason"),
              "can_cancel": c["cash"] and not m.get("cancelled_at")} for m in page]
    box_total = sum(1 for r in ledger if start <= r["on"] < end)
    return {"items": items, "total": total, "box_total": box_total, "deposit_total": len(live),
            "accounts": sorted({m.get("account_name") for m in moves if m.get("kind") == "deposit" and m.get("account_name")}),
            "stats": _stats(db, org_id, ledger, moves, settings)}


def _insert(db, org_ctx: dict, row: dict) -> dict:
    row = {"id": str(uuid4()), "org_id": org_ctx["org_id"], "created_by": org_ctx.get("id"), "created_at": inv._now_iso(), "region": "", **row}
    db.table("cash_moves").insert(row).execute()
    exp._audit(db, org_ctx["org_id"], org_ctx.get("id"), f"cash.{row['kind']}", row["id"],
               {"amount": row["amount"], "source": row.get("source")})
    return {"id": row["id"]}


def top_up(db, org_ctx: dict, data: dict) -> dict:
    settings, c = _caps(db, org_ctx)
    _need(c, "cash")
    if not settings["petty_cash_on"]:
        raise exp._err("The petty cash box is switched off in settings.", None, "INVALID_TRANSITION", 409)
    amount = exp._amount(data.get("amount"), "amount")
    source = data.get("source")
    if source not in SOURCES["topup"]:
        raise exp._err("Choose where the money is from.", "source")
    if source == "till_cash" and not settings["till_cash_on"]:
        raise exp._err("Paying from the till is switched off in settings.", "source")
    on = _day(data.get("entry_on"))
    exp._guard_till(db, org_ctx["org_id"], source, on.isoformat(), "", "entry_on")
    return _insert(db, org_ctx, {"kind": "topup", "amount": float(amount), "source": source, "entry_on": on.isoformat(),
                                 "note": exp._text(data.get("note"), 300, "note"), "done_by": org_ctx.get("id")})


def count_box(db, org_ctx: dict, data: dict) -> dict:
    settings, c = _caps(db, org_ctx)
    _need(c, "cash")
    if not settings["petty_cash_on"]:
        raise exp._err("The petty cash box is switched off in settings.", None, "INVALID_TRANSITION", 409)
    org_id = org_ctx["org_id"]
    counted = exp._amount(data.get("counted"), "counted", allow_zero=True)
    moves = _moves(db, org_id)
    ledger = _ledger(db, org_id, moves)
    expected = ledger[-1]["left"] if ledger else Decimal("0")
    seen = data.get("expected")
    if seen is not None and inv._money(seen) != expected:   # something was recorded while they were counting
        raise exp._err(f"The box should now have {exp.naira(expected)}. Check your count and save again.", "counted", "CONFLICT", 409)
    first = not any(m.get("kind") == "count" for m in moves)
    diff = counted - expected
    reason = exp._text(data.get("reason"), 300, "reason")
    if diff != 0 and not first and not reason:
        raise exp._err(f"Say why the box is {'short' if diff < 0 else 'over'} by {exp.naira(abs(diff))}.", "reason")
    made = _insert(db, org_ctx, {"kind": "count", "amount": float(diff), "counted": float(counted), "expected": float(expected),
                                 "entry_on": inv.today().isoformat(), "note": reason or ("Opening amount" if first else None),
                                 "done_by": org_ctx.get("id")})
    return {**made, "difference": float(diff)}


def deposit(db, org_ctx: dict, data: dict) -> dict:
    settings, c = _caps(db, org_ctx)
    _need(c, "cash")
    org_id = org_ctx["org_id"]
    amount = exp._amount(data.get("amount"), "amount")
    source = data.get("source")
    if source not in SOURCES["deposit"] or (source == "petty_cash" and not settings["petty_cash_on"]):
        raise exp._err("Choose where the money was taken from.", "source")
    account = exp._text(data.get("account_name"), 60, "account_name")
    if account not in settings["bank_accounts"]:
        raise exp._err("Choose the account it was paid into. Add accounts under Settings." if not settings["bank_accounts"]
                       else "Choose the account it was paid into.", "account_name")
    on = _day(data.get("entry_on"))
    exp._guard_till(db, org_id, source, on.isoformat(), "", "entry_on")
    if source == "petty_cash":
        have = balance(db, org_id)
        if amount > have:
            raise exp._err(f"The petty cash box should only have {exp.naira(have)}.", "amount")
    taken_by = data.get("taken_by") or org_ctx.get("id")
    if taken_by != org_ctx.get("id") and not exp._rows(db.table("users").select("id").eq("org_id", org_id).eq("id", str(taken_by)).limit(1).execute()):
        raise exp._err("Choose someone on your team.", "taken_by")
    return _insert(db, org_ctx, {"kind": "deposit", "amount": float(amount), "source": source, "account_name": account,
                                 "entry_on": on.isoformat(), "note": exp._text(data.get("note"), 300, "note"),
                                 "slip_path": exp._own_path(org_ctx, data.get("slip_path")), "done_by": str(taken_by)})


def cancel(db, org_ctx: dict, move_id: str, reason: str) -> dict:
    _, c = _caps(db, org_ctx)
    _need(c, "cash")
    org_id = org_ctx["org_id"]
    rows = exp._rows(db.table("cash_moves").select("*").eq("org_id", org_id).eq("id", move_id).limit(1).execute())
    if not rows:
        raise exp._err("That entry was not found.", None, "NOT_FOUND", 404)
    m = rows[0]
    if m.get("cancelled_at"):
        raise exp._err("That entry is already cancelled.", None, "INVALID_TRANSITION", 409)
    if m.get("kind") in ("advance", "advance_back"):
        raise exp._err("This is a salary advance. Change it under HR > Advances.", None, "INVALID_TRANSITION", 409)
    if m.get("kind") == "count":
        raise exp._err("A count can't be cancelled. Count the box again instead.", None, "INVALID_TRANSITION", 409)
    why = exp._text(reason, 300, "reason", "Say why you are cancelling it.")
    exp._guard_till(db, org_id, m.get("source"), m.get("entry_on"), m.get("region") or "", "reason")
    db.table("cash_moves").update({"cancelled_by": org_ctx.get("id"), "cancelled_at": inv._now_iso(), "cancel_reason": why}) \
        .eq("org_id", org_id).eq("id", move_id).execute()
    exp._audit(db, org_id, org_ctx.get("id"), "cash.cancelled", move_id, {"reason": why})
    return {"id": move_id}


def till_moves(db, org_id: str, day: str, region: str = "") -> list:
    """Cash that left the till without being spent (to the bank, or into the petty cash box), for end of day."""
    q = db.table("cash_moves").select("*").eq("org_id", org_id).eq("source", "till_cash").eq("entry_on", day)
    if region:
        q = q.eq("region", region)
    rows = [m for m in exp._rows(q.order("created_at").limit(1000).execute()) if not m.get("cancelled_at")]
    names = inv.staff_names(db, org_id, [m.get("done_by") or m.get("created_by") for m in rows])

    def what(m):
        if m.get("kind") == "advance":
            return f"Salary advance · {m.get('note') or ''}"
        if m.get("kind") == "advance_back":
            return f"Advance paid back · {m.get('note') or ''}"
        return f"Taken to {m.get('account_name') or 'the bank'}" if m.get("kind") == "deposit" else "Top up petty cash"
    # money paid back INTO the till is a minus here, so the till is expected to hold more
    return [{"id": m["id"], "what": what(m), "who": names.get(m.get("done_by") or m.get("created_by")),
             "amount": float(-inv._money(m.get("amount")) if m.get("kind") == "advance_back" else inv._money(m.get("amount")))} for m in rows]
