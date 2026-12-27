-- STORE-EDIT-1: the person who asked can cancel an item the store has not answered.
alter table public.store_request_lines drop constraint if exists store_request_lines_status_check;
alter table public.store_request_lines add constraint store_request_lines_status_check
  check (status in ('waiting','given','part','declined','cancelled'));
