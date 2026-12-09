-- BOOKING-FLOW-2: guided New booking. A group can be held until a deadline while each guest pays their own room.
-- Run in the Supabase SQL editor BEFORE deploying BOOKING-FLOW-2. Safe to run twice.

-- 1. How a group pays, and until when its rooms are held.
ALTER TABLE booking_groups ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'booker'
  CHECK (payment_mode IN ('booker', 'guests'));                              -- booker = one payer; guests = each guest pays their own room
ALTER TABLE booking_groups ADD COLUMN IF NOT EXISTS hold_until timestamptz;  -- rooms still unpaid after this are flagged for the front desk
ALTER TABLE booking_groups ADD COLUMN IF NOT EXISTS send_via text
  CHECK (send_via IS NULL OR send_via IN ('whatsapp', 'sms', 'email'));
ALTER TABLE booking_groups ADD COLUMN IF NOT EXISTS payment_account_id uuid REFERENCES payment_accounts(id) ON DELETE SET NULL;

-- 2. When the front desk last sent a guest their payment details, and how.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS payment_details_sent_at timestamptz;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS payment_details_via text
  CHECK (payment_details_via IS NULL OR payment_details_via IN ('whatsapp', 'sms', 'email'));

-- Check:
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'booking_groups' AND column_name IN ('payment_mode','hold_until','send_via','payment_account_id');
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'reservations' AND column_name IN ('payment_details_sent_at','payment_details_via');
