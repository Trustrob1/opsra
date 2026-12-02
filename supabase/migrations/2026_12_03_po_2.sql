-- PO-2 (3 Dec 2026): supplier bills - what you owe a supplier. A record only: Opsra does not pay anyone.
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying PO-2.

CREATE TABLE IF NOT EXISTS supplier_bills (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  po_id       uuid REFERENCES purchase_orders(id) ON DELETE SET NULL,
  bill_number text,                                   -- the supplier's own invoice number
  amount      numeric(14, 2) NOT NULL CHECK (amount > 0),
  bill_date   date NOT NULL DEFAULT current_date,
  due_date    date,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'void')),
  paid_at     date,
  paid_note   text,                                   -- how it was paid (bank transfer, cash ...), typed by a person
  note        text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_bills_org ON supplier_bills (org_id, status, due_date);
CREATE INDEX IF NOT EXISTS supplier_bills_po ON supplier_bills (po_id);

ALTER TABLE supplier_bills ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'supplier_bills' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON supplier_bills FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check: 1 table (expect 1)
SELECT count(*) AS tables_should_be_1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'supplier_bills';
