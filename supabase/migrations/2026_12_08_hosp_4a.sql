-- HOSP-4a (2 Dec 2026): housekeeping and room problem reports. Safe to run more than once. Additive only.
-- Run this in the Supabase SQL editor BEFORE deploying HOSP-4a. Needs HOSP-1 and HOSP-2a in place.

-- 1. A property setting: does a cleaned room wait for a supervisor's OK before it counts as clean?
ALTER TABLE hospitality_settings ADD COLUMN IF NOT EXISTS hk_requires_inspection boolean NOT NULL DEFAULT true;

-- 2. One cleaning job per room at a time. A room that is checked out gets one automatically.
CREATE TABLE IF NOT EXISTS hk_tasks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id     uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_id         uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  reservation_id  uuid REFERENCES reservations(id) ON DELETE SET NULL,
  source          text NOT NULL DEFAULT 'checkout' CHECK (source IN ('checkout', 'manual', 'repair')),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cleaning', 'inspect', 'done', 'cancelled')),
  checklist       jsonb NOT NULL DEFAULT '[]'::jsonb,      -- [{label, done}]
  started_by      uuid,
  started_at      timestamptz,
  finished_by     uuid,
  finished_at     timestamptz,
  signed_off_by   uuid,
  signed_off_at   timestamptz,
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- the database itself refuses a second live job for the same room
CREATE UNIQUE INDEX IF NOT EXISTS hk_tasks_one_live_per_unit ON hk_tasks (unit_id) WHERE status IN ('open', 'cleaning', 'inspect');
CREATE INDEX IF NOT EXISTS hk_tasks_prop_idx ON hk_tasks (property_id, status);

-- 3. Damaged, missing or needs-repair reports. A serious one can take the room out of sale.
CREATE TABLE IF NOT EXISTS hk_issues (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id   uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_id       uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('damaged', 'missing', 'maintenance')),
  title         text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  details       text,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  blocks_room   boolean NOT NULL DEFAULT false,
  block_id      uuid,                                   -- the unit_blocks row made when the room was taken out of sale
  reported_by   uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  resolved_by   uuid,
  resolved_at   timestamptz,
  resolve_note  text
);
CREATE INDEX IF NOT EXISTS hk_issues_prop_idx ON hk_issues (property_id, status);

-- 4. RLS: server-only tables
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['hk_tasks', 'hk_issues'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

-- 5. Rooms that are already dirty today (for example after a test check-out) get a cleaning job so they show on the board.
INSERT INTO hk_tasks (org_id, property_id, unit_id, source, status, checklist)
SELECT u.org_id, u.property_id, u.id, 'manual', 'open',
       '[{"label":"Bed made with fresh linen","done":false},{"label":"Bathroom cleaned and restocked","done":false},{"label":"Floors cleaned","done":false},{"label":"Bins emptied","done":false},{"label":"Surfaces dusted","done":false},{"label":"Minibar and amenities checked","done":false},{"label":"Lights, AC and TV working","done":false}]'::jsonb
FROM units u
WHERE u.hk_status = 'dirty'
  AND NOT EXISTS (SELECT 1 FROM hk_tasks t WHERE t.unit_id = u.id AND t.status IN ('open', 'cleaning', 'inspect'));

-- Check (expect 2 tables and 1 column):
-- SELECT count(*) FROM information_schema.tables WHERE table_name IN ('hk_tasks', 'hk_issues');
-- SELECT count(*) FROM information_schema.columns WHERE table_name = 'hospitality_settings' AND column_name = 'hk_requires_inspection';
