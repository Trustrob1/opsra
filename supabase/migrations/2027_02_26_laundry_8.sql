-- LAUNDRY-8: orders that staff enter for phone and WhatsApp customers.
-- Additive and safe to re-run. Run in the Supabase SQL editor BEFORE deploying the code.
alter table public.laundry_orders add column if not exists source text not null default 'online'
  check (source in ('online', 'phone', 'whatsapp'));
alter table public.laundry_orders add column if not exists created_by uuid;
