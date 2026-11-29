"""
tests/unit/test_assessment_1.py
-------------------------------
ASSESS-1: Business Health Check — server scoring, validation, submit (lead, report email, hot alert),
follow-up sequence (booked / unsubscribe / retake stops), the public routes (text/plain CORS-safe POST), wiring.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app.services import assessment_content as content
from app.services import assessment_service as svc

ORG = "00000000-0000-0000-0000-0000000000aa"
KEY = "wc_TESTKEY12345"
ORIGIN = "https://trustrobert.com"


class _Q:
    def __init__(self, db, name):
        self.db, self.name = db, name
        self.filters, self.op, self.payload, self._limit, self._order = [], "select", None, None, None

    def select(self, *_a, **_k): return self
    def insert(self, row): self.op, self.payload = "insert", row; return self
    def update(self, row): self.op, self.payload = "update", row; return self
    def _f(self, k, c, v): self.filters.append((k, c, v)); return self
    def eq(self, c, v): return self._f("eq", c, v)
    def lte(self, c, v): return self._f("lte", c, v)
    def gte(self, c, v): return self._f("gte", c, v)
    def is_(self, c, v): return self._f("is", c, v)
    def order(self, col, desc=False, **_k): self._order = (col, desc); return self
    def limit(self, n): self._limit = n; return self

    def _match(self, r):
        for k, c, v in self.filters:
            x = r.get(c)
            if k == "eq" and x != v: return False
            if k == "is" and not ((x is None) if v == "null" else (x is not None)): return False
            if k == "lte" and not (x is not None and str(x) <= str(v)): return False
            if k == "gte" and not (x is not None and str(x) >= str(v)): return False
        return True

    def execute(self):
        rows = self.db.tables.setdefault(self.name, [])
        if self.op == "insert":
            it = dict(self.payload); it.setdefault("id", str(uuid.uuid4())); rows.append(it)
            return SimpleNamespace(data=[dict(it)])
        if self.op == "update":
            hit = [r for r in rows if self._match(r)]
            for r in hit: r.update(self.payload)
            return SimpleNamespace(data=[dict(r) for r in hit])
        hit = [dict(r) for r in rows if self._match(r)]
        if self._order: hit.sort(key=lambda r: str(r.get(self._order[0]) or ""), reverse=self._order[1])
        if self._limit: hit = hit[: self._limit]
        return SimpleNamespace(data=hit)


class FakeDB:
    def __init__(self): self.tables = {}
    def table(self, name): return _Q(self, name)


def _answers(**over):
    a = {q[0]: 2 for q in content.QUESTIONS}
    a.update(over)
    return a


def _body(**over):
    b = {"first_name": "Ada", "email": "Ada@Example.com", "whatsapp": "0803 123 4567", "business_name": "Ada Stores",
         "business_type": "retail", "team_size": "6-20", "timing": "this_month",
         "answers": _answers(S2=0, T2=1, P1=0, S1=0, S3=0, T1=0, P2=0, S4=0, S5=0),
         "score": 100, "band": "strong", "top_leaks": ["X9"], "consent": True, "source": {"utm_source": "fb"},
         "page": "https://evil.example/", "website": ""}
    b.update(over)
    return b


@pytest.fixture
def env(monkeypatch):
    monkeypatch.setenv("SECRET_KEY", "test-secret")
    monkeypatch.setenv("RESEND_API_KEY", "x")
    sent = []
    notes = []
    db = FakeDB()
    lead_ids = []

    def fake_create(db=None, org_id=None, user_id=None, payload=None, **kw):
        lid = str(uuid.uuid4()); lead_ids.append((lid, payload, kw))
        db.tables.setdefault("leads", []).append({"id": lid, "org_id": org_id, "email": payload.email, "deleted_at": None})
        return {"id": lid}

    with patch.object(svc, "send_email", side_effect=lambda to, s, h, t: sent.append((to, s, h, t)) or True), \
         patch("app.services.lead_service.create_lead", side_effect=fake_create), \
         patch("app.services.lead_service.write_timeline_event"), \
         patch("app.services.funnel_service._find_org_lead", return_value=None), \
         patch("app.services.funnel_service.notify_managers", side_effect=lambda *a, **k: notes.append(a)), \
         patch("app.services.chat_pause_service._owner_emails", return_value=["owner@trustrobert.com"]), \
         patch("app.services.webchat_service.get_or_create_key", return_value=KEY):
        yield SimpleNamespace(db=db, sent=sent, notes=notes, leads=lead_ids)


# ── Scoring ────────────────────────────────────────────────────────────────

def test_score_matches_page_rules():
    r = content.score(_answers(S2=0, T2=1, P1=0, S4=1), "retail")
    assert r["overall"] == 83 and r["pillars"] == {"S": 75, "T": 92, "P": 83}
    assert [t["id"] for t in r["top"]] == ["S2", "P1", "T2"]          # No before Sometimes; S2 boosted for retail
    assert r["strongest"] == "T" and r["band"]["key"] == "strong"


def test_sometimes_softens_often_and_no_team_skips_people():
    r = content.score(_answers(S1=1, P1="na", P2="na", P3="na", P4="na", P5="na", P6="na"), "other")
    assert r["pillars"]["P"] is None
    assert "sometimes after one unanswered" in r["top"][0]["cost"]


def test_priority():
    assert content.priority(55, "6-20", "this_month") == "hot"
    assert content.priority(55, "solo", "three_months") == "warm"
    assert content.priority(80, "solo", "exploring") == "nurture"


def test_clean_answers_only_known_ids_and_na_for_solo_people():
    a = content.clean_answers({"S1": 2, "ZZ": 2, "S2": "na", "P1": "na", "T1": 3, "T2": True}, "solo")
    assert a == {"S1": 2, "P1": "na"}
    assert content.clean_answers({"P1": "na"}, "2-5") == {}


# ── Validation ─────────────────────────────────────────────────────────────

def test_validate_rescores_and_ignores_page_values():
    clean, err = svc.validate(_body())
    assert err is None
    s = clean["sub"]
    assert s["email"] == "ada@example.com" and s["whatsapp"] == "2348031234567"
    assert s["score"] != 100 and "X9" not in s["top_leaks"] and s["page"] == svc.PAGE_DEFAULT
    assert s["priority"] == "hot"


@pytest.mark.parametrize("over,msg", [
    ({"email": "nope"}, "email address"), ({"consent": False}, "tick the box"),
    ({"first_name": " "}, "first name"), ({"answers": {"S1": 2}}, "answer the questions"),
])
def test_validate_errors(over, msg):
    _c, err = svc.validate(_body(**over))
    assert msg in err


def test_names_cannot_inject_html():
    clean, _ = svc.validate(_body(first_name="<b>Ada</b>", business_name='"><script>x</script>'))
    subject, html_body, _t = content.report_email(clean["sub"], clean["result"], svc.PAGE_DEFAULT, "https://u")
    assert "<script>" not in html_body and "<b>Ada" not in html_body


# ── Submit ─────────────────────────────────────────────────────────────────

def test_submit_creates_lead_saves_and_emails_report(env):
    clean, _ = svc.validate(_body())
    res = svc.submit(env.db, ORG, KEY, clean, "iph")
    assert res["emailed"] is True
    row = env.db.tables["assessment_submissions"][0]
    assert row["lead_id"] == env.leads[0][0] and row["next_step"] == 1 and row["report_sent_at"]
    assert env.leads[0][2]["entry_path"] == "assessment"
    to, subject, html_body, text = env.sent[0]
    assert to == "ada@example.com" and subject.startswith("Ada, your Business Health Check results")
    assert "Slow replies" in text and "What a proper fix looks like" in text
    assert f"/public/assessment/{KEY}/stop?t=" in text
    assert "review=1" in text and "lk=S2" in text
    # hot: in-app note + email to the owner with a ready WhatsApp link
    assert env.notes and env.notes[0][2].startswith("Hot lead")
    hot = [m for m in env.sent if m[0] == "owner@trustrobert.com"]
    assert hot and "wa.me/2348031234567" in hot[0][3]


def test_submit_without_whatsapp_starts_at_day2_and_no_owner_email_for_nurture(env):
    clean, _ = svc.validate(_body(whatsapp="", team_size="solo", timing="exploring"))
    svc.submit(env.db, ORG, KEY, clean, None)
    row = env.db.tables["assessment_submissions"][0]
    assert row["next_step"] == 2
    assert not [m for m in env.sent if m[0] == "owner@trustrobert.com"]


def test_retake_stops_older_sequence_and_matches_lead(env):
    clean, _ = svc.validate(_body())
    svc.submit(env.db, ORG, KEY, clean, None)
    svc.submit(env.db, ORG, KEY, clean, None)
    a, b = env.db.tables["assessment_submissions"]
    assert a["stop_reason"] == "retaken" and b.get("stopped_at") is None
    assert len(env.leads) == 1 and a["lead_id"] == b["lead_id"]


# ── Follow-ups ─────────────────────────────────────────────────────────────

def _make_due(env, **over):
    clean, _ = svc.validate(_body(**over))
    svc.submit(env.db, ORG, KEY, clean, None)
    row = env.db.tables["assessment_submissions"][-1]
    past = datetime.now(timezone.utc) - timedelta(days=10)
    row["created_at"] = past.isoformat(); row["next_due_at"] = past.isoformat()
    env.sent.clear(); env.notes.clear()
    return row


def test_sequence_runs_day1_to_day7_then_finishes(env):
    row = _make_due(env)
    svc.run_followups(env.db)                                   # Day 1: owner reminder, nothing to the visitor
    assert env.notes and "WhatsApp" in env.notes[0][2] and not env.sent
    for _ in range(3):
        row["next_due_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
        svc.run_followups(env.db)
    subjects = [m[1] for m in env.sent]
    assert subjects == ["The fix most retail businesses start with", 'How one business fixed "slow replies"',
                        "Shall we go through your results?"]
    assert "Royal Rest Mattress" in env.sent[1][3] and "₦50,000" in env.sent[2][3]
    assert row["next_due_at"] is None and row["stop_reason"] == "done"
    assert svc.run_followups(env.db)["due"] == 0


def test_day5_without_royal_rest_story_uses_steps(env):
    row = _make_due(env, whatsapp="", answers=_answers(P1=0))
    row["next_step"] = 3
    svc.run_followups(env.db)
    assert "Royal Rest" not in env.sent[0][3] and "1. See it clearly." in env.sent[0][3]


def test_booking_stops_sequence(env):
    row = _make_due(env)
    env.db.tables["lead_demos"] = [{"org_id": ORG, "lead_id": row["lead_id"], "status": "scheduled",
                                    "created_at": datetime.now(timezone.utc).isoformat()}]
    out = svc.run_followups(env.db)
    assert out["stopped"] == 1 and row["stop_reason"] == "booked" and not env.sent and not env.notes


def test_cancelled_booking_does_not_stop(env):
    row = _make_due(env)
    env.db.tables["lead_demos"] = [{"org_id": ORG, "lead_id": row["lead_id"], "status": "cancelled",
                                    "created_at": datetime.now(timezone.utc).isoformat()}]
    assert svc.run_followups(env.db)["sent"] == 1


def test_failed_email_stays_due(env):
    row = _make_due(env, whatsapp="")
    with patch.object(svc, "send_email", return_value=False):
        out = svc.run_followups(env.db)
    assert out["failed"] == 1 and row["next_step"] == 2


def test_dry_run_changes_nothing(env):
    row = _make_due(env)
    out = svc.run_followups(env.db, dry_run=True)
    assert out["due"] == 1 and row["next_step"] == 1 and not env.notes


def test_stop_token_and_unsubscribe(env):
    row = _make_due(env)
    tok = svc.stop_token(row["id"])
    assert svc.check_stop_token(tok) == row["id"]
    assert svc.check_stop_token(row["id"] + ".deadbeef") is None
    assert svc.stop(env.db, ORG, tok) is True
    assert row["stop_reason"] == "unsubscribed" and svc.run_followups(env.db)["due"] == 0


# ── Routes ─────────────────────────────────────────────────────────────────

@pytest.fixture
def client(env):
    from fastapi.testclient import TestClient
    from app.database import get_supabase
    from app.main import app
    app.dependency_overrides[get_supabase] = lambda: env.db
    found = {"org_id": ORG, "config": {"allowed_domains": ["trustrobert.com"]}}
    with patch("app.services.webchat_service.resolve_key", side_effect=lambda db, k: found if k == KEY else None), \
         patch("app.services.webchat_service.rate_limited", return_value=False):
        yield TestClient(app)
    app.dependency_overrides.pop(get_supabase, None)


def _post(client, body, origin=ORIGIN, key=KEY):
    return client.post(f"/api/v1/public/assessment/{key}", content=json.dumps(body),
                       headers={"Content-Type": "text/plain;charset=UTF-8", "Origin": origin})


def test_route_accepts_text_plain_and_sets_cors_for_allowed_site(client, env):
    r = _post(client, _body())
    assert r.status_code == 200, r.text
    assert r.headers["access-control-allow-origin"] == ORIGIN and r.json()["data"]["emailed"] is True
    assert len(env.db.tables["assessment_submissions"]) == 1


def test_route_refuses_other_sites(client, env):
    r = _post(client, _body(), origin="https://evil.example")
    assert r.status_code == 403 and "access-control-allow-origin" not in r.headers
    assert not env.db.tables.get("assessment_submissions")


def test_route_honeypot_and_validation(client, env):
    assert _post(client, _body(website="spam")).status_code == 200
    assert not env.db.tables.get("assessment_submissions")
    r = _post(client, _body(consent=False))
    assert r.status_code == 422 and r.headers["access-control-allow-origin"] == ORIGIN
    assert client.post(f"/api/v1/public/assessment/{KEY}", content="not json",
                       headers={"Content-Type": "text/plain", "Origin": ORIGIN}).status_code == 400
    assert _post(client, _body(), key="wc_UNKNOWN123").status_code == 404


def test_route_rate_limit(client):
    with patch("app.services.webchat_service.rate_limited", return_value=True):
        assert _post(client, _body()).status_code == 429


def test_stop_route(client, env):
    _post(client, _body())
    row = env.db.tables["assessment_submissions"][0]
    r = client.get(f"/api/v1/public/assessment/{KEY}/stop", params={"t": svc.stop_token(row["id"])})
    assert r.status_code == 200 and "unsubscribed" in r.text and row["stop_reason"] == "unsubscribed"
    assert "didn't work" in client.get(f"/api/v1/public/assessment/{KEY}/stop", params={"t": "bad"}).text


# ── Wiring ─────────────────────────────────────────────────────────────────

def test_wiring():
    from app.main import app
    from app.workers.celery_app import celery_app
    paths = {getattr(r, "path", "") for r in app.routes}
    assert "/api/v1/public/assessment/{key}" in paths and "/api/v1/public/assessment/{key}/stop" in paths
    assert "app.workers.assessment_worker" in celery_app.conf.include
    beat = celery_app.conf.beat_schedule["assessment-followups"]
    assert beat["task"] == "app.workers.assessment_worker.run_assessment_followups"


# ── ASSESS-2: email fallback sender + staff results view ───────────────────

def test_email_falls_back_to_verified_sender(monkeypatch):
    monkeypatch.setenv("RESEND_API_KEY", "x")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "reports@opsra.io")
    monkeypatch.delenv("ASSESSMENT_FROM_EMAIL", raising=False)
    import resend
    calls = []

    def fake_send(msg):
        calls.append(msg["from"])
        if "trustrobert.com" in msg["from"]:
            raise Exception("This API key is not authorized to send emails from trustrobert.com")
        return {"id": "1"}

    monkeypatch.setattr(resend.Emails, "send", staticmethod(fake_send))
    assert svc.send_email("a@b.co", "s", "<p>h</p>", "t") is True
    assert calls == ["Trust Robert <info@trustrobert.com>", "Trust Robert <reports@opsra.io>"]


def test_email_fails_when_both_senders_refused(monkeypatch):
    monkeypatch.setenv("RESEND_API_KEY", "x")
    import resend
    monkeypatch.setattr(resend.Emails, "send", staticmethod(lambda msg: (_ for _ in ()).throw(Exception("no"))))
    assert svc.send_email("a@b.co", "s", "h", "t") is False


def test_list_and_detail_are_scoped_to_the_business(env):
    clean, _ = svc.validate(_body())
    svc.submit(env.db, ORG, KEY, clean, None)
    other, _ = svc.validate(_body(email="x@y.co"))
    svc.submit(env.db, "00000000-0000-0000-0000-0000000000bb", KEY, other, None)
    out = svc.list_results(env.db, ORG)
    assert out["counts"]["all"] == 1 and out["counts"]["hot"] == 1 and len(out["results"]) == 1
    r = out["results"][0]
    assert r["leaks"][0]["name"] == "Slow replies" and r["status"] == "In follow-ups" and r["band_name"]
    rid = r["id"]
    d = svc.get_result(env.db, ORG, rid)
    assert len(d["answers_list"]) == 18 and d["fixes"] and "ip_hash" not in d
    assert svc.get_result(env.db, "00000000-0000-0000-0000-0000000000bb", rid) is None
    assert svc.get_result(env.db, ORG, "not-an-id") is None


def test_staff_routes_need_a_manager(env):
    from fastapi.testclient import TestClient
    from app.database import get_supabase
    from app.dependencies import get_current_org
    from app.main import app
    clean, _ = svc.validate(_body())
    res = svc.submit(env.db, ORG, KEY, clean, None)
    app.dependency_overrides[get_supabase] = lambda: env.db
    try:
        app.dependency_overrides[get_current_org] = lambda: {"org_id": ORG, "roles": {"template": "owner"}}
        c = TestClient(app)
        r = c.get("/api/v1/webchat/assessments")
        assert r.status_code == 200 and r.json()["data"]["counts"]["all"] == 1
        assert c.get(f"/api/v1/webchat/assessments/{res['id']}").status_code == 200
        assert c.get(f"/api/v1/webchat/assessments/{uuid.uuid4()}").status_code == 404
        app.dependency_overrides[get_current_org] = lambda: {"org_id": ORG, "roles": {"template": "sales_agent"}}
        assert c.get("/api/v1/webchat/assessments").status_code == 403
    finally:
        app.dependency_overrides.pop(get_supabase, None)
        app.dependency_overrides.pop(get_current_org, None)
