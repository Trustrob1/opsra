-- HOSP-6d (3 Dec 2026): the built-in "Drinks" category is called "Bar stock" (it can be renamed again). Safe to run twice.
UPDATE product_categories c
   SET name = 'Bar stock'
 WHERE c.system_key = 'drinks' AND c.name = 'Drinks'
   AND NOT EXISTS (SELECT 1 FROM product_categories x WHERE x.org_id = c.org_id AND x.parent_id IS NULL AND lower(x.name) = 'bar stock');
SELECT name AS built_in_drinks_category_now FROM product_categories WHERE system_key = 'drinks';
