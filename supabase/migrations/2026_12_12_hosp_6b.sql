-- HOSP-6b (2 Dec 2026): orders at a table or the bar, the kitchen / bar ticket screen, and paying or charging to a room.
-- Needs HOSP-6a (menu_items, dining_tables) and HOSP-2b (reservations, receipts). Safe to run twice.
-- Run this in the Supabase SQL editor BEFORE deploying HOSP-6b.

-- 1. An order: one table or one bar tab or one room-service request. Money is in kobo.
CREATE TABLE IF NOT EXISTS pos_orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id    uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  number         integer NOT NULL,                                   -- 1, 2, 3 ... per property, shown to staff as #12
  outlet         text NOT NULL DEFAULT 'restaurant' CHECK (outlet IN ('restaurant', 'bar', 'room_service')),
  table_id       uuid REFERENCES dining_tables(id) ON DELETE SET NULL,
  table_name     text,                                               -- kept as written, so a renamed table doesn't change old bills
  guest_name     text CHECK (guest_name IS NULL OR char_length(guest_name) <= 80),
  note           text CHECK (note IS NULL OR char_length(note) <= 300),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'charged', 'void')),
  reservation_id uuid REFERENCES reservations(id) ON DELETE SET NULL,   -- set when charged to a room
  receipt_id     uuid,                                                -- set when paid
  folio_entry_id uuid,                                                -- set when charged to a room
  charges        jsonb NOT NULL DEFAULT '[]'::jsonb,                  -- VAT / service charge lines frozen at settlement
  total_kobo     bigint NOT NULL DEFAULT 0 CHECK (total_kobo >= 0),   -- frozen at settlement; open orders are worked out live
  void_reason    text,
  opened_by      uuid,
  settled_by     uuid,
  opened_at      timestamptz NOT NULL DEFAULT now(),
  settled_at     timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pos_orders_number ON pos_orders (property_id, number);
CREATE INDEX IF NOT EXISTS pos_orders_open ON pos_orders (property_id, status, opened_at DESC);

-- 2. The lines. name and price are copied from the menu when added, so a later menu change never rewrites a bill.
CREATE TABLE IF NOT EXISTS pos_order_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  order_id     uuid NOT NULL REFERENCES pos_orders(id) ON DELETE CASCADE,
  menu_item_id uuid REFERENCES menu_items(id) ON DELETE SET NULL,
  name         text NOT NULL,
  outlet       text NOT NULL DEFAULT 'restaurant' CHECK (outlet IN ('restaurant', 'bar', 'room_service')),
  price_kobo   bigint NOT NULL DEFAULT 0 CHECK (price_kobo >= 0),
  quantity     integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  note         text CHECK (note IS NULL OR char_length(note) <= 200),
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'sent', 'preparing', 'ready', 'served', 'void')),
  stock_taken  boolean NOT NULL DEFAULT false,                       -- the recipe has been taken out of stock
  wasted       boolean NOT NULL DEFAULT false,                       -- voided after it was made: stock stays out, recorded as wastage
  void_reason  text,
  voided_by    uuid,
  voided_at    timestamptz,
  sent_at      timestamptz,
  ready_at     timestamptz,
  served_at    timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pos_order_lines_order ON pos_order_lines (order_id);
CREATE INDEX IF NOT EXISTS pos_order_lines_kitchen ON pos_order_lines (org_id, outlet, status) WHERE status IN ('sent', 'preparing', 'ready');

-- 3. A payment taken for an order is an ordinary receipt, linked to it (like hotel payments are linked to a booking).
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS pos_order_id uuid REFERENCES pos_orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS receipts_pos_order_idx ON receipts (pos_order_id) WHERE pos_order_id IS NOT NULL;

-- 4. Server-only tables.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['pos_orders', 'pos_order_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON %I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

-- Check: expect 2 tables and 1 column
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('pos_orders', 'pos_order_lines')) AS tables_should_be_2,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'receipts' AND column_name = 'pos_order_id') AS column_should_be_1;
