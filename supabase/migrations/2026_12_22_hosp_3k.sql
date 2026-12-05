-- HOSP-3k: guests order room service from the QR code in their room (Chioma). Staff confirm every order before it reaches the kitchen or bar.
ALTER TABLE units ADD COLUMN IF NOT EXISTS order_token text;
CREATE UNIQUE INDEX IF NOT EXISTS units_order_token_uq ON units (order_token) WHERE order_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS hotel_guest_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  property_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  unit_id uuid,
  room_number text,
  guest_name text,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  note text,
  pay_choice text NOT NULL CHECK (pay_choice IN ('room','paystack')),
  total_kobo bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('awaiting_payment','waiting','confirmed','declined','expired')),
  token_hash text NOT NULL,
  pay_reference text,
  paid_kobo bigint NOT NULL DEFAULT 0,
  refunded boolean NOT NULL DEFAULT false,
  decline_reason text,
  pos_order_id uuid,
  confirmed_by uuid,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_guest_orders_queue ON hotel_guest_orders (property_id, status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_guest_orders_token ON hotel_guest_orders (token_hash);
ALTER TABLE hotel_guest_orders ENABLE ROW LEVEL SECURITY;
