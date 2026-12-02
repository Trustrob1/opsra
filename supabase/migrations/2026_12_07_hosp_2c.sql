-- HOSP-2c (2 Dec 2026): bank accounts and POS terminals per property, and which one a payment went to.
-- Safe to run more than once. Additive only. Run this in the Supabase SQL editor BEFORE deploying HOSP-2c.
-- Needs HOSP-2b (folio_entries, receipts.reservation_id) to be in place.

CREATE TABLE IF NOT EXISTS payment_accounts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id    uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('bank', 'pos')),
  label          text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),   -- what the cashier sees, e.g. "GTBank - Palm Hotel"
  bank_name      text,
  account_name   text,
  account_number text,                                                        -- bank: 6-20 digits; POS: terminal ID (free text)
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_accounts_prop_idx ON payment_accounts (property_id, kind);

-- Which account a payment (receipt) or refund went through. The label is copied so history reads the same if renamed.
ALTER TABLE receipts      ADD COLUMN IF NOT EXISTS payment_account_id    uuid REFERENCES payment_accounts(id) ON DELETE SET NULL;
ALTER TABLE receipts      ADD COLUMN IF NOT EXISTS payment_account_label text;
ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS payment_account_id    uuid REFERENCES payment_accounts(id) ON DELETE SET NULL;
ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS payment_account_label text;

ALTER TABLE payment_accounts ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'payment_accounts'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON payment_accounts TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check (expect 1, then 4):
-- SELECT count(*) FROM information_schema.tables WHERE table_name = 'payment_accounts';
-- SELECT count(*) FROM information_schema.columns WHERE column_name IN ('payment_account_id','payment_account_label') AND table_name IN ('receipts','folio_entries');
