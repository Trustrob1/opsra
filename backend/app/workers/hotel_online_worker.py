"""
backend/app/workers/hotel_online_worker.py
HOSP-3 - every 2 minutes: confirm online hotel payments that were paid, release holds whose time ran out, tell the waiting list.
S14: never raises into Celery.
"""
import logging

from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.hotel_online_worker.run_hotel_online_sweep")
def run_hotel_online_sweep():
    try:
        from app.database import get_supabase
        from app.services import hospitality_online_service
        out = hospitality_online_service.sweep(get_supabase())
        logger.info("hotel_online_sweep: %s", out)
        return out
    except Exception as exc:
        logger.error("hotel_online_sweep failed: %s", exc)
        return {"error": str(exc)[:200]}
