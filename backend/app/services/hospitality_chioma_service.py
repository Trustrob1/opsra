"""
backend/app/services/hospitality_chioma_service.py
HOSP-3c - Chioma (the AI agent on web chat and WhatsApp) for hotels and shortlets: room availability and prices, and the booking link.

Two parts, both additive and safe for every other business (they do nothing unless the business is a hotel with online booking on):
  prompt_block(db, org_id)  - facts for the system prompt: property, check-in/out times, room types with "from" prices, policy, booking link.
  answer(db, org_id, data)  - when the model asks (data.check_rooms = {check_in, check_out, adults, children, property}),
                              the backend works out the real availability and writes the message. The model never states availability,
                              totals or deposits itself, and never holds or confirms a booking: the guest books and pays on the link.
Never raises: on any problem it returns "" / None and Chioma carries on normally.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any, Optional

from app.services import hospitality_online_service as online
from app.services import hospitality_service as hosp
from app.services import reservation_service as rs
from app.services.ai_service import sanitise_for_prompt

logger = logging.getLogger(__name__)
MAX_PROPERTIES = 3


def _money(kobo: Any) -> str:
    return f"₦{int(kobo or 0) / 100:,.0f}" if int(kobo or 0) % 100 == 0 else f"₦{int(kobo or 0) / 100:,.2f}"


def _open_properties(db, org_id: str) -> list:
    if hosp.get_vertical(db, org_id) != "hospitality":
        return []
    return [p for p in hosp.list_properties(db, org_id) if p.get("online_booking_enabled") and p.get("public_slug")][:MAX_PROPERTIES]


def prompt_block(db, org_id: str, today: Optional[date] = None, web: bool = False) -> str:
    try:
        props = _open_properties(db, org_id)
        if not props:
            return ""
        today = today or rs.today_for(props[0])
        lines = [
            "HOTEL BOOKINGS: you also answer questions about rooms for this business. Facts below come from the business's own system.",
            f"Today's date is {today.isoformat()}. Work out dates the guest gives you (for example 'this Friday') from it.",
        ]
        for p in props:
            st = {**hosp.SETTING_DEFAULTS, **hosp.ensure_settings(db, org_id, p["id"])}
            types = hosp.list_unit_types(db, org_id, p["id"])
            lines.append(f"- {sanitise_for_prompt(p.get('name') or '', max_length=100)} (booking page id: {p['public_slug']}); "
                         f"check-in from {st['check_in_time']}, check-out by {st['check_out_time']}. {online._policy_text(st)}")
            for t in types[:12]:
                lines.append(f"    Room type {sanitise_for_prompt(t.get('name') or '', max_length=60)}: sleeps up to {t.get('max_guests')}, "
                             f"from {_money(t.get('base_rate_kobo'))} a night (special dates can cost more).")
        lines.append(
            "RULES FOR ROOMS: (1) When the guest gives dates (check-in and check-out) and wants to know if rooms are free or what they cost, "
            + (("put \"check_rooms\": {\"check_in\": \"YYYY-MM-DD\", \"check_out\": \"YYYY-MM-DD\", \"adults\": N, "
             "\"children\": N, \"property\": \"<booking page id>\"} in your JSON reply. ") if web else
            ("use the respond action and put data.check_rooms = {\"check_in\": \"YYYY-MM-DD\", \"check_out\": \"YYYY-MM-DD\", \"adults\": N, "
             "\"children\": N, \"property\": \"<booking page id>\"}. ")) +
            "The system then writes the real availability and prices and adds the booking "
            "link, so keep your own message to one short friendly line. (2) If you do not have both dates, ask for the check-in date, "
            "check-out date and how many guests. (3) Never say a room is available or full, never work out a total or a deposit, and never say a "
            "room is held or booked: guests book and pay themselves on the booking page. (4) You may share the facts above (times, policy, "
            "'from' prices, room sizes). (5) Cancelling, changing dates, refunds, early check-in, extra beds, groups, events and anything not "
            "above: " + ("set handoff to true as usual" if web else "use the escalate action as usual") + ". (6) Never mention room numbers.")
        return "\n".join(lines)
    except Exception:
        logger.warning("hotel prompt block failed org=%s", org_id, exc_info=True)
        return ""


def _pick(props: list, wanted: Any) -> Optional[dict]:
    w = str(wanted or "").strip().lower()
    return next((p for p in props if str(p.get("public_slug")).lower() == w), None) or (props[0] if len(props) == 1 else None)


def _compact(prop: dict, res: dict, base: str) -> str:
    """The web chat's version: short enough for a chat bubble, still all system-written facts."""
    nights = res["nights"]
    free = [t for t in res["types"] if t["available"]]
    head = f"{prop['name']}, {online._nice(res['check_in'])} to {online._nice(res['check_out'])} ({nights} night{'s' if nights != 1 else ''}): "
    parts = [f"{t['name']} {_money(t['total_kobo'])}" + (" (few left)" if t["few_left"] else "") for t in free]
    gone = [t["name"] for t in res["types"] if not t["available"]]
    body = (", ".join(parts) if parts else "no rooms free") + "." + (f" Not available: {', '.join(gone)}." if gone and parts else "")
    link = f"{base}?check_in={res['check_in']}&check_out={res['check_out']}"
    tail = ("\nBook and pay a deposit here: " if free else "\nJoin the waiting list or try other dates here: ") + link
    return (head + body + tail)[:700]


def answer(db, org_id: str, data: dict, compact: bool = False) -> Optional[str]:
    """The message to send in place of the model's own words, or None when this is not a room question (or cannot be answered)."""
    ask = (data or {}).get("check_rooms")
    if not isinstance(ask, dict):
        return None
    try:
        props = _open_properties(db, org_id)
        prop = _pick(props, ask.get("property"))
        if not prop:
            return None
        slug = prop["public_slug"]
        base = f"{online.public_base()}/stay/{slug}"
        try:
            res = online.search(db, slug, str(ask.get("check_in") or ""), str(ask.get("check_out") or ""),
                                max(1, int(ask.get("adults") or 1)), max(0, int(ask.get("children") or 0)))
        except hosp.HospError as e:
            return f"I couldn't check those dates: {e.message} You can also pick dates yourself here: {base}"
        nights = res["nights"]
        if compact:
            return _compact(prop, res, base)
        out = [f"{prop['name']}, {online._nice(res['check_in'])} to {online._nice(res['check_out'])} ({nights} night{'s' if nights != 1 else ''}):"]
        free = [t for t in res["types"] if t["available"]]
        for t in res["types"]:
            if t["available"]:
                out.append(f"• {t['name']}: {_money(t['total_kobo'])} in total ({_money(t['per_night_kobo'])} a night), deposit {_money(t['deposit_kobo'])}"
                           + (" - only a few left" if t["few_left"] else ""))
            else:
                nxt = f" (free from {online._nice(t['next_available'])})" if t.get("next_available") else ""
                out.append(f"• {t['name']}: not available for these dates{nxt}")
        link = f"{base}?check_in={res['check_in']}&check_out={res['check_out']}"
        out.append("")
        out.append(("You can book and pay the deposit here, and your room is held while you pay: " if free else
                    "If you like, join the waiting list for a room that opens up, or try other dates, here: ") + link)
        out.append(res["policy"])
        return "\n".join(out)[:1500]
    except Exception:
        logger.warning("hotel availability answer failed org=%s", org_id, exc_info=True)
        return None
