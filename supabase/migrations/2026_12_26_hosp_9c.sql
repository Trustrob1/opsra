-- HOSP-9c: kitchen progress on guest orders, "call a waiter / reception" calls, and the hotel info page.
ALTER TABLE hotel_guest_orders ADD COLUMN IF NOT EXISTS pos_line_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS hotel_guest_calls (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL,
  property_id  uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('waiter','bill','reception')),
  table_id     uuid,
  table_name   text,
  unit_id      uuid,
  room_number  text,
  guest_name   text,
  message      text,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  handled_by   uuid,
  handled_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_guest_calls_queue ON hotel_guest_calls (property_id, status, created_at);

CREATE TABLE IF NOT EXISTS hotel_info (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL,
  property_id      uuid NOT NULL UNIQUE,
  reception_phone  text,
  wifi_name        text,
  wifi_password    text,
  checkout_time    text,
  items            jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE hotel_guest_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE hotel_info ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_guest_calls', 'hotel_info'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I FOR ALL TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;
