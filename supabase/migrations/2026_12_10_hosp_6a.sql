-- HOSP-6a (2 Dec 2026): Restaurant & Bar set-up: menu, recipes, tables, and the stock places for kitchen and bar.
-- Safe to run more than once. Additive only. Run this in the Supabase SQL editor BEFORE deploying HOSP-6a. Needs HOSP-4b in place.

-- 1. Which stock place the kitchen and the bar take their stock from (per property).
ALTER TABLE hospitality_settings ADD COLUMN IF NOT EXISTS kitchen_stock_location_id uuid;
ALTER TABLE hospitality_settings ADD COLUMN IF NOT EXISTS bar_stock_location_id     uuid;

-- 2. Tables in the restaurant or bar.
CREATE TABLE IF NOT EXISTS dining_tables (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  area        text,
  seats       integer CHECK (seats IS NULL OR seats BETWEEN 1 AND 100),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dining_tables_name_uq ON dining_tables (property_id, lower(name));

-- 3. The menu. Prices are in kobo, like rooms and folios.
CREATE TABLE IF NOT EXISTS menu_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  category    text,
  outlet      text NOT NULL DEFAULT 'restaurant' CHECK (outlet IN ('restaurant', 'bar', 'room_service')),
  price_kobo  bigint NOT NULL DEFAULT 0 CHECK (price_kobo >= 0),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS menu_items_prop_idx ON menu_items (property_id, is_active);

-- 4. What one portion uses. product_id is a stock item (ingredient or drink); quantity is in its smallest unit (grams, ml or pieces).
CREATE TABLE IF NOT EXISTS recipe_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  menu_item_id uuid NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  product_id   uuid NOT NULL,
  quantity     integer NOT NULL CHECK (quantity > 0),
  UNIQUE (menu_item_id, product_id)
);

-- 5. RLS: server-only tables
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['dining_tables', 'menu_items', 'recipe_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;
