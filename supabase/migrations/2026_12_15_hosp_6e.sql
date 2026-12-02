-- HOSP-6e (3 Dec 2026): selling sections (lounge, rooftop, poolside...) with their own menu prices.
-- Needs HOSP-6a (dining_tables, menu_items) and HOSP-6b (pos_orders). Safe to run twice.
-- Run this in the Supabase SQL editor BEFORE deploying HOSP-6e.

-- 1. A section of the hotel where food and drinks are served.
CREATE TABLE IF NOT EXISTS hotel_sections (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  position    integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_sections_name_uq ON hotel_sections (property_id, lower(name));

-- 2. Tables and orders belong to a section (optional). The order keeps the section's name as it was, like table_name.
ALTER TABLE dining_tables ADD COLUMN IF NOT EXISTS section_id uuid REFERENCES hotel_sections(id) ON DELETE SET NULL;
ALTER TABLE pos_orders    ADD COLUMN IF NOT EXISTS section_id uuid REFERENCES hotel_sections(id) ON DELETE SET NULL;
ALTER TABLE pos_orders    ADD COLUMN IF NOT EXISTS section_name text;

-- 3. A menu item's price in one section (null = the normal price), or "not sold here".
CREATE TABLE IF NOT EXISTS menu_section_prices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  menu_item_id uuid NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  section_id   uuid NOT NULL REFERENCES hotel_sections(id) ON DELETE CASCADE,
  price_kobo   bigint CHECK (price_kobo IS NULL OR price_kobo >= 0),
  not_sold     boolean NOT NULL DEFAULT false,
  UNIQUE (menu_item_id, section_id)
);

-- 4. Server-only tables.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_sections', 'menu_section_prices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

-- 5. Tables you already gave an "area" become sections, and are linked to them.
INSERT INTO hotel_sections (org_id, property_id, name, position)
SELECT d.org_id, d.property_id, d.area, row_number() OVER (PARTITION BY d.property_id ORDER BY d.area)
  FROM (SELECT DISTINCT ON (property_id, lower(btrim(area))) org_id, property_id, btrim(area) AS area
          FROM dining_tables WHERE area IS NOT NULL AND btrim(area) <> '') d
 WHERE NOT EXISTS (SELECT 1 FROM hotel_sections s WHERE s.property_id = d.property_id AND lower(s.name) = lower(d.area));

UPDATE dining_tables t SET section_id = s.id
  FROM hotel_sections s
 WHERE t.section_id IS NULL AND t.area IS NOT NULL AND s.property_id = t.property_id AND lower(s.name) = lower(btrim(t.area));

-- Check: expect 2 tables and 3 columns
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('hotel_sections', 'menu_section_prices')) AS tables_should_be_2,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'dining_tables' AND column_name = 'section_id') OR (table_name = 'pos_orders' AND column_name IN ('section_id', 'section_name')))) AS columns_should_be_3;
