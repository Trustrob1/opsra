"""
app/workers/assessment_worker.py
--------------------------------
ASSESS-1 — hourly: Business Health Check follow-ups that are due (Day 1 WhatsApp reminder to the owner, Day 2 / 5 / 7
emails). Stops a sequence when the lead has booked. dry_run=True counts without sending or writing.
S14: never raises.
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timezone

import sentry_sdk

from app.workers.celery_app import celery_app
from app.database import get_supabase
from app.services import assessment_service
from app.services.monitoring_service import write_worker_log

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.assessment_worker.run_assessment_followups")
def run_assessment_followups(dry_run: bool = False) -> dict:
    started = datetime.now(timezone.utc)
    t0 = time.monotonic()
    db = get_supabase()
    try:
        result = assessment_service.run_followups(db, dry_run=dry_run)
        if not dry_run:
            write_worker_log(db, worker_name="assessment_followups", status="success", items_processed=result["sent"],
                             run_duration_ms=int((time.monotonic() - t0) * 1000), started_at=started)
        return result
    except Exception as exc:
        logger.error("assessment follow-ups failed: %s", exc)
        sentry_sdk.capture_exception(exc)
        try:
            write_worker_log(db, worker_name="assessment_followups", status="failed", error_message=str(exc)[:500], started_at=started)
        except Exception:
            pass
        return {"error": str(exc)}
