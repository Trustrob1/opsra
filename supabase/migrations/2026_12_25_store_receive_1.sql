-- STORE-RECEIVE-1: given stock is "on the way" until the kitchen or front desk counts and receives it.
alter table public.store_request_lines
  add column if not exists transfer_id   uuid references public.stock_transfers(id) on delete set null,
  add column if not exists received      integer check (received is null or received >= 0),
  add column if not exists received_by   uuid,
  add column if not exists received_name text,
  add column if not exists received_at   timestamptz,
  add column if not exists short_reason  text check (short_reason is null or char_length(short_reason) <= 200);
create index if not exists store_request_lines_transfer_idx on public.store_request_lines (org_id, transfer_id);
notify pgrst, 'reload schema';
