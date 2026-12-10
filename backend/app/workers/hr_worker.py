"""
backend/app/workers/hr_worker.py
HR-1 - each night: people whose last working day has passed are marked as left, their work is handed
over as chosen and their login is switched off. S14: never raises into Celery.
"""
import logging

from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.hr_worker.run_hr_leavers")
def run_hr_leavers():
    try:
        from app.database import get_supabase
        from app.services import hr_service
        out = hr_service.finish_due(get_supabase())
        logger.info("hr_leavers: %s", out)
        return out
    except Exception as exc:
        logger.error("hr_leavers failed: %s", exc)
        return {"error": str(exc)[:200]}
