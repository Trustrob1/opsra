-- HOSP-BANK-1: guests can book online and pay by bank transfer (no Paystack needed). Run BEFORE deploying HOSP-BANK-1.
-- Safe to run more than once. Additive only: nothing changes for a hotel until a manager turns "Bank transfer" on.
-- Needs HOSP-3 (hotel_online_payments) and HOSP-2c (payment_accounts).

-- Per property (a branch is a property): whether guests may pay by transfer, how long a room is held, which amounts they may pay,
-- and which bank account the guest is shown (empty = the property's first active bank account).
ALTER TABLE hospitality_settings
  ADD COLUMN IF NOT EXISTS online_bank_transfer     boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS online_bank_hold_minutes integer NOT NULL DEFAULT 240 CHECK (online_bank_hold_minutes BETWEEN 60 AND 1440),
  ADD COLUMN IF NOT EXISTS online_bank_pay_options  text    NOT NULL DEFAULT 'both' CHECK (online_bank_pay_options IN ('deposit', 'full', 'both')),
  ADD COLUMN IF NOT EXISTS online_bank_account_id   uuid REFERENCES payment_accounts(id) ON DELETE SET NULL;

-- How an online booking was paid, which bank account it went to, and the guest's "I have paid" with an optional receipt photo.
ALTER TABLE hotel_online_payments
  ADD COLUMN IF NOT EXISTS method             text NOT NULL DEFAULT 'paystack' CHECK (method IN ('paystack', 'bank_transfer')),
  ADD COLUMN IF NOT EXISTS payment_account_id uuid REFERENCES payment_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS guest_paid_at      timestamptz,
  ADD COLUMN IF NOT EXISTS proof_path         text,
  ADD COLUMN IF NOT EXISTS confirmed_by       uuid,
  ADD COLUMN IF NOT EXISTS confirmed_at       timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_reason    text;
CREATE INDEX IF NOT EXISTS hotel_online_payments_bank_idx ON hotel_online_payments (property_id, status) WHERE method = 'bank_transfer';

-- Private bucket for receipt photos: opened by staff through short-lived signed links only.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('hotel-transfer-proof', 'hotel-transfer-proof', false, 5242880)
ON CONFLICT (id) DO NOTHING;
