"""LONG-STAY-1 - hourly: charge the new night on stays with no end date and remind when money is running out.
S14: never raises into Celery."""
import logging

from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.long_stay_worker.run_long_stays")
def run_long_stays():
    try:
        from app.database import get_supabase
        from app.services import long_stay_service as ls
        db = get_supabase()
        out = {"charged": ls.roll_all(db), "reminded": ls.send_reminders(db)}
        logger.info("long_stays: %s", out)
        return out
    except Exception as exc:
        logger.error("long_stays failed: %s", exc)
        return {"error": str(exc)[:200]}
