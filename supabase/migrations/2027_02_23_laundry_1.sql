-- LAUNDRY-1: laundry businesses - booking-page settings, services and prices, delivery areas.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.
-- Row level security is on with no policies: only the backend (service role) reads or writes.

alter table public.organisations drop constraint if exists organisations_vertical_chk;
alter table public.organisations add constraint organisations_vertical_chk check (vertical in ('general', 'hospitality', 'laundry'));

create table if not exists public.laundry_settings (
  org_id          uuid primary key references public.organisations(id) on delete cascade,
  slug            text not null unique,
  is_live         boolean not null default false,
  delivery_fee_to text not null default 'rider' check (delivery_fee_to in ('rider', 'laundry')),
  pay_when        text not null default 'count' check (pay_when in ('count', 'order', 'delivery')),
  speeds          jsonb not null default '[]'::jsonb,
  pickup_slots    jsonb not null default '[]'::jsonb,
  visit_slots     jsonb not null default '[]'::jsonb,
  visit_fee       numeric(12,2) not null default 0 check (visit_fee >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.laundry_settings enable row level security;

create table if not exists public.laundry_services (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete cascade,
  category      text not null,
  name          text not null,
  price         numeric(12,2) check (price >= 0),          -- empty = priced after we see it
  no_iron_less  numeric(12,2) check (no_iron_less >= 0),   -- empty = no "without ironing" choice
  light_starch  numeric(12,2) check (light_starch >= 0),   -- empty = not offered; 0 = free
  heavy_starch  numeric(12,2) check (heavy_starch >= 0),
  at_customer   boolean not null default false,            -- cleaned at the customer's place
  is_active     boolean not null default true,
  sort          integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists laundry_services_org_idx on public.laundry_services (org_id, sort);
alter table public.laundry_services enable row level security;

create table if not exists public.laundry_areas (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organisations(id) on delete cascade,
  name       text not null,
  fee        numeric(12,2) not null default 0 check (fee >= 0),
  sort       integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists laundry_areas_org_idx on public.laundry_areas (org_id, sort);
alter table public.laundry_areas enable row level security;
