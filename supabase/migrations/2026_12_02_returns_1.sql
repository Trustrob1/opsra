-- RETURNS-1 (2 Dec 2026): returns and refunds against paid invoices, with a credit note number on approval.
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying RETURNS-1.

CREATE TABLE IF NOT EXISTS sale_returns (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  invoice_id     uuid NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  number         text,                                   -- credit note number (CN-0001), given when approved
  customer_name  text,
  reason         text NOT NULL CHECK (reason IN ('wrong_size', 'changed_mind', 'faulty', 'other')),
  note           text CHECK (note IS NULL OR char_length(note) <= 500),
  refund_method  text NOT NULL CHECK (refund_method IN ('bank_transfer', 'cash', 'pos', 'credit')),
  amount         numeric(14,2) NOT NULL CHECK (amount > 0),
  currency       text NOT NULL DEFAULT 'NGN',
  location_id    uuid REFERENCES stock_locations(id) ON DELETE SET NULL,   -- where "back to stock" goods are put
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by   uuid,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  decided_by     uuid,
  decided_at     timestamptz,
  decision_note  text CHECK (decision_note IS NULL OR char_length(decision_note) <= 300),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sale_returns_org ON sale_returns (org_id, status, requested_at DESC);
CREATE INDEX IF NOT EXISTS sale_returns_invoice ON sale_returns (invoice_id);
CREATE UNIQUE INDEX IF NOT EXISTS sale_returns_number ON sale_returns (org_id, number) WHERE number IS NOT NULL;

CREATE TABLE IF NOT EXISTS sale_return_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id        uuid NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
  org_id           uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  invoice_item_id  uuid NOT NULL REFERENCES invoice_items(id) ON DELETE RESTRICT,
  product_id       uuid,
  description      text NOT NULL,
  variant          text,
  quantity         integer NOT NULL CHECK (quantity > 0),
  unit_price       numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  amount           numeric(14,2) NOT NULL CHECK (amount >= 0),
  condition        text NOT NULL CHECK (condition IN ('restock', 'damaged'))
);
CREATE INDEX IF NOT EXISTS sale_return_items_return ON sale_return_items (return_id);
CREATE INDEX IF NOT EXISTS sale_return_items_line ON sale_return_items (invoice_item_id);

ALTER TABLE sale_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_return_items ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'sale_returns' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON sale_returns FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'sale_return_items' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON sale_return_items FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Credit note numbers use the same counter table; let it hold a 'credit_note' counter.
ALTER TABLE invoice_counters DROP CONSTRAINT IF EXISTS invoice_counters_kind_check;
ALTER TABLE invoice_counters ADD CONSTRAINT invoice_counters_kind_check
  CHECK (kind IN ('quote','invoice','receipt','credit_note'));

-- Check: both tables exist (expect 2)
SELECT count(*) AS tables_should_be_2 FROM information_schema.tables
WHERE table_schema = 'public' AND table_name IN ('sale_returns', 'sale_return_items');
