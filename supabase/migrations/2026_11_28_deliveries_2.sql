-- DELIVERY-1b: pay on delivery is a per-business choice (off by default). Royal Rest has it on.
ALTER TABLE stock_settings ADD COLUMN IF NOT EXISTS pay_on_delivery boolean NOT NULL DEFAULT false;
UPDATE stock_settings SET pay_on_delivery = true WHERE org_id = '00b381e2-9c74-42ff-8017-afb762b4b564';
