-- DELIVERY-2: proof of delivery photo, morning summary setting, private photo bucket.
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS proof_path text;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS proof_at timestamptz;
CREATE INDEX IF NOT EXISTS deliveries_driver_idx ON deliveries (org_id, driver_user_id, status);

ALTER TABLE stock_settings ADD COLUMN IF NOT EXISTS delivery_summary boolean NOT NULL DEFAULT true;

-- Private bucket: photos are opened through short-lived signed links only.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('delivery-proof', 'delivery-proof', false, 8388608)
ON CONFLICT (id) DO NOTHING;
