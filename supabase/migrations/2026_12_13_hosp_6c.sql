-- HOSP-6c (3 Dec 2026): built-in categories for hotel stock items (Ingredients, Drinks, Housekeeping supplies).
-- Needs INV-CAT-1 and HOSP-6a-fix1 (product_categories.not_for_sale). Safe to run twice.
-- Run this in the Supabase SQL editor BEFORE deploying HOSP-6c.

-- 1. Which categories are built in (they can't be renamed or deleted).
ALTER TABLE product_categories ADD COLUMN IF NOT EXISTS system_key text;

-- 2. A hotel that already made a category with one of these names keeps it: it becomes the built-in one.
UPDATE product_categories c
   SET system_key = m.key, not_for_sale = true
  FROM (VALUES ('ingredient', 'ingredients', 'Ingredients'), ('drink', 'drinks', 'Drinks'), ('consumable', 'housekeeping', 'Housekeeping supplies')) AS m(kind, key, name)
 WHERE c.parent_id IS NULL AND c.system_key IS NULL AND lower(c.name) = lower(m.name)
   AND EXISTS (SELECT 1 FROM products p WHERE p.org_id = c.org_id AND p.custom_fields->>'internal_supply' = 'true' AND p.custom_fields->>'item_kind' = m.kind);

-- 3. Make the missing ones for every business that has hotel stock items.
INSERT INTO product_categories (org_id, name, parent_id, position, not_for_sale, system_key)
SELECT x.org_id, m.name, NULL, 100 + m.pos, true, m.key
  FROM (SELECT DISTINCT org_id, custom_fields->>'item_kind' AS kind FROM products WHERE custom_fields->>'internal_supply' = 'true') x
  JOIN (VALUES ('ingredient', 'ingredients', 'Ingredients', 1), ('drink', 'drinks', 'Drinks', 2), ('consumable', 'housekeeping', 'Housekeeping supplies', 3)) AS m(kind, key, name, pos) ON m.kind = x.kind
 WHERE NOT EXISTS (SELECT 1 FROM product_categories c WHERE c.org_id = x.org_id AND c.system_key = m.key)
   AND NOT EXISTS (SELECT 1 FROM product_categories c WHERE c.org_id = x.org_id AND c.parent_id IS NULL AND lower(c.name) = lower(m.name));

-- 4. File the hotel stock items that have no category yet (an item you put in a category of your own stays there).
UPDATE products p
   SET category_id = c.id
  FROM product_categories c
 WHERE p.custom_fields->>'internal_supply' = 'true' AND p.category_id IS NULL AND p.subcategory_id IS NULL
   AND c.org_id = p.org_id AND c.system_key = CASE p.custom_fields->>'item_kind' WHEN 'ingredient' THEN 'ingredients' WHEN 'drink' THEN 'drinks' WHEN 'consumable' THEN 'housekeeping' END;

-- Check: built-in categories made, and hotel stock items still without a category (should be 0)
SELECT (SELECT count(*) FROM product_categories WHERE system_key IS NOT NULL) AS built_in_categories,
       (SELECT count(*) FROM products WHERE custom_fields->>'internal_supply' = 'true' AND category_id IS NULL AND subcategory_id IS NULL) AS unfiled_should_be_0;
