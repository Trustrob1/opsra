-- DELIVERY-1: one row per delivery trip for an invoice's goods (an invoice can go out in parts).
CREATE TABLE IF NOT EXISTS deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  invoice_id      uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','out','delivered','failed','cancelled')),
  lines           jsonb NOT NULL DEFAULT '[]'::jsonb,      -- [{item_id, quantity, description}]
  units           integer NOT NULL DEFAULT 0 CHECK (units >= 0),
  scheduled_date  date,
  time_window     text CHECK (time_window IS NULL OR char_length(time_window) <= 60),
  driver_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  driver_name     text CHECK (driver_name IS NULL OR char_length(driver_name) <= 120),
  driver_phone    text CHECK (driver_phone IS NULL OR char_length(driver_phone) <= 30),
  delivery_fee    numeric(14,2) CHECK (delivery_fee IS NULL OR delivery_fee >= 0),
  address         text CHECK (address IS NULL OR char_length(address) <= 500),
  contact_phone   text CHECK (contact_phone IS NULL OR char_length(contact_phone) <= 30),
  note            text CHECK (note IS NULL OR char_length(note) <= 500),
  failed_reason   text CHECK (failed_reason IS NULL OR char_length(failed_reason) <= 300),
  attempts        integer NOT NULL DEFAULT 0,
  received_by     text CHECK (received_by IS NULL OR char_length(received_by) <= 120),
  stock_done      boolean NOT NULL DEFAULT false,         -- the goods have left stock (false while payment is still to come)
  delivered_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  delivered_role  text,
  delivered_at    timestamptz,
  out_at          timestamptz,
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deliveries_org_status ON deliveries (org_id, status, scheduled_date);
CREATE INDEX IF NOT EXISTS deliveries_invoice ON deliveries (invoice_id);
ALTER TABLE deliveries ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'deliveries' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON deliveries FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;
