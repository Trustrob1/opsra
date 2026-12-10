-- REPORTS-4a: complimentary food, drinks and room nights, and when a business day ends.
alter table public.pos_order_lines
  add column if not exists comp boolean not null default false,
  add column if not exists comp_at timestamptz,
  add column if not exists comp_cost_kobo bigint;

alter table public.folio_entries
  add column if not exists is_comp boolean not null default false,
  add column if not exists comp_night date;

create table if not exists public.comp_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  kind text not null check (kind in ('order', 'room')),
  order_id uuid references public.pos_orders(id) on delete cascade,
  reservation_id uuid references public.reservations(id) on delete cascade,
  items jsonb not null default '[]'::jsonb,
  value_kobo bigint not null check (value_kobo > 0),
  reason_type text not null check (reason_type in ('guest_complaint', 'management_guest', 'staff_meal', 'staff', 'promotion', 'other')),
  note text check (note is null or char_length(note) <= 200),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  requested_by uuid,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 200),
  created_at timestamptz not null default now(),
  check ((kind = 'order' and order_id is not null) or (kind = 'room' and reservation_id is not null))
);
create index if not exists comp_requests_property_idx on public.comp_requests (org_id, property_id, status, created_at desc);
alter table public.comp_requests enable row level security;
drop policy if exists service_role_bypass on public.comp_requests;
create policy service_role_bypass on public.comp_requests for all to service_role using (true) with check (true);

create index if not exists pos_order_lines_comp_idx on public.pos_order_lines (org_id, comp_at) where comp;
create index if not exists pos_orders_settled_idx on public.pos_orders (org_id, settled_at);

-- A business day can end after midnight (a bar that closes at 4am). 0 = midnight.
alter table public.expense_settings
  add column if not exists day_ends_hour smallint not null default 0 check (day_ends_hour between 0 and 12);
