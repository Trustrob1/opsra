-- SELL-FOR-1: a sales point can say which other points' staff may also ring up its sales (the central cashier rings up a Lounge order).
-- Empty by default, so nothing changes for any hotel until a manager ticks something. Safe to run twice.
ALTER TABLE public.hotel_sections
  ADD COLUMN IF NOT EXISTS sold_from_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
