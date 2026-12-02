-- HOSP-6a-fix1 (2 Dec 2026): a "not for sale" switch for inventory categories.
-- Products in a category marked not for sale stay in Stock and Inventory but are never offered at the till, on invoices,
-- on the website, or to the AI and WhatsApp. (Marking single products needs no change: it is saved on the product.)
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying HOSP-6a-fix1.

ALTER TABLE product_categories ADD COLUMN IF NOT EXISTS not_for_sale boolean NOT NULL DEFAULT false;

-- Check: expect 1
SELECT count(*) AS column_should_be_1
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'product_categories' AND column_name = 'not_for_sale';
