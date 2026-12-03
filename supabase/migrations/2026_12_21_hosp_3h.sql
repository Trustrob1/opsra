-- HOSP-3h: the hotel's own look on the booking page, where each booking came from, and "is the booking bar installed?".
-- Run after 2026_12_20_hosp_3f.sql.
ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS brand_logo_url  text,
  ADD COLUMN IF NOT EXISTS brand_logo_path text,
  ADD COLUMN IF NOT EXISTS brand_color     text,
  ADD COLUMN IF NOT EXISTS hide_opsra      boolean NOT NULL DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'properties_brand_color_chk') THEN
    ALTER TABLE properties ADD CONSTRAINT properties_brand_color_chk CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9A-Fa-f]{6}$');
  END IF;
END $$;

ALTER TABLE reservations ADD COLUMN IF NOT EXISTS online_source text;     -- the link or QR tag the guest arrived by (instagram, qr, bar ...)

CREATE TABLE IF NOT EXISTS hotel_widget_seen (
  org_id        uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id   uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  host          text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, host)
);
ALTER TABLE hotel_widget_seen ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'hotel_widget_seen'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON hotel_widget_seen TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;
