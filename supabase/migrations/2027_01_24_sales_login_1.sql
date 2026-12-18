-- SALES-LOGIN-1: a cashier can be limited to the screens of one sales point ("Only this point's screens").
-- Safe to run more than once. Additive only: nothing changes until someone is ticked.
ALTER TABLE public.hotel_sections
  ADD COLUMN IF NOT EXISTS screens_only_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
