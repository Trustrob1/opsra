-- ROOM-REQ-1: how guests pay for room-page services, outside providers (drivers, taxis) and who handles each service.
-- Safe to run more than once. Additive only: existing services keep working exactly as before (room bill, after the service).

-- more kinds of service
ALTER TABLE hotel_services DROP CONSTRAINT IF EXISTS hotel_services_kind_check;
ALTER TABLE hotel_services ADD CONSTRAINT hotel_services_kind_check
  CHECK (kind IN ('laundry','car_wash','airport_pickup','shuttle','taxi','other'));

-- the service: who handles it, who gets the money, and how guests may pay
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS handled_by      text  NOT NULL DEFAULT 'front_desk' CHECK (handled_by IN ('front_desk','housekeeping','guest_services'));
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS provider        text  NOT NULL DEFAULT 'hotel'      CHECK (provider IN ('hotel','outside'));
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS pay_to          text  NOT NULL DEFAULT 'hotel'      CHECK (pay_to IN ('hotel','provider'));
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS pay_timings     jsonb NOT NULL DEFAULT '["after"]'::jsonb;
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS pay_methods     jsonb NOT NULL DEFAULT '["room_bill"]'::jsonb;
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS deposit_min_pct integer NOT NULL DEFAULT 50 CHECK (deposit_min_pct BETWEEN 1 AND 99);
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS provider_name    text;
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS provider_phone   text;
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS provider_accepts jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE hotel_services ADD COLUMN IF NOT EXISTS provider_account text;

-- the request: what the guest chose, what was paid, and the outside provider's progress
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS handled_job      text  NOT NULL DEFAULT 'front_desk';
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS pay_when         text  NOT NULL DEFAULT 'after' CHECK (pay_when IN ('before','after','deposit'));
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS pay_method       text  NOT NULL DEFAULT 'room_bill' CHECK (pay_method IN ('room_bill','cash','card','bank_transfer','pos'));
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS pay_to           text  NOT NULL DEFAULT 'hotel' CHECK (pay_to IN ('hotel','provider'));
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS deposit_kobo     bigint NOT NULL DEFAULT 0 CHECK (deposit_kobo >= 0);
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS pay_reference    text;          -- the online payment (hotel_online_payments.reference) for a card or transfer paid up front
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS paid_how         text;          -- how the rest was settled when the desk marked it done
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS paid_kobo        bigint NOT NULL DEFAULT 0;
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS provider_name    text;
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS provider_phone   text;
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS provider_token_hash text;
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS provider_status  text CHECK (provider_status IN ('sent','accepted','on_way','picked_up','done','declined'));
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS provider_fare_kobo bigint;       -- optional, typed by the provider, for the hotel's record only
ALTER TABLE hotel_guest_requests ADD COLUMN IF NOT EXISTS provider_sent_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS hotel_guest_requests_provider_token ON hotel_guest_requests (provider_token_hash) WHERE provider_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS hotel_guest_requests_log ON hotel_guest_requests (property_id, created_at DESC);
