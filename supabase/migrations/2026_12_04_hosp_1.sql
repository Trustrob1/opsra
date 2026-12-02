-- HOSP-1: hospitality foundation (hotels and shortlets). Run in the Supabase SQL editor BEFORE deploying.
-- Safe to run twice (IF NOT EXISTS everywhere). Money is stored in kobo (integer), like the rest of Opsra.
-- Nothing here touches existing tables except one new column on organisations (default 'general', so every
-- existing business is unchanged).

-- 1. Which kind of business this is. Switches the menu; product_mode is NOT reused.
ALTER TABLE organisations
  ADD COLUMN IF NOT EXISTS vertical text NOT NULL DEFAULT 'general';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organisations_vertical_chk') THEN
    ALTER TABLE organisations ADD CONSTRAINT organisations_vertical_chk CHECK (vertical IN ('general', 'hospitality'));
  END IF;
END $$;

-- 2. Properties (a hotel or a shortlet building / group of apartments)
CREATE TABLE IF NOT EXISTS properties (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  kind        text NOT NULL DEFAULT 'hotel' CHECK (kind IN ('hotel', 'shortlet')),
  address     text CHECK (address IS NULL OR char_length(address) <= 300),
  city        text CHECK (city IS NULL OR char_length(city) <= 80),
  phone       text CHECK (phone IS NULL OR char_length(phone) <= 40),
  email       text CHECK (email IS NULL OR char_length(email) <= 200),
  timezone    text NOT NULL DEFAULT 'Africa/Lagos',
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS properties_org_name_uq ON properties (org_id, lower(name));
CREATE INDEX IF NOT EXISTS properties_org_idx ON properties (org_id);

-- 3. Settings per property (the admin decides; every value has a default)
CREATE TABLE IF NOT EXISTS hospitality_settings (
  property_id          uuid PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  org_id               uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  check_in_time        text NOT NULL DEFAULT '14:00' CHECK (check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  check_out_time       text NOT NULL DEFAULT '12:00' CHECK (check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  currency             text NOT NULL DEFAULT 'NGN' CHECK (char_length(currency) = 3),
  charge_lines         jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{name, percent, applies_to, inclusive}]
  deposit_required     boolean NOT NULL DEFAULT false,
  deposit_type         text NOT NULL DEFAULT 'percent' CHECK (deposit_type IN ('percent', 'fixed', 'first_night')),
  deposit_value        bigint NOT NULL DEFAULT 0 CHECK (deposit_value >= 0),   -- percent (whole number) or kobo
  cancel_cutoff_hours  integer NOT NULL DEFAULT 24 CHECK (cancel_cutoff_hours BETWEEN 0 AND 720),
  refund_rule          text NOT NULL DEFAULT 'full_before_cutoff'
                         CHECK (refund_rule IN ('full_before_cutoff', 'deposit_kept', 'no_refund')),
  same_day_online      text NOT NULL DEFAULT 'ready_by_arrival'
                         CHECK (same_day_online IN ('off', 'ready_by_arrival', 'always')),
  stock_deduct_on      jsonb NOT NULL DEFAULT '{"kitchen":"sent","bar":"sent"}'::jsonb,   -- per outlet: sent | paid
  id_details_enabled   boolean NOT NULL DEFAULT false,
  id_photo_enabled     boolean NOT NULL DEFAULT false,
  id_photo_retention_days integer NOT NULL DEFAULT 90 CHECK (id_photo_retention_days BETWEEN 1 AND 3650),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hospitality_settings_org_idx ON hospitality_settings (org_id);

-- 4. Room / apartment types, with the base nightly rate
CREATE TABLE IF NOT EXISTS unit_types (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id    uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name           text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description    text CHECK (description IS NULL OR char_length(description) <= 2000),
  max_guests     integer NOT NULL DEFAULT 2 CHECK (max_guests BETWEEN 1 AND 50),
  base_rate_kobo bigint NOT NULL DEFAULT 0 CHECK (base_rate_kobo >= 0),
  is_active      boolean NOT NULL DEFAULT true,
  position       integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS unit_types_prop_name_uq ON unit_types (property_id, lower(name));
CREATE INDEX IF NOT EXISTS unit_types_org_idx ON unit_types (org_id);

-- 5. Date-range rate overrides (weekends, holidays, peak season)
CREATE TABLE IF NOT EXISTS rate_overrides (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  unit_type_id  uuid NOT NULL REFERENCES unit_types(id) ON DELETE CASCADE,
  label         text CHECK (label IS NULL OR char_length(label) <= 80),
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  rate_kobo     bigint NOT NULL CHECK (rate_kobo >= 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rate_overrides_dates_chk CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS rate_overrides_type_idx ON rate_overrides (unit_type_id, start_date);
CREATE INDEX IF NOT EXISTS rate_overrides_org_idx ON rate_overrides (org_id);

-- 6. The rooms / apartments themselves
CREATE TABLE IF NOT EXISTS units (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id    uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_type_id   uuid NOT NULL REFERENCES unit_types(id) ON DELETE RESTRICT,
  number         text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 20),
  floor          text CHECK (floor IS NULL OR char_length(floor) <= 20),
  hk_status      text NOT NULL DEFAULT 'clean' CHECK (hk_status IN ('clean', 'dirty', 'cleaning', 'inspect', 'out_of_service')),
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS units_prop_number_uq ON units (property_id, lower(number));
CREATE INDEX IF NOT EXISTS units_org_idx ON units (org_id);
CREATE INDEX IF NOT EXISTS units_type_idx ON units (unit_type_id);

-- 7. Onboarding progress, saved on the server so it survives a closed browser
CREATE TABLE IF NOT EXISTS hospitality_onboarding (
  org_id        uuid PRIMARY KEY REFERENCES organisations(id) ON DELETE CASCADE,
  property_id   uuid REFERENCES properties(id) ON DELETE SET NULL,
  step          integer NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 8),
  answers       jsonb NOT NULL DEFAULT '{}'::jsonb,
  completed_at  timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- 8. RLS: server-only tables (backend uses the service role)
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['properties','hospitality_settings','unit_types','rate_overrides','units','hospitality_onboarding'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

-- Check (should list 6 tables and the vertical column):
-- SELECT table_name FROM information_schema.tables WHERE table_name IN
--   ('properties','hospitality_settings','unit_types','rate_overrides','units','hospitality_onboarding') ORDER BY 1;
-- SELECT column_name, column_default FROM information_schema.columns WHERE table_name='organisations' AND column_name='vertical';
