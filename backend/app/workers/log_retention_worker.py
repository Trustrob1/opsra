"""
app/workers/log_retention_worker.py
-----------------------------------
DB-OPT-1 - daily 03:30 UTC. Deletes webhook_request_log rows older than 14 days and worker_run_log rows older than 30 days,
in small batches through the SQL functions purge_old_webhook_logs / purge_old_worker_logs, so these tables stop growing.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from app.workers.celery_app import celery_app
from app.database import get_supabase
from app.services.monitoring_service import write_worker_log

logger = logging.getLogger(__name__)
BATCH = 5000
MAX_BATCHES = 12          # at most 60,000 rows per table a day (the first run clears the ~120k backlog over two nights)

JOBS = (("purge_old_webhook_logs", "webhook_request_log"), ("purge_old_worker_logs", "worker_run_log"))


def purge(db, fn: str, batch: int = BATCH, max_batches: int = MAX_BATCHES) -> dict:
    deleted, failed = 0, 0
    for _ in range(max_batches):
        try:
            res = db.rpc(fn, {"p_batch": batch}).execute()
            data = res.data
            n = int(data[0] if isinstance(data, list) and data else (data or 0))
        except Exception as exc:  # S14
            failed += 1
            logger.warning("log_retention: %s batch failed: %s", fn, exc)
            break
        deleted += n
        if n < batch:
            break
    return {"deleted": deleted, "failed": failed}


@celery_app.task(name="app.workers.log_retention_worker.run_log_retention")
def run_log_retention() -> dict:
    db = get_supabase()
    out = {}
    for fn, table in JOBS:
        started = datetime.now(timezone.utc)
        res = purge(db, fn)
        out[table] = res
        write_worker_log(
            db, worker_name=f"log_retention_worker.{table}", status="failed" if res["failed"] else "passed",
            items_processed=res["deleted"], items_failed=res["failed"], started_at=started,
            run_duration_ms=int((datetime.now(timezone.utc) - started).total_seconds() * 1000),
        )
    return out
