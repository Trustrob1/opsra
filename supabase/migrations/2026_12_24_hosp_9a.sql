-- HOSP-9a: visitors order from the QR code on a restaurant table; guests can cancel an order before the team confirms it.
-- Safe to run more than once. Additive, except that two old check lists are replaced by longer ones.
ALTER TABLE dining_tables ADD COLUMN IF NOT EXISTS order_token text;
CREATE UNIQUE INDEX IF NOT EXISTS dining_tables_order_token_uq ON dining_tables (order_token) WHERE order_token IS NOT NULL;

ALTER TABLE hotel_guest_orders ALTER COLUMN reservation_id DROP NOT NULL;
ALTER TABLE hotel_guest_orders ADD COLUMN IF NOT EXISTS table_id uuid;
ALTER TABLE hotel_guest_orders ADD COLUMN IF NOT EXISTS table_name text;
ALTER TABLE hotel_guest_orders ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'room';

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'hotel_guest_orders'::regclass AND contype = 'c'
             AND (pg_get_constraintdef(oid) LIKE '%pay_choice%' OR pg_get_constraintdef(oid) LIKE '%status%' OR pg_get_constraintdef(oid) LIKE '%source%')
  LOOP
    EXECUTE format('ALTER TABLE hotel_guest_orders DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE hotel_guest_orders ADD CONSTRAINT hotel_guest_orders_pay_choice_check CHECK (pay_choice IN ('room','paystack','table','counter'));
ALTER TABLE hotel_guest_orders ADD CONSTRAINT hotel_guest_orders_status_check CHECK (status IN ('awaiting_payment','waiting','confirmed','declined','expired','cancelled'));
ALTER TABLE hotel_guest_orders ADD CONSTRAINT hotel_guest_orders_source_check CHECK (source IN ('room','table'));
