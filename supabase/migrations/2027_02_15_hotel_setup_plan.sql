-- HOTEL-SETUP-PLAN-1: one saved setup plan per hotel (the review screen). Additive and safe to re-run.
-- Run in the Supabase SQL editor BEFORE deploying the code.
create table if not exists public.hotel_setup_plans (
  org_id      uuid primary key references public.organisations(id) on delete cascade,
  plan        jsonb not null default '{}'::jsonb,
  result      jsonb,
  applying    boolean not null default false,
  applying_at timestamptz,
  updated_by  uuid,
  updated_at  timestamptz not null default now()
);
alter table public.hotel_setup_plans enable row level security;
