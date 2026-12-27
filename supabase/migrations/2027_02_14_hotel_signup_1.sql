-- HOTEL-SIGNUP-1: public hotel sign-up, Opsra approval before daily work, free trial set in Superadmin.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.
-- Every existing business is 'approved', so nothing changes for them.

alter table public.organisations add column if not exists approval_status text not null default 'approved';
alter table public.organisations add column if not exists approved_at timestamptz;
alter table public.organisations drop constraint if exists organisations_approval_status_check;
alter table public.organisations add constraint organisations_approval_status_check check (approval_status in ('pending', 'approved'));

-- org_plans.source: 'free' while waiting for approval, 'trial' once approved (same list as WEB-ONLY-1a).
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.org_plans'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%source%'
  loop
    execute format('alter table public.org_plans drop constraint %I', c.conname);
  end loop;
  alter table public.org_plans add constraint org_plans_source_check check (source in ('paid', 'staff', 'grandfathered', 'trial', 'free'));
end $$;

create table if not exists public.hotel_signup_settings (
  id          integer primary key default 1 check (id = 1),
  is_open     boolean not null default false,
  trial_days  integer not null default 14 check (trial_days between 1 and 90),
  daily_cap   integer not null default 20 check (daily_cap between 0 and 1000),
  updated_at  timestamptz not null default now()
);
insert into public.hotel_signup_settings (id) values (1) on conflict (id) do nothing;
alter table public.hotel_signup_settings enable row level security;

create table if not exists public.hotel_signup_requests (
  id            uuid primary key,
  business_name text not null,
  full_name     text not null,
  email         text not null,
  phone_number  text not null,
  plan_key      text not null,
  ip_hash       text not null,
  code_hash     text not null,
  attempts      integer not null default 0,
  status        text not null default 'pending' check (status in ('pending', 'verified', 'blocked')),
  org_id        uuid references public.organisations(id) on delete set null,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  verified_at   timestamptz
);
create index if not exists hotel_signup_requests_ip_idx    on public.hotel_signup_requests (ip_hash, created_at);
create index if not exists hotel_signup_requests_email_idx on public.hotel_signup_requests (email, created_at);
alter table public.hotel_signup_requests enable row level security;
