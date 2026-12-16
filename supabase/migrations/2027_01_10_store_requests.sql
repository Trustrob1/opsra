-- STOREREQ-1: the kitchen and the bar ask the storekeeper for stock. Additive only. Safe to run twice.
-- Run this in the Supabase SQL editor BEFORE deploying STOREREQ-1.

-- 1. The main store: where deliveries arrive first (per property).
alter table public.hospitality_settings add column if not exists store_stock_location_id uuid;

-- 2. A request from the kitchen or the bar, and what the storekeeper answered for each item.
create table if not exists public.store_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  place text not null check (place in ('kitchen', 'bar')),
  note text check (note is null or char_length(note) <= 300),
  asked_by uuid,
  asked_name text,
  asked_at timestamptz not null default now()
);
create index if not exists store_requests_idx on public.store_requests (org_id, property_id, asked_at desc);

create table if not exists public.store_request_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  request_id uuid not null references public.store_requests(id) on delete cascade,
  product_id uuid not null,
  label text not null,
  unit text not null check (unit in ('pcs', 'g', 'ml')),
  asked integer not null check (asked > 0),
  given integer not null default 0 check (given >= 0),
  status text not null default 'waiting' check (status in ('waiting', 'given', 'part', 'declined')),
  reason text check (reason is null or char_length(reason) <= 200),
  answered_by uuid,
  answered_name text,
  answered_at timestamptz
);
create index if not exists store_request_lines_idx on public.store_request_lines (org_id, request_id);
create index if not exists store_request_lines_open_idx on public.store_request_lines (org_id, status) where status = 'waiting';

alter table public.store_requests enable row level security;
alter table public.store_request_lines enable row level security;
