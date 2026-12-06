-- HOSP-9b: guest services from the room QR code: the hotel's own services (laundry, car wash, other) and the requests guests make.
-- Safe to run more than once. Additive only.
CREATE TABLE IF NOT EXISTS hotel_services (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id     uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('laundry','car_wash','other')),
  name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  description     text,
  price_mode      text NOT NULL DEFAULT 'flat' CHECK (price_mode IN ('per_item','flat','on_request')),
  flat_price_kobo bigint NOT NULL DEFAULT 0 CHECK (flat_price_kobo >= 0),
  items           jsonb NOT NULL DEFAULT '[]'::jsonb,      -- [{name, price_kobo}] for per-item pricing
  options         jsonb NOT NULL DEFAULT '[]'::jsonb,      -- choices such as Wash + iron, Iron only
  asks_plate      boolean NOT NULL DEFAULT false,
  is_active       boolean NOT NULL DEFAULT true,
  sort            integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_services_prop_idx ON hotel_services (property_id, is_active);

CREATE TABLE IF NOT EXISTS hotel_guest_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id     uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('service','housekeeping')),
  service_id      uuid,
  title           text NOT NULL,
  reservation_id  uuid NOT NULL,
  unit_id         uuid,
  room_number     text,
  guest_name      text,
  lines           jsonb NOT NULL DEFAULT '[]'::jsonb,
  option          text,
  plate           text,
  pickup          text,
  note            text,
  total_kobo      bigint NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','confirmed','done','declined','cancelled')),
  token_hash      text NOT NULL,
  decline_reason  text,
  folio_entry_id  uuid,
  handled_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_guest_requests_queue ON hotel_guest_requests (property_id, kind, status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_guest_requests_token ON hotel_guest_requests (token_hash);

ALTER TABLE hotel_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE hotel_guest_requests ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_services', 'hotel_guest_requests'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I FOR ALL TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;
