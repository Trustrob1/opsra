-- HOSP-2a: reservations, room blocks and booking history. Run in the Supabase SQL editor BEFORE deploying.
-- Safe to run twice. Needs HOSP-1 first (properties, unit_types, units). btree_gist is already enabled.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Reservations. Every booking is given one specific room (units.id); the database refuses two active bookings
--    for the same room on overlapping nights. A stay covers the nights check_in .. check_out - 1 (check_out is the morning they leave).
CREATE TABLE IF NOT EXISTS reservations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id       uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_type_id      uuid NOT NULL REFERENCES unit_types(id) ON DELETE RESTRICT,
  unit_id           uuid NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  guest_name        text NOT NULL CHECK (char_length(btrim(guest_name)) BETWEEN 1 AND 120),
  guest_phone       text CHECK (guest_phone IS NULL OR char_length(guest_phone) <= 40),
  guest_email       text CHECK (guest_email IS NULL OR char_length(guest_email) <= 200),
  customer_id       uuid,                                    -- link to a customer record later (HOSP-2b)
  check_in          date NOT NULL,
  check_out         date NOT NULL,
  nights            integer NOT NULL CHECK (nights BETWEEN 1 AND 90),
  adults            integer NOT NULL DEFAULT 1 CHECK (adults BETWEEN 1 AND 50),
  children          integer NOT NULL DEFAULT 0 CHECK (children BETWEEN 0 AND 50),
  status            text NOT NULL DEFAULT 'confirmed'
                      CHECK (status IN ('enquiry', 'held', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show')),
  source            text NOT NULL DEFAULT 'staff' CHECK (source IN ('walk_in', 'staff', 'phone', 'online')),
  nightly_rates     jsonb NOT NULL DEFAULT '[]'::jsonb,      -- [{date, rate_kobo}] frozen at booking time
  total_kobo        bigint NOT NULL DEFAULT 0 CHECK (total_kobo >= 0),
  deposit_due_kobo  bigint NOT NULL DEFAULT 0 CHECK (deposit_due_kobo >= 0),
  notes             text CHECK (notes IS NULL OR char_length(notes) <= 2000),
  guest_id_type     text CHECK (guest_id_type IS NULL OR char_length(guest_id_type) <= 40),
  guest_id_number   text CHECK (guest_id_number IS NULL OR char_length(guest_id_number) <= 60),
  checked_in_at     timestamptz,
  checked_out_at    timestamptz,
  cancelled_at      timestamptz,
  cancel_reason     text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reservations_dates_chk CHECK (check_out > check_in)
);
-- The double-booking guard.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reservations_no_overlap') THEN
    ALTER TABLE reservations ADD CONSTRAINT reservations_no_overlap
      EXCLUDE USING gist (unit_id WITH =, daterange(check_in, check_out, '[)') WITH &&)
      WHERE (status IN ('held', 'confirmed', 'checked_in'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS reservations_org_dates_idx ON reservations (org_id, property_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS reservations_unit_idx ON reservations (unit_id);
CREATE INDEX IF NOT EXISTS reservations_status_idx ON reservations (org_id, status);

-- 2. Room blocks (maintenance, owner use...). Nights start_date .. end_date - 1.
CREATE TABLE IF NOT EXISTS unit_blocks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  unit_id     uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  reason      text NOT NULL DEFAULT 'maintenance' CHECK (reason IN ('maintenance', 'owner_use', 'other')),
  note        text CHECK (note IS NULL OR char_length(note) <= 500),
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT unit_blocks_dates_chk CHECK (end_date > start_date)
);
CREATE INDEX IF NOT EXISTS unit_blocks_unit_idx ON unit_blocks (unit_id, start_date);
CREATE INDEX IF NOT EXISTS unit_blocks_org_idx ON unit_blocks (org_id);

-- 3. History of each booking
CREATE TABLE IF NOT EXISTS reservation_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  reservation_id  uuid NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 40),
  detail          jsonb NOT NULL DEFAULT '{}'::jsonb,
  by_user         uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reservation_events_res_idx ON reservation_events (reservation_id, created_at);

-- 4. RLS: server-only tables
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['reservations', 'unit_blocks', 'reservation_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

-- Check (should list 3 tables and 1 constraint):
-- SELECT table_name FROM information_schema.tables WHERE table_name IN ('reservations','unit_blocks','reservation_events') ORDER BY 1;
-- SELECT conname FROM pg_constraint WHERE conname = 'reservations_no_overlap';
