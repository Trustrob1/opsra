"""
backend/app/workers/stayover_worker.py
STAYOVER-1 - every 10 minutes: for each hotel that has stay-over cleaning on, make today's stay-over cleaning jobs once its own clock passes the chosen time.
S14: never raises into Celery.
"""
import logging

from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.stayover_worker.run_stayover_sweep")
def run_stayover_sweep():
    try:
        from app.database import get_supabase
        from app.services import housekeeping_stayover_service
        out = housekeeping_stayover_service.sweep(get_supabase())
        logger.info("stayover_sweep: %s", out)
        return out
    except Exception as exc:
        logger.error("stayover_sweep failed: %s", exc)
        return {"error": str(exc)[:200]}
