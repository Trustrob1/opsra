-- SHORT-STAY-1 (29 Jan 2027): rooms sold by the hour. Run in the Supabase SQL editor BEFORE deploying. Safe to run twice.
-- A reservation gets a kind: 'night' (everything that exists today) or 'hours' (a short stay). Short stays are OFF for every
-- property until the owner switches them on, so nothing changes for existing hotels.
BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Reservations
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'night';
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS start_at    timestamptz;
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS end_at      timestamptz;
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS busy_until  timestamptz;   -- end_at plus the cleaning gap
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS extra_until timestamptz;   -- over time already charged up to here
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS stay_plan   jsonb;         -- the plan and prices as sold

ALTER TABLE public.reservations DROP CONSTRAINT IF EXISTS reservations_kind_check;
ALTER TABLE public.reservations ADD  CONSTRAINT reservations_kind_check CHECK (kind IN ('night', 'hours'));
ALTER TABLE public.reservations DROP CONSTRAINT IF EXISTS reservations_dates_chk;
ALTER TABLE public.reservations ADD  CONSTRAINT reservations_dates_chk
  CHECK ((kind = 'night' AND check_out > check_in) OR (kind = 'hours' AND check_out >= check_in));
ALTER TABLE public.reservations DROP CONSTRAINT IF EXISTS reservations_nights_check;
ALTER TABLE public.reservations ADD  CONSTRAINT reservations_nights_check
  CHECK ((kind = 'night' AND nights BETWEEN 1 AND 90) OR (kind = 'hours' AND nights = 0));
ALTER TABLE public.reservations DROP CONSTRAINT IF EXISTS reservations_hours_check;
ALTER TABLE public.reservations ADD  CONSTRAINT reservations_hours_check
  CHECK (kind = 'night' OR (start_at IS NOT NULL AND end_at IS NOT NULL AND busy_until IS NOT NULL
                            AND end_at > start_at AND busy_until >= end_at));

-- night against night: as before, now for night bookings only
ALTER TABLE public.reservations DROP CONSTRAINT IF EXISTS reservations_no_overlap;
ALTER TABLE public.reservations ADD  CONSTRAINT reservations_no_overlap
  EXCLUDE USING gist (unit_id WITH =, daterange(check_in, check_out, '[)') WITH &&)
  WHERE (status IN ('held', 'confirmed', 'checked_in') AND kind = 'night');
-- short stay against short stay (the cleaning gap included)
ALTER TABLE public.reservations DROP CONSTRAINT IF EXISTS reservations_hours_no_overlap;
ALTER TABLE public.reservations ADD  CONSTRAINT reservations_hours_no_overlap
  EXCLUDE USING gist (unit_id WITH =, tstzrange(start_at, busy_until, '[)') WITH &&)
  WHERE (status IN ('held', 'confirmed', 'checked_in') AND kind = 'hours');

-- night against short stay: checked under a lock on the room. A night booking holds the room from check-in time on the
-- first day to check-out time on the last day, in the property's own time zone.
CREATE OR REPLACE FUNCTION public.reservations_cross_kind_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  tz text; t_in time; t_out time; clash boolean;
BEGIN
  IF NEW.status NOT IN ('held', 'confirmed', 'checked_in') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('held', 'confirmed', 'checked_in') AND OLD.unit_id = NEW.unit_id AND OLD.kind = NEW.kind
       AND OLD.check_in = NEW.check_in AND OLD.check_out = NEW.check_out
       AND OLD.start_at IS NOT DISTINCT FROM NEW.start_at AND OLD.busy_until IS NOT DISTINCT FROM NEW.busy_until
    THEN RETURN NEW; END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('reservations:' || NEW.unit_id::text));

  SELECT coalesce(p.timezone, 'Africa/Lagos') INTO tz FROM public.properties p WHERE p.id = NEW.property_id;
  SELECT coalesce(nullif(s.check_in_time::text, ''), '14:00')::time, coalesce(nullif(s.check_out_time::text, ''), '12:00')::time
    INTO t_in, t_out FROM public.hospitality_settings s WHERE s.property_id = NEW.property_id;
  tz := coalesce(tz, 'Africa/Lagos'); t_in := coalesce(t_in, time '14:00'); t_out := coalesce(t_out, time '12:00');

  IF NEW.kind = 'hours' THEN
    SELECT EXISTS (SELECT 1 FROM public.reservations r
      WHERE r.unit_id = NEW.unit_id AND r.id <> NEW.id AND r.kind = 'night' AND r.status IN ('held', 'confirmed', 'checked_in')
        AND tstzrange((r.check_in + t_in) AT TIME ZONE tz, (r.check_out + t_out) AT TIME ZONE tz, '[)')
            && tstzrange(NEW.start_at, NEW.busy_until, '[)')) INTO clash;
  ELSE
    SELECT EXISTS (SELECT 1 FROM public.reservations r
      WHERE r.unit_id = NEW.unit_id AND r.id <> NEW.id AND r.kind = 'hours' AND r.status IN ('held', 'confirmed', 'checked_in')
        AND tstzrange(r.start_at, r.busy_until, '[)')
            && tstzrange((NEW.check_in + t_in) AT TIME ZONE tz, (NEW.check_out + t_out) AT TIME ZONE tz, '[)')) INTO clash;
  END IF;
  IF clash THEN
    RAISE EXCEPTION USING ERRCODE = '23P01', MESSAGE = 'reservations_no_overlap: a short stay and a night booking would overlap';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS reservations_cross_kind ON public.reservations;
CREATE TRIGGER reservations_cross_kind BEFORE INSERT OR UPDATE ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.reservations_cross_kind_guard();

-- 2. Plans and their prices
CREATE TABLE IF NOT EXISTS public.short_stay_plans (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id  uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  mode         text NOT NULL DEFAULT 'fixed' CHECK (mode IN ('fixed', 'per_hour')),
  hours        integer CHECK (hours BETWEEN 1 AND 23),           -- fixed: how long it lasts
  min_hours    integer CHECK (min_hours BETWEEN 1 AND 23),       -- per hour: fewest and most hours
  max_hours    integer CHECK (max_hours BETWEEN 1 AND 23),
  deposit_kobo bigint NOT NULL DEFAULT 0 CHECK (deposit_kobo >= 0),
  is_active    boolean NOT NULL DEFAULT true,
  position     integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT short_stay_plans_hours_chk CHECK ((mode = 'fixed' AND hours IS NOT NULL)
    OR (mode = 'per_hour' AND min_hours IS NOT NULL AND max_hours IS NOT NULL AND max_hours >= min_hours))
);
CREATE INDEX IF NOT EXISTS short_stay_plans_property_idx ON public.short_stay_plans (org_id, property_id);

CREATE TABLE IF NOT EXISTS public.short_stay_prices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  plan_id      uuid NOT NULL REFERENCES public.short_stay_plans(id) ON DELETE CASCADE,
  unit_type_id uuid NOT NULL REFERENCES unit_types(id) ON DELETE CASCADE,
  unit_id      uuid REFERENCES units(id) ON DELETE CASCADE,      -- set = a price for this one room
  price_kobo   bigint NOT NULL CHECK (price_kobo >= 0)           -- fixed: the whole stay; per hour: one hour
);
CREATE UNIQUE INDEX IF NOT EXISTS short_stay_prices_type ON public.short_stay_prices (plan_id, unit_type_id) WHERE unit_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS short_stay_prices_room ON public.short_stay_prices (plan_id, unit_id) WHERE unit_id IS NOT NULL;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['short_stay_plans', 'short_stay_prices'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = ('public.' || t)::regclass AND polname = 'service_role_bypass') THEN
      EXECUTE format('CREATE POLICY service_role_bypass ON public.%I TO service_role USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

-- 3. Property settings
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS short_stay_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS ss_extra_hour_kobo bigint  NOT NULL DEFAULT 0;
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS ss_rounding        text    NOT NULL DEFAULT 'hour';
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS ss_grace_minutes   integer NOT NULL DEFAULT 15;
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS ss_gap_minutes     integer NOT NULL DEFAULT 30;
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS ss_open_time       text;
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS ss_close_time      text;
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS ss_days            jsonb   NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb;
ALTER TABLE public.hospitality_settings ADD COLUMN IF NOT EXISTS ss_require_id      boolean NOT NULL DEFAULT false;

COMMIT;

-- Check (should say: 6, 2, 9, 1):
-- SELECT (SELECT count(*) FROM information_schema.columns WHERE table_name='reservations' AND column_name IN ('kind','start_at','end_at','busy_until','extra_until','stay_plan')),
--        (SELECT count(*) FROM information_schema.tables WHERE table_name IN ('short_stay_plans','short_stay_prices')),
--        (SELECT count(*) FROM information_schema.columns WHERE table_name='hospitality_settings' AND (column_name LIKE 'ss\_%' OR column_name='short_stay_enabled')),
--        (SELECT count(*) FROM pg_trigger WHERE tgname='reservations_cross_kind');
