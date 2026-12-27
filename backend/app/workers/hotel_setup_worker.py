"""HOTEL-SETUP-PLAN-3 - daily: one reminder for a hotel set-up draft left unfinished for two days.
S14: never raises into Celery."""
import logging

from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.hotel_setup_worker.run_setup_reminders")
def run_setup_reminders():
    try:
        from app.database import get_supabase
        from app.services import hotel_setup_plan_service as svc
        out = {"sent": svc.send_reminders(get_supabase())}
        logger.info("setup_reminders: %s", out)
        return out
    except Exception as exc:
        logger.error("setup_reminders failed: %s", exc)
        return {"error": str(exc)[:200]}
