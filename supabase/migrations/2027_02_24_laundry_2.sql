-- LAUNDRY-2: the booking page - contact numbers, orders, order lines and order history.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.
-- Row level security is on with no policies: only the backend (service role) reads or writes.

alter table public.laundry_settings add column if not exists call_phone text;
alter table public.laundry_settings add column if not exists whatsapp_phone text;

create table if not exists public.laundry_orders (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organisations(id) on delete cascade,
  number          integer not null,
  public_token    text not null unique,
  client_key      text not null,                          -- stops a double tap making two orders
  status          text not null default 'new'
                  check (status in ('new', 'picked_up', 'washing', 'ready', 'out', 'delivered', 'cancelled')),
  customer_name   text not null,
  customer_phone  text not null,
  address         text not null,
  area_name       text,
  speed           text not null default 'regular' check (speed in ('regular', 'urgent', 'emergency')),
  pickup_date     date,
  pickup_slot     text,
  visit_date      date,
  visit_slot      text,
  ready_by        date,
  items_total     numeric(12,2) not null default 0 check (items_total >= 0),
  speed_fee       numeric(12,2) not null default 0 check (speed_fee >= 0),
  visit_fee       numeric(12,2) not null default 0 check (visit_fee >= 0),
  delivery_fee    numeric(12,2) not null default 0 check (delivery_fee >= 0),
  delivery_fee_to text not null default 'rider' check (delivery_fee_to in ('rider', 'laundry')),
  total           numeric(12,2) not null default 0 check (total >= 0),   -- never includes a rider's fee
  has_quote       boolean not null default false,
  pay_when        text not null default 'count' check (pay_when in ('count', 'order', 'delivery')),
  payment_status  text not null default 'unpaid' check (payment_status in ('unpaid', 'paid')),
  payment_method  text,
  amount_paid     numeric(12,2) not null default 0 check (amount_paid >= 0),
  paid_at         timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (org_id, number),
  unique (org_id, client_key)
);
create index if not exists laundry_orders_org_idx on public.laundry_orders (org_id, created_at desc);
alter table public.laundry_orders enable row level security;

create table if not exists public.laundry_order_lines (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organisations(id) on delete cascade,
  order_id     uuid not null references public.laundry_orders(id) on delete cascade,
  service_id   uuid,
  category     text not null,
  name         text not null,                     -- copy of the service at the time of the order
  at_customer  boolean not null default false,
  qty          integer not null check (qty > 0),
  price        numeric(12,2),                     -- empty = priced after we see it
  ironing      boolean not null default true,
  starch       text not null default 'none' check (starch in ('none', 'light', 'heavy')),
  unit_total   numeric(12,2),
  line_total   numeric(12,2),
  note         text,
  sort         integer not null default 0
);
create index if not exists laundry_order_lines_order_idx on public.laundry_order_lines (order_id, sort);
alter table public.laundry_order_lines enable row level security;

create table if not exists public.laundry_order_events (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organisations(id) on delete cascade,
  order_id   uuid not null references public.laundry_orders(id) on delete cascade,
  status     text not null,
  by_user    uuid,
  created_at timestamptz not null default now()
);
create index if not exists laundry_order_events_order_idx on public.laundry_order_events (order_id, created_at);
alter table public.laundry_order_events enable row level security;
