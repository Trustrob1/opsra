-- HOSP-9d: who got an item ready and who served it, for the Order history screen.
ALTER TABLE pos_order_lines ADD COLUMN IF NOT EXISTS ready_by  uuid;
ALTER TABLE pos_order_lines ADD COLUMN IF NOT EXISTS served_by uuid;
CREATE INDEX IF NOT EXISTS pos_orders_property_opened ON pos_orders (property_id, opened_at DESC);
