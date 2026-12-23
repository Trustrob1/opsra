-- LOC-ROLE-1 (28 Jan 2027): a stock location can say what it is for (store room, kitchen, bar, housekeeping, laundry, front desk,
-- maintenance, other). Used by hotels, shortlets and restaurants. It is a label only: whether the owner must approve stock leaving
-- a place is still the existing "kind" column (warehouse = approval needed), now set by a tick in the screen.
-- Nothing changes for any existing location's behaviour. Safe to run twice. Run BEFORE deploying LOC-ROLE-1.

ALTER TABLE public.stock_locations ADD COLUMN IF NOT EXISTS role text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_locations_role_check') THEN
    ALTER TABLE public.stock_locations ADD CONSTRAINT stock_locations_role_check
      CHECK (role IS NULL OR role IN ('store', 'kitchen', 'bar', 'housekeeping', 'laundry', 'frontdesk', 'maintenance', 'other'));
  END IF;
END $$;

-- Guess the role of existing places from their names (only where it is still empty).
UPDATE public.stock_locations SET role = CASE
    WHEN name ~* '(kitchen)'                         THEN 'kitchen'
    WHEN name ~* '(^|[^a-z])bar([^a-z]|[0-9]|$)'     THEN 'bar'
    WHEN name ~* '(linen|housekeep)'                 THEN 'housekeeping'
    WHEN name ~* '(laundry)'                         THEN 'laundry'
    WHEN name ~* '(reception|front ?desk|mini ?bar)' THEN 'frontdesk'
    WHEN name ~* '(maintenance)'                     THEN 'maintenance'
    WHEN name ~* '(store ?room|main store|^store$)'  THEN 'store'
    ELSE NULL END
 WHERE role IS NULL
   AND org_id IN (SELECT DISTINCT org_id FROM public.properties);

-- Check: column exists (expect 1)
SELECT count(*) AS column_should_be_1 FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'stock_locations' AND column_name = 'role';
