-- HR-2: shift roster, leave types and rules, and staff requests (leave, shift swaps, other).
-- Only adds new tables. Safe to run twice.

create table if not exists public.hr_roster (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  staff_id uuid not null references public.hr_staff(id) on delete cascade,
  day date not null,
  cell jsonb,                       -- what the roster says now (the draft)
  published jsonb,                  -- what the person has been shown
  published_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create unique index if not exists hr_roster_once on public.hr_roster (staff_id, day);
create index if not exists hr_roster_day_idx on public.hr_roster (org_id, day);

create table if not exists public.hr_leave_types (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  days_per_year integer check (days_per_year is null or days_per_year between 0 and 366),   -- empty = no limit
  after_months integer not null default 0 check (after_months between 0 and 60),
  carry_max integer not null default 0 check (carry_max between 0 and 366),
  note_after_days integer check (note_after_days is null or note_after_days between 0 and 366),  -- empty = never asked
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists hr_leave_types_org_idx on public.hr_leave_types (org_id, sort_order);

create table if not exists public.hr_settings (
  org_id uuid primary key references public.organisations(id) on delete cascade,
  prorate boolean not null default true,
  skip_off_days boolean not null default true,
  skip_holidays boolean not null default true,
  warn_short boolean not null default true,
  holidays jsonb not null default '[]'::jsonb,
  started_year integer not null,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  staff_id uuid not null references public.hr_staff(id) on delete cascade,
  kind text not null check (kind in ('leave', 'swap', 'other')),
  status text not null default 'waiting' check (status in ('asked_colleague', 'waiting', 'approved', 'declined', 'cancelled')),
  leave_type_id uuid references public.hr_leave_types(id) on delete set null,
  date_from date,
  date_to date,
  dates jsonb not null default '[]'::jsonb,   -- the days actually taken from the balance
  title text check (title is null or char_length(title) <= 120),
  reason text check (reason is null or char_length(reason) <= 500),
  file_path text,
  with_staff_id uuid references public.hr_staff(id) on delete cascade,
  swap jsonb,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists hr_requests_status_idx on public.hr_requests (org_id, status, created_at desc);
create index if not exists hr_requests_staff_idx on public.hr_requests (org_id, staff_id, created_at desc);

alter table public.hr_roster enable row level security;
alter table public.hr_leave_types enable row level security;
alter table public.hr_settings enable row level security;
alter table public.hr_requests enable row level security;
drop policy if exists service_role_bypass on public.hr_roster;
create policy service_role_bypass on public.hr_roster for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.hr_leave_types;
create policy service_role_bypass on public.hr_leave_types for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.hr_settings;
create policy service_role_bypass on public.hr_settings for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.hr_requests;
create policy service_role_bypass on public.hr_requests for all to service_role using (true) with check (true);
