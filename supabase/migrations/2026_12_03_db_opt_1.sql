-- DB-OPT-1 (2026-12-03). Run in the Supabase SQL editor. Safe to run twice.

-- 1) WhatsApp message lookups by Meta message id were scanning the whole table.
CREATE INDEX IF NOT EXISTS idx_wa_messages_org_meta_id
  ON public.whatsapp_messages (org_id, meta_message_id) WHERE meta_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_messages_meta_id
  ON public.whatsapp_messages (meta_message_id) WHERE meta_message_id IS NOT NULL;

-- 2) Duplicate notification indexes (MEM-FIX-1 added copies of ones that already existed).
DROP INDEX IF EXISTS public.idx_notifications_user_created;
DROP INDEX IF EXISTS public.idx_notifications_user_id;

-- 3) Unused indexes on tables that take many inserts.
DROP INDEX IF EXISTS public.idx_webhook_request_log_org_id;
DROP INDEX IF EXISTS public.idx_worker_run_log_worker_name;
DROP INDEX IF EXISTS public.idx_worker_run_log_org_id;
DROP INDEX IF EXISTS public.idx_audit_logs_org_id;
DROP INDEX IF EXISTS public.idx_audit_logs_resource;
DROP INDEX IF EXISTS public.idx_tasks_assigned_to;
DROP INDEX IF EXISTS public.idx_leads_stage;

-- 4) Retention for the two log tables that never got cleaned (called nightly by the worker).
CREATE OR REPLACE FUNCTION public.purge_old_webhook_logs(p_batch integer DEFAULT 5000, p_days integer DEFAULT 14)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  WITH doomed AS (
    SELECT id FROM webhook_request_log
     WHERE received_at < now() - make_interval(days => GREATEST(p_days, 1))
     LIMIT LEAST(GREATEST(p_batch, 1), 20000)
  )
  DELETE FROM webhook_request_log x USING doomed d WHERE x.id = d.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.purge_old_worker_logs(p_batch integer DEFAULT 5000, p_days integer DEFAULT 30)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  WITH doomed AS (
    SELECT id FROM worker_run_log
     WHERE started_at < now() - make_interval(days => GREATEST(p_days, 1))
     LIMIT LEAST(GREATEST(p_batch, 1), 20000)
  )
  DELETE FROM worker_run_log x USING doomed d WHERE x.id = d.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Check: expect 2 new indexes, 0 old duplicates, 2 functions.
SELECT
 (SELECT count(*) FROM pg_indexes WHERE indexname IN ('idx_wa_messages_org_meta_id','idx_wa_messages_meta_id')) AS new_indexes_should_be_2,
 (SELECT count(*) FROM pg_indexes WHERE indexname IN ('idx_notifications_user_created','idx_notifications_user_id')) AS old_dupes_should_be_0,
 (SELECT count(*) FROM pg_proc WHERE proname IN ('purge_old_webhook_logs','purge_old_worker_logs')) AS functions_should_be_2;
