-- MEM-FIX-1 (3 Dec 2026): stop the notification bell from loading thousands of rows, and clear out old unread ones.
-- Safe to run more than once. Run in the Supabase SQL editor BEFORE or together with the deploy.

-- 1. The bell now counts and pages straight from the database: this index makes both fast.
CREATE INDEX IF NOT EXISTS notifications_user_created
  ON notifications (user_id, org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_user_unread
  ON notifications (user_id, org_id) WHERE is_read = false;

-- 2. Daily retention (called by the notification_retention worker). Before: read after 90 days, anything after 180 days,
--    so the 59,000 notifications nobody opens were never removed. Now: read after 30 days, unread after 90 days.
CREATE OR REPLACE FUNCTION purge_old_notifications(p_batch integer DEFAULT 5000)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  WITH doomed AS (
    SELECT id FROM notifications
     WHERE (is_read AND created_at < now() - interval '30 days') OR created_at < now() - interval '90 days'
     LIMIT LEAST(GREATEST(p_batch, 1), 20000)
  )
  DELETE FROM notifications x USING doomed d WHERE x.id = d.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION purge_old_notifications(integer) FROM PUBLIC, anon, authenticated;

-- Check: expect 2 indexes, and how many rows the next clean-up will remove (about 30,000 right now).
SELECT (SELECT count(*) FROM pg_indexes WHERE tablename = 'notifications' AND indexname IN ('notifications_user_created', 'notifications_user_unread')) AS indexes_should_be_2,
       (SELECT count(*) FROM notifications WHERE (is_read AND created_at < now() - interval '30 days') OR created_at < now() - interval '90 days') AS rows_to_be_cleared;
