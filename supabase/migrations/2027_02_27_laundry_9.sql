-- LAUNDRY-9: a reward on every Nth booking-page order. Off until the owner switches it on.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.
alter table public.laundry_settings add column if not exists reward_on boolean not null default false;
alter table public.laundry_settings add column if not exists reward_every integer not null default 5;
alter table public.laundry_settings add column if not exists reward_percent numeric(5,2) not null default 15;
alter table public.laundry_settings add column if not exists reward_cap numeric(12,2) not null default 3000;
