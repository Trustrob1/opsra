-- STAYOVER-1: rooms with a guest staying turn dirty by themselves (every N days, at a set time) so housekeeping cleans them.
-- Additive only. Safe to run twice. Run this in the Supabase SQL editor BEFORE deploying STAYOVER-1.

-- 1. The hotel's choices (per property). Off until the owner or a manager switches it on in Setup > Housekeeping.
alter table public.hospitality_settings add column if not exists stayover_enabled boolean not null default false;
alter table public.hospitality_settings add column if not exists stayover_every_days integer not null default 1 check (stayover_every_days between 1 and 7);
alter table public.hospitality_settings add column if not exists stayover_time text not null default '07:00';
alter table public.hospitality_settings add column if not exists stayover_last_run date;

-- 2. A cleaning job can now be a stay-over clean.
alter table public.hk_tasks drop constraint if exists hk_tasks_source_check;
alter table public.hk_tasks add constraint hk_tasks_source_check check (source in ('checkout', 'manual', 'repair', 'stayover'));
