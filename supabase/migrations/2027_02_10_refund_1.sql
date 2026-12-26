-- REFUND-1: how and to whom money owed to a guest is to be sent back. Safe to run more than once.
create table if not exists public.hotel_refund_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  amount_kobo bigint not null check (amount_kobo > 0),
  method text not null check (method in ('transfer','cash')),
  bank_name text,
  account_number text,
  account_name text,
  status text not null default 'open' check (status in ('open','done')),
  requested_by uuid,
  requested_at timestamptz not null default now(),
  done_by uuid,
  done_at timestamptz
);
create unique index if not exists hotel_refund_requests_one_open on public.hotel_refund_requests (reservation_id) where status = 'open';
create index if not exists hotel_refund_requests_property on public.hotel_refund_requests (org_id, property_id, status);
-- No policies on purpose: only the server (service key) may read guests' account details.
alter table public.hotel_refund_requests enable row level security;
