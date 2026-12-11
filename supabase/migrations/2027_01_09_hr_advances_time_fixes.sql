-- HR-4: salary advances and fixing a missed clock-in. Adds two tables and lets petty cash record advances. Safe to run twice.

create table if not exists public.hr_advances (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  staff_id uuid not null references public.hr_staff(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  months integer not null check (months between 1 and 6),
  first_month date not null,
  reason text not null check (char_length(reason) <= 300),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'paid', 'finished', 'declined', 'cancelled')),
  plan jsonb not null default '[]'::jsonb,          -- one entry per salary month: due, taken from salary, paid in cash or skipped
  paid_back numeric(14,2) not null default 0,
  asked_name text,
  asked_at timestamptz not null default now(),
  decided_name text,
  decided_at timestamptz,
  decide_note text,
  paid_from text check (paid_from is null or paid_from in ('till_cash', 'petty_cash', 'bank')),
  paid_on date,
  paid_name text,
  move_id uuid,
  updated_at timestamptz not null default now()
);
create index if not exists hr_advances_idx on public.hr_advances (org_id, status, staff_id);

create table if not exists public.hr_time_fixes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  staff_id uuid not null references public.hr_staff(id) on delete cascade,
  day date not null,
  time_in text not null,
  time_out text,
  was_in text,
  was_out text,
  reason text not null check (char_length(reason) <= 200),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'declined', 'cancelled')),
  asked_at timestamptz not null default now(),
  decided_name text,
  decided_at timestamptz,
  decide_note text
);
create unique index if not exists hr_time_fixes_one_waiting on public.hr_time_fixes (staff_id, day) where status = 'waiting';
create index if not exists hr_time_fixes_idx on public.hr_time_fixes (org_id, status, day);

alter table public.cash_moves drop constraint if exists cash_moves_kind_check;
alter table public.cash_moves add constraint cash_moves_kind_check
  check (kind in ('topup', 'deposit', 'count', 'advance', 'advance_back'));

alter table public.hr_advances enable row level security;
alter table public.hr_time_fixes enable row level security;
drop policy if exists service_role_bypass on public.hr_advances;
create policy service_role_bypass on public.hr_advances for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.hr_time_fixes;
create policy service_role_bypass on public.hr_time_fixes for all to service_role using (true) with check (true);
