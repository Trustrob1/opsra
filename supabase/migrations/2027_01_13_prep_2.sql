-- PREP-2: Prep screen improvements. A target to keep ready each day (drives "To make today"), and a fuller record of each batch made:
-- what the recipe expected, what was used, and an optional note. Additive only. Safe to run twice.
-- Run this in the Supabase SQL editor BEFORE deploying PREP-2.
alter table public.prep_items add column if not exists keep_ready integer check (keep_ready is null or keep_ready > 0);
alter table public.prep_log add column if not exists expected_qty integer;
alter table public.prep_log add column if not exists used jsonb;
alter table public.prep_log add column if not exists note text;
