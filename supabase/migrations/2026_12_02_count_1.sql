-- COUNT-1 (2 Dec 2026): stock counts, and a barcode for each product size.
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying COUNT-1.

ALTER TABLE stock_items ADD COLUMN IF NOT EXISTS barcode text;
CREATE UNIQUE INDEX IF NOT EXISTS stock_items_org_barcode ON stock_items (org_id, barcode) WHERE barcode IS NOT NULL;

CREATE TABLE IF NOT EXISTS stock_counts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  location_id  uuid NOT NULL REFERENCES stock_locations(id) ON DELETE RESTRICT,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finished', 'cancelled')),
  started_by   uuid,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_by  uuid,
  finished_at  timestamptz,
  adjusted     integer,                     -- how many lines were changed when it was finished
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_counts_org ON stock_counts (org_id, status, started_at DESC);
-- one open count per location
CREATE UNIQUE INDEX IF NOT EXISTS stock_counts_one_open ON stock_counts (org_id, location_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS stock_count_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  count_id    uuid NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
  org_id      uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  product_id  uuid NOT NULL,
  variant     text NOT NULL DEFAULT '',
  title       text NOT NULL,
  sku         text,
  barcode     text,
  system_qty  integer NOT NULL,             -- what the system said when the count started
  counted     integer CHECK (counted IS NULL OR counted >= 0),
  UNIQUE (count_id, product_id, variant)
);
CREATE INDEX IF NOT EXISTS stock_count_lines_count ON stock_count_lines (count_id);

ALTER TABLE stock_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_count_lines ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'stock_counts' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON stock_counts FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'stock_count_lines' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON stock_count_lines FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check: 2 tables and the barcode column (expect 2 and 1)
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('stock_counts', 'stock_count_lines')) AS tables_should_be_2,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stock_items' AND column_name = 'barcode') AS barcode_should_be_1;
