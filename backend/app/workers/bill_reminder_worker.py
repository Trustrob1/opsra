"""
backend/app/workers/bill_reminder_worker.py
ACCOUNTS-2 - each morning: tell the owner and managers about supplier bills coming due.
S14: never raises into Celery.
"""
import logging

from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.bill_reminder_worker.run_bill_reminders")
def run_bill_reminders():
    try:
        from app.database import get_supabase
        from app.services import supplier_bill_service
        out = supplier_bill_service.remind(get_supabase())
        logger.info("bill_reminders: %s", out)
        return out
    except Exception as exc:
        logger.error("bill_reminders failed: %s", exc)
        return {"error": str(exc)[:200]}
