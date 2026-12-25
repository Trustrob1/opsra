-- ORDER-CORR-1: cancelling sent items and correcting paid orders, with manager approval. Safe to run more than once.
create table if not exists public.order_corrections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  property_id uuid not null,
  order_id uuid not null references public.pos_orders(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  reason text not null check (char_length(btrim(reason)) between 3 and 200),
  changes jsonb not null default '{}'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  fingerprint text,
  closed_day boolean not null default false,
  refunds jsonb not null default '[]'::jsonb,
  region text not null default '',
  requested_by uuid,
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text
);
create unique index if not exists order_corrections_one_pending on public.order_corrections (order_id) where status = 'pending';
create index if not exists order_corrections_org_decided on public.order_corrections (org_id, decided_at);
alter table public.order_corrections enable row level security;
do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.order_corrections'::regclass and polname = 'service_role_bypass') then
    create policy service_role_bypass on public.order_corrections for all to service_role using (true) with check (true);
  end if;
end $$;
