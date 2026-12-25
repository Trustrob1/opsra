-- PIN-1: staff sign in with a 6-digit PIN on devices the owner or a manager has approved.
-- Only the server reads these tables (row level security on, no policies).
CREATE TABLE IF NOT EXISTS public.staff_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  property_id uuid,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.staff_pins (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  org_id uuid NOT NULL,
  pin_hash text NOT NULL,
  salt text NOT NULL,
  failed_count int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.staff_pin_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES public.staff_devices(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','approved','used','cancelled')),
  code_hash text,
  attempts int NOT NULL DEFAULT 0,
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid,
  expires_at timestamptz
);
CREATE INDEX IF NOT EXISTS staff_pin_resets_org_idx ON public.staff_pin_resets (org_id, status);
ALTER TABLE public.staff_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_pin_resets ENABLE ROW LEVEL SECURITY;
