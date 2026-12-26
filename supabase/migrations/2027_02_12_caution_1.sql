-- CAUTION-1: refundable damage deposits, kept apart from the bill. Safe to run more than once.
create table if not exists public.hotel_caution_rules (
  property_id uuid primary key references public.properties(id) on delete cascade,
  org_id uuid not null references public.organisations(id) on delete cascade,
  enabled boolean not null default false,
  mode text not null default 'flat' check (mode in ('flat','by_type')),
  night_kobo bigint not null default 0 check (night_kobo >= 0),
  hours_kobo bigint not null default 0 check (hours_kobo >= 0),
  long_stays boolean not null default true,
  by_type jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.hotel_cautions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  status text not null default 'held' check (status in ('held','to_return','settled')),
  received_kobo bigint not null check (received_kobo > 0),
  method text not null,
  payment_account_id uuid,
  payment_account_label text,
  reference text,
  received_by uuid,
  received_at timestamptz not null default now(),
  check_status text not null default 'none' check (check_status in ('none','asked','clean','damage','approved')),
  asked_by uuid,
  asked_at timestamptz,
  checked_by uuid,
  checked_at timestamptz,
  damage jsonb not null default '[]'::jsonb,
  damage_kobo bigint not null default 0,
  damage_used_kobo bigint not null default 0,
  approved_by uuid,
  approved_at timestamptz,
  bill_kobo bigint not null default 0,
  bill_at timestamptz,
  returned_kobo bigint not null default 0,
  returned_method text,
  returned_by uuid,
  returned_at timestamptz,
  bank_name text,
  account_number text,
  account_name text
);
create unique index if not exists hotel_cautions_one_open on public.hotel_cautions (reservation_id) where status <> 'settled';
create index if not exists hotel_cautions_property on public.hotel_cautions (org_id, property_id, status);
create index if not exists hotel_cautions_received on public.hotel_cautions (org_id, received_at);
-- No policies on purpose: only the server (service key) reads these (they hold guests' account details).
alter table public.hotel_caution_rules enable row level security;
alter table public.hotel_cautions enable row level security;
