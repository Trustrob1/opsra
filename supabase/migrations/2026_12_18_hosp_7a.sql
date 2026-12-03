-- HOSP-7a (3 Dec 2026): mini-bars and room service.
-- Needs HOSP-6b (restaurant orders) and HOSP-6a (hotel stock items). Safe to run twice.
-- Run this in the Supabase SQL editor BEFORE deploying HOSP-7a.

-- Room service: which room the order goes to, and when it was handed over.
ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS room_number  text;
ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS delivered_by uuid;

-- Mini-bar: what every room's mini-bar should hold (par) and what the guest pays for each.
CREATE TABLE IF NOT EXISTS minibar_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  product_id  uuid NOT NULL,
  par         integer NOT NULL CHECK (par BETWEEN 1 AND 100),
  price_kobo  integer NOT NULL CHECK (price_kobo > 0),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, product_id)
);

-- What is in each room's mini-bar right now (after the last restock or check).
CREATE TABLE IF NOT EXISTS minibar_levels (
  org_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  unit_id    uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  qty        integer NOT NULL CHECK (qty >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (unit_id, product_id)
);

-- Every room check: what was missing and whether it went onto the guest's bill.
CREATE TABLE IF NOT EXISTS minibar_checks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id    uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_id        uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  reservation_id uuid REFERENCES reservations(id) ON DELETE SET NULL,
  lines          jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_kobo     integer NOT NULL DEFAULT 0 CHECK (total_kobo >= 0),
  billed         boolean NOT NULL DEFAULT false,
  folio_entry_id uuid,
  checked_by     uuid,
  checked_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS minibar_checks_unit ON minibar_checks (org_id, unit_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS minibar_checks_property ON minibar_checks (org_id, property_id, checked_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['minibar_items', 'minibar_levels', 'minibar_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

-- Check: 3 new tables and 3 new columns.
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_name IN ('minibar_items', 'minibar_levels', 'minibar_checks')) AS tables_ok,
       (SELECT count(*) FROM information_schema.columns WHERE table_name = 'pos_orders' AND column_name IN ('room_number', 'delivered_at', 'delivered_by')) AS columns_ok;
