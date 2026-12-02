-- DAY-CLOSE-1 (2 Dec 2026): end-of-day closing. One row per business, day and region ('' = all regions).
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying DAY-CLOSE-1.

CREATE TABLE IF NOT EXISTS day_closings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  day           date NOT NULL,                       -- the Lagos calendar day
  region        text NOT NULL DEFAULT '',            -- '' means the whole business
  status        text NOT NULL DEFAULT 'closed' CHECK (status IN ('closed', 'open')),
  lines         jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{method, expected, counted, difference, reason}]
  summary       jsonb NOT NULL DEFAULT '{}'::jsonb,  -- sales made, total sold, refunds, unpaid, by rep (as at closing)
  closed_by     uuid,
  closed_at     timestamptz,
  reopened_by   uuid,
  reopened_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, day, region)
);
CREATE INDEX IF NOT EXISTS day_closings_org_day ON day_closings (org_id, day DESC);

ALTER TABLE day_closings ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'day_closings' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON day_closings FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check: the table exists (expect 1)
SELECT count(*) AS table_should_be_1 FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'day_closings';
