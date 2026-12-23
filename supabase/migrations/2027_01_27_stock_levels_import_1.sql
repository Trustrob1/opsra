-- STOCK-IMPORT-1 (27 Jan 2027): group low-stock levels, and a log of spreadsheet imports for hotel stock.
-- 1) stock_group_levels: one "warn me at or below" number for a whole kind (ingredients, bar drinks, room supplies) or a whole
--    category (Beer, Linen), per counting unit (pieces, grams, millilitres). An item's own number still wins; nothing changes
--    for any hotel until a manager sets a group level.
-- 2) hospitality_stock_imports: who imported what and when.
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying STOCK-IMPORT-1.

CREATE TABLE IF NOT EXISTS public.stock_group_levels (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  scope      text NOT NULL CHECK (scope IN ('kind', 'category')),
  scope_key  text NOT NULL,                     -- 'ingredient' | 'drink' | 'consumable', or a product_categories id
  unit       text NOT NULL CHECK (unit IN ('pcs', 'g', 'ml')),
  level      integer NOT NULL CHECK (level > 0),  -- in the smallest unit (grams, ml, pieces)
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_group_levels_one
  ON public.stock_group_levels (org_id, scope, scope_key, unit);

CREATE TABLE IF NOT EXISTS public.hospitality_stock_imports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  property_id uuid,
  user_id     uuid,
  file_name   text,
  created     integer NOT NULL DEFAULT 0,
  stocked     integer NOT NULL DEFAULT 0,
  skipped     integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hospitality_stock_imports_org ON public.hospitality_stock_imports (org_id, created_at DESC);

ALTER TABLE public.stock_group_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospitality_stock_imports ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'stock_group_levels' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON public.stock_group_levels FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'hospitality_stock_imports' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON public.hospitality_stock_imports FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check: 2 tables (expect 2)
SELECT count(*) AS tables_should_be_2 FROM information_schema.tables
WHERE table_schema = 'public' AND table_name IN ('stock_group_levels', 'hospitality_stock_imports');
