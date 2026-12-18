-- ONLINE-TOPUP-1: a guest can add spending money to their stay from their booking page (card or bank transfer).
-- Run in the Supabase SQL editor BEFORE deploying ONLINE-TOPUP-1. Safe to run twice. Additive only:
-- nothing changes for a hotel until a manager turns "Let guests add spending money" on in Online booking settings.
-- Needs HOSP-3 / HOSP-BANK-1 (hotel_online_payments). The money goes onto the stay as an advance (LEDGER-1), the same as at the front desk.

-- 1. Hotel settings (per property). No fixed top-up limit: the smallest amount is the hotel's choice, the largest is optional (empty = no limit).
ALTER TABLE hospitality_settings
  ADD COLUMN IF NOT EXISTS online_topup           boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS online_topup_min_kobo  bigint  NOT NULL DEFAULT 500000 CHECK (online_topup_min_kobo >= 10000),
  ADD COLUMN IF NOT EXISTS online_topup_max_kobo  bigint  CHECK (online_topup_max_kobo IS NULL OR online_topup_max_kobo >= 10000),
  ADD COLUMN IF NOT EXISTS online_topup_quick     jsonb   NOT NULL DEFAULT '[2000000, 5000000, 10000000]'::jsonb;   -- the quick-amount buttons, in kobo

-- 2. A top-up is a payment with kind 'topup'. It belongs to one stay and has no booking hold behind it.
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'hotel_online_payments'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%' LOOP
    EXECUTE format('ALTER TABLE hotel_online_payments DROP CONSTRAINT %I', c);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'hotel_online_payments'::regclass AND conname = 'hotel_online_payments_kind_chk') THEN
    ALTER TABLE hotel_online_payments ADD CONSTRAINT hotel_online_payments_kind_chk CHECK (kind IN ('deposit', 'full', 'topup'));
  END IF;
END $$;

-- Check (expect 4 columns, and a constraint that lists topup):
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'hospitality_settings' AND column_name LIKE 'online_topup%';
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'hotel_online_payments_kind_chk';
