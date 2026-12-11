-- HR-3: clock in and out, the daily code, shift handovers and open issues.
-- Only adds new tables and new columns. Safe to run twice.

create table if not exists public.hr_attendance (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  staff_id uuid not null references public.hr_staff(id) on delete cascade,
  day date not null,                 -- the day the shift starts, so a night shift stays on one day
  shift jsonb,                       -- the rostered shift as it was; empty if not rostered
  clock_in timestamptz not null,
  clock_out timestamptz,
  in_by text not null default 'self' check (in_by in ('self', 'head')),
  changes jsonb not null default '[]'::jsonb,   -- every correction: who, when, why
  created_at timestamptz not null default now()
);
create unique index if not exists hr_attendance_once on public.hr_attendance (staff_id, day);
create index if not exists hr_attendance_day_idx on public.hr_attendance (org_id, day);

create table if not exists public.hr_handovers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  department_id text not null,
  day date not null,
  shift_id text not null default '',
  shift_name text,
  notes jsonb not null default '[]'::jsonb,
  ticks jsonb not null default '[]'::jsonb,
  received_by uuid references public.hr_staff(id) on delete set null,
  received_name text,
  received_at timestamptz,
  problem text check (problem is null or char_length(problem) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists hr_handovers_once on public.hr_handovers (org_id, department_id, day, shift_id);

create table if not exists public.hr_issues (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  department_id text not null,
  title text not null check (char_length(title) between 1 and 120),
  detail text check (detail is null or char_length(detail) <= 300),
  added_name text,
  done_at timestamptz,
  done_name text,
  created_at timestamptz not null default now()
);
create index if not exists hr_issues_open_idx on public.hr_issues (org_id, department_id, done_at);

alter table public.hr_settings add column if not exists late_after_min integer not null default 15;
alter table public.hr_settings add column if not exists code_reset_hour integer not null default 4;
alter table public.hr_settings add column if not exists code_for_in boolean not null default true;
alter table public.hr_settings add column if not exists code_for_out boolean not null default false;
alter table public.hr_settings add column if not exists code_secret text;
alter table public.hr_settings add column if not exists attendance_from date;
alter table public.hr_staff add column if not exists code_fails integer not null default 0;
alter table public.hr_staff add column if not exists code_fail_day date;

alter table public.hr_attendance enable row level security;
alter table public.hr_handovers enable row level security;
alter table public.hr_issues enable row level security;
drop policy if exists service_role_bypass on public.hr_attendance;
create policy service_role_bypass on public.hr_attendance for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.hr_handovers;
create policy service_role_bypass on public.hr_handovers for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.hr_issues;
create policy service_role_bypass on public.hr_issues for all to service_role using (true) with check (true);
