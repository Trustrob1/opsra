-- ONLINE-GROUP-1: guests can book several rooms in one online booking and pay once, or each guest pays their own room.
-- Run in the Supabase SQL editor BEFORE deploying ONLINE-GROUP-1. Safe to run twice. Additive only:
-- nothing changes for a hotel until a manager turns "Several rooms" on in Online booking settings.
-- Needs BOOKING-FLOW-1/2 (booking_groups) and HOSP-3 / HOSP-BANK-1 (hotel_online_payments).

-- 1. Hotel settings (per property).
ALTER TABLE hospitality_settings
  ADD COLUMN IF NOT EXISTS online_multi_room       boolean NOT NULL DEFAULT false,                                   -- guests may book more than one room
  ADD COLUMN IF NOT EXISTS online_max_rooms        integer NOT NULL DEFAULT 5  CHECK (online_max_rooms BETWEEN 2 AND 20),
  ADD COLUMN IF NOT EXISTS online_each_guest_pays  boolean NOT NULL DEFAULT false,                                   -- the booker may send each guest their own payment link
  ADD COLUMN IF NOT EXISTS online_group_hold_hours integer NOT NULL DEFAULT 48 CHECK (online_group_hold_hours BETWEEN 1 AND 168),
  ADD COLUMN IF NOT EXISTS online_guest_remove_room boolean NOT NULL DEFAULT true;                                   -- guests may drop one room online

-- 2. The group an online booking made. The booker's page is opened with a secret link (only its hash is stored).
ALTER TABLE booking_groups
  ADD COLUMN IF NOT EXISTS online_token_hash text,
  ADD COLUMN IF NOT EXISTS online_source     text;
CREATE UNIQUE INDEX IF NOT EXISTS booking_groups_online_token_idx ON booking_groups (online_token_hash) WHERE online_token_hash IS NOT NULL;

-- 3. One payment can cover every room of a group (the booker pays once). group_id is set on that one payment, and split says
--    how many kobo of it belongs to each room: {"<reservation id>": kobo}. Payments for a single room leave both empty.
ALTER TABLE hotel_online_payments
  ADD COLUMN IF NOT EXISTS group_id uuid REFERENCES booking_groups(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS split    jsonb;
CREATE INDEX IF NOT EXISTS hotel_online_payments_group_idx ON hotel_online_payments (group_id) WHERE group_id IS NOT NULL;

-- Check (expect 5 + 2 + 2 columns):
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'hospitality_settings' AND column_name LIKE 'online\_%' AND column_name IN
--     ('online_multi_room','online_max_rooms','online_each_guest_pays','online_group_hold_hours','online_guest_remove_room');
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'booking_groups' AND column_name IN ('online_token_hash','online_source');
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'hotel_online_payments' AND column_name IN ('group_id','split');
