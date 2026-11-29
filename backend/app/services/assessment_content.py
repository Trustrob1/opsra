"""
app/services/assessment_content.py
----------------------------------
ASSESS-1 — the Business Health Check (trustrobert.com/assessment): questions, approved recommendations, scoring and
email wording. The server scores the answers again itself, so nothing typed on the page ends up in an email except the
visitor's own first name and business name (both escaped). Keep QUESTIONS and REC in step with the page and the
"Business Health Check: lead magnet content" doc.

No outcome is promised anywhere in this wording (consultancy rule).
"""
from __future__ import annotations

import html
import re
from typing import Optional
from urllib.parse import quote, urlencode

# Generated from trustrobert.com/assessment/index.html and the approved content doc. Keep both in step.
QUESTIONS = [  # id, pillar, impact, leak name
    ("S1", "S", "High", "Lost follow-up"),
    ("S2", "S", "High", "Slow replies"),
    ("S3", "S", "High", "No live view"),
    ("S4", "S", "Medium", "Running blind"),
    ("S5", "S", "Medium", "No clear owner"),
    ("S6", "S", "Medium", "Work lives in people’s heads"),
    ("T1", "T", "High", "Scattered customer records"),
    ("T2", "T", "High", "WhatsApp chaos"),
    ("T3", "T", "Medium", "Manual repetition"),
    ("T4", "T", "Medium", "Manual reporting"),
    ("T5", "T", "Medium", "No 24-hour front door"),
    ("T6", "T", "Low", "AI left on the table"),
    ("P1", "P", "High", "Everything runs through you"),
    ("P2", "P", "High", "Unclear roles"),
    ("P3", "P", "Medium", "Problems surface late"),
    ("P4", "P", "Medium", "No feedback rhythm"),
    ("P5", "P", "Medium", "Unplanned onboarding"),
    ("P6", "P", "Low", "Customer pressure lands on you"),
]
REC = {  # id: (what it usually costs, fix this week, how I help)
    "S1": ("Interested customers go cold and buy elsewhere, often after one unanswered message.",
           "List every open enquiry from the last 30 days and give each one a next step and a date.",
           "A lead pipeline where every enquiry has an owner and a reminder, so none slips."),
    "S2": ("Customers who wait hours often buy from whoever replies first.",
           "Write five saved replies for your most common questions and pin them in WhatsApp Business.",
           "Instant first replies that answer common questions and pass real buyers to your team."),
    "S3": ("Decisions wait for someone to count or check, and stock-outs surprise you.",
           "Pick the one number you ask about most and have it updated in a shared sheet every evening.",
           "A simple live view of sales, stock or bookings that updates as you sell."),
    "S4": ("Problems show up at month end when they are harder to fix.",
           "Choose three numbers (for example sales, enquiries, costs) and review them every Monday for 10 minutes.",
           "A short weekly report with the few numbers that matter for your business."),
    "S5": ("Tasks fall between people and customers get passed around.",
           "For each recurring task, write one name next to it and share the list with the team.",
           "A clear ownership map and a task system that shows who is on what."),
    "S6": ("When someone is away or leaves, work stops or quality drops.",
           "Ask your most relied-on staff member to write down the steps of one task they do every week.",
           "Simple written procedures for your key tasks, in language your team actually uses."),
    "T1": ("You can’t see who bought what, who to follow up, or who your best customers are.",
           "Export contacts from phones and chats into one shared sheet with name, number and last purchase.",
           "One customer record system (CRM) with history, follow-ups and payments in one place."),
    "T2": ("Messages get missed when one phone is busy, off or with someone on leave.",
           "Move business chats to WhatsApp Business and set labels for New, Waiting and Done.",
           "A shared WhatsApp setup where several people reply from one number and nothing is lost."),
    "T3": ("Staff spend hours on messages a system could send, and some get forgotten.",
           "Note every message you send more than five times a week. Those are your automation list.",
           "Automatic confirmations, reminders and receipts that go out on time without anyone typing."),
    "T4": ("Days of copying and pasting each month, with errors that are hard to spot.",
           "Time how long your next monthly report takes. That number is your case for fixing it.",
           "Reports drafted with Claude in your own format, checked by you, in a fraction of the time."),
    "T5": ("Customers who look for you after hours, or online, can’t find you or reach you.",
           "Make sure your Google Business profile has your hours, number, photos and a WhatsApp link.",
           "A website that answers questions, takes enquiries or orders, and works while you sleep."),
    "T6": ("Your team spends time on drafting and checking that AI could speed up, or uses it with no rules.",
           "Write a one-page note on what staff may and may not put into AI tools.",
           "Practical AI training for your team and set-ups built around your real tasks."),
    "P1": ("You become the bottleneck, and the business can’t grow past your hours.",
           "For one week, write down every question you’re asked. Most can become a rule or a written answer.",
           "A delegation plan and coaching to move decisions off your desk, step by step."),
    "P2": ("People guess what good work looks like, so results vary and frustration builds.",
           "Write three lines for each role: what they own, what good looks like, and how it’s checked.",
           "Clear role descriptions and simple measures, agreed with your team."),
    "P3": ("Small issues grow into big ones before anyone speaks up.",
           "In your next team meeting, ask “What’s not working?” and thank people for every answer.",
           "Workshops on workplace communication and emotional intelligence that make speaking up normal."),
    "P4": ("Good staff feel unseen, and weak habits never get corrected early.",
           "Book a 15-minute one-to-one with each team member this month.",
           "A simple feedback routine and coaching for managers on giving feedback well."),
    "P5": ("New staff take longer to become useful and pick up bad habits.",
           "List what a new person must know in week one, and who teaches each part.",
           "A structured onboarding plan and training materials for your roles."),
    "P6": ("You get pulled into every difficult conversation, and staff confidence stays low.",
           "Write down how you handle your three most common complaints, and share it with staff.",
           "Customer-handling and emotional intelligence training for front-line staff."),
}

QIDS = {q[0] for q in QUESTIONS}
QMAP = {q[0]: q for q in QUESTIONS}
PILLAR = {"S": "Systems", "T": "Technology", "P": "People"}
IMPACT = {"High": 0, "Medium": 1, "Low": 2}
BANDS = [
    (75, "strong", "Running well", "Your basics are strong. The next gains come from tightening a few leaks."),
    (50, "leak", "Leaking", "You have a working base, but some leaks are costing you time and customers."),
    (0, "need", "Needs attention", "Too much depends on effort and memory. A few fixes would make a big difference."),
]
TYPES = {"retail": "retail", "service": "service", "realestate": "real estate", "other": ""}
TEAMS = {"solo", "2-5", "6-20", "21-50", "50+"}
BIG_TEAMS = {"6-20", "21-50", "50+"}
TIMINGS = {"this_month", "three_months", "exploring"}
SOON = {"this_month", "three_months"}
ROYAL_REST_LEAKS = {"S1", "S2", "T1", "T2", "T3"}

SIGN_OFF = ("Trust Robert\nBusiness Operations & Technology Consultant\n"
            "Better systems. Smarter technology. More effective people. Stronger businesses.")
PRIVACY_URL = "https://trustrobert.com/privacy/"


# ── Scoring (same rules as the page) ────────────────────────────────────────

def clean_answers(raw, team: Optional[str]) -> dict:
    """Only known question ids; values 0/1/2, or 'na' on People questions when the team is 'solo'."""
    out = {}
    if not isinstance(raw, dict):
        return out
    for k, v in raw.items():
        if k not in QIDS:
            continue
        if v == "na" and team == "solo" and QMAP[k][1] == "P":
            out[k] = "na"
        elif isinstance(v, int) and not isinstance(v, bool) and v in (0, 1, 2):
            out[k] = v
    return out


def _js_round(x: float) -> int:
    """Math.round, so the email matches the score the visitor saw (Python's round() is banker's rounding)."""
    import math
    return int(math.floor(x + 0.5))


def score(answers: dict, business_type: Optional[str]) -> Optional[dict]:
    """{overall, pillars, band (key,name,line), top [{id,name,answer,cost,week,help}], strongest}. None if unscorable."""
    pil = {"S": [0, 0], "T": [0, 0], "P": [0, 0]}
    for qid, p, _imp, _name in QUESTIONS:
        a = answers.get(qid)
        if a is None or a == "na":
            continue
        pil[p][0] += a
        pil[p][1] += 2
    ps = {k: (_js_round(v[0] / v[1] * 100) if v[1] else None) for k, v in pil.items()}
    used = [v for v in ps.values() if v is not None]
    if not used:
        return None
    overall = _js_round(sum(used) / len(used))
    band = next(b for b in BANDS if overall >= b[0])
    boost = business_type in ("retail", "service")
    weak = []
    for qid, p, imp, _name in QUESTIONS:
        a = answers.get(qid)
        if a in (0, 1):
            weak.append(((a, IMPACT[imp], 0 if (boost and qid in ("S2", "T2")) else 1, ps[p]), qid, a))
    weak.sort(key=lambda w: w[0])          # stable, like the page's sort on the same keys
    top = []
    for _k, qid, a in weak[:3]:
        cost, week, help_ = REC[qid]
        if a == 1:
            cost = re.sub(r"\boften\b", "sometimes", cost, count=1)
        top.append({"id": qid, "name": QMAP[qid][3], "answer": "no" if a == 0 else "sometimes",
                    "cost": cost, "week": week, "help": help_})
    vals = [k for k in ("S", "T", "P") if ps[k] is not None]
    strongest = next((k for k in vals if all(o == k or ps[k] > ps[o] for o in vals)), None)
    return {"overall": overall, "pillars": ps, "band": {"key": band[1], "name": band[2], "line": band[3]},
            "top": top, "strongest": strongest}


def priority(overall: int, team: Optional[str], timing: Optional[str]) -> str:
    """hot = all three of: score under 60, team of 6+, fixing it this month or within 3 months; warm = any two."""
    hits = sum([overall < 60, team in BIG_TEAMS, timing in SOON])
    return "hot" if hits == 3 else "warm" if hits == 2 else "nurture"


# ── Email wording ───────────────────────────────────────────────────────────

def _e(s) -> str:
    return html.escape(str(s or ""), quote=True)


def book_url(page: str, sub: dict) -> str:
    """Opens Chioma on the assessment page with the visitor's score and biggest leak already in the message."""
    top = sub.get("top_leaks") or []
    q = {"review": "1", "sc": str(int(sub.get("score") or 0)), "chioma": "assessment"}
    if top:
        q["lk"] = top[0]
    return f"{page}?{urlencode(q)}"


def _type_words(btype: Optional[str]) -> str:
    return TYPES.get(btype or "", "") or "growing"


def _letter(paras: list, button: Optional[tuple], stop_url: str) -> tuple:
    """(html, text) for a plain, letter-style email. paras are (kind, value) with kind 'p' (plain text) or 'raw' (safe html)."""
    h, t = [], []
    for kind, v in paras:
        if kind == "raw":
            h.append(v[0]); t.append(v[1])
        else:
            h.append(f'<p style="margin:0 0 14px">{_e(v).replace(chr(10), "<br>")}</p>'); t.append(v)
    if button:
        label, url = button
        h.append(f'<p style="margin:20px 0"><a href="{_e(url)}" style="background:#1F3FD6;color:#fff;text-decoration:none;'
                 f'padding:12px 20px;border-radius:8px;font-weight:bold;display:inline-block">{_e(label)}</a></p>')
        t.append(f"{label}: {url}")
    h.append(f'<p style="margin:24px 0 0">{_e(SIGN_OFF).replace(chr(10), "<br>")}</p>')
    t.append(SIGN_OFF)
    foot = ("You're receiving this because you took the Business Health Check on trustrobert.com.")
    h.append(f'<p style="margin:28px 0 0;font-size:12px;color:#777">{_e(foot)} '
             f'<a href="{_e(stop_url)}" style="color:#777">Unsubscribe</a> · <a href="{PRIVACY_URL}" style="color:#777">Privacy policy</a></p>')
    t.append(f"{foot}\nUnsubscribe: {stop_url}\nPrivacy policy: {PRIVACY_URL}")
    body = ('<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1d2433;max-width:580px">'
            + "".join(h) + "</div>")
    return body, "\n\n".join(t)


def report_email(sub: dict, result: dict, page: str, stop_url: str) -> tuple:
    """Day 0. (subject, html, text)."""
    first = sub["first_name"]
    biz = sub.get("business_name") or "your business"
    ps = result["pillars"]
    paras = [("p", f"Hi {first},"),
             ("p", f"Thanks for taking the Business Health Check. Here's what your answers say about {biz}.")]
    line = f'Your score: {result["overall"]}/100 · {result["band"]["name"]}'
    pl = " · ".join(f"{PILLAR[k]} {ps[k]}" for k in ("S", "T", "P") if ps[k] is not None)
    paras.append(("raw", (f'<p style="margin:0 0 14px;padding:14px 16px;background:#F4F6FD;border:1px solid #DCE2F7;border-radius:10px">'
                          f'<strong style="font-size:18px">{_e(line)}</strong><br>{_e(result["band"]["line"])}<br>'
                          f'<span style="color:#56607A">{_e(pl)}</span></p>',
                          f'{line}\n{result["band"]["line"]}\n{pl}')))
    if ps.get("P") is None:
        paras.append(("p", "You don't have a team yet, so People isn't scored. When you hire your first person, write down "
                           "what they own and how good work is checked before they start. It saves months of guessing."))
    if result.get("strongest"):
        paras.append(("p", f'Your strongest area: {PILLAR[result["strongest"]]}. You already have good habits here, '
                           "so build the other areas on top of them."))
    if result["top"]:
        paras.append(("raw", ('<h3 style="font-size:16px;margin:22px 0 10px">Your top fixes</h3>', "YOUR TOP FIXES")))
        for i, f in enumerate(result["top"], 1):
            paras.append(("raw", (
                f'<p style="margin:0 0 16px"><strong>{i}. {_e(f["name"])}</strong><br>'
                f'<b>What it usually costs:</b> {_e(f["cost"])}<br>'
                f'<b>Fix this week:</b> {_e(f["week"])}<br>'
                f'<b>What a proper fix looks like:</b> {_e(f["help"])}</p>',
                f'{i}. {f["name"]}\nWhat it usually costs: {f["cost"]}\nFix this week: {f["week"]}\n'
                f'What a proper fix looks like: {f["help"]}')))
        paras.append(("p", "Where to start\nStart with fix 1 this week. It's the one most likely to give you time or customers back "
                           "quickly. Small changes, done consistently, move this score more than big projects done once."))
    else:
        paras.append(("p", "You answered yes across the board. The next step is keeping it that way as you grow: review the same "
                           "few numbers every week, and write down how key tasks are done before the people who do them get busier."))
    paras.append(("p", "Want a second pair of eyes? I'll go through your results with you in a free 15-minute review and point out "
                       "what I'd fix first. No obligation."))
    subject = f'{first}, your Business Health Check results ({result["overall"]}/100)'
    return (subject,) + _letter(paras, ("Book my free review", book_url(page, sub)), stop_url)


DAY2 = {
    "retail": ("replying to product questions fast",
               "Most retail enquiries come in on WhatsApp or Instagram, and most ask the same few things: price, sizes, "
               "delivery. A buyer who waits hours often buys from whoever answers first.\n\n"
               "A 15-minute start: write saved replies for your five most common questions, and put the price list in one "
               "of them. Then check how long your last ten replies took."),
    "service": ("following up every enquiry until it becomes a booking or a clear no",
                "Enquiries that never get a second message are the quietest loss in a service business. Nobody "
                "complains; they simply book elsewhere.\n\n"
                "A 15-minute start: list every enquiry from the last two weeks that didn't book, and send each one a short, "
                "friendly check-in. Then decide who owns follow-up from now on."),
    "realestate": ("replying to new leads before they call another agent",
                   "Property leads from adverts usually contact more than one agent. The first useful reply wins most "
                   "of the viewings.\n\n"
                   "A 15-minute start: write one reply for new leads that confirms the property, asks their budget and "
                   "offers two viewing times. Save it, and use it for every new lead this week."),
    "": ("giving every task and customer request one named owner",
         "When a request belongs to \"everyone\", it often belongs to no one. Customers get passed around and things "
         "fall through.\n\n"
         "A 15-minute start: list the tasks that come up every week, write one name next to each, and share the "
         "list with your team."),
}


def day1_whatsapp(sub: dict) -> str:
    leak = (QMAP[sub["top_leaks"][0]][3].lower() if sub.get("top_leaks") else None)
    words = _type_words(sub.get("business_type"))
    mid = f" Your biggest leak was {leak}, which is common for {words} businesses." if leak else ""
    return (f"Hi {sub['first_name']}, it's Trust Robert. I saw you took the Business Health Check and scored {sub['score']}."
            f"{mid} If you'd like, I can go through your results with you in a free 15-minute review. Just reply here.")


def day2_email(sub: dict, page: str, stop_url: str) -> tuple:
    words = TYPES.get(sub.get("business_type") or "", "")
    fix, body = DAY2.get(sub.get("business_type") if words else "", DAY2[""])
    subject = f"The fix most {words + ' ' if words else ''}businesses start with"
    paras = [("p", f"Hi {sub['first_name']},"),
             ("p", f"In the businesses I work with, the first fix is usually {fix}. Here's why it matters and a 15-minute way to start."),
             ("p", body),
             ("p", "If you've already done this week's fix from your report, reply and tell me how it went. I read every reply.")]
    return (subject,) + _letter(paras, None, stop_url)


def day5_email(sub: dict, page: str, stop_url: str) -> tuple:
    lid = (sub.get("top_leaks") or [None])[0]
    if not lid:
        return None
    name = QMAP[lid][3]
    subject = f'How one business fixed "{name.lower()}"'
    paras = [("p", f"Hi {sub['first_name']},")]
    if lid in ROYAL_REST_LEAKS:
        paras += [("p", "Royal Rest Mattress gets a steady stream of WhatsApp messages from its ads, and most ask the same thing: "
                        "what sizes do you have, and how much? Answering each one by hand meant slow replies and buyers lost along the way."),
                  ("p", "Now a WhatsApp assistant answers those questions straight away, day or night, with the right sizes and prices. "
                        "Serious buyers are passed to a sales rep automatically, and new leads are shared fairly across the team so "
                        "none sit waiting. The team spends its time on real buyers instead of repeating price lists."),
                  ("p", f"If {name.lower()} is costing you customers too, the same approach can be shaped around how your business works.")]
    else:
        cost, week, help_ = REC[lid]
        paras += [("p", f"Your biggest leak was {name.lower()}. Here's how it usually gets fixed, step by step."),
                  ("p", f"1. See it clearly. {cost}"),
                  ("p", f"2. Start small this week. {week}"),
                  ("p", f"3. Make it stick. {help_}")]
    paras.append(("p", "If you'd like to talk it through, the free 15-minute review is still open."))
    return (subject,) + _letter(paras, ("Book my free review", book_url(page, sub)), stop_url)


def day7_email(sub: dict, page: str, stop_url: str) -> tuple:
    lid = (sub.get("top_leaks") or [None])[0]
    leak = QMAP[lid][3].lower() if lid else "anything in your results"
    paras = [("p", f"Hi {sub['first_name']},"),
             ("p", f"A week ago you scored {sub['score']} on the Business Health Check. If {leak} is still costing you time or "
                   "customers, I'd be glad to look at it with you. In a free 15-minute review I'll go through your answers and tell "
                   "you what I'd fix first.")]
    after = [("p", "If you'd like to go further, there are two paid options: a 45-minute in-depth review (₦50,000), where we go "
                   "through every weak area and agree a fix plan, or a 1-hour focused session (₦100,000) on one problem you want "
                   "solved. Both can be booked through the same link."),
             ("p", "If now isn't the right time, no problem. You can retake the check any time to see your progress.")]
    subject = "Shall we go through your results?"
    return (subject,) + _letter(paras + after, ("Book my free review", book_url(page, sub)), stop_url)
