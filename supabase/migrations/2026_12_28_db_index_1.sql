-- DB-INDEX-1: indexes for the slow paths found on 2026-12-06 (measured with EXPLAIN ANALYZE).
-- Safe to re-run (IF NOT EXISTS). Plain CREATE INDEX: every table here is small (<30k rows), so the lock is brief.

-- (notifications.created_at index was tried and dropped: the planner keeps the seq scan for the purge query, so it only added write cost.)

-- 1. whatsapp_messages: every existing lead index starts with org_id, so lookups by lead_id alone
--    (response-time reports, "has this lead ever messaged us" EXISTS checks, the lead_id foreign key) full-scan.
CREATE INDEX IF NOT EXISTS idx_wa_messages_lead_direction
    ON whatsapp_messages (lead_id, direction) WHERE lead_id IS NOT NULL;

-- 2. Foreign keys on busy tables that had no covering index (Supabase performance advisor: unindexed_foreign_keys).
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to        ON tasks (assigned_to)        WHERE assigned_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_interaction_logs_lead    ON interaction_logs (lead_id)     WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_interaction_logs_cust    ON interaction_logs (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_customer_id      ON tickets (customer_id)      WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_lead_id          ON tickets (lead_id)          WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lead_assignments_user_id ON lead_assignments (user_id);

-- Refresh planner statistics on whatsapp_messages (4,230 dead rows, last analyzed Dec 1).
ANALYZE whatsapp_messages;
