-- HOSP-2b (2 Dec 2026): the guest's bill and payments. Safe to run more than once. Additive only.
-- Run this in the Supabase SQL editor BEFORE deploying HOSP-2b. Needs HOSP-2a (reservations) to be in place.

-- 1. Extras, discounts and refunds on a booking's bill. Money in kobo. Room nights come from the booking itself.
CREATE TABLE IF NOT EXISTS folio_entries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  reservation_id  uuid NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('extra', 'discount', 'refund')),
  description     text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  amount_kobo     bigint NOT NULL CHECK (amount_kobo > 0),
  method          text,                                  -- refunds: how the money went back
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  voided_at       timestamptz,
  voided_by       uuid,
  void_reason     text
);
CREATE INDEX IF NOT EXISTS folio_entries_res_idx ON folio_entries (reservation_id, created_at);

-- 2. Payments are normal Opsra receipts, linked to the booking (nullable; nothing else changes).
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS reservation_id uuid REFERENCES reservations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS receipts_reservation_idx ON receipts (reservation_id) WHERE reservation_id IS NOT NULL;

-- 3. RLS: server-only table
ALTER TABLE folio_entries ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'folio_entries'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON folio_entries TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check (expect 1 table and 1 column):
-- SELECT count(*) FROM information_schema.tables WHERE table_name = 'folio_entries';
-- SELECT count(*) FROM information_schema.columns WHERE table_name = 'receipts' AND column_name = 'reservation_id';
