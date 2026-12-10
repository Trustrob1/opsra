-- REPORT-2: WhatsApp is its own booking channel (it was counted under phone).
-- Safe to run more than once. Run it before the REPORT-2 code goes live.
alter table public.reservations drop constraint if exists reservations_source_check;
alter table public.reservations add constraint reservations_source_check
  check (source in ('walk_in', 'staff', 'phone', 'whatsapp', 'online'));
