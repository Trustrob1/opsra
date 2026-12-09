-- ROOMS-FLOW-1: the hotel's total number of rooms and its floors, so setup can show "32 of 40 rooms created, 8 left".
-- Additive and nullable: nothing existing changes. A room's name is stored in units.number (text), now allowed up to 40 characters in the API.
ALTER TABLE properties ADD COLUMN IF NOT EXISTS total_rooms integer;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS floors jsonb NOT NULL DEFAULT '[]'::jsonb;
