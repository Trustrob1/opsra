-- SHIFT-COUNT-1: the count a rep does at the end of a shift and the next rep accepts. Records only: stock is not changed.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.
create table if not exists public.shift_counts (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organisations(id) on delete cascade,
  property_id      uuid,
  location_id      uuid not null,
  status           text not null default 'counting' check (status in ('counting', 'sent', 'accepted', 'dropped')),
  counted_by       uuid,
  counted_by_name  text,
  started_at       timestamptz not null default now(),
  sent_at          timestamptz,
  accepted_by      uuid,
  accepted_by_name text,
  accepted_at      timestamptz,
  accept_note      text
);
create index if not exists shift_counts_org_idx on public.shift_counts (org_id, started_at desc);

create table if not exists public.shift_count_lines (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete cascade,
  count_id      uuid not null references public.shift_counts(id) on delete cascade,
  item_id       uuid not null,
  label         text not null,
  unit          text not null default 'pcs',
  counted       integer check (counted >= 0),
  system_qty    integer,
  first_counted integer,
  note          text,
  counted_at    timestamptz
);
create index if not exists shift_count_lines_count_idx on public.shift_count_lines (count_id);

alter table public.shift_counts enable row level security;
alter table public.shift_count_lines enable row level security;
