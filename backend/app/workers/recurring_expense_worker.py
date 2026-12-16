"""
backend/app/workers/recurring_expense_worker.py
ACCOUNTS-3 - each morning: make the expense for every repeating expense whose day has come, and tell the managers.
S14: never raises into Celery.
"""
import logging

from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.recurring_expense_worker.run_recurring_expenses")
def run_recurring_expenses():
    try:
        from app.database import get_supabase
        from app.services import recurring_expense_service
        out = recurring_expense_service.run_due(get_supabase())
        logger.info("recurring_expenses: %s", out)
        return out
    except Exception as exc:
        logger.error("recurring_expenses failed: %s", exc)
        return {"error": str(exc)[:200]}
