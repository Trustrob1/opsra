-- ROOM-GATE-1: the room QR code becomes a gateway. The guest proves surname AND phone number for a booking that is checked in,
-- and gets a link to their room page when they check in. Safe to run twice. Additive only.
ALTER TABLE hospitality_settings
  ADD COLUMN IF NOT EXISTS online_send_room_link boolean NOT NULL DEFAULT true;     -- email the room link at check-in (needs the guest's email and the room-QR plan feature)
-- Check: SELECT column_name FROM information_schema.columns WHERE table_name = 'hospitality_settings' AND column_name = 'online_send_room_link';
