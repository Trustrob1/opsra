-- HOSP-4b (2 Dec 2026): assign cleaners to rooms, and record supplies used while cleaning. Safe to run more than once. Additive only.
-- Run this in the Supabase SQL editor BEFORE deploying HOSP-4b. Needs HOSP-4a in place.

-- 1. Who a cleaning job is assigned to, and the supplies recorded when it was finished.
ALTER TABLE hk_tasks ADD COLUMN IF NOT EXISTS assigned_to  uuid;
ALTER TABLE hk_tasks ADD COLUMN IF NOT EXISTS assigned_by  uuid;
ALTER TABLE hk_tasks ADD COLUMN IF NOT EXISTS assigned_at  timestamptz;
ALTER TABLE hk_tasks ADD COLUMN IF NOT EXISTS supplies     jsonb NOT NULL DEFAULT '[]'::jsonb;   -- [{product_id, variant, label, quantity}]

-- 2. Per-property: which stock place housekeeping supplies come from, and the usual supplies for one room.
ALTER TABLE hospitality_settings ADD COLUMN IF NOT EXISTS hk_stock_location_id uuid;
ALTER TABLE hospitality_settings ADD COLUMN IF NOT EXISTS hk_default_supplies  jsonb NOT NULL DEFAULT '[]'::jsonb;   -- [{product_id, variant, quantity}]

CREATE INDEX IF NOT EXISTS hk_tasks_assigned_idx ON hk_tasks (assigned_to) WHERE status IN ('open', 'cleaning');
