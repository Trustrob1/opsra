-- POS-1: sales points (Restaurant, Lounge, Rooftop...). A "sales point" is a hotel_sections row.
-- Safe to run twice. Apply BEFORE deploying the code.
-- Each point says where its drinks and food are made (the main bar / kitchen, or its own with its own stock place),
-- and who may sell there. Each order line remembers which own bar or kitchen makes it (null = the main one).

ALTER TABLE public.hotel_sections
  ADD COLUMN IF NOT EXISTS drinks_source text NOT NULL DEFAULT 'main',
  ADD COLUMN IF NOT EXISTS food_source text NOT NULL DEFAULT 'main',
  ADD COLUMN IF NOT EXISTS bar_location_id uuid,
  ADD COLUMN IF NOT EXISTS kitchen_location_id uuid,
  ADD COLUMN IF NOT EXISTS staff_mode text NOT NULL DEFAULT 'all',
  ADD COLUMN IF NOT EXISTS staff_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_sections_sources_chk') THEN
    ALTER TABLE public.hotel_sections ADD CONSTRAINT hotel_sections_sources_chk
      CHECK (drinks_source IN ('main','own') AND food_source IN ('main','own') AND staff_mode IN ('all','chosen'));
  END IF;
END $$;

ALTER TABLE public.hospitality_settings
  ADD COLUMN IF NOT EXISTS room_food_section_id uuid,
  ADD COLUMN IF NOT EXISTS room_drinks_section_id uuid;

ALTER TABLE public.pos_order_lines
  ADD COLUMN IF NOT EXISTS station_id uuid;
