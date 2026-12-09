-- BOOKING-FLOW-1: several rooms in one booking, a discount limit for front desk, and manager approval of bigger discounts.
-- Run in the Supabase SQL editor BEFORE deploying BOOKING-FLOW-1c. Safe to run twice.

-- 1. A group: one guest or company who books several rooms together. Each room is still its own reservation (own guest name,
--    own bill); group_id on the reservation links them. Paying for the group is split across the rooms.
CREATE TABLE IF NOT EXISTS booking_groups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id  uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),   -- the company, or the lead guest when there is none
  lead_name    text CHECK (lead_name IS NULL OR char_length(lead_name) <= 120),
  lead_phone   text CHECK (lead_phone IS NULL OR char_length(lead_phone) <= 40),
  lead_email   text CHECK (lead_email IS NULL OR char_length(lead_email) <= 200),
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_groups_org_idx ON booking_groups (org_id, property_id, created_at DESC);

ALTER TABLE reservations ADD COLUMN IF NOT EXISTS group_id uuid REFERENCES booking_groups(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS reservations_group_idx ON reservations (group_id) WHERE group_id IS NOT NULL;

-- 2. The most discount (percent of the room charges) front desk can give without asking. Set by the manager. 0 = none.
ALTER TABLE hospitality_settings ADD COLUMN IF NOT EXISTS staff_discount_limit_pct numeric(5,2) NOT NULL DEFAULT 0
  CHECK (staff_discount_limit_pct >= 0 AND staff_discount_limit_pct <= 100);

-- 3. Requests for a bigger discount. A manager approves (the discount is then put on the bill) or declines.
--    amount_kobo is the total for the request; for a group it is shared across the group's rooms when approved.
CREATE TABLE IF NOT EXISTS discount_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id     uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id  uuid REFERENCES reservations(id) ON DELETE CASCADE,
  group_id        uuid REFERENCES booking_groups(id) ON DELETE CASCADE,
  percent         numeric(5,2) CHECK (percent IS NULL OR (percent > 0 AND percent <= 100)),
  amount_kobo     bigint NOT NULL CHECK (amount_kobo > 0),
  reason          text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 200),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  requested_by    uuid,
  decided_by      uuid,
  decided_at      timestamptz,
  decision_note   text CHECK (decision_note IS NULL OR char_length(decision_note) <= 200),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT discount_requests_target_chk CHECK (reservation_id IS NOT NULL OR group_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS discount_requests_open_idx ON discount_requests (org_id, property_id, status, created_at DESC);

-- 4. Row level security: only the server (service role) reads or writes these tables.
ALTER TABLE booking_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE discount_requests ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'booking_groups'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON booking_groups TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'discount_requests'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON discount_requests TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check (expect 2 tables, 1 + 1 columns):
--   SELECT table_name FROM information_schema.tables WHERE table_name IN ('booking_groups','discount_requests');
--   SELECT column_name FROM information_schema.columns WHERE (table_name='reservations' AND column_name='group_id') OR (table_name='hospitality_settings' AND column_name='staff_discount_limit_pct');
