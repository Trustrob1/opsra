-- INV-CAT-1 (3 Dec 2026): product categories and sub-categories for inventory. Optional: a business that never uses them
-- is unaffected. Two levels only: a category, and sub-categories under it. A product may have a category, a sub-category, both, or neither.
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying INV-CAT-1.

CREATE TABLE IF NOT EXISTS product_categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  parent_id  uuid REFERENCES product_categories(id) ON DELETE CASCADE,   -- null = a category; set = a sub-category
  name       text NOT NULL,
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- one name once per level: two categories can't share a name, nor two sub-categories under the same category
CREATE UNIQUE INDEX IF NOT EXISTS product_categories_name
  ON product_categories (org_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
CREATE INDEX IF NOT EXISTS product_categories_org ON product_categories (org_id, parent_id, position);

ALTER TABLE products ADD COLUMN IF NOT EXISTS category_id    uuid REFERENCES product_categories(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS subcategory_id uuid REFERENCES product_categories(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS products_category ON products (org_id, category_id);

ALTER TABLE product_categories ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'product_categories' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON product_categories FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check: 1 table and 2 columns (expect 1 and 2)
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'product_categories') AS table_should_be_1,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name IN ('category_id', 'subcategory_id')) AS columns_should_be_2;
