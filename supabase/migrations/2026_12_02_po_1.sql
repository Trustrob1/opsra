-- PO-1 (2 Dec 2026): suppliers and purchase orders.
-- Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying PO-1.

CREATE TABLE IF NOT EXISTS suppliers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  name       text NOT NULL,
  phone      text,
  email      text,
  notes      text,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_org_name ON suppliers (org_id, lower(name));

CREATE TABLE IF NOT EXISTS purchase_orders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  number        text NOT NULL,
  supplier_id   uuid NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  location_id   uuid NOT NULL REFERENCES stock_locations(id) ON DELETE RESTRICT,
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ordered', 'part_received', 'received', 'cancelled')),
  expected_date date,
  note          text,
  closed_short  boolean NOT NULL DEFAULT false,   -- closed with some of it never arriving
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  ordered_at    timestamptz,
  received_at   timestamptz,
  cancelled_at  timestamptz,
  UNIQUE (org_id, number)
);
CREATE INDEX IF NOT EXISTS purchase_orders_org ON purchase_orders (org_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id        uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  product_id   uuid NOT NULL,
  variant      text NOT NULL DEFAULT '',
  title        text NOT NULL,
  qty_ordered  integer NOT NULL CHECK (qty_ordered > 0),
  qty_received integer NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
  unit_cost    numeric(14, 2) CHECK (unit_cost IS NULL OR unit_cost >= 0),
  position     integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS purchase_order_items_po ON purchase_order_items (po_id, position);

ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_items ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'suppliers' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON suppliers FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'purchase_orders' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON purchase_orders FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'purchase_order_items' AND policyname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON purchase_order_items FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Check: 3 tables (expect 3)
SELECT count(*) AS tables_should_be_3 FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('suppliers', 'purchase_orders', 'purchase_order_items');
