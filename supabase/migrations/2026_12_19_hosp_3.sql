-- HOSP-3: online booking page, Paystack deposit, waitlist. Run after 2026_12_18_hosp_7a.sql.
-- Nothing here changes existing behaviour: a property is not on the web until a manager turns "Online booking" on.

ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS public_slug            text CHECK (public_slug IS NULL OR public_slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  ADD COLUMN IF NOT EXISTS online_booking_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS public_description     text CHECK (public_description IS NULL OR char_length(public_description) <= 1000);
CREATE UNIQUE INDEX IF NOT EXISTS properties_public_slug_uq ON properties (lower(public_slug)) WHERE public_slug IS NOT NULL;

ALTER TABLE hospitality_settings
  ADD COLUMN IF NOT EXISTS online_hold_minutes integer NOT NULL DEFAULT 30 CHECK (online_hold_minutes BETWEEN 10 AND 1440);

-- An online booking is held until it is paid (or the hold runs out). The guest's private link is stored only as a hash.
ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS hold_expires_at   timestamptz,
  ADD COLUMN IF NOT EXISTS online_token_hash text;
CREATE INDEX IF NOT EXISTS reservations_online_token_idx ON reservations (online_token_hash) WHERE online_token_hash IS NOT NULL;

-- The payment taken for an online booking (Paystack, with the business's own keys).
CREATE TABLE IF NOT EXISTS hotel_online_payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id    uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id uuid NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('deposit', 'full')),
  reference      text NOT NULL UNIQUE,
  amount_kobo    bigint NOT NULL CHECK (amount_kobo > 0),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'refund_due', 'refunded')),
  pay_url        text,
  hold_expires_at timestamptz NOT NULL,
  paid_at        timestamptz,
  refunded_kobo  bigint NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_online_payments_open_idx ON hotel_online_payments (status, hold_expires_at);
CREATE INDEX IF NOT EXISTS hotel_online_payments_res_idx ON hotel_online_payments (reservation_id);

-- "Tell me if one opens up": a sold-out type and dates; the oldest waiting guest is told once when a room frees.
CREATE TABLE IF NOT EXISTS hotel_waitlist (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id  uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_type_id uuid NOT NULL REFERENCES unit_types(id) ON DELETE CASCADE,
  check_in     date NOT NULL,
  check_out    date NOT NULL,
  guests       integer NOT NULL DEFAULT 1 CHECK (guests BETWEEN 1 AND 50),
  name         text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  phone        text CHECK (phone IS NULL OR char_length(phone) <= 40),
  email        text CHECK (email IS NULL OR char_length(email) <= 200),
  status       text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'expired')),
  notified_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hotel_waitlist_dates_chk CHECK (check_out > check_in)
);
CREATE INDEX IF NOT EXISTS hotel_waitlist_open_idx ON hotel_waitlist (property_id, status, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_online_payments', 'hotel_waitlist'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;
