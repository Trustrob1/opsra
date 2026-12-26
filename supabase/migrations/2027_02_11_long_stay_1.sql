-- LONG-STAY-1: stays with no end date. Safe to run more than once.
alter table public.reservations add column if not exists open_ended boolean not null default false;
alter table public.reservations add column if not exists long_stay jsonb;

-- a long stay may run past 90 nights
alter table public.reservations drop constraint if exists reservations_nights_check;
alter table public.reservations add constraint reservations_nights_check check (
  (kind = 'night' and nights >= 1 and (nights <= 90 or long_stay is not null)) or (kind = 'hours' and nights = 0));

-- while a stay has no end date, nobody else can have the room on any later night
alter table public.reservations drop constraint if exists reservations_no_overlap;
alter table public.reservations add constraint reservations_no_overlap
  exclude using gist (unit_id with =, daterange(check_in, case when open_ended then null::date else check_out end, '[)') with &&)
  where (status in ('held', 'confirmed', 'checked_in') and kind = 'night');

create or replace function public.reservations_cross_kind_guard() returns trigger language plpgsql as $fn$
declare
  tz text; t_in time; t_out time; clash boolean;
begin
  if new.status not in ('held', 'confirmed', 'checked_in') then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status in ('held', 'confirmed', 'checked_in') and old.unit_id = new.unit_id and old.kind = new.kind
       and old.check_in = new.check_in and old.check_out = new.check_out and old.open_ended = new.open_ended
       and old.start_at is not distinct from new.start_at and old.busy_until is not distinct from new.busy_until
    then return new; end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('reservations:' || new.unit_id::text));

  select coalesce(p.timezone, 'Africa/Lagos') into tz from public.properties p where p.id = new.property_id;
  select coalesce(nullif(s.check_in_time::text, ''), '14:00')::time, coalesce(nullif(s.check_out_time::text, ''), '12:00')::time
    into t_in, t_out from public.hospitality_settings s where s.property_id = new.property_id;
  tz := coalesce(tz, 'Africa/Lagos'); t_in := coalesce(t_in, time '14:00'); t_out := coalesce(t_out, time '12:00');

  if new.kind = 'hours' then
    select exists (select 1 from public.reservations r
      where r.unit_id = new.unit_id and r.id <> new.id and r.kind = 'night' and r.status in ('held', 'confirmed', 'checked_in')
        and tstzrange((r.check_in + t_in) at time zone tz,
                      case when r.open_ended then null else (r.check_out + t_out) at time zone tz end, '[)')
            && tstzrange(new.start_at, new.busy_until, '[)')) into clash;
  else
    select exists (select 1 from public.reservations r
      where r.unit_id = new.unit_id and r.id <> new.id and r.kind = 'hours' and r.status in ('held', 'confirmed', 'checked_in')
        and tstzrange(r.start_at, r.busy_until, '[)')
            && tstzrange((new.check_in + t_in) at time zone tz,
                         case when new.open_ended then null else (new.check_out + t_out) at time zone tz end, '[)')) into clash;
  end if;
  if clash then
    raise exception using errcode = '23P01', message = 'reservations_no_overlap: a short stay and a night booking would overlap';
  end if;
  return new;
end $fn$;

-- the organisation's long stay rules, kept per branch
alter table public.hospitality_settings add column if not exists long_free_every integer not null default 30;
alter table public.hospitality_settings add column if not exists long_free_nights integer not null default 0;
alter table public.hospitality_settings add column if not exists long_leave_rule text not null default 'regular';
alter table public.hospitality_settings add column if not exists long_warn_days integer not null default 5;
