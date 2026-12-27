-- HOTEL-OPENING-1: guests already staying when a hotel starts on Opsra. Additive and safe to run twice.
-- Run in the Supabase SQL editor BEFORE deploying the code.
alter table public.reservations add column if not exists opening jsonb;
alter table public.hotel_cautions add column if not exists opening boolean not null default false;
alter table public.hotel_setup_plans add column if not exists opening_opened_at timestamptz;
alter table public.hotel_setup_plans add column if not exists opening_closed_at timestamptz;
