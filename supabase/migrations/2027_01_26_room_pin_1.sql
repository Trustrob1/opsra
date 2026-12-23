-- ROOMPIN-1: a PIN for each booking, so billing food and drinks to a room needs the guest's own PIN. Only a scrambled (hashed) PIN is stored.
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS room_pin_hash text;
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS room_pin_set_at timestamptz;
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS room_pin_sent_to text;          -- 'ch••••@gmail.com', or 'on screen' when reception showed it once
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS room_pin_failed integer NOT NULL DEFAULT 0;
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS room_pin_locked_until timestamptz;

-- a guest asks reception for a new PIN
CREATE TABLE IF NOT EXISTS public.hotel_pin_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  property_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  unit_id uuid,
  room_number text,
  guest_name text,
  has_email boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','approved','declined')),
  checks jsonb NOT NULL DEFAULT '{}'::jsonb,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_pin_requests_open ON public.hotel_pin_requests (property_id, status, created_at);
ALTER TABLE public.hotel_pin_requests ENABLE ROW LEVEL SECURITY;

-- a visitor asks the room guest to approve an order
ALTER TABLE public.hotel_guest_orders ADD COLUMN IF NOT EXISTS approval_token_hash text;
ALTER TABLE public.hotel_guest_orders ADD COLUMN IF NOT EXISTS approval_expires_at timestamptz;
ALTER TABLE public.hotel_guest_orders ADD COLUMN IF NOT EXISTS approval_by_name text;
ALTER TABLE public.hotel_guest_orders ADD COLUMN IF NOT EXISTS verified_by text;          -- 'pin', 'session' or 'resident'
CREATE INDEX IF NOT EXISTS hotel_guest_orders_approval ON public.hotel_guest_orders (approval_token_hash) WHERE approval_token_hash IS NOT NULL;
ALTER TABLE public.hotel_guest_orders DROP CONSTRAINT IF EXISTS hotel_guest_orders_status_check;
ALTER TABLE public.hotel_guest_orders ADD CONSTRAINT hotel_guest_orders_status_check
  CHECK (status IN ('awaiting_payment','awaiting_approval','waiting','confirmed','declined','expired','cancelled'));
