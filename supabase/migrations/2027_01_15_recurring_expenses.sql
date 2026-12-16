-- ACCOUNTS-3: repeating expenses (rent, internet, generator service). Additive only. Safe to run twice.
-- Run this in the Supabase SQL editor BEFORE deploying ACCOUNTS-3.

create table if not exists public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  description text not null check (char_length(description) between 1 and 200),
  paid_to text,
  amount numeric(14, 2) not null check (amount > 0),
  category_id uuid,
  category_name text,
  department text,
  paid_from text check (paid_from is null or paid_from in ('till_cash', 'petty_cash', 'bank_transfer', 'card')),
  region text not null default '',
  repeats text not null check (repeats in ('weekly', 'monthly', 'yearly')),
  day_of_week smallint check (day_of_week between 0 and 6),        -- weekly: 0 = Monday
  day_of_month smallint check (day_of_month between 1 and 31),    -- monthly and yearly
  month_of_year smallint check (month_of_year between 1 and 12),  -- yearly
  starts_on date not null,
  ends_on date,
  next_due date,
  status text not null default 'on' check (status in ('on', 'paused', 'stopped')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists recurring_expenses_org_idx on public.recurring_expenses (org_id, status, next_due);

-- Each expense made by a repeating rule remembers the rule and the due day, so a day is never made twice.
alter table public.expenses add column if not exists recurring_id uuid;
alter table public.expenses add column if not exists recurring_due date;
create unique index if not exists expenses_recurring_once on public.expenses (recurring_id, recurring_due) where recurring_id is not null;

-- Check
-- select count(*) from public.recurring_expenses;
