-- HOSP-5a (3 Dec 2026): expiry dates for hotel stock items. Stock is received in batches; the earliest expiry is used first.
-- Needs HOSP-6a (hotel stock items). Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying HOSP-5a.

CREATE TABLE IF NOT EXISTS stock_batches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL,
  location_id   uuid NOT NULL,
  batch_ref     text CHECK (batch_ref IS NULL OR char_length(batch_ref) <= 60),
  received_at   timestamptz NOT NULL DEFAULT now(),
  expiry_date   date,
  qty_received  bigint NOT NULL CHECK (qty_received > 0),
  qty_remaining bigint NOT NULL CHECK (qty_remaining >= 0),
  unit_cost     numeric(14, 2),                      -- naira per smallest unit, when it was entered
  written_off_at timestamptz,
  alerted_at    timestamptz
);
CREATE INDEX IF NOT EXISTS stock_batches_item ON stock_batches (org_id, product_id, location_id, expiry_date) WHERE qty_remaining > 0;
CREATE INDEX IF NOT EXISTS stock_batches_expiry ON stock_batches (org_id, expiry_date) WHERE qty_remaining > 0;

ALTER TABLE stock_batches ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'stock_batches'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON stock_batches TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check: expect 1
SELECT count(*) AS table_should_be_1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'stock_batches';
