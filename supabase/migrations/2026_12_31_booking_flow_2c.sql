-- BOOKING-FLOW-2c: an optional "arrive by" time on a booked room. After it passes, the booking shows up as overdue for the front desk.
-- Run in the Supabase SQL editor BEFORE deploying BOOKING-FLOW-2c. Safe to run twice.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS arrive_by timestamptz;
-- Check: SELECT column_name FROM information_schema.columns WHERE table_name = 'reservations' AND column_name = 'arrive_by';
