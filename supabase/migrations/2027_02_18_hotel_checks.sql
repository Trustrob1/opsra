-- HOTEL-CHECKS-1: remembers that a waiting hotel did its practice booking and order. Safe to run twice.
-- Run in the Supabase SQL editor BEFORE deploying the code.
alter table public.organisations add column if not exists practice_checks jsonb;
