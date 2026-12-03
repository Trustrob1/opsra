-- DISCOUNT-1 (3 Dec 2026): preset offers per product or size, and manager approval of any extra discount a rep gives.
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying DISCOUNT-1.

CREATE TABLE IF NOT EXISTS product_offers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant    text NOT NULL DEFAULT '',                       -- the size's title; '' = a product with one size
  kind       text NOT NULL CHECK (kind IN ('percent', 'amount')),
  value      numeric(14,2) NOT NULL CHECK (value > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, product_id, variant)
);
CREATE INDEX IF NOT EXISTS product_offers_org ON product_offers (org_id, product_id);
ALTER TABLE product_offers ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'product_offers' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON product_offers FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_approval      text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_extra         numeric(14,2);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_reason        text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_requested_by  uuid;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_requested_at  timestamptz;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_decided_by    uuid;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_decided_at    timestamptz;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_decision_note text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_discount_approval_check') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_discount_approval_check
      CHECK (discount_approval IS NULL OR discount_approval IN ('pending', 'approved', 'rejected'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS invoices_discount_pending ON invoices (org_id) WHERE discount_approval = 'pending';

-- Check: 1 table and 8 columns (expect 1 and 8)
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'product_offers') AS table_should_be_1,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name LIKE 'discount\_%') AS columns_should_be_8;
