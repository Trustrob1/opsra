-- HOTEL-SETUP-PLAN-3: remembers that the one "finish your setup" email has been sent. Safe to run twice.
alter table public.hotel_setup_plans add column if not exists reminder_sent_at timestamptz;
