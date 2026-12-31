-- LAUNDRY-4: discounts, bank details for transfers, and automatic WhatsApp updates.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.

alter table public.laundry_settings add column if not exists bank_name text;
alter table public.laundry_settings add column if not exists bank_account_name text;
alter table public.laundry_settings add column if not exists bank_account_number text;
alter table public.laundry_settings add column if not exists first_order_on boolean not null default false;
alter table public.laundry_settings add column if not exists first_order_percent numeric(5,2) not null default 0;
alter table public.laundry_settings add column if not exists bulk_on boolean not null default false;
alter table public.laundry_settings add column if not exists bulk_min numeric(12,2) not null default 0;
alter table public.laundry_settings add column if not exists bulk_percent numeric(5,2) not null default 0;
alter table public.laundry_settings add column if not exists wa_updates jsonb not null default '[]'::jsonb;

create table if not exists public.laundry_promos (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organisations(id) on delete cascade,
  code       text not null,
  kind       text not null check (kind in ('percent', 'amount')),
  value      numeric(12,2) not null check (value > 0),
  ends_on    date,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);
alter table public.laundry_promos enable row level security;

alter table public.laundry_orders add column if not exists discount numeric(12,2) not null default 0 check (discount >= 0);
alter table public.laundry_orders add column if not exists discount_label text;
alter table public.laundry_orders add column if not exists discount_code text;
alter table public.laundry_orders add column if not exists discount_rules jsonb not null default '[]'::jsonb;  -- what the order qualified for
alter table public.laundry_orders add column if not exists staff_discount numeric(12,2) not null default 0 check (staff_discount >= 0);
alter table public.laundry_orders add column if not exists staff_discount_type text check (staff_discount_type in ('percent', 'amount'));
alter table public.laundry_orders add column if not exists staff_discount_value numeric(12,2);
alter table public.laundry_orders add column if not exists staff_discount_reason text;
alter table public.laundry_orders add column if not exists staff_discount_by uuid;
alter table public.laundry_orders add column if not exists wa_sent jsonb not null default '[]'::jsonb;        -- automatic messages already sent
