-- ORDER-DISC-1: discounts on food and drink orders, and a per-branch kitchen screen switch. Safe to run more than once.
alter table pos_orders add column if not exists discount_percent numeric check (discount_percent > 0 and discount_percent < 100);
alter table pos_orders add column if not exists discount_amount_kobo bigint check (discount_amount_kobo > 0);
alter table pos_orders add column if not exists discount_reason text;
alter table pos_orders add column if not exists discount_by uuid;
alter table pos_orders add column if not exists discount_approved_by uuid;
alter table pos_order_lines add column if not exists discount_kobo bigint not null default 0 check (discount_kobo >= 0);
alter table discount_requests add column if not exists order_id uuid references pos_orders(id) on delete cascade;
alter table discount_requests drop constraint if exists discount_requests_target_chk;
alter table discount_requests add constraint discount_requests_target_chk
  check (reservation_id is not null or group_id is not null or order_id is not null);
alter table hospitality_settings add column if not exists kitchen_screen boolean not null default true;
