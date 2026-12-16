-- LIVE-1: Live orders. How many minutes an order may wait before it turns red, for the kitchen and for the bar (per property).
-- Additive only. Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying LIVE-1.
alter table public.hospitality_settings add column if not exists late_minutes_kitchen integer not null default 15 check (late_minutes_kitchen between 1 and 240);
alter table public.hospitality_settings add column if not exists late_minutes_bar integer not null default 15 check (late_minutes_bar between 1 and 240);
