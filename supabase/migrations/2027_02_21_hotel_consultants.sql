-- PARTNER-SIGNUP-2: independent setup consultants, and how far each consultant hotel has got.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.

create table if not exists public.hotel_consultants (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  phone       text not null,
  areas       text,
  works       text not null default 'either' check (works in ('remote', 'onsite', 'either')),
  available   boolean not null default true,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table public.hotel_consultants enable row level security;

alter table public.hotel_signup_requests add column if not exists consultant_id  uuid references public.hotel_consultants(id) on delete set null;
alter table public.hotel_signup_requests add column if not exists setup_status   text not null default 'not_connected'
  check (setup_status in ('not_connected', 'connected', 'price_agreed', 'done'));
alter table public.hotel_signup_requests add column if not exists intro_sent_at  timestamptz;
alter table public.hotel_signup_requests add column if not exists setup_done_at  timestamptz;
