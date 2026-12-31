-- PARTNER-SIGNUP-1: partners who hand out the Opsra Setup Pack, their code on hotel sign-up, and the hotel's discount.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.

create table if not exists public.hotel_partners (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z0-9]{3,12}$'),
  name        text not null,
  kind        text,
  phone       text,
  email       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table public.hotel_partners enable row level security;

alter table public.hotel_signup_settings add column if not exists partner_discount_pct integer not null default 5  check (partner_discount_pct between 0 and 50);
alter table public.hotel_signup_settings add column if not exists partner_first_pct    integer not null default 10 check (partner_first_pct between 0 and 50);
alter table public.hotel_signup_settings add column if not exists partner_later_pct    integer not null default 5  check (partner_later_pct between 0 and 50);

alter table public.hotel_signup_requests add column if not exists partner_id    uuid references public.hotel_partners(id) on delete set null;
alter table public.hotel_signup_requests add column if not exists setup_choice  text check (setup_choice in ('self', 'consultant'));
alter table public.hotel_signup_requests add column if not exists setup_mode    text check (setup_mode in ('remote', 'onsite', 'either'));
alter table public.hotel_signup_requests add column if not exists area          text;
alter table public.hotel_signup_requests add column if not exists share_consent boolean not null default false;

-- The discount is copied onto the hotel at sign-up, so changing the offer later does not change what a hotel was promised.
alter table public.organisations add column if not exists partner_id           uuid references public.hotel_partners(id) on delete set null;
alter table public.organisations add column if not exists partner_discount_pct integer;
